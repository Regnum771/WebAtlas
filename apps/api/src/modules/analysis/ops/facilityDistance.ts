import type { AnalysisResult, GeoJsonGeometry, ResultGeometry, Roi } from '@webatlas/shared';
import { NotFoundError } from '../../../errors';
import { simplifiedGeoJsonSql } from '../../../lib/resultGeometry';
import { LAYER_LABELS, layerView, type Queryable } from '../../assistant/tools/data/helpers';
import { resolveRoi } from '../../roi/resolve';
import { layerSource, type AnalysisContext } from '../layerSource';
import type { DistanceInput, NearestFacilityInput } from '../schemas';
import { round2 } from './common';

const OVERFETCH = 20;
const COMPASS = ['Bắc', 'Đông Bắc', 'Đông', 'Đông Nam', 'Nam', 'Tây Nam', 'Tây', 'Tây Bắc'];

/** The 8-point compass name of an azimuth in radians (0 = north, clockwise). */
export function compass(azimuthRad: number): string {
  const deg = ((azimuthRad * 180) / Math.PI + 360) % 360;
  return COMPASS[Math.round(deg / 45) % 8];
}

interface FacilityRow { id: string; name: string | null; kind: string | null; lon: number; lat: number; km: number; az: number | null }

/**
 * F2: the nearest shelters (scenario.shelter) or features of a layer to the region, measured from
 * a point or from the centroid of a line or area, like Gần nhất. Each with its distance and the
 * compass bearing from the origin. Whether a shelter is flooded at the current hour belongs to A4.
 */
export async function nearestFacilityOp(db: Queryable, input: NearestFacilityInput, ctx: AnalysisContext): Promise<AnalysisResult> {
  const { resolved } = await resolveRoi(db, input.roi as Roi);
  const [lon, lat] = resolved.centroid;
  const point = 'ST_SetSRID(ST_MakePoint($1, $2), 4326)';
  const select = (alias: string) => `
    SELECT c.id, c.name, c.kind, ST_X(ST_PointOnSurface(c.geom)) AS lon, ST_Y(ST_PointOnSurface(c.geom)) AS lat,
           round((ST_Distance(c.geom::geography, ${point}::geography) / 1000)::numeric, 2)::float8 AS km,
           ST_Azimuth(${point}, ST_PointOnSurface(c.geom)) AS az
      FROM (SELECT id::text AS id, name::text AS name, ${alias === 'shelter' ? 'kind::text' : 'NULL::text'} AS kind, geom
              FROM ${alias === 'shelter' ? 'scenario.shelter' : 'l'}
             WHERE geom IS NOT NULL ORDER BY geom <-> ${point} LIMIT $4) c
     ORDER BY ST_Distance(c.geom::geography, ${point}::geography)
     LIMIT $3`;

  let label: string;
  let rows: FacilityRow[];
  if (input.target.kind === 'shelters') {
    label = 'Điểm sơ tán';
    ({ rows } = await db.query<FacilityRow>(select('shelter'), [lon, lat, input.k, input.k * OVERFETCH]));
  } else {
    const src = await layerSource(db, input.target, ctx, 'l', 5);
    label = src.label;
    ({ rows } = await db.query<FacilityRow>(`WITH ${src.with} ${select('l')}`, [lon, lat, input.k, input.k * OVERFETCH, ...src.params]));
  }

  const fromCentroid = resolved.kind !== 'point';
  const originLabel = fromCentroid ? 'Trọng tâm vùng phân tích' : resolved.label;
  const shelters = input.target.kind === 'shelters';
  const official = input.target.kind === 'official' ? input.target.layerKey : null;
  const geometries: ResultGeometry[] = [
    { geometry: { type: 'Point', coordinates: [lon, lat] }, role: 'input', label: originLabel },
    ...rows.flatMap((r): ResultGeometry[] => [
      { geometry: { type: 'LineString', coordinates: [[lon, lat], [r.lon, r.lat]] }, role: 'result', label: `${r.km} km` },
      {
        geometry: { type: 'Point', coordinates: [r.lon, r.lat] }, role: 'highlight',
        ...(official ? { layerKey: official, featureId: r.id } : {}), ...(r.name ? { label: r.name } : {}),
      },
    ]),
  ];
  return {
    op: 'nearest_facility',
    summary: {
      'Tìm': label,
      'Tính từ': fromCentroid ? `Trọng tâm của ${resolved.label}` : resolved.label,
      'Gần nhất (km)': rows[0]?.km ?? '—',
    },
    rows: rows.map((r) => ({
      ...(official ? { layerKey: official, featureId: r.id } : {}),
      ...(input.target.kind === 'personal' ? { mapId: input.target.mapId, layerId: input.target.layerId, featureId: r.id } : {}),
      name: r.name, lon: r.lon, lat: r.lat, distanceKm: r.km,
    })),
    table: {
      columns: [
        { key: 'name', label: shelters ? 'Điểm sơ tán' : 'Đối tượng' },
        ...(shelters ? [{ key: 'kind', label: 'Loại' }] : []),
        { key: 'km', label: 'Khoảng cách', unit: 'km', numeric: true },
        { key: 'bearing', label: 'Hướng' },
      ],
      rows: rows.map((r) => ({
        name: r.name ?? '(không tên)', ...(shelters ? { kind: r.kind ?? '—' } : {}), km: r.km,
        bearing: r.az === null ? '—' : compass(r.az),
      })),
    },
    geometries,
  };
}

