// The robot's map upload: a tar.gz with FloorMap.png, RunMap.png and
// manifest.json (format as seen from Neato gen3 robots, see vacuula's
// gen3/handlers/s3_upload.py and map_utils.py).

import { gunzip } from './png';

export interface RobotUpload {
  floorMap?: Uint8Array;
  runMap?: Uint8Array;
  manifest?: Record<string, unknown>;
  /** Every file name found, for diagnostics. */
  files: string[];
}

const MAX_UNPACKED = 32 * 1024 * 1024;

function readString(b: Uint8Array, start: number, len: number): string {
  let end = start;
  while (end < start + len && b[end] !== 0) end++;
  return new TextDecoder().decode(b.subarray(start, end));
}

/** Parse a (ustar/GNU) tar archive into name -> bytes. */
export function untar(tar: Uint8Array): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>();
  let o = 0;
  let longName: string | null = null;
  while (o + 512 <= tar.length) {
    const header = tar.subarray(o, o + 512);
    if (header.every((v) => v === 0)) break;
    let name = readString(header, 0, 100);
    const prefix = readString(header, 345, 155);
    if (prefix) name = `${prefix}/${name}`;
    const size = parseInt(readString(header, 124, 12).trim() || '0', 8);
    const type = String.fromCharCode(header[156] || 48);
    if (!Number.isFinite(size) || size < 0 || o + 512 + size > tar.length) throw new Error('corrupt tar');
    const body = tar.subarray(o + 512, o + 512 + size);
    if (type === 'L') {
      longName = readString(body, 0, size);
    } else {
      if (longName) { name = longName; longName = null; }
      if (type === '0' || type === '\0') files.set(name.replace(/^\.\//, ''), body);
    }
    o += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}

const baseName = (p: string) => p.split('/').pop() ?? p;

export async function parseRobotUpload(archive: Uint8Array): Promise<RobotUpload> {
  const isGzip = archive[0] === 0x1f && archive[1] === 0x8b;
  const tar = isGzip ? await gunzip(archive) : archive;
  if (tar.length > MAX_UNPACKED) throw new Error('archive too large');
  const files = untar(tar);
  const result: RobotUpload = { files: [...files.keys()] };
  for (const [path, body] of files) {
    const name = baseName(path).toLowerCase();
    if (name === 'floormap.png') result.floorMap = body;
    else if (name === 'runmap.png') result.runMap = body;
    else if (name === 'manifest.json') {
      try {
        result.manifest = JSON.parse(new TextDecoder().decode(body));
      } catch {
        // Keep going: a broken manifest should not lose the maps.
      }
    }
  }
  return result;
}
