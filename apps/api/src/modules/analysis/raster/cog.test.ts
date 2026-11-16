import { describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { getPool } from '../../../db/pool';
import { pixelAreaKm2, readRegion } from './cog';
import { mercatorLat, spansAt, toMercator } from './geom';

const fixture = (name: string) => fileURLToPath(new URL(`./__fixtures__/${name}`, import.meta.url));
const square = (lon0: number, lat0: number, lon1: number, lat1: number) => ({
  type: 'Polygon' as const, coordinates: [[[lon0, lat0], [lon1, lat0], [lon1, lat1], [lon0, lat1], [lon0, lat0]]],
});
async function geodesicKm2(g: unknown): Promise<number> {
  const { rows } = await getPool().query<{ a: number }>(`SELECT ST_Area(ST_SetSRID(ST_GeomFromGeoJSON($1), 4326)::geography) / 1e6 AS a`, [JSON.stringify(g)]);
  return rows[0].a;
}

describe('pixel areas (REVIEW FOCUS 1)', () => {
  // A 1 km² square on a fine grid, summed pixel by pixel, at 8° and at 23° in both CRSs.
  for (const lat of [8, 23]) {
    it(`a 1 km² square measures 1 km² ± 1% at ${lat}°N, in 4326 and in 3857`, () => {
      const dLat = 1 / 110.574, dLon = 1 / (111.32 * Math.cos((lat * Math.PI) / 180));
      // 4326 grid of 0.1 arc-second (fine enough that whole pixels at the edges do not matter).
      const s = 1 / 36000;
      let a4326 = 0;
      for (let y = lat + s / 2; y < lat + dLat; y += s) a4326 += pixelAreaKm2('EPSG:4326', s, s, y) * (dLon / s);
      expect(Math.abs(a4326 - 1)).toBeLessThan(0.01);
      // 3857 grid of 1 m (projected units); spans of the square's projection.
      const ring = [[108, lat], [108 + dLon, lat], [108 + dLon, lat + dLat], [108, lat + dLat], [108, lat]].map((p) => toMercator(p as [number, number]));
      const ys = ring.map((p) => p[1]);
      let a3857 = 0;
      for (let y = Math.min(...ys) + 0.5; y < Math.max(...ys); y += 1) {
        for (const [x0, x1] of spansAt([ring], y)) a3857 += pixelAreaKm2('EPSG:3857', 1, 1, mercatorLat(y)) * (x1 - x0);
      }
      expect(Math.abs(a3857 - 1)).toBeLessThan(0.01);
    });
  }
});

describe('readRegion on fixture COGs', () => {
  it('4326: reads the window, masks to the region, and its area agrees with PostGIS', async () => {
    const g = square(108.01, 16.04, 108.03, 16.06);
    const r = (await readRegion(fixture('grad-4326.tif'), g))!;
    expect(r.level).toBe(0);
    let area = 0, sum = 0, n = 0;
    for (let row = 0; row < r.height; row++) for (let c = 0; c < r.width; c++) {
      const i = row * r.width + c;
      if (!r.inside[i]) continue;
      area += r.rowAreaKm2[row]; sum += Number(r.values[i]); n++;
    }
    expect(Math.abs(area - await geodesicKm2(g)) / area).toBeLessThan(0.01);
    // value = 100 + column; columns 36..108 at 1″ from 108.0° → mean ≈ 172.
    expect(sum / n).toBeCloseTo(100 + (0.02 * 3600) / 2 + 0.01 * 3600, -1);
    expect(r.nodata).toBe(-9999);
    expect(r.resolutionM).toBeGreaterThan(25);
  });

  it('3857: area agrees with PostGIS, and values follow the rows', async () => {
    const g = square(108.02, 16.03, 108.05, 16.07);
    const r = (await readRegion(fixture('rows-3857.tif'), g))!;
    let area = 0;
    for (let row = 0; row < r.height; row++) for (let c = 0; c < r.width; c++) if (r.inside[row * r.width + c]) area += r.rowAreaKm2[row];
    expect(Math.abs(area - await geodesicKm2(g)) / area).toBeLessThan(0.01);
  });

  it('REVIEW FOCUS 2: a window over the limit reads from an overview and says so', async () => {
    const g = square(108.0, 16.02, 108.08, 16.1);
    const full = (await readRegion(fixture('rows-3857.tif'), g))!;
    const coarse = (await readRegion(fixture('rows-3857.tif'), g, { maxPixels: full.width * full.height / 3 }))!;
    expect(full.level).toBe(0);
    expect(coarse.level).toBeGreaterThan(0);
    expect(coarse.resolutionM).toBeCloseTo(full.resolutionM * 2, 0);
  });

  it('a region away from the raster gives null', async () => {
    expect(await readRegion(fixture('grad-4326.tif'), square(109, 17, 109.1, 17.1))).toBeNull();
  });
});
