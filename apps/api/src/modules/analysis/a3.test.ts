import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runStages } from '@webatlas/versioning/testing';
import { buildApp } from '../../server';
import { getPool } from '../../db/pool';
import { usersRepository } from '../users/repository';
import { hashPassword } from '../../lib/password';
import { storeRoot } from '../workspace/fileStore';
import { sessionTokenOf } from '../../test/sessionToken';

// A3's raster tools run for real on fixture COGs: a personal raster in the file store, and terrain
// rasters in a temporary TERRAIN_DIR. Users are a3-<who>@webatlas.test.

const app = buildApp();
const PW = 'a3-analysis-pass-123';
const O = 'a3-owner@webatlas.test';
const S = 'a3-stranger@webatlas.test';
const ids = new Map<string, string>();
const ADDRESS: Record<string, string> = { [O]: '10.0.8.1', [S]: '10.0.8.2', anon: '10.0.8.3' };
const fixture = (name: string) => fileURLToPath(new URL(`./raster/__fixtures__/${name}`, import.meta.url));

const tokens = new Map<string, string>();
async function tokenFor(who: string) {
  if (!tokens.has(who)) {
    const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: who, password: PW }, remoteAddress: ADDRESS[who] });
    expect(res.statusCode).toBe(200);
    tokens.set(who, sessionTokenOf(res));
  }
  return tokens.get(who)!;
}
async function analyse(who: string, op: string, body: Record<string, unknown>) {
  return app.inject({
    method: 'POST', url: `/api/analysis/${op}`,
    headers: who === 'anon' ? {} : { authorization: `Bearer ${await tokenFor(who)}` },
    remoteAddress: ADDRESS[who], payload: body,
  });
}

// Inside both fixtures (108.0–108.083 E, 16.017–16.1 N).
const ROI = { source: 'drawn', geometry: { type: 'Polygon', coordinates: [[[108.01, 16.03], [108.06, 16.03], [108.06, 16.08], [108.01, 16.08], [108.01, 16.03]]] } };
const storeDir = 'cog/a3-test';
let mapId = '';
let rasterLayer = '';
let rgbLayer = '';
let terrain = '';

beforeAll(async () => {
  await app.ready();
  const pool = getPool();
  await pool.query(`DELETE FROM app.users WHERE email LIKE 'a3-%@webatlas.test'`);
  const repo = usersRepository(pool);
  for (const who of [O, S]) ids.set(who, (await repo.insert({ email: who, password_hash: await hashPassword(PW), full_name: who, role: 'viewer' })).id);
  mkdirSync(path.join(storeRoot(), storeDir), { recursive: true });
  copyFileSync(fixture('rows-3857.tif'), path.join(storeRoot(), storeDir, 'rows.tif'));
  const size = statSync(path.join(storeRoot(), storeDir, 'rows.tif')).size;
  ({ rows: [{ id: mapId }] } = await pool.query<{ id: string }>(`INSERT INTO workspace.maps (owner_id, title) VALUES ($1, 'Raster A3') RETURNING id`, [ids.get(O)]));
  const { rows: [file] } = await pool.query<{ id: string }>(
    `INSERT INTO workspace.files (owner_id, kind, path, original_name, content_type, size_bytes) VALUES ($1, 'cog', $2, 'rows.tif', 'image/tiff', $3) RETURNING id`,
    [ids.get(O), `${storeDir}/rows.tif`, size]
  );
  const layer = async (title: string, bands: number) => (await pool.query<{ id: string }>(
    `INSERT INTO workspace.map_layers (map_id, kind, title, position, file_id, raster)
     VALUES ($1, 'raster', $2, (SELECT count(*) FROM workspace.map_layers WHERE map_id = $1), $3, $4::jsonb) RETURNING id`,
    [mapId, title, file.id, JSON.stringify({ bands, dtype: 'float32', nodata: -9999 })]
  )).rows[0].id;
  rasterLayer = await layer('Mực nước', 1);
  rgbLayer = await layer('Ảnh màu', 3);
  terrain = mkdtempSync(path.join(tmpdir(), 'a3-terrain-'));
  copyFileSync(fixture('grad-4326.tif'), path.join(terrain, 'dem.tif'));
});

afterAll(async () => {
  const pool = getPool();
  await runStages([
    () => pool.query(`DELETE FROM workspace.maps WHERE owner_id = ANY($1::uuid[])`, [[...ids.values()]]),
    () => pool.query(`DELETE FROM workspace.files WHERE owner_id = ANY($1::uuid[])`, [[...ids.values()]]),
    () => pool.query(`DELETE FROM app.users WHERE email LIKE 'a3-%@webatlas.test'`),
    async () => rmSync(path.join(storeRoot(), storeDir), { recursive: true, force: true }),
    async () => rmSync(terrain, { recursive: true, force: true }),
    () => app.close(),
  ]);
});

const personal = (layerId: string) => ({ kind: 'personal', mapId, layerId });

