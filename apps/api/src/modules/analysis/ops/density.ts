import { capResultItems, type AnalysisResult, type GeoJsonGeometry, type ResultGeometry, type Roi } from '@webatlas/shared';
import { ValidationError } from '../../../errors';
import { simplifiedGeoJsonSql } from '../../../lib/resultGeometry';
import type { Queryable } from '../../assistant/tools/data/helpers';
import { resolveRoi } from '../../roi/resolve';
import { layerSource, type AnalysisContext } from '../layerSource';
import type { DensityInput } from '../schemas';
import { layerDims, numericPropSql, requireAreaWithin, requireNumericField, round2, roundSig, toneClasses } from './common';

const TOOL = 'Mật độ';
export const MAX_CELLS = 2000;
const TOP_ROWS = 20;

/**
 * The number of cells a grid would have over the region, from areas alone, so a grid that is too
 * fine is refused before any SQL runs (Review Focus 3).
 */
export function estimateCells(regionKm2: number, sizeKm: number): number {
  return Math.ceil(regionKm2 / (sizeKm * sizeKm));
}

/**
 * E3: density of a layer over cells covering the region: a hexagon or square grid of about
 * `sizeKm` on the ground, or the region's wards. Each cell's value is the measure inside it divided
 * by the cell's area inside the region (per km²), or for polygon area the share of the cell they
 * cover (%). Grids are laid out in EPSG:3857, whose metres stretch by 1/cos(latitude), so the cell
 * size is scaled by that at the region's centroid. Points are counted in one cell only (the lowest
 * id among those they touch), so the cells add up to the region's total. Empty cells are kept, at
 * 0, so the map shows where there is nothing.
 */