/** The "to" shape of Khoảng cách, with a label. */
async function targetGeometry(
  db: Queryable, to: DistanceInput['to'], ctx: AnalysisContext
): Promise<{ geojson: string; label: string }> {
  if ('point' in to) {
    const [x, y] = to.point;
    return { geojson: JSON.stringify({ type: 'Point', coordinates: [x, y] }), label: `${y.toFixed(5)}, ${x.toFixed(5)}` };
  }
  if ('feature' in to) {
    const { rows } = await db.query<{ g: string; name: string | null }>(
      `SELECT ST_AsGeoJSON(geom) AS g, name::text AS name FROM ${layerView(to.feature.layerKey)} WHERE id = $1::uuid AND geom IS NOT NULL`,
      [to.feature.featureId]
    );
    if (!rows[0]) throw new NotFoundError('Không tìm thấy đối tượng.');
    return { geojson: rows[0].g, label: rows[0].name ?? LAYER_LABELS[to.feature.layerKey] };
  }
  const f = to.personalFeature;
  const src = await layerSource(db, { kind: 'personal', mapId: f.mapId, layerId: f.layerId }, ctx, 'l', 2);
  const { rows } = await db.query<{ g: string; name: string | null }>(
    `WITH ${src.with} SELECT ST_AsGeoJSON(geom) AS g, name FROM l WHERE id = $1`, [f.featureId, ...src.params]
  );
  if (!rows[0]) throw new NotFoundError('Không tìm thấy đối tượng.');
  return { geojson: rows[0].g, label: rows[0].name ?? src.label };
}

/**
 * F4: the geodesic distance from the region to one other thing (a point, an official feature or a
 * personal one), 0 when they touch, and the shortest line between them for the map.
 */
export async function distanceOp(db: Queryable, input: DistanceInput, ctx: AnalysisContext): Promise<AnalysisResult> {
  const { resolved, geojson } = await resolveRoi(db, input.roi as Roi);
  const target = await targetGeometry(db, input.to, ctx);
  const { rows: [r] } = await db.query<{ km: number; line: GeoJsonGeometry; to: GeoJsonGeometry }>(
    `WITH a AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON($1), 4326) AS g),
          b AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON($2), 4326) AS g)
     SELECT ST_Distance(a.g::geography, b.g::geography) / 1000 AS km,
            ST_AsGeoJSON(ST_ShortestLine(a.g, b.g))::json AS line,
            ${simplifiedGeoJsonSql('b.g')} AS to
       FROM a, b`,
    [geojson, target.geojson]
  );
  const km = round2(r.km);
  return {
    op: 'distance',
    summary: { 'Từ': resolved.label, 'Đến': target.label, 'Khoảng cách (km)': km },
    geometries: [
      { geometry: resolved.display, role: 'input', label: resolved.label },
      { geometry: r.to, role: 'highlight', label: target.label },
      ...(km > 0 ? [{ geometry: r.line, role: 'result' as const, label: `${km} km` }] : []),
    ],
  };
}