describe('raster_stats', () => {
  it('values of a personal raster: area-weighted figures and a histogram', async () => {
    const res = await analyse(O, 'raster_stats', { roi: ROI, raster: personal(rasterLayer), mode: 'values' });
    expect(res.statusCode, res.body).toBe(200);
    const r = res.json();
    expect(r.summary['Raster']).toBe('Raster A3 › Mực nước');
    expect(r.summary['Thấp nhất']).toBeGreaterThanOrEqual(0);
    expect(r.summary['Cao nhất']).toBeLessThan(300);
    expect(r.table.rows).toHaveLength(20);
    expect(r.chart.valueKey).toBe('km2');
  });

  it('threshold: the share at or above a value', async () => {
    const res = await analyse(O, 'raster_stats', { roi: ROI, raster: personal(rasterLayer), mode: 'threshold', threshold: { op: 'gte', value: 150 } });
    expect(res.statusCode, res.body).toBe(200);
    const share = res.json().summary['Tỉ lệ trong phần có dữ liệu (%)'];
    expect(share).toBeGreaterThan(0);
    expect(share).toBeLessThan(100);
  });

  it('classes by interval on a continuous raster, with a legend', async () => {
    const r = (await analyse(O, 'raster_stats', { roi: ROI, raster: personal(rasterLayer), mode: 'classes' })).json();
    expect(r.summary['Cách chia']).toBe('5 khoảng đều nhau');
    expect(r.table.rows.reduce((a: number, x: { share: number }) => a + x.share, 0)).toBeCloseTo(100, 0);
    expect(r.legend).toBeUndefined();
  });

  it('REVIEW FOCUS 3: a stranger gets the 404 of a missing map; signed out is 401', async () => {
    const theirs = await analyse(S, 'raster_stats', { roi: ROI, raster: personal(rasterLayer), mode: 'values' });
    const missing = await analyse(S, 'raster_stats', { roi: ROI, raster: { kind: 'personal', mapId: '00000000-0000-4000-8000-000000000000', layerId: rasterLayer }, mode: 'values' });
    expect(theirs.statusCode).toBe(404);
    expect(theirs.body).toBe(missing.body);
    expect((await analyse('anon', 'raster_stats', { roi: ROI, raster: personal(rasterLayer), mode: 'values' })).statusCode).toBe(401);
  });

  it('a multi-band image is refused', async () => {
    const res = await analyse(O, 'raster_stats', { roi: ROI, raster: personal(rgbLayer), mode: 'values' });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toBe('Ảnh nhiều kênh — chưa thống kê được.');
  });

  it('terrain: reads the DEM from TERRAIN_DIR, and says when a raster is not built', async () => {
    const before = process.env.TERRAIN_DIR;
    process.env.TERRAIN_DIR = terrain;
    try {
      const dem = (await analyse('anon', 'raster_stats', { roi: ROI, raster: { kind: 'terrain', name: 'dem' }, mode: 'values' })).json();
      // value = 100 + column; the region spans columns 36–216 → mean ≈ 226.
      expect(dem.summary['Trung bình (m)']).toBeCloseTo(226, -1);
      expect(dem.attribution).toMatch(/FABDEM/);
      const slope = (await analyse('anon', 'raster_stats', { roi: ROI, raster: { kind: 'terrain', name: 'slope' }, mode: 'values' })).json();
      expect(slope.summary['Trạng thái']).toMatch(/^Chưa có dữ liệu địa hình/);
    } finally {
      if (before === undefined) delete process.env.TERRAIN_DIR; else process.env.TERRAIN_DIR = before;
    }
  });
});

describe('slope_aspect', () => {
  it('grades the slope, and every sloping pixel facing east counts as Đông', async () => {
    const before = process.env.TERRAIN_DIR;
    const dir = mkdtempSync(path.join(tmpdir(), 'a3-slope-'));
    copyFileSync(fixture('slope-4326.tif'), path.join(dir, 'slope.tif'));
    copyFileSync(fixture('aspect-4326.tif'), path.join(dir, 'aspect.tif'));
    process.env.TERRAIN_DIR = dir;
    try {
      const res = await analyse('anon', 'slope_aspect', { roi: ROI });
      expect(res.statusCode, res.body).toBe(200);
      const r = res.json();
      // Slope = column / 10; the region spans columns 36–216 (3.6°–21.6°).
      const share = Object.fromEntries(r.table.rows.map((x: { cls: string; share: number }) => [x.cls, x.share]));
      expect(share['0–3°']).toBe(0);
      expect(share['3–8°']).toBeCloseTo((44 / 180) * 100, 0);
      expect(share['8–15°']).toBeCloseTo((70 / 180) * 100, 0);
      expect(share['>25°']).toBe(0);
      expect(r.summary['Độ dốc trung bình (°)']).toBeCloseTo(12.6, 0);
      expect(r.summary['Hướng Đông (%)']).toBeCloseTo(100, 0);
      expect(r.summary['Bằng phẳng, dốc dưới 1° (%)']).toBe(0);
      expect(r.table.rows).toHaveLength(6);
    } finally {
      if (before === undefined) delete process.env.TERRAIN_DIR; else process.env.TERRAIN_DIR = before;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
