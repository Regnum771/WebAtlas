import type { AnalysisResult, GeoJsonGeometry, ResultGeometry, Roi } from '@webatlas/shared';
import { capResultItems } from '@webatlas/shared';
import { ValidationError } from '../../../errors';
import { simplifiedGeoJsonSql } from '../../../lib/resultGeometry';
import type { Queryable } from '../../assistant/tools/data/helpers';
import { resolveRoi } from '../../roi/resolve';
import { layerSource, type AnalysisContext } from '../layerSource';
import type { AdminSummaryInput } from '../schemas';
import { layerDims, numericPropSql, requireAreaWithin, requireNumericField, round2, toneClasses } from './common';

const TOOL = 'Thống kê theo đơn vị hành chính';
const MAX_ROWS = 2000;
const UNIT_TABLE = { province: 'admin.provinces', ward: 'admin.wards' } as const;
const LEVEL_LABEL = { province: 'Tỉnh', ward: 'Xã' } as const;

/**
 * E2: a layer's features per administrative unit inside the region. Units are clipped to the
 * region; lines and polygons are split by unit boundaries, so lengths and areas add up to the
 * region's total. A point is counted once, in the unit with the lowest code among those it
 * touches (it can only touch two on a boundary). A line or polygon crossing a boundary is
 * counted in each unit it enters.
 */
export async function adminSummaryOp(db: Queryable, input: AdminSummaryInput, ctx: AnalysisContext): Promise<AnalysisResult> {
  const { resolved, geojson } = await resolveRoi(db, input.roi as Roi);
  requireAreaWithin(resolved, TOOL);
  const needsField = input.measure === 'sum' || input.measure === 'mean';
  // $1 region, then $2 the field when the measure reads one, then the source's parameters.
  const src = await layerSource(db, input.layer, ctx, 'l', needsField ? 3 : 2);
  const field = needsField ? requireNumericField(src, input.field) : null;
  const dims = await layerDims(db, input.layer, ctx);
  if (input.measure === 'length' && !dims.has(1)) throw new ValidationError('Đo chiều dài cần một lớp đường.');
  if (input.measure === 'area' && !dims.has(2)) throw new ValidationError('Đo diện tích cần một lớp vùng.');

  const value = {
    count: 'count(*)::float8',
    length: `sum(CASE WHEN ST_Dimension(p.geom) = 1 THEN ST_Length(ST_Intersection(p.geom, u.cg)::geography) END) / 1000`,
    area: `sum(CASE WHEN ST_Dimension(p.geom) = 2 THEN ST_Area(ST_Intersection(p.geom, u.cg)::geography) END) / 1e6`,
    sum: `sum(${numericPropSql('p', '$2')})::float8`,
    mean: `avg(${numericPropSql('p', '$2')})::float8`,
  }[input.measure];

  const { rows } = await db.query<{
    code: string; name: string; share: number; v: number | null; geometry: GeoJsonGeometry;
  }>(
    `WITH ${src.with},
          reg AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON($1), 4326) AS g),
          u AS (
            SELECT a.code, a.name, ST_Intersection(a.geom, reg.g) AS cg, ST_Area(a.geom::geography) AS unit_m2
              FROM ${UNIT_TABLE[input.level]} a, reg
             WHERE a.geom && reg.g AND ST_Intersects(a.geom, reg.g)
          ),
          pairs AS (
            SELECT u.code, f.geom, f.props
              FROM l f JOIN u ON f.geom && u.cg AND ST_Intersects(f.geom, u.cg)
             WHERE ST_Dimension(f.geom) > 0
            UNION ALL
            SELECT (SELECT u.code FROM u WHERE ST_Intersects(u.cg, f.geom) ORDER BY u.code LIMIT 1), f.geom, f.props
              FROM l f, reg
             WHERE ST_Dimension(f.geom) = 0 AND f.geom && reg.g AND ST_Intersects(f.geom, reg.g)
          ),
          m AS (SELECT p.code, ${value} AS v FROM pairs p JOIN u USING (code) GROUP BY p.code)
     SELECT u.code, u.name,
            (ST_Area(u.cg::geography) / nullif(u.unit_m2, 0) * 100)::float8 AS share,
            m.v, ${simplifiedGeoJsonSql('u.cg')} AS geometry
       FROM u LEFT JOIN m USING (code)
      ORDER BY m.v DESC NULLS LAST, u.name
      LIMIT ${MAX_ROWS + 1}`,
    [geojson, ...(field ? [field] : []), ...src.params]
  );
  if (rows.length > MAX_ROWS) throw new ValidationError(`Vùng chạm hơn ${MAX_ROWS.toLocaleString('vi-VN')} đơn vị; hãy thu nhỏ vùng.`);

  const measureLabel = {
    count: 'Số đối tượng', length: 'Chiều dài (km)', area: 'Diện tích (km²)',
    sum: `Tổng ${field}`, mean: `Trung bình ${field}`,
  }[input.measure];
  const values = rows.map((r) => r.v ?? 0);
  const { toneOf, legend } = toneClasses(values, measureLabel);
  const total = input.measure === 'mean' ? null : values.reduce((a, b) => a + b, 0);

  const unitGeoms: ResultGeometry[] = rows.map((r) => ({
    geometry: r.geometry, role: 'result', tone: toneOf(r.v ?? 0), label: `${r.name}: ${round2(r.v ?? 0)}`,
  }));
  const capped = capResultItems([{ geometry: resolved.display, role: 'input', label: resolved.label }, ...unitGeoms]);
  return {
    op: 'admin_summary',
    summary: {
      'Lớp': src.label,
      'Cấp': LEVEL_LABEL[input.level],
      'Số đơn vị': rows.length,
      ...(total !== null ? { [`${measureLabel} — cả vùng`]: round2(total) } : {}),
      ...(input.measure === 'count' ? { 'Cách đếm': 'Điểm đếm một lần; đường, vùng đếm ở mỗi đơn vị chúng đi qua' } : {}),
    },
    table: {
      columns: [
        { key: 'unit', label: LEVEL_LABEL[input.level] },
        { key: 'share', label: 'Phần trong vùng', unit: '%', numeric: true },
        { key: 'value', label: measureLabel, numeric: true },
      ],
      rows: rows.map((r) => ({ unit: r.name, share: round2(r.share), value: round2(r.v ?? 0) })),
    },
    chart: { kind: 'bar', label: `${measureLabel} theo ${LEVEL_LABEL[input.level].toLowerCase()}`, categoryKey: 'unit', valueKey: 'value' },
    legend,
    geometries: capped.items,
    truncated: capped.truncated,
  };
}
