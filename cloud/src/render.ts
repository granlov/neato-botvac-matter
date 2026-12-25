// Turn the robot's FloorMap.png + RunMap.png into one clean map image.
//
// Pixel meanings (Neato gen3, see vacuula gen3/map_utils.py):
//   FloorMap: < 60 free floor, > 220 wall, otherwise unknown.
//   RunMap:   128 untouched, 100/200 dock marker, anything else = driven.

import { decodePng, encodeIndexedPng, type GreyImage } from './png';

const FREE_MAX = 60;
const WALL_MIN = 220;
const RUN_BACKGROUND = 128;
const DOCK_TOP = 100;
const DOCK_BOTTOM = 200;

// Palette indexes. WALL is only used while classifying; it becomes an edge
// (next to floor) or an obstacle (furniture, inside a wall area).
const BG = 0, FLOOR = 1, CLEANED = 2, WALL = 3, DOCK = 4, DOCK_RING = 5, OBSTACLE = 6, CLEAR = 7;

export const PALETTE: Array<[number, number, number, number]> = [
  [255, 255, 255, 255], // background
  [242, 242, 247, 255], // floor that was not cleaned (system gray 6)
  [198, 224, 255, 255], // cleaned (system blue, 22 % on white)
  [72, 72, 74, 255], // wall edges (system gray 3 dark)
  [255, 159, 10, 255], // dock (system orange)
  [255, 255, 255, 255], // ring around the dock
  [216, 216, 222, 255], // furniture and other obstacles
  [255, 255, 255, 0], // transparent: rounded corners
];

export interface RenderedMap {
  png: Uint8Array;
  width: number;
  height: number;
  /** Share of known floor that was cleaned, 0..1, or null if unknown. */
  coverage: number | null;
  /** Dock position in rendered pixels, if found. */
  dock: { x: number; y: number } | null;
}

export interface RenderOptions {
  /** Longest side of the output, in pixels. */
  targetSize?: number;
  padding?: number;
}

function classifyFloor(v: number): number {
  if (v < FREE_MAX) return FLOOR;
  if (v > WALL_MIN) return WALL;
  return BG;
}

export async function renderMap(
  floorPng: Uint8Array | undefined,
  runPng: Uint8Array | undefined,
  opts: RenderOptions = {},
): Promise<RenderedMap> {
  const floor: GreyImage | null = floorPng ? await decodePng(floorPng) : null;
  const run: GreyImage | null = runPng ? await decodePng(runPng) : null;
  const base = floor ?? run;
  if (!base) throw new Error('no map images');
  const { width, height } = base;
  const sameSize = (img: GreyImage | null) => !img || (img.width === width && img.height === height);
  if (!sameSize(floor) || !sameSize(run)) throw new Error('FloorMap and RunMap differ in size');

  // 1. Classify every source pixel.
  const cls = new Uint8Array(width * height);
  let freeCount = 0, cleanedCount = 0;
  let dockSumX = 0, dockSumY = 0, dockN = 0;
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      let c = floor ? classifyFloor(floor.data[i]) : BG;
      if (run) {
        const r = run.data[i];
        if (r === DOCK_TOP || r === DOCK_BOTTOM) {
          dockSumX += x; dockSumY += y; dockN++;
        } else if (r !== RUN_BACKGROUND && c !== WALL) {
          c = CLEANED;
        }
      }
      if (c === FLOOR) freeCount++;
      if (c === CLEANED) cleanedCount++;
      cls[i] = c;
      if (c !== BG) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  // Calm walls: wall pixels within 2 px of open floor stay dark (thin walls
  // become solid lines, furniture gets a thin outline); the inside of larger
  // wall areas (furniture) becomes a light obstacle.
  const isOpen = (v: number) => v === FLOOR || v === CLEANED;
  const shaped = cls.slice();
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (cls[i] !== WALL) continue;
      let nearOpen = false;
      for (let dy = -2; dy <= 2 && !nearOpen; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= height) continue;
        for (let dx = -2; dx <= 2; dx++) {
          const xx = x + dx;
          if (xx >= 0 && xx < width && isOpen(cls[yy * width + xx])) { nearOpen = true; break; }
        }
      }
      if (!nearOpen) shaped[i] = OBSTACLE;
    }
  }
  cls.set(shaped);

  const dockSrc = dockN ? { x: dockSumX / dockN, y: dockSumY / dockN } : null;
  if (dockSrc) {
    minX = Math.min(minX, Math.floor(dockSrc.x)); maxX = Math.max(maxX, Math.ceil(dockSrc.x));
    minY = Math.min(minY, Math.floor(dockSrc.y)); maxY = Math.max(maxY, Math.ceil(dockSrc.y));
  }
  if (maxX < 0) throw new Error('empty map');

  // 2. Crop to content with padding, then scale up with nearest neighbour.
  const pad = opts.padding ?? 14;
  minX = Math.max(0, minX - pad); minY = Math.max(0, minY - pad);
  maxX = Math.min(width - 1, maxX + pad); maxY = Math.min(height - 1, maxY + pad);
  const cw = maxX - minX + 1, ch = maxY - minY + 1;
  const target = opts.targetSize ?? 900;
  const scale = Math.max(1, Math.min(6, Math.floor(target / Math.max(cw, ch))));
  const ow = cw * scale, oh = ch * scale;
  const out = new Uint8Array(ow * oh);
  for (let y = 0; y < ch; y++) {
    const srcRow = (y + minY) * width + minX;
    const firstOutRow = y * scale * ow;
    for (let x = 0; x < cw; x++) {
      const v = cls[srcRow + x];
      const o = firstOutRow + x * scale;
      for (let k = 0; k < scale; k++) out[o + k] = v;
    }
    for (let r = 1; r < scale; r++) out.copyWithin(firstOutRow + r * ow, firstOutRow, firstOutRow + ow);
  }

  // 3. Dock: an orange dot with a white ring, readable at any scale.
  let dock: RenderedMap['dock'] = null;
  if (dockSrc) {
    const cx = (dockSrc.x - minX + 0.5) * scale, cy = (dockSrc.y - minY + 0.5) * scale;
    const r = Math.max(5, Math.round(Math.max(ow, oh) / 90));
    for (let y = Math.max(0, Math.floor(cy - r - 2)); y <= Math.min(oh - 1, Math.ceil(cy + r + 2)); y++) {
      for (let x = Math.max(0, Math.floor(cx - r - 2)); x <= Math.min(ow - 1, Math.ceil(cx + r + 2)); x++) {
        const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
        if (d <= r) out[y * ow + x] = DOCK;
        else if (d <= r + 2) out[y * ow + x] = DOCK_RING;
      }
    }
    dock = { x: Math.round(cx), y: Math.round(cy) };
  }

  // Rounded corners, like a card.
  const radius = Math.round(Math.min(ow, oh) * 0.06);
  for (let y = 0; y < radius; y++) {
    for (let x = 0; x < radius; x++) {
      if (Math.hypot(radius - x - 0.5, radius - y - 0.5) <= radius) continue;
      out[y * ow + x] = CLEAR;
      out[y * ow + (ow - 1 - x)] = CLEAR;
      out[(oh - 1 - y) * ow + x] = CLEAR;
      out[(oh - 1 - y) * ow + (ow - 1 - x)] = CLEAR;
    }
  }

  const known = freeCount + cleanedCount;
  return {
    png: await encodeIndexedPng({ width: ow, height: oh, data: out, palette: PALETTE }),
    width: ow,
    height: oh,
    coverage: run && floor && known > 0 ? cleanedCount / known : null,
    dock,
  };
}
