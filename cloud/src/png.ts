// Minimal PNG decode/encode for robot maps, using the runtime's native
// (De)CompressionStream so it stays cheap on Workers CPU limits.
//
// Decode: 8-bit greyscale, greyscale+alpha, RGB, RGBA and palette (1/2/4/8-bit)
// images, non-interlaced. Every pixel is reduced to one 8-bit "value": the grey
// level, or the red channel for colour images. That is what the robot's maps
// encode (grey levels with special meanings).
//
// Encode: 8-bit palette PNG with optional transparency, which keeps rendered
// maps small (one byte per pixel before compression).

export interface GreyImage {
  width: number;
  height: number;
  /** One byte per pixel, row-major. */
  data: Uint8Array;
}

export interface IndexedImage {
  width: number;
  height: number;
  /** Palette index per pixel, row-major. */
  data: Uint8Array;
  /** RGBA colours; alpha < 255 is written as tRNS. */
  palette: Array<[number, number, number, number]>;
}

const SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

async function pipe(data: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Response(new Blob([data]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}

export const inflate = (d: Uint8Array) => pipe(d, new DecompressionStream('deflate'));
export const deflate = (d: Uint8Array) => pipe(d, new CompressionStream('deflate'));
export const gunzip = (d: Uint8Array) => pipe(d, new DecompressionStream('gzip'));

function readU32(b: Uint8Array, o: number): number {
  return ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
}

export function isPng(bytes: Uint8Array): boolean {
  return bytes.length > 8 && SIGNATURE.every((v, i) => bytes[i] === v);
}

export async function decodePng(bytes: Uint8Array): Promise<GreyImage> {
  if (!isPng(bytes)) throw new Error('not a PNG');
  let o = 8;
  let width = 0, height = 0, depth = 0, colorType = 0, interlace = 0;
  let palette: Uint8Array | null = null;
  const idat: Uint8Array[] = [];
  while (o + 8 <= bytes.length) {
    const len = readU32(bytes, o);
    const type = String.fromCharCode(bytes[o + 4], bytes[o + 5], bytes[o + 6], bytes[o + 7]);
    const body = bytes.subarray(o + 8, o + 8 + len);
    if (type === 'IHDR') {
      width = readU32(body, 0);
      height = readU32(body, 4);
      depth = body[8];
      colorType = body[9];
      interlace = body[12];
    } else if (type === 'PLTE') {
      palette = body;
    } else if (type === 'IDAT') {
      idat.push(body);
    } else if (type === 'IEND') {
      break;
    }
    o += 12 + len;
  }
  if (!width || !height) throw new Error('PNG without IHDR');
  if (interlace) throw new Error('interlaced PNG not supported');
  if (width * height > 16_000_000) throw new Error('PNG too large');

  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType];
  if (!channels) throw new Error(`unsupported PNG colour type ${colorType}`);
  if (colorType === 3 ? ![1, 2, 4, 8].includes(depth) : depth !== 8)
    throw new Error(`unsupported PNG bit depth ${depth}`);

  const joined = new Uint8Array(idat.reduce((n, c) => n + c.length, 0));
  let p = 0;
  for (const c of idat) { joined.set(c, p); p += c.length; }
  const raw = await inflate(joined);

  const bitsPerPixel = depth * channels;
  const stride = Math.ceil((width * bitsPerPixel) / 8);
  const bpp = Math.max(1, bitsPerPixel >> 3);
  if (raw.length < height * (stride + 1)) throw new Error('truncated PNG data');

  const prev = new Uint8Array(stride);
  const cur = new Uint8Array(stride);
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? cur[x - bpp] : 0;
      const b = prev[x];
      const c = x >= bpp ? prev[x - bpp] : 0;
      let v = line[x];
      switch (filter) {
        case 0: break;
        case 1: v += a; break;
        case 2: v += b; break;
        case 3: v += (a + b) >> 1; break;
        case 4: {
          const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
          v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
          break;
        }
        default: throw new Error(`bad PNG filter ${filter}`);
      }
      cur[x] = v & 0xff;
    }
    const row = y * width;
    if (colorType === 3) {
      const perByte = 8 / depth, mask = (1 << depth) - 1;
      for (let x = 0; x < width; x++) {
        const idx = (cur[(x / perByte) | 0] >> ((perByte - 1 - (x % perByte)) * depth)) & mask;
        out[row + x] = palette ? palette[idx * 3] : idx;
      }
    } else {
      for (let x = 0; x < width; x++) out[row + x] = cur[x * channels];
    }
    prev.set(cur);
  }
  return { width, height, data: out };
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(parts: Uint8Array[]): number {
  let c = 0xffffffff;
  for (const p of parts) for (let i = 0; i < p.length; i++) c = CRC_TABLE[(c ^ p[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, body: Uint8Array): Uint8Array {
  const t = new TextEncoder().encode(type);
  const out = new Uint8Array(12 + body.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, body.length);
  out.set(t, 4);
  out.set(body, 8);
  dv.setUint32(8 + body.length, crc32([t, body]));
  return out;
}

export async function encodeIndexedPng(img: IndexedImage): Promise<Uint8Array> {
  const { width, height, data, palette } = img;
  if (palette.length < 1 || palette.length > 256) throw new Error('palette size');
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width);
  dv.setUint32(4, height);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 3; // palette
  const plte = new Uint8Array(palette.length * 3);
  palette.forEach(([r, g, b], i) => plte.set([r, g, b], i * 3));
  const lastOpaque = palette.reduce((n, c, i) => (c[3] < 255 ? i : n), -1);
  const trns = new Uint8Array(lastOpaque + 1);
  for (let i = 0; i <= lastOpaque; i++) trns[i] = palette[i][3];

  // Filter "Up" compresses map rows (long identical runs) well.
  const raw = new Uint8Array(height * (width + 1));
  for (let y = 0; y < height; y++) {
    raw[y * (width + 1)] = y === 0 ? 0 : 2;
    for (let x = 0; x < width; x++) {
      const v = data[y * width + x];
      raw[y * (width + 1) + 1 + x] = y === 0 ? v : (v - data[(y - 1) * width + x]) & 0xff;
    }
  }
  const parts = [SIGNATURE, chunk('IHDR', ihdr), chunk('PLTE', plte)];
  if (trns.length) parts.push(chunk('tRNS', trns));
  parts.push(chunk('IDAT', await deflate(raw)), chunk('IEND', new Uint8Array()));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
