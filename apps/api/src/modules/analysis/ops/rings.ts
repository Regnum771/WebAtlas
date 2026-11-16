import { capResultItems, type AnalysisResult, type AnalysisTableColumn, type GeoJsonGeometry, type ResultGeometry, type Roi, type Tone } from '@webatlas/shared';
import { simplifiedGeoJsonSql } from '../../../lib/resultGeometry';
import type { Queryable } from '../../assistant/tools/data/helpers';
import { resolveRoi } from '../../roi/resolve';
import { layerSource, type AnalysisContext } from '../layerSource';
import type { RingsInput } from '../schemas';
import { round2 } from './common';

const fmtKm = (km: number) => km.toLocaleString('vi-VN', { maximumFractionDigits: 2 });

/**
 * The rings as SQL: CTE `rings(ord, ring)`, ring `ord` being the band between distance `ord - 1`
 * and `ord` around the region (the first includes the region itself). Buffers are geodesic
 * (geography), so a 5 km ring is 5 km on the ground at any latitude. Expects $1 the region's
 * GeoJSON and $2 the distances in metres.
 */
const RINGS_CTE = `
  reg AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON($1), 4326) AS g),
  d AS (SELECT ord::int AS ord, m FROM unnest($2::float8[]) WITH ORDINALITY AS t(m, ord)),
  b AS (SELECT d.ord, ST_Buffer(reg.g::geography, d.m)::geometry AS buf FROM d, reg),
  rings AS (
    SELECT b.ord, CASE WHEN p.buf IS NULL THEN b.buf ELSE ST_Difference(b.buf, p.buf) END AS ring
      FROM b LEFT JOIN b p ON p.ord = b.ord - 1
  )`;

/**
 * F3: rings at several distances around the region, and per ring the features of each layer:
 * how many, and the length of lines and area of polygons inside the ring. The bands do not
 * overlap, so a feature's parts are measured once each.
 */
export async function ringsOp(db: Queryable, input: RingsInput, ctx: AnalysisContext): Promise<AnalysisResult> {
  const { resolved, geojson } = await resolveRoi(db, input.roi as Roi);
  const metres = input.distancesKm.map((km) => km * 1000);
  const labels = input.distancesKm.map((km, i) => `${i === 0 ? 0 : fmtKm(input.distancesKm[i - 1])}–${fmtKm(km)} km`);

  const { rows: ringRows } = await db.query<{ ord: number; geometry: GeoJsonGeometry; km2: number }>(
    `WITH ${RINGS_CTE}
     SELECT ord, ${simplifiedGeoJsonSql('ring')} AS geometry, ST_Area(ring::geography) / 1e6 AS km2
       FROM rings ORDER BY ord`,
    [geojson, metres]
  );

  const columns: AnalysisTableColumn[] = [
    { key: 'ring', label: 'Vòng' },
    { key: 'km2', label: 'Diện tích vòng', unit: 'km²', numeric: true },
  ];
  const table = ringRows.map((r) => ({ ring: labels[r.ord - 1], km2: round2(r.km2) } as Record<string, string | number | null>));
  const summary: Record<string, string | number> = { 'Vùng phân tích': resolved.label, 'Số vòng': ringRows.length };

  for (const [i, ref] of input.layers.entries()) {
    const src = await layerSource(db, ref, ctx, 'l', 3);
    const { rows } = await db.query<{ ord: number; n: number; km: number | null; km2: number | null }>(
      `WITH ${src.with}, ${RINGS_CTE}
       SELECT rings.ord,
              count(f.id)::int AS n,
              sum(CASE WHEN ST_Dimension(f.geom) = 1 THEN ST_Length(ST_Intersection(f.geom, rings.ring)::geography) END) / 1000 AS km,
              sum(CASE WHEN ST_Dimension(f.geom) = 2 THEN ST_Area(ST_Intersection(f.geom, rings.ring)::geography) END) / 1e6 AS km2
         FROM rings LEFT JOIN l f ON f.geom && rings.ring AND ST_Intersects(f.geom, rings.ring)
        GROUP BY rings.ord ORDER BY rings.ord`,
      [geojson, metres, ...src.params]
    );
    const hasLen = rows.some((r) => r.km), hasArea = rows.some((r) => r.km2);
    columns.push({ key: `n${i}`, label: src.label, numeric: true });
    if (hasLen) columns.push({ key: `km${i}`, label: `${src.label}: chiều dài`, unit: 'km', numeric: true });
    if (hasArea) columns.push({ key: `km2_${i}`, label: `${src.label}: diện tích`, unit: 'km²', numeric: true });
    for (const r of rows) {
      const row = table[r.ord - 1];
      row[`n${i}`] = r.n;
      if (hasLen) row[`km${i}`] = round2(r.km ?? 0);
      if (hasArea) row[`km2_${i}`] = round2(r.km2 ?? 0);
    }
    summary[`${src.label} trong ${fmtKm(input.distancesKm[input.distancesKm.length - 1])} km`] = rows.reduce((a, r) => a + r.n, 0);
  }

  // Inner rings darkest: tone 4 for the first, fading outward.
  const toneOf = (ord: number): Tone => Math.max(0, 4 - Math.round(((ord - 1) * 4) / Math.max(1, ringRows.length - 1))) as Tone;
  const ringGeoms: ResultGeometry[] = ringRows.map((r) => ({ geometry: r.geometry, role: 'result', tone: toneOf(r.ord), label: labels[r.ord - 1] }));
  const capped = capResultItems([{ geometry: resolved.display, role: 'input', label: resolved.label }, ...ringGeoms]);
  return {
    op: 'rings',
    summary,
    table: { columns, rows: table },
    legend: {
      label: 'Khoảng cách tới vùng phân tích',
      classes: ringRows.map((r) => ({ tone: toneOf(r.ord), min: r.ord === 1 ? 0 : input.distancesKm[r.ord - 2], max: input.distancesKm[r.ord - 1] })),
      unit: 'km',
    },
    geometries: capped.items,
    truncated: capped.truncated,
  };
}
