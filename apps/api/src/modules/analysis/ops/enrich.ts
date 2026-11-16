import { capResultItems, type AnalysisResult, type AnalysisTableColumn, type GeoJsonGeometry, type ResultGeometry, type Roi } from '@webatlas/shared';
import { ValidationError } from '../../../errors';
import { simplifiedGeoJsonSql } from '../../../lib/resultGeometry';
import type { Queryable } from '../../assistant/tools/data/helpers';
import { resolveRoi } from '../../roi/resolve';
import { demAvailable } from '../dem';
import { layerSource, type AnalysisContext } from '../layerSource';
import type { EnrichInput } from '../schemas';
import { requireAreaWithin, round2 } from './common';

const TOOL = 'Gắn thuộc tính';
export const MAX_ENRICH = 2000;

/** Each column: its table header, and the SQL that computes it at `f.pt` (the feature's point on surface). */
const COLUMNS = {
  province: {
    head: { key: 'province', label: 'Tỉnh' },
    sql: `(SELECT p.name FROM admin.provinces p WHERE p.geom && f.pt AND ST_Intersects(p.geom, f.pt) LIMIT 1) AS province`,
  },
  ward: {
    head: { key: 'ward', label: 'Xã' },
    sql: `(SELECT w.name FROM admin.wards w WHERE w.geom && f.pt AND ST_Intersects(w.geom, f.pt) LIMIT 1) AS ward`,
  },
  elevation: {
    head: { key: 'elevation', label: 'Độ cao', unit: 'm', numeric: true },
    sql: `(SELECT round(ST_Value(d.rast, f.pt)::numeric, 1)::float8 FROM basemap.dem_region d
             WHERE ST_Intersects(d.rast, f.pt) LIMIT 1) AS elevation`,
  },
  nearest_river: {
    head: { key: 'river', label: 'Sông gần nhất' },
    sql: `nr.name AS river, nr.km AS river_km`,
  },
  flood_zone: {
    head: { key: 'flood', label: 'Vùng ngập lụt' },
    sql: `(SELECT coalesce(z.risk_level, 'có') FROM water.flood_zones_active z
             WHERE z.geom && f.pt AND ST_Intersects(z.geom, f.pt) LIMIT 1) AS flood`,
  },
} as const;

/**
 * E4: the features of a layer inside the region, each with the attributes of where it lies: its
 * province and ward, the ground elevation, the nearest river and its distance, and the flood
 * zone it falls in. Everything is taken at the feature's point on surface. The features are
 * counted first, and more than MAX_ENRICH are refused before any lookup runs (Review Focus 3).
 */
export async function enrichOp(db: Queryable, input: EnrichInput, ctx: AnalysisContext): Promise<AnalysisResult> {
  const { resolved, geojson } = await resolveRoi(db, input.roi as Roi);
  requireAreaWithin(resolved, TOOL);
  const src = await layerSource(db, input.layer, ctx, 'l', 2);
  const inRegion = `l.geom && reg.g AND ST_Intersects(l.geom, reg.g)`;
  const reg = `reg AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON($1), 4326) AS g)`;

  const { rows: [{ n }] } = await db.query<{ n: number }>(
    `WITH ${src.with}, ${reg} SELECT count(*)::int AS n FROM l, reg WHERE ${inRegion}`,
    [geojson, ...src.params]
  );
  if (n > MAX_ENRICH) {
    throw new ValidationError(`Có ${n.toLocaleString('vi-VN')} đối tượng trong vùng (tối đa ${MAX_ENRICH.toLocaleString('vi-VN')}). Hãy thu nhỏ vùng.`);
  }

  // Elevation needs the DEM loaded; without it the column is left out rather than all empty.
  const dem = input.columns.includes('elevation') ? await demAvailable(db) : false;
  const cols = input.columns.filter((c) => c !== 'elevation' || dem);
  const river = cols.includes('nearest_river')
    ? `LEFT JOIN LATERAL (
         SELECT r.name, round((ST_Distance(r.geom::geography, f.pt::geography) / 1000)::numeric, 2)::float8 AS km
           FROM water.rivers_active r WHERE r.feature_level = 1
          ORDER BY r.geom <-> f.pt LIMIT 1) nr ON true`
    : '';
  const { rows } = await db.query<Record<string, unknown> & { id: string; name: string | null; geometry: GeoJsonGeometry }>(
    `WITH ${src.with}, ${reg},
          f AS (SELECT l.id, l.name, l.geom, ST_PointOnSurface(l.geom) AS pt FROM l, reg WHERE ${inRegion})
     SELECT f.id, f.name, ${simplifiedGeoJsonSql('f.geom')} AS geometry
            ${cols.map((c) => `, ${COLUMNS[c].sql}`).join('')}
       FROM f ${river}
      ORDER BY f.name NULLS LAST, f.id`,
    [geojson, ...src.params]
  );

  const columns: AnalysisTableColumn[] = [{ key: 'name', label: 'Tên' }];
  for (const c of cols) {
    columns.push(COLUMNS[c].head);
    if (c === 'nearest_river') columns.push({ key: 'river_km', label: 'Cách sông', unit: 'km', numeric: true });
  }
  const table = rows.map((r) => {
    const row: Record<string, string | number | null> = { name: r.name ?? '(không tên)' };
    for (const col of columns.slice(1)) {
      const v = r[col.key];
      row[col.key] = v === null || v === undefined ? (col.numeric ? null : '—') : typeof v === 'number' ? round2(v) : String(v);
    }
    return row;
  });
  const highlights: ResultGeometry[] = rows.map((r) => ({
    geometry: r.geometry, role: 'highlight',
    ...(input.layer.kind === 'official' ? { layerKey: input.layer.layerKey, featureId: r.id } : {}),
    ...(r.name ? { label: r.name } : {}),
  }));
  const capped = capResultItems([{ geometry: resolved.display, role: 'input', label: resolved.label }, ...highlights]);
  return {
    op: 'enrich',
    summary: {
      'Lớp': src.label,
      'Số đối tượng': rows.length,
      ...(cols.includes('flood_zone') ? { 'Ngoài vùng ngập lụt': table.filter((r) => r.flood === '—').length } : {}),
      ...(input.columns.includes('elevation') && !dem ? { 'Độ cao': 'Chưa nạp dữ liệu độ cao' } : {}),
    },
    table: { columns, rows: table },
    geometries: capped.items,
    truncated: capped.truncated,
  };
}
