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

/** Three significant figures: densities per km² are small, and two decimals would flatten them. */
export function roundSig(n: number, digits = 3): number {
  if (n === 0 || !Number.isFinite(n)) return n;
  return Number(n.toPrecision(digits));
}

/**
 * Sequential classes for a choropleth: zero is its own lightest tone (0), and the non-zero values
 * fall into up to four classes (1–4). With four or fewer distinct values each value is a class
 * of its own (spread over the tones); otherwise the breaks are quartiles of the distinct values,
 * so no two classes share a range. Returns the tone of a value and the legend's classes.
 */
export function toneClasses(values: number[], label: string, unit?: string): { toneOf: (v: number) => Tone; legend: AnalysisLegend } {
  const distinct = [...new Set(values.filter((v) => v > 0).map((v) => roundSig(v)))].sort((a, b) => a - b);
  const classes: AnalysisLegend['classes'] = [{ tone: 0, min: 0, max: 0 }];
  let toneOf: (v: number) => Tone;
  if (distinct.length <= 4) {
    const n = distinct.length;
    const toneAt = (i: number) => (n === 1 ? 4 : 1 + Math.round((i * 3) / (n - 1))) as Tone;
    distinct.forEach((v, i) => classes.push({ tone: toneAt(i), min: v, max: v }));
    toneOf = (v) => {
      if (v <= 0) return 0;
      const i = distinct.findIndex((d) => d >= roundSig(v));
      return toneAt(i === -1 ? n - 1 : i);
    };
  } else {
    const q = (p: number) => distinct[Math.min(distinct.length - 1, Math.floor(p * distinct.length))];
    const breaks = [q(0.25), q(0.5), q(0.75)];
    const edges = [distinct[0], ...breaks, distinct[distinct.length - 1]];
    for (let t = 1; t <= 4; t++) {
      classes.push({ tone: t as Tone, min: t === 1 ? edges[0] : edges[t - 1], max: edges[t] });
    }
    toneOf = (v) => {
      if (v <= 0) return 0;
      const r = roundSig(v);
      if (r <= breaks[0]) return 1;
      if (r <= breaks[1]) return 2;
      if (r <= breaks[2]) return 3;
      return 4;
    };
  }
  return { toneOf, legend: { label, ...(unit ? { unit } : {}), classes } };
}
