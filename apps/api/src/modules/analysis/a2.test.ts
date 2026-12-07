import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { discardDraft } from '@webatlas/versioning';
import { runStages } from '@webatlas/versioning/testing';
import { buildApp } from '../../server';
import { getPool } from '../../db/pool';
import { usersRepository } from '../users/repository';
import { hashPassword } from '../../lib/password';
import { sessionTokenOf } from '../../test/sessionToken';

// A2's analysis tools run for real: personal layer sources and their access rules, and the
// clipped totals. Users are a2-<who>@webatlas.test, made and removed here (CI seeds none).

const app = buildApp();
const PW = 'a2-analysis-pass-123';
const email = (who: string) => `a2-${who}@webatlas.test`;
const O = email('owner');
const S = email('stranger');
const ids = new Map<string, string>();
const ADDRESS: Record<string, string> = { [O]: '10.0.7.1', [S]: '10.0.7.2', anon: '10.0.7.3' };

const tokens = new Map<string, string>();
async function tokenFor(who: string) {
  const cached = tokens.get(who);
  if (cached) return cached;
  const res = await app.inject({
    method: 'POST', url: '/api/auth/login', payload: { email: who, password: PW }, remoteAddress: ADDRESS[who],
  });
  expect(res.statusCode).toBe(200);
  tokens.set(who, sessionTokenOf(res));
  return tokens.get(who)!;
}

/** POST /api/analysis/:op as `who` ('anon' sends no token). */
async function analyse(who: string, op: string, body: Record<string, unknown>) {
  return app.inject({
    method: 'POST', url: `/api/analysis/${op}`,
    headers: who === 'anon' ? {} : { authorization: `Bearer ${await tokenFor(who)}` },
    remoteAddress: ADDRESS[who],
    payload: body,
  });
}

// The region: a 0.1° square near 108°E 16°N, away from real data being needed.
const SQUARE = { type: 'Polygon', coordinates: [[[108, 16], [108.1, 16], [108.1, 16.1], [108, 16.1], [108, 16]]] };
const ROI = { source: 'drawn', geometry: SQUARE };

async function newMap(owner: string, title = 'Bản đồ A2'): Promise<string> {
  const { rows } = await getPool().query<{ id: string }>(
    `INSERT INTO workspace.maps (owner_id, title) VALUES ($1, $2) RETURNING id`, [ids.get(owner), title]
  );
  return rows[0].id;
}

