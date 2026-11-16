import {
  MAX_RESULT_ITEMS,
  capResultItems,
  type AnalysisResult,
  type AnalysisRow,
  type GeoJsonGeometry,
  type ResultGeometry,
  type Roi,
} from '@webatlas/shared';
import { simplifiedGeoJsonSql } from '../../../lib/resultGeometry';
import { ROW_LIMIT, type Queryable } from '../../assistant/tools/data/helpers';
import { requireArea } from '../../roi/kind';
import { resolveRoi } from '../../roi/resolve';
import { layerSource, type AnalysisContext } from '../layerSource';
import type { SelectWithinInput } from '../schemas';

/** Two decimals, as the result card shows them. */
const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Features of each layer inside the ROI, and (E1) the clipped length of its lines and area of its
 * polygons. `count(*) OVER ()` and the window sums run before LIMIT, so they cover every match
 * even when the drawn list is capped. Lengths and areas are of `ST_Intersection(feature, region)`
 * as geography, by each feature's own dimension, so a layer of mixed geometry is measured right.
 */
export async function selectWithinOp(db: Queryable, input: SelectWithinInput, ctx: AnalysisContext): Promise<AnalysisResult> {
  const { resolved, geojson, facts } = await resolveRoi(db, input.roi as Roi);
  requireArea(resolved, 'Chọn trong vùng');
  const regionKm2 = (resolved.measure as { areaKm2: number }).areaKm2;

  const summary: Record<string, number | string> = { 'Tổng số': 0 };
  const rows: AnalysisRow[] = [];
  const highlights: ResultGeometry[] = [];
  let total = 0;
  let byCodes = false;

  for (const ref of input.layers) {
    // An admin unit is counted on official layers by the codes stamped on every feature (D11,
    // FR-17), the same method as the assistant's features_in_admin_unit, so the two agree (NFR-7);
    // the column name comes from the resolver's facts, never from request input. Personal layers
    // carry no codes and are counted geometrically.
    const codes = facts.admin && ref.kind === 'official'
      ? `f.${facts.admin.level === 'province' ? 'province_codes' : 'ward_codes'} && ARRAY[$3]::text[]`
      : null;
    if (codes) byCodes = true;
    // $1 region GeoJSON, $2 list limit, $3 the admin code when counting by codes, then the
    // source's own parameters (Postgres refuses a parameter the statement never uses).
    const src = await layerSource(db, ref, ctx, 'l', codes ? 4 : 3);
    const { rows: found } = await db.query<{
      featureId: string; name: string | null; lon: number; lat: number; geometry: GeoJsonGeometry;
      total: string; lengthM: number | null; areaM2: number | null;
    }>(
      `WITH ${src.with},
            reg AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON($1), 4326) AS g),
            hit AS (
              SELECT f.id, f.name, f.geom FROM l f, reg
               WHERE ${codes ?? 'f.geom && reg.g AND ST_Intersects(f.geom, reg.g)'}
            )
       SELECT h.id AS "featureId", h.name,
              ST_X(ST_PointOnSurface(h.geom)) AS lon, ST_Y(ST_PointOnSurface(h.geom)) AS lat,
              ${simplifiedGeoJsonSql('h.geom')} AS geometry,
              count(*) OVER () AS total,
              sum(CASE WHEN ST_Dimension(h.geom) = 1 THEN ST_Length(ST_Intersection(h.geom, reg.g)::geography) END) OVER () AS "lengthM",
              sum(CASE WHEN ST_Dimension(h.geom) = 2 THEN ST_Area(ST_Intersection(h.geom, reg.g)::geography) END) OVER () AS "areaM2"
         FROM hit h, reg
        ORDER BY h.name NULLS LAST
        LIMIT $2`,
      [geojson, MAX_RESULT_ITEMS, ...(codes ? [facts.admin!.code] : []), ...src.params]
    );
    const n = found.length > 0 ? Number(found[0].total) : 0;
    summary[src.label] = n;
    total += n;
    const first = found[0];
    if (first?.lengthM) summary[`${src.label}: chiều dài trong vùng (km)`] = round2(first.lengthM / 1000);
    if (first?.areaM2) {
      summary[`${src.label}: diện tích trong vùng (km²)`] = round2(first.areaM2 / 1e6);
      summary[`${src.label}: tỉ lệ diện tích vùng (%)`] = round2((first.areaM2 / 1e6 / regionKm2) * 100);
    }
    for (const f of found) {
      const ids = ref.kind === 'official'
        ? { layerKey: ref.layerKey, featureId: f.featureId }
        : { mapId: ref.mapId, layerId: ref.layerId, featureId: f.featureId };
      highlights.push({
        geometry: f.geometry, role: 'highlight',
        // A personal shape carries its feature id (no layerKey), so the browser can match it to its row.
        ...(ref.kind === 'official' ? { layerKey: ref.layerKey } : {}), featureId: f.featureId,
        ...(f.name ? { label: f.name } : {}),
      });
      if (rows.length < ROW_LIMIT) rows.push({ ...ids, name: f.name, lon: f.lon, lat: f.lat });
    }
  }

  summary['Tổng số'] = total;
  summary['Diện tích vùng (km²)'] = regionKm2;
  if (byCodes) summary['Cách đếm'] = 'Theo mã hành chính đã gán';
  const capped = capResultItems([
    { geometry: resolved.display, role: 'input', label: resolved.label },
    ...highlights,
  ]);
  return {
    op: 'select_within',
    summary,
    rows,
    geometries: capped.items,
    truncated: capped.truncated || highlights.length < total,
  };
}
