import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decodePng, encodeIndexedPng, isPng } from '../src/png';
import { parseRobotUpload } from '../src/upload';
import { renderMap } from '../src/render';

const fixture = new Uint8Array(readFileSync(new URL('./fixtures/run.tar.gz', import.meta.url).pathname));

describe('robot upload', () => {
  it('unpacks FloorMap, RunMap and manifest from the tar.gz', async () => {
    const up = await parseRobotUpload(fixture);
    expect(up.files.sort()).toEqual(['FloorMap.png', 'RunMap.png', 'manifest.json']);
    expect(isPng(up.floorMap!)).toBe(true);
    expect(isPng(up.runMap!)).toBe(true);
    expect((up.manifest as { robot_serial: string }).robot_serial).toMatch(/^OPS/);
  });
});

describe('png', () => {
  it('round-trips an indexed image', async () => {
    const data = new Uint8Array(30 * 20).map((_, i) => i % 3);
    const png = await encodeIndexedPng({
      width: 30, height: 20, data,
      palette: [[255, 255, 255, 255], [0, 0, 0, 255], [10, 132, 255, 128]],
    });
    const back = await decodePng(png);
    expect(back.width).toBe(30);
    expect(back.height).toBe(20);
    // decodePng returns the palette's red channel per pixel.
    expect(back.data[0]).toBe(255);
    expect(back.data[1]).toBe(0);
    expect(back.data[2]).toBe(10);
  });
});

describe('render', () => {
  it('draws a cropped, scaled map with dock and coverage', async () => {
    const up = await parseRobotUpload(fixture);
    const map = await renderMap(up.floorMap, up.runMap);
    expect(map.width).toBeGreaterThan(300);
    expect(map.width).toBeLessThanOrEqual(900 + 12 * 6);
    expect(map.dock).not.toBeNull();
    expect(map.coverage).toBeGreaterThan(0.4);
    expect(map.coverage).toBeLessThan(1);
    mkdirSync(new URL('./out/', import.meta.url).pathname, { recursive: true });
    writeFileSync(new URL('./out/karta.png', import.meta.url).pathname, map.png);
  });

  it('rejects garbage', async () => {
    await expect(renderMap(new Uint8Array([1, 2, 3]), undefined)).rejects.toThrow();
  });
});