/** A free layer with features given as WKT, by SQL. */
async function freeLayer(mapId: string, title: string, fields: { name: string; type: string }[], features: { wkt: string; properties: Record<string, unknown> }[]) {
  const pool = getPool();
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO workspace.map_layers (map_id, kind, title, position, geometry_type, fields)
     VALUES ($1, 'free', $2, (SELECT count(*) FROM workspace.map_layers WHERE map_id = $1), 'point', $3::jsonb)
     RETURNING id`,
    [mapId, title, JSON.stringify(fields)]
  );
  for (const f of features) {
    await pool.query(
      `INSERT INTO workspace.features (layer_id, geom, properties) VALUES ($1, ST_SetSRID(ST_GeomFromText($2), 4326), $3::jsonb)`,
      [rows[0].id, f.wkt, JSON.stringify(f.properties)]
    );
  }
  return rows[0].id;
}

async function cleanupUsers() {
  await getPool().query(`DELETE FROM app.users WHERE email LIKE 'a2-%@webatlas.test'`);
}

let mapId: string;
let pointsLayer: string;
let shapesLayer: string;

beforeAll(async () => {
  await app.ready();
  await cleanupUsers();
  const repo = usersRepository(getPool());
  for (const who of [O, S]) {
    const row = await repo.insert({ email: who, password_hash: await hashPassword(PW), full_name: who, role: 'viewer' });
    ids.set(who, row.id);
  }
  mapId = await newMap(O);
  pointsLayer = await freeLayer(mapId, 'Điểm khảo sát', [{ name: 'ten', type: 'text' }, { name: 'muc_nuoc', type: 'number' }], [
    { wkt: 'POINT(108.02 16.02)', properties: { ten: 'Trong 1', muc_nuoc: 2.5 } },
    { wkt: 'POINT(108.05 16.05)', properties: { ten: 'Trong 2', muc_nuoc: 4 } },
    { wkt: 'POINT(108.3 16.3)', properties: { ten: 'Ngoài', muc_nuoc: 9 } },
  ]);
  // A line half inside the square and a polygon a quarter inside it.
  shapesLayer = await freeLayer(mapId, 'Hình', [{ name: 'ten', type: 'text' }], [
    { wkt: 'LINESTRING(108.05 16.05, 108.15 16.05)', properties: { ten: 'Kênh' } },
    { wkt: 'POLYGON((108.05 16.05, 108.15 16.05, 108.15 16.15, 108.05 16.15, 108.05 16.05))', properties: { ten: 'Ô' } },
  ]);
});

afterAll(async () => {
  const pool = getPool();
  const userIds = [...ids.values()];
  let drafts: string[] = [];
  await runStages([
    async () => {
      const { rows } = await pool.query<{ id: string }>(
        `SELECT id FROM app.dataset_versions WHERE ingested_by = ANY($1::uuid[]) AND draft_status IS NOT NULL`, [userIds]
      );
      drafts = rows.map((r) => r.id);
    },
    () => pool.query(`DELETE FROM workspace.maps WHERE owner_id = ANY($1::uuid[])`, [userIds]),
    async () => {
      for (const id of drafts) {
        const c = await pool.connect();
        try { await c.query('BEGIN'); await discardDraft(c, id); await c.query('COMMIT'); }
        finally { await c.query('ROLLBACK').catch(() => {}); c.release(); }
      }
    },
    () => pool.query(`DELETE FROM app.audit_log WHERE user_id = ANY($1::uuid[])`, [userIds]),
    cleanupUsers,
    () => app.close(),
  ]);
});

const personal = (layerId: string) => ({ kind: 'personal', mapId, layerId });

describe('personal layers as analysis inputs (G2)', () => {
  it('Chọn trong vùng counts and lists a free layer inside the region', async () => {
    const res = await analyse(O, 'select_within', { roi: ROI, layers: [personal(pointsLayer)] });
    expect(res.statusCode, res.body).toBe(200);
    const r = res.json();
    expect(r.summary['Bản đồ A2 › Điểm khảo sát']).toBe(2);
    expect(r.rows.map((x: { name: string }) => x.name).sort()).toEqual(['Trong 1', 'Trong 2']);
    expect(r.rows[0]).toMatchObject({ mapId, layerId: pointsLayer });
    expect(r.rows[0].layerKey).toBeUndefined();
  });

  it('Gần nhất ranks a free layer by distance from the region', async () => {
    const res = await analyse(O, 'nearest', { roi: { source: 'drawn', geometry: { type: 'Point', coordinates: [108.02, 16.02] } }, layer: personal(pointsLayer), k: 2 });
    expect(res.statusCode, res.body).toBe(200);
    const r = res.json();
    expect(r.rows.map((x: { name: string }) => x.name)).toEqual(['Trong 1', 'Trong 2']);
    expect(r.rows[0].distanceKm).toBe(0);
  });

  it('an edit copy reads as its resolved state, the same as the official layer while unchanged', async () => {
    const res = await app.inject({
      method: 'POST', url: `/api/workspace/maps/${mapId}/layers`,
      headers: { authorization: `Bearer ${await tokenFor(O)}` }, remoteAddress: ADDRESS[O],
      payload: { kind: 'edit_copy', layerKey: 'dams', expectedRevision: (await getPool().query(`SELECT revision FROM workspace.maps WHERE id = $1`, [mapId])).rows[0].revision },
    });
    expect(res.statusCode, res.body).toBe(201);
    const copyId = res.json().layer.id as string;
    // Around a real dam, so both sides find something.
    const { rows: [dam] } = await getPool().query<{ lon: number; lat: number }>(
      `SELECT ST_X(geom) AS lon, ST_Y(geom) AS lat FROM water.dams_active WHERE geom IS NOT NULL ORDER BY id LIMIT 1`
    );
    const box = { source: 'drawn', geometry: { type: 'Point', coordinates: [dam.lon, dam.lat] }, radiusKm: 20 };
    const official = (await analyse(O, 'select_within', { roi: box, layers: [{ kind: 'official', layerKey: 'dams' }] })).json();
    const copy = await analyse(O, 'select_within', { roi: box, layers: [personal(copyId)] });
    expect(copy.statusCode, copy.body).toBe(200);
    expect(copy.json().summary['Tổng số']).toBe(official.summary['Tổng số']);
  });

  it('REVIEW FOCUS 1: a stranger, through either op, gets the 404 a missing map gets', async () => {
    const missing = { kind: 'personal', mapId: randomUUID(), layerId: pointsLayer };
    for (const [op, make] of [['select_within', (l: unknown) => ({ roi: ROI, layers: [l] })], ['nearest', (l: unknown) => ({ roi: ROI, layer: l })]] as const) {
      const theirs = await analyse(S, op, make(personal(pointsLayer)));
      const none = await analyse(S, op, make(missing));
      expect(theirs.statusCode).toBe(404);
      expect(theirs.body).toBe(none.body);
    }
  });

  it('signed out, a personal layer asks for sign-in; official layers still work', async () => {
    const res = await analyse('anon', 'select_within', { roi: ROI, layers: [personal(pointsLayer)] });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.message).toBe('Đăng nhập để phân tích lớp cá nhân.');
    const official = await analyse('anon', 'select_within', { roi: ROI, layerKeys: ['dams'] });
    expect(official.statusCode).toBe(200);
  });

  it('a layer that is not vector is refused', async () => {
    const { rows } = await getPool().query<{ id: string }>(
      `INSERT INTO workspace.map_layers (map_id, kind, title, position)
       VALUES ($1, 'annotation', 'Ghi chú', (SELECT count(*) FROM workspace.map_layers WHERE map_id = $1)) RETURNING id`,
      [mapId]
    );
    const res = await analyse(O, 'select_within', { roi: ROI, layers: [personal(rows[0].id)] });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toBe('Lớp này không phải lớp vector.');
  });
});

describe('E1: clipped length and area in Chọn trong vùng', () => {
  it('reports the length and area inside the region, within 0.5% of PostGIS on the clip', async () => {
    const res = await analyse(O, 'select_within', { roi: ROI, layers: [personal(shapesLayer)] });
    expect(res.statusCode, res.body).toBe(200);
    const s = res.json().summary;
    const { rows: [want] } = await getPool().query<{ km: number; km2: number; region: number }>(
      `WITH reg AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON($1), 4326) g)
       SELECT ST_Length(ST_Intersection(ST_SetSRID('LINESTRING(108.05 16.05, 108.15 16.05)'::geometry, 4326), g)::geography) / 1000 AS km,
              ST_Area(ST_Intersection(ST_SetSRID('POLYGON((108.05 16.05, 108.15 16.05, 108.15 16.15, 108.05 16.15, 108.05 16.05))'::geometry, 4326), g)::geography) / 1e6 AS km2,
              ST_Area(g::geography) / 1e6 AS region
         FROM reg`,
      [JSON.stringify(SQUARE)]
    );
    const km = s['Bản đồ A2 › Hình: chiều dài trong vùng (km)'];
    const km2 = s['Bản đồ A2 › Hình: diện tích trong vùng (km²)'];
    expect(Math.abs(km - want.km) / want.km).toBeLessThan(0.005);
    expect(Math.abs(km2 - want.km2) / want.km2).toBeLessThan(0.005);
    expect(s['Bản đồ A2 › Hình: tỉ lệ diện tích vùng (%)']).toBeCloseTo((want.km2 / want.region) * 100, 0);
  });
});

describe('E2: admin_summary', () => {
  // A square around a point on a province border, so the region crosses two provinces, with a
  // free layer of points, lines and polygons inside it.
  let border: { roi: Record<string, unknown>; pts: string; lines: string; polys: string };
  beforeAll(async () => {
    const { rows: [p] } = await getPool().query<{ x: number; y: number }>(
      // The border point nearest a dam: inside the working region, where analysis is allowed.
      `WITH d AS (SELECT geom FROM water.dams_active WHERE geom IS NOT NULL ORDER BY id LIMIT 1)
       SELECT ST_X(pt) AS x, ST_Y(pt) AS y FROM (
         SELECT ST_ClosestPoint(b.geom, d.geom) AS pt FROM admin.province_borders b, d
          ORDER BY b.geom <-> d.geom LIMIT 1) s`
    );
    const d = 0.05;
    const sq = (x0: number, y0: number, x1: number, y1: number) => `POLYGON((${x0} ${y0}, ${x1} ${y0}, ${x1} ${y1}, ${x0} ${y1}, ${x0} ${y0}))`;
    const roi = { source: 'drawn', geometry: { type: 'Polygon', coordinates: [[[p.x - d, p.y - d], [p.x + d, p.y - d], [p.x + d, p.y + d], [p.x - d, p.y + d], [p.x - d, p.y - d]]] } };
    const m = await newMap(O, 'Ranh giới');
    const pts = await freeLayer(m, 'Điểm', [{ name: 'ten', type: 'text' }, { name: 'cong_suat', type: 'number' }],
      Array.from({ length: 9 }, (_, i) => ({ wkt: `POINT(${p.x - 0.04 + (i % 3) * 0.04} ${p.y - 0.04 + Math.floor(i / 3) * 0.04})`, properties: { ten: `P${i}`, cong_suat: i + 1 } })));
    const lines = await freeLayer(m, 'Đường', [{ name: 'ten', type: 'text' }], [
      { wkt: `LINESTRING(${p.x - 0.08} ${p.y}, ${p.x + 0.08} ${p.y})`, properties: { ten: 'Ngang' } },
      { wkt: `LINESTRING(${p.x} ${p.y - 0.08}, ${p.x} ${p.y + 0.08})`, properties: { ten: 'Dọc' } },
    ]);
    const polys = await freeLayer(m, 'Vùng', [{ name: 'ten', type: 'text' }], [
      { wkt: sq(p.x - 0.03, p.y - 0.03, p.x + 0.03, p.y + 0.03), properties: { ten: 'Giữa' } },
    ]);
    border = { roi, pts, lines, polys };
    (border as Record<string, unknown>).mapId = m;
  });
  const ref = (layerId: string) => ({ kind: 'personal', mapId: (border as unknown as { mapId: string }).mapId, layerId });
  const run = async (body: Record<string, unknown>) => {
    const res = await analyse(O, 'admin_summary', { roi: border.roi, level: 'province', ...body });
    expect(res.statusCode, res.body).toBe(200);
    return res.json();
  };
  const sumOf = (r: { table: { rows: { value: number }[] } }) => r.table.rows.reduce((a, x) => a + x.value, 0);

  it('splits the region by province, and point counts add up to Chọn trong vùng (REVIEW FOCUS 2)', async () => {
    const r = await run({ layer: ref(border.pts), measure: 'count' });
    expect(r.table.rows.length).toBeGreaterThanOrEqual(2);
    expect(sumOf(r)).toBe(9);
    expect(r.legend.classes[0]).toEqual({ tone: 0, min: 0, max: 0 });
    expect(r.geometries.filter((g: { tone?: number }) => g.tone !== undefined)).toHaveLength(r.table.rows.length);
  });

  it('lengths and areas per unit add up to the clipped totals (REVIEW FOCUS 2)', async () => {
    const within = (await analyse(O, 'select_within', { roi: border.roi, layers: [ref(border.lines), ref(border.polys)] })).json().summary;
    const km = within['Ranh giới › Đường: chiều dài trong vùng (km)'];
    const km2 = within['Ranh giới › Vùng: diện tích trong vùng (km²)'];
    const len = await run({ layer: ref(border.lines), measure: 'length' });
    const area = await run({ layer: ref(border.polys), measure: 'area' });
    expect(Math.abs(sumOf(len) - km) / km).toBeLessThan(0.005);
    expect(Math.abs(sumOf(area) - km2) / km2).toBeLessThan(0.005);
  });

  it('sums a numeric field, and refuses a field that is not one', async () => {
    const r = await run({ layer: ref(border.pts), measure: 'sum', field: 'cong_suat' });
    expect(sumOf(r)).toBe(45);
    const bad = await analyse(O, 'admin_summary', { roi: border.roi, level: 'province', layer: ref(border.pts), measure: 'sum', field: 'ten' });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.message).toBe('Trường "ten" không phải trường số của lớp này.');
  });

  it('length needs lines', async () => {
    const res = await analyse(O, 'admin_summary', { roi: border.roi, level: 'province', layer: ref(border.pts), measure: 'length' });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toBe('Đo chiều dài cần một lớp đường.');
  });

  it('sums dam capacity per ward on the official layer', async () => {
    const { rows: [dam] } = await getPool().query<{ lon: number; lat: number }>(
      `SELECT ST_X(geom) AS lon, ST_Y(geom) AS lat FROM water.dams_active WHERE wattage_mw IS NOT NULL ORDER BY id LIMIT 1`
    );
    const roi = { source: 'drawn', geometry: { type: 'Point', coordinates: [dam.lon, dam.lat] }, radiusKm: 10 };
    const res = await analyse(O, 'admin_summary', { roi, level: 'ward', layer: { kind: 'official', layerKey: 'dams' }, measure: 'sum', field: 'wattage_mw' });
    expect(res.statusCode, res.body).toBe(200);
    expect(sumOf(res.json())).toBeGreaterThan(0);
  });
});

describe('F3: rings', () => {
  it('counts points per band, and the bands do not overlap', async () => {
    // From a point at the square's first feature: the others are about 4.6 km and ~37 km away.
    const roi = { source: 'drawn', geometry: { type: 'Point', coordinates: [108.02, 16.02] } };
    const res = await analyse(O, 'rings', { roi, distancesKm: [1, 5, 50], layers: [personal(pointsLayer)] });
    expect(res.statusCode, res.body).toBe(200);
    const r = res.json();
    expect(r.table.rows.map((x: Record<string, unknown>) => [x.ring, x.n0])).toEqual([['0–1 km', 1], ['1–5 km', 1], ['5–50 km', 1]]);
    expect(r.geometries.filter((g: { tone?: number }) => g.tone !== undefined)).toHaveLength(3);
    const { rows: [o] } = await getPool().query<{ overlap: number }>(
      `WITH reg AS (SELECT ST_SetSRID(ST_MakePoint(108.02, 16.02), 4326) g),
            a AS (SELECT ST_Buffer(g::geography, 1000)::geometry b1, ST_Buffer(g::geography, 5000)::geometry b5 FROM reg)
       SELECT ST_Area(ST_Intersection(b1, ST_Difference(b5, b1))::geography) AS overlap FROM a`
    );
    expect(o.overlap).toBeLessThan(1);
  });

  it('refuses distances out of order or out of range', async () => {
    for (const distancesKm of [[5, 1], [1], [1, 60], [1, 2, 3, 4, 5, 6]]) {
      const res = await analyse(O, 'rings', { roi: ROI, distancesKm, layers: [personal(pointsLayer)] });
      expect(res.statusCode, JSON.stringify(distancesKm)).toBe(400);
    }
  });
});

describe('E3: density', () => {
  it('hexagon cells times their areas add back up to the region total (REVIEW FOCUS 2)', async () => {
    const res = await analyse(O, 'density', { roi: ROI, layer: personal(pointsLayer), cells: 'hex', sizeKm: 2, measure: 'count' });
    expect(res.statusCode, res.body).toBe(200);
    const r = res.json();
    expect(r.summary['Ô có đối tượng']).toBe(2);
    const toned = r.geometries.filter((g: { tone?: number }) => g.tone !== undefined);
    expect(toned.length).toBe(r.summary['Số ô']);
    // Two points in the region: Σ density × cell area = 2.
    const total = r.table.rows.reduce((a: number, x: { km2: number; value: number }) => a + x.km2 * x.value, 0);
    expect(total).toBeCloseTo(2, 1);
  });

  it('polygon area as a share of each square cell adds up to the clipped area', async () => {
    const res = await analyse(O, 'density', { roi: ROI, layer: personal(shapesLayer), cells: 'square', sizeKm: 5, measure: 'area' });
    expect(res.statusCode, res.body).toBe(200);
    const r = res.json();
    const within = (await analyse(O, 'select_within', { roi: ROI, layers: [personal(shapesLayer)] })).json().summary;
    const km2 = within['Bản đồ A2 › Hình: diện tích trong vùng (km²)'];
    const total = r.table.rows.reduce((a: number, x: { km2: number; value: number }) => a + (x.km2 * x.value) / 100, 0);
    expect(Math.abs(total - km2) / km2).toBeLessThan(0.01);
  });

  it('REVIEW FOCUS 3: a grid too fine for the region is refused at once, before any grid is built', async () => {
    const big = { source: 'drawn', geometry: { type: 'Polygon', coordinates: [[[107.6, 15.6], [108.2, 15.6], [108.2, 16.2], [107.6, 16.2], [107.6, 15.6]]] } };
    const t0 = Date.now();
    const res = await analyse(O, 'density', { roi: big, layer: personal(pointsLayer), cells: 'hex', sizeKm: 1, measure: 'count' });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toMatch(/^Ô quá nhỏ cho vùng này: khoảng [\d.]+ ô \(tối đa 2\.000\)\. Hãy chọn ô lớn hơn\.$/);
    expect(Date.now() - t0).toBeLessThan(1500);
  });

  it('ward cells agree with admin_summary', async () => {
    const roi = { source: 'drawn', geometry: SQUARE };
    const d = (await analyse(O, 'density', { roi, layer: personal(pointsLayer), cells: 'ward', measure: 'count' })).json();
    const a = (await analyse(O, 'admin_summary', { roi, layer: personal(pointsLayer), level: 'ward', measure: 'count' })).json();
    const counted = (rows: { km2?: number; value: number }[], dens: boolean) => rows.reduce((s, x) => s + (dens ? x.km2! * x.value : x.value), 0);
    expect(Math.round(counted(d.table.rows, true))).toBe(counted(a.table.rows, false));
  });
});

describe('E4: enrich', () => {
  it('gives a dam its province, ward, elevation, nearest river and flood zone', async () => {
    // A small region around a real dam that has a ward.
    const { rows: [dam] } = await getPool().query<{ lon: number; lat: number; name: string }>(
      `SELECT ST_X(d.geom) AS lon, ST_Y(d.geom) AS lat, d.name FROM water.dams_active d
        WHERE d.geom IS NOT NULL AND EXISTS (SELECT 1 FROM admin.wards w WHERE ST_Intersects(w.geom, d.geom))
        ORDER BY d.id LIMIT 1`
    );
    const roi = { source: 'drawn', geometry: { type: 'Point', coordinates: [dam.lon, dam.lat] }, radiusKm: 0.5 };
    const res = await analyse(O, 'enrich', {
      roi, layer: { kind: 'official', layerKey: 'dams' }, columns: ['flood_zone', 'province', 'ward', 'elevation', 'nearest_river'],
    });
    expect(res.statusCode, res.body).toBe(200);
    const r = res.json();
    expect(r.table.columns.map((c: { key: string }) => c.key)).toEqual(
      expect.arrayContaining(['name', 'province', 'ward', 'river', 'river_km', 'flood'])
    );
    // Columns come in a fixed order, whatever order they were asked in.
    expect(r.table.columns.map((c: { key: string }) => c.key).indexOf('province')).toBeLessThan(
      r.table.columns.map((c: { key: string }) => c.key).indexOf('flood')
    );
    const row = r.table.rows.find((x: { name: string }) => x.name === dam.name);
    expect(row.province).not.toBe('—');
    expect(row.ward).not.toBe('—');
    expect(typeof row.river_km).toBe('number');
  });

  it('a free layer works too, and a point outside every flood zone says so', async () => {
    const res = await analyse(O, 'enrich', { roi: ROI, layer: personal(pointsLayer), columns: ['flood_zone'] });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().summary['Ngoài vùng ngập lụt']).toBe(res.json().summary['Số đối tượng']);
  });

  it('REVIEW FOCUS 3: too many features is refused before the lookups run', async () => {
    const m = await newMap(O, 'Nhiều điểm');
    const layer = await freeLayer(m, 'Lưới', [{ name: 'ten', type: 'text' }], []);
    await getPool().query(
      `INSERT INTO workspace.features (layer_id, geom, properties)
       SELECT $1, ST_SetSRID(ST_MakePoint(108 + (i % 50) * 0.002, 16 + (i / 50) * 0.002), 4326), '{}'::jsonb
         FROM generate_series(0, 2100) i`,
      [layer]
    );
    const res = await analyse(O, 'enrich', { roi: ROI, layer: { kind: 'personal', mapId: m, layerId: layer }, columns: ['province'] });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toBe('Có 2.101 đối tượng trong vùng (tối đa 2.000). Hãy thu nhỏ vùng.');
  });
});

describe('E5: version_changes and the version list', () => {
  // An inactive, non-draft edit version of dams on top of the active one, written by SQL: dam A
  // renamed and moved 100 m, a new feature beside it, and dam B (far away) renamed. Never
  // activated, so the _active views and the map do not see it.
  let version: string;
  let active: string;
  let a: { id: string; name: string; lon: number; lat: number };
  beforeAll(async () => {
    const pool = getPool();
    ({ rows: [{ id: active }] } = await pool.query<{ id: string }>(`SELECT id FROM app.dataset_versions WHERE layer_key = 'dams' AND is_active`));
    ({ rows: [{ id: version }] } = await pool.query<{ id: string }>(
      `INSERT INTO app.dataset_versions (layer_key, kind, parent_version_id, source, label, is_active)
       VALUES ('dams', 'edit', $1, 'a2-test', 'A2 kiểm thử', false) RETURNING id`, [active]
    ));
    const { rows: dams } = await pool.query<{ id: string; name: string; lon: number; lat: number }>(
      `SELECT id, name, ST_X(geom) AS lon, ST_Y(geom) AS lat FROM water.dams_active WHERE geom IS NOT NULL ORDER BY id LIMIT 1`
    );
    a = dams[0];
    const { rows: [b] } = await pool.query<{ id: string }>(
      `SELECT id FROM water.dams_active WHERE geom IS NOT NULL
        ORDER BY geom <-> ST_SetSRID(ST_MakePoint($1, $2), 4326) DESC LIMIT 1`, [a.lon, a.lat]
    );
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await c.query(`CREATE TEMP TABLE a2_rows ON COMMIT DROP AS SELECT * FROM water.dams WHERE id = ANY($1::uuid[])`, [[a.id, b.id]]);
      await c.query(
        `UPDATE a2_rows SET id = gen_random_uuid(), dataset_version_id = $1, is_current = false,
                name = CASE WHEN id = $2 THEN 'A2 đổi tên' ELSE 'A2 xa' END,
                geom = CASE WHEN id = $2 THEN ST_Translate(geom, 0.001, 0) ELSE geom END`,
        [version, a.id]
      );
      await c.query(`INSERT INTO water.dams SELECT * FROM a2_rows`);
      await c.query('COMMIT');
    } finally {
      await c.query('ROLLBACK').catch(() => {});
      c.release();
    }
    const cols = (await pool.query<{ c: string }>(
      `SELECT column_name AS c FROM information_schema.columns WHERE table_schema = 'water' AND table_name = 'dams'
        AND column_name NOT IN ('id', 'external_id', 'dataset_version_id', 'is_current', 'name', 'geom')`
    )).rows.map((r) => r.c);
    await pool.query(
      `INSERT INTO water.dams (id, external_id, dataset_version_id, is_current, name, geom, ${cols.join(', ')})
       SELECT gen_random_uuid(), 902001, $1, false, 'A2 mới', ST_Translate(geom, 0.01, 0.01), ${cols.join(', ')}
         FROM water.dams WHERE id = $2`,
      [version, a.id]
    );
  });
  afterAll(async () => {
    await runStages([
      () => getPool().query(`DELETE FROM water.dams WHERE dataset_version_id = $1`, [version]),
      () => getPool().query(`DELETE FROM app.dataset_versions WHERE id = $1`, [version]),
    ]);
  });

  it('lists the added and changed features inside the region, and nothing outside it', async () => {
    const roi = { source: 'drawn', geometry: { type: 'Point', coordinates: [a.lon, a.lat] }, radiusKm: 5 };
    const res = await analyse('anon', 'version_changes', { roi, layerKey: 'dams', fromVersionId: active, toVersionId: version });
    expect(res.statusCode, res.body).toBe(200);
    const r = res.json();
    const byName = Object.fromEntries(r.table.rows.map((x: { name: string }) => [x.name, x]));
    expect(byName['A2 đổi tên']).toMatchObject({ kind: 'Sửa' });
    expect(byName['A2 đổi tên'].what).toContain('name');
    expect(byName['A2 đổi tên'].what).toContain('Đổi vị trí');
    expect(byName['A2 mới']).toMatchObject({ kind: 'Thêm' });
    expect(byName['A2 xa']).toBeUndefined();
    expect(r.summary).toMatchObject({ 'Thêm': 1, 'Sửa': 1, 'Xoá': 0, 'Đến phiên bản': 'A2 kiểm thử' });
  });

  it('a version of another layer is refused', async () => {
    const { rows: [lake] } = await getPool().query<{ id: string }>(`SELECT id FROM app.dataset_versions WHERE layer_key = 'lakes' AND draft_status IS NULL LIMIT 1`);
    const res = await analyse('anon', 'version_changes', { roi: ROI, layerKey: 'dams', fromVersionId: lake.id, toVersionId: version });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toBe('Phiên bản không thuộc lớp này.');
  });

  it('the version list is public and leaves drafts out', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/layers/dams/versions', remoteAddress: ADDRESS.anon });
    expect(res.statusCode).toBe(200);
    const listed = res.json().versions.map((v: { id: string }) => v.id);
    expect(listed).toContain(version);
    const { rows: drafts } = await getPool().query<{ id: string }>(`SELECT id FROM app.dataset_versions WHERE layer_key = 'dams' AND draft_status IS NOT NULL`);
    for (const d of drafts) expect(listed).not.toContain(d.id);
    expect((await app.inject({ method: 'GET', url: '/api/layers/nope/versions', remoteAddress: ADDRESS.anon })).statusCode).toBe(400);
  });
});

describe('F2 and F4: nearest facility and distance', () => {
  it('finds the nearest shelters with distance and bearing', async () => {
    const { rows: [s] } = await getPool().query<{ lon: number; lat: number }>(`SELECT ST_X(geom) AS lon, ST_Y(geom) AS lat FROM scenario.shelter ORDER BY id LIMIT 1`);
    const roi = { source: 'drawn', geometry: { type: 'Point', coordinates: [s.lon + 0.01, s.lat] } };
    const res = await analyse('anon', 'nearest_facility', { roi, target: { kind: 'shelters' }, k: 3 });
    expect(res.statusCode, res.body).toBe(200);
    const r = res.json();
    expect(r.table.rows).toHaveLength(3);
    const { rows: [want] } = await getPool().query<{ name: string; km: number; deg: number }>(
      `WITH o AS (SELECT ST_SetSRID(ST_MakePoint($1, $2), 4326) AS p)
       SELECT s.name, ST_Distance(s.geom::geography, o.p::geography) / 1000 AS km, degrees(ST_Azimuth(o.p, s.geom)) AS deg
         FROM scenario.shelter s, o ORDER BY ST_Distance(s.geom::geography, o.p::geography) LIMIT 1`,
      [s.lon + 0.01, s.lat]
    );
    expect(r.table.rows[0].name).toBe(want.name);
    expect(r.table.rows[0].km).toBeCloseTo(want.km, 1);
    const names = ['Bắc', 'Đông Bắc', 'Đông', 'Đông Nam', 'Nam', 'Tây Nam', 'Tây', 'Tây Bắc'];
    expect(r.table.rows[0].bearing).toBe(names[Math.round(want.deg / 45) % 8]);
    expect(r.geometries.filter((g: { role: string }) => g.role === 'result')).toHaveLength(3);
  });

  it('point to point matches the geodesic distance; inside a polygon is 0', async () => {
    const roi = { source: 'drawn', geometry: { type: 'Point', coordinates: [108, 16] } };
    const res = await analyse('anon', 'distance', { roi, to: { point: [108.1, 16] } });
    expect(res.statusCode, res.body).toBe(200);
    const { rows: [want] } = await getPool().query<{ km: number }>(
      `SELECT ST_Distance(ST_SetSRID(ST_MakePoint(108, 16), 4326)::geography, ST_SetSRID(ST_MakePoint(108.1, 16), 4326)::geography) / 1000 AS km`
    );
    expect(res.json().summary['Khoảng cách (km)']).toBeCloseTo(want.km, 2);
    const inside = await analyse('anon', 'distance', { roi: ROI, to: { point: [108.05, 16.05] } });
    expect(inside.json().summary['Khoảng cách (km)']).toBe(0);
  });

  it('to an official feature, and to a personal one only for those who may read it', async () => {
    const { rows: [dam] } = await getPool().query<{ id: string }>(`SELECT id FROM water.dams_active WHERE geom IS NOT NULL ORDER BY id LIMIT 1`);
    const ok = await analyse('anon', 'distance', { roi: ROI, to: { feature: { layerKey: 'dams', featureId: dam.id } } });
    expect(ok.statusCode, ok.body).toBe(200);
    const { rows: [f] } = await getPool().query<{ id: string }>(`SELECT id::text AS id FROM workspace.features WHERE layer_id = $1 LIMIT 1`, [pointsLayer]);
    const to = { personalFeature: { mapId, layerId: pointsLayer, featureId: f.id } };
    expect((await analyse(O, 'distance', { roi: ROI, to })).statusCode).toBe(200);
    expect((await analyse(S, 'distance', { roi: ROI, to })).statusCode).toBe(404);
  });
});

describe('saving a result to Bản của tôi (A-7)', () => {
  const save = async (who: string, body: Record<string, unknown>) => app.inject({
    method: 'POST', url: '/api/workspace/maps/from-features',
    headers: { authorization: `Bearer ${await tokenFor(who)}` }, remoteAddress: ADDRESS[who], payload: body,
  });
  const revisionOf = async (id: string) => (await getPool().query<{ revision: number }>(`SELECT revision FROM workspace.maps WHERE id = $1`, [id])).rows[0].revision;
  const features = [
    { type: 'Feature', geometry: { type: 'Point', coordinates: [108.01, 16.01] }, properties: { label: 'A', value: 3 } },
    { type: 'Feature', geometry: { type: 'LineString', coordinates: [[108, 16], [108.1, 16]] }, properties: { label: '1 km' } },
    { type: 'Feature', geometry: { type: 'Polygon', coordinates: [[[108, 16], [108.1, 16], [108.1, 16.1], [108, 16]]] }, properties: { label: '0–1 km', tone: 4 } },
  ];

  it('mixed kinds make a new map with three layers, with fields from the properties', async () => {
    const res = await save(O, { title: 'Vùng đệm — Hình vẽ', features });
    expect(res.statusCode, res.body).toBe(201);
    const { mapId: newMap, layerIds } = res.json();
    expect(layerIds).toHaveLength(3);
    const { rows } = await getPool().query<{ title: string; geometry_type: string; fields: { name: string; type: string }[]; n: number }>(
      `SELECT l.title, l.geometry_type, l.fields, (SELECT count(*)::int FROM workspace.features f WHERE f.layer_id = l.id) AS n
         FROM workspace.map_layers l WHERE l.map_id = $1 ORDER BY l.position`, [newMap]
    );
    expect(rows.map((r) => [r.title, r.geometry_type, r.n])).toEqual([
      ['Vùng đệm — Hình vẽ · Điểm', 'point', 1], ['Vùng đệm — Hình vẽ · Đường', 'line', 1], ['Vùng đệm — Hình vẽ · Vùng', 'polygon', 1],
    ]);
    expect(rows[0].fields).toEqual([{ name: 'label', type: 'text' }, { name: 'value', type: 'number' }]);
  });

  it("into an existing map: someone else's is 404, a stale revision 409", async () => {
    const theirs = await save(S, { title: 'x', mapId, expectedRevision: await revisionOf(mapId), features });
    expect(theirs.statusCode).toBe(404);
    const stale = await save(O, { title: 'x', mapId, expectedRevision: (await revisionOf(mapId)) - 1, features });
    expect(stale.statusCode).toBe(409);
    const ok = await save(O, { title: 'Lưu thêm', mapId, expectedRevision: await revisionOf(mapId), features: features.slice(0, 1) });
    expect(ok.statusCode, ok.body).toBe(201);
    expect(ok.json().mapId).toBe(mapId);
  });

  it('more than 2,000 features, or an invalid geometry, writes nothing', async () => {
    const before = (await getPool().query<{ n: number }>(`SELECT count(*)::int AS n FROM workspace.maps WHERE owner_id = $1`, [ids.get(O)])).rows[0].n;
    const many = Array.from({ length: 2001 }, () => features[0]);
    expect((await save(O, { title: 'Nhiều', features: many })).statusCode).toBe(400);
    const bowtie = { type: 'Feature', geometry: { type: 'Polygon', coordinates: [[[108, 16], [108.1, 16.1], [108.1, 16], [108, 16.1], [108, 16]]] }, properties: {} };
    const res = await save(O, { title: 'Sai', features: [features[0], bowtie] });
    // 422, as for a drawn feature with a bad shape (GeometryError).
    expect(res.statusCode).toBe(422);
    expect(res.json().error.message).toBe('Đối tượng thứ 2 có hình không hợp lệ.');
    const after = (await getPool().query<{ n: number }>(`SELECT count(*)::int AS n FROM workspace.maps WHERE owner_id = $1`, [ids.get(O)])).rows[0].n;
    expect(after).toBe(before);
  });
});
