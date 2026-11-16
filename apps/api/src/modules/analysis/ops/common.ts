import type { AnalysisLegend, LayerRef, ResolvedRoi, Tone } from '@webatlas/shared';
import { ValidationError } from '../../../errors';
import type { Queryable } from '../../assistant/tools/data/helpers';
import { requireArea } from '../../roi/kind';
import { layerSource, type AnalysisContext, type LayerSource } from '../layerSource';

/** The ceiling on a region for the area tools (design "Shared rules"), the DEM statistics' own. */
export const MAX_REGION_KM2 = 5000;

const fmt = (n: number) => Math.round(n).toLocaleString('vi-VN');

/** An area of at most MAX_REGION_KM2, or a 400 that names the tool and the limit. */
export function requireAreaWithin(resolved: ResolvedRoi, toolLabel: string): number {
  requireArea(resolved, toolLabel);
  const km2 = (resolved.measure as { areaKm2: number }).areaKm2;
  if (km2 > MAX_REGION_KM2) {
    throw new ValidationError(`Vùng ${fmt(km2)} km² vượt giới hạn ${fmt(MAX_REGION_KM2)} km² của ${toolLabel}.`);
  }
  return km2;
}

/** Two decimals, as the result card shows them. */
export const round2 = (n: number) => Math.round(n * 100) / 100;

/** The geometry dimensions present in a layer (0 point, 1 line, 2 polygon). */
export async function layerDims(db: Queryable, ref: LayerRef, ctx: AnalysisContext): Promise<Set<number>> {
  const src = await layerSource(db, ref, ctx, 'l', 1);
  const { rows } = await db.query<{ d: number }>(
    `WITH ${src.with} SELECT DISTINCT ST_Dimension(geom) AS d FROM l`, src.params
  );
  return new Set(rows.map((r) => r.d));
}

/** A numeric field of the layer, or a 400 naming it. */
export function requireNumericField(src: LayerSource, field: string | undefined): string {
  if (!field || !src.numericFields.includes(field)) {
    throw new ValidationError(`Trường "${field ?? ''}" không phải trường số của lớp này.`);
  }
  return field;
}

/**
 * SQL reading a numeric property as a number, NULL when the stored text is not a plain decimal
 * (imported data holds "N/A" and "1.200,5"), so a bad value is skipped rather than an error.
 */
export function numericPropSql(alias: string, param: string): string {
  return `CASE WHEN (${alias}.props->>${param}) ~ '^-?[0-9]{1,30}([.][0-9]{1,30})?$'
               THEN (${alias}.props->>${param})::numeric END`;
}

/**
 * Sequential classes for a choropleth: zero is its own lightest tone (0), and the non-zero values
 * fall into four quantile classes (1–4). Returns the tone of a value and the legend's classes.
 */
export function toneClasses(values: number[], label: string, unit?: string): { toneOf: (v: number) => Tone; legend: AnalysisLegend } {
  const nonZero = values.filter((v) => v > 0).sort((a, b) => a - b);
  const q = (p: number) => nonZero[Math.min(nonZero.length - 1, Math.floor(p * nonZero.length))];
  const breaks = nonZero.length === 0 ? [] : [q(0.25), q(0.5), q(0.75)];
  const toneOf = (v: number): Tone => {
    if (v <= 0 || nonZero.length === 0) return 0;
    if (v <= breaks[0]) return 1;
    if (v <= breaks[1]) return 2;
    if (v <= breaks[2]) return 3;
    return 4;
  };
  const classes: AnalysisLegend['classes'] = [{ tone: 0, min: 0, max: 0 }];
  if (nonZero.length > 0) {
    const edges = [nonZero[0], ...breaks, nonZero[nonZero.length - 1]];
    for (let t = 1; t <= 4; t++) classes.push({ tone: t as Tone, min: round2(edges[t - 1]), max: round2(edges[t]) });
  }
  return { toneOf, legend: { label, ...(unit ? { unit } : {}), classes } };
}