export async function densityOp(db: Queryable, input: DensityInput, ctx: AnalysisContext): Promise<AnalysisResult> {
  const { resolved, geojson } = await resolveRoi(db, input.roi as Roi);
  const regionKm2 = requireAreaWithin(resolved, TOOL);
  if (input.cells !== 'ward') {
    const n = estimateCells(regionKm2, input.sizeKm);
    if (n > MAX_CELLS) {
      throw new ValidationError(
        `Ô quá nhỏ cho vùng này: khoảng ${n.toLocaleString('vi-VN')} ô (tối đa ${MAX_CELLS.toLocaleString('vi-VN')}). Hãy chọn ô lớn hơn.`
      );
    }
  }
  const needsField = input.measure === 'sum';
  const dims = await layerDims(db, input.layer, ctx);
  if (input.measure === 'length' && !dims.has(1)) throw new ValidationError('Đo chiều dài cần một lớp đường.');
  if (input.measure === 'area' && !dims.has(2)) throw new ValidationError('Đo diện tích cần một lớp vùng.');

  // $1 region, $2 grid size in 3857 units, $3 the field (sum only), then the source's parameters.
  const first = needsField ? 4 : 3;
  const src = await layerSource(db, input.layer, ctx, 'l', first);
  const field = needsField ? requireNumericField(src, input.field) : null;

  const cosLat = Math.cos((resolved.centroid[1] * Math.PI) / 180);
  const groundM = input.sizeKm * 1000 / cosLat;
  // A hexagon of the same area as the square cell: area = (3√3/2)·edge².
  const gridSize = input.cells === 'hex' ? Math.sqrt((2 * groundM * groundM) / (3 * Math.sqrt(3))) : groundM;
  // Ward cells do not use the grid size; `$2::float8 > 0` keeps it referenced, since Postgres
  // refuses a parameter the statement never uses.
  const cellsSql = input.cells === 'ward'
    ? `SELECT a.code AS id, a.name AS label, ST_Intersection(a.geom, reg.g) AS cg
         FROM admin.wards a, reg WHERE a.geom && reg.g AND ST_Intersects(a.geom, reg.g) AND $2::float8 > 0`
    : `SELECT (row_number() OVER ())::text AS id, NULL::text AS label,
              ST_Transform(ST_Intersection(h.geom, reg.m), 4326) AS cg
         FROM reg, ${input.cells === 'hex' ? 'ST_HexagonGrid' : 'ST_SquareGrid'}($2::float8, reg.m) h
        WHERE ST_Intersects(h.geom, reg.m)`;
  const measure = {
    count: 'count(*)::float8',
    length: `sum(CASE WHEN ST_Dimension(p.geom) = 1 THEN ST_Length(ST_Intersection(p.geom, c.cg)::geography) END) / 1000`,
    area: `sum(CASE WHEN ST_Dimension(p.geom) = 2 THEN ST_Area(ST_Intersection(p.geom, c.cg)::geography) END) / 1e6`,
    sum: `sum(${numericPropSql('p', '$3')})::float8`,
  }[input.measure];

  const { rows } = await db.query<{ id: string; label: string | null; km2: number; v: number | null; geometry: GeoJsonGeometry }>(
    `WITH ${src.with},
          reg AS (SELECT g, ST_Transform(g, 3857) AS m FROM (SELECT ST_SetSRID(ST_GeomFromGeoJSON($1), 4326) AS g) r),
          cells AS MATERIALIZED (${cellsSql}),
          c AS (SELECT id, label, cg, ST_Area(cg::geography) / 1e6 AS km2 FROM cells WHERE NOT ST_IsEmpty(cg)),
          pairs AS (
            SELECT c.id, f.geom, f.props FROM l f JOIN c ON f.geom && c.cg AND ST_Intersects(f.geom, c.cg)
             WHERE ST_Dimension(f.geom) > 0
            UNION ALL
            SELECT (SELECT c.id FROM c WHERE ST_Intersects(c.cg, f.geom) ORDER BY c.id LIMIT 1), f.geom, f.props
              FROM l f, reg WHERE ST_Dimension(f.geom) = 0 AND f.geom && reg.g AND ST_Intersects(f.geom, reg.g)
          ),
          m AS (SELECT p.id, ${measure} AS v FROM pairs p JOIN c USING (id) GROUP BY p.id)
     SELECT c.id, c.label, c.km2, m.v, ${simplifiedGeoJsonSql('c.cg')} AS geometry
       FROM c LEFT JOIN m USING (id)
      LIMIT ${MAX_CELLS + 1}`,
    [geojson, gridSize, ...(field ? [field] : []), ...src.params]
  );
  if (rows.length > MAX_CELLS) throw new ValidationError(`Quá ${MAX_CELLS.toLocaleString('vi-VN')} ô; hãy chọn ô lớn hơn.`);

  const perArea = (r: { v: number | null; km2: number }) =>
    r.km2 <= 0 ? 0 : input.measure === 'area' ? ((r.v ?? 0) / r.km2) * 100 : (r.v ?? 0) / r.km2;
  const unit = { count: 'đối tượng/km²', length: 'km/km²', area: '%', sum: `${field}/km²` }[input.measure];
  const label = { count: 'Mật độ đối tượng', length: 'Mật độ chiều dài', area: 'Tỉ lệ diện tích', sum: `Mật độ ${field}` }[input.measure];
  const values = rows.map(perArea);
  const { toneOf, legend } = toneClasses(values, label, unit);
  const cellName = (r: { id: string; label: string | null }) => r.label ?? `Ô ${r.id}`;

  const ranked = rows.map((r, i) => ({ r, d: values[i] })).filter((x) => x.d > 0).sort((a, b) => b.d - a.d);
  const cellGeoms: ResultGeometry[] = rows.map((r, i) => ({
    geometry: r.geometry, role: 'result', tone: toneOf(values[i]), label: `${cellName(r)}: ${roundSig(values[i])} ${unit}`,
  }));
  const capped = capResultItems([{ geometry: resolved.display, role: 'input', label: resolved.label }, ...cellGeoms]);
  return {
    op: 'density',
    summary: {
      'Lớp': src.label,
      'Ô': input.cells === 'ward' ? 'Xã' : `${input.cells === 'hex' ? 'Lục giác' : 'Ô vuông'} ${input.sizeKm} km`,
      'Số ô': rows.length,
      'Ô có đối tượng': ranked.length,
      [`Cao nhất (${unit})`]: roundSig(ranked[0]?.d ?? 0),
      [`Trung bình cả vùng (${unit})`]: roundSig(
        input.measure === 'area'
          ? (rows.reduce((a, r) => a + (r.v ?? 0), 0) / regionKm2) * 100
          : rows.reduce((a, r) => a + (r.v ?? 0), 0) / regionKm2
      ),
    },
    table: {
      columns: [
        { key: 'cell', label: 'Ô' },
        { key: 'km2', label: 'Diện tích ô', unit: 'km²', numeric: true },
        { key: 'value', label, unit, numeric: true },
      ],
      rows: ranked.slice(0, TOP_ROWS).map(({ r, d }) => ({ cell: cellName(r), km2: round2(r.km2), value: roundSig(d) })),
    },
    legend,
    geometries: capped.items,
    truncated: capped.truncated,
  };
}
