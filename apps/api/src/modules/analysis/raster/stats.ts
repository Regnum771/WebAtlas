import type { RegionPixels } from './cog';

/** Calls `fn(value, areaKm2)` for every valid pixel: centre inside the region, not nodata, not NaN. */
export function eachValid(p: RegionPixels, fn: (v: number, a: number) => void): void {
  const { values, inside, rowAreaKm2, width, height, nodata } = p;
  for (let r = 0; r < height; r++) {
    const a = rowAreaKm2[r];
    for (let c = 0, i = r * width; c < width; c++, i++) {
      if (!inside[i]) continue;
      const v = Number(values[i]);
      if (Number.isNaN(v) || (nodata !== null && v === nodata)) continue;
      fn(v, a);
    }
  }
}

export interface ValueStats {
  min: number; max: number; mean: number; std: number;
  validKm2: number; validCount: number;
  histogram: { from: number; to: number; km2: number }[];
}

/** Area-weighted statistics and an equal-width histogram of `bins` bins. Null when no pixel is valid. */
export function valueStats(p: RegionPixels, bins = 20): ValueStats | null {
  let min = Infinity, max = -Infinity, area = 0, sum = 0, n = 0;
  eachValid(p, (v, a) => { if (v < min) min = v; if (v > max) max = v; area += a; sum += v * a; n++; });
  if (n === 0) return null;
  const mean = sum / area;
  let varSum = 0;
  const width = max > min ? (max - min) / bins : 1;
  const hist = Array.from({ length: bins }, (_, i) => ({ from: min + i * width, to: min + (i + 1) * width, km2: 0 }));
  eachValid(p, (v, a) => {
    varSum += (v - mean) * (v - mean) * a;
    hist[Math.min(bins - 1, Math.floor((v - min) / width))].km2 += a;
  });
  return { min, max, mean, std: Math.sqrt(varSum / area), validKm2: area, validCount: n, histogram: max > min ? hist : [{ from: min, to: max, km2: area }] };
}

export interface ClassShare { label: string; min: number; max: number; km2: number; share: number }

/**
 * Mật độ by class: each distinct value is a class when there are at most `maxDistinct`;
 * otherwise `intervals` equal ranges between the minimum and the maximum. Shares are of the valid
 * area, so they add up to 100%.
 */
export function classShares(p: RegionPixels, opts: { maxDistinct?: number; intervals?: number; breaks?: number[]; labels?: string[] } = {}): { kind: 'values' | 'intervals'; classes: ClassShare[] } | null {
  const maxDistinct = opts.maxDistinct ?? 50, intervals = opts.intervals ?? 5;
  if (opts.breaks) return byBreaks(p, opts.breaks, opts.labels);
  const counts = new Map<number, number>();
  let overflow = false;
  eachValid(p, (v, a) => {
    if (overflow) return;
    counts.set(v, (counts.get(v) ?? 0) + a);
    if (counts.size > maxDistinct) overflow = true;
  });
  if (!overflow) {
    if (counts.size === 0) return null;
    const total = [...counts.values()].reduce((s, x) => s + x, 0);
    const classes = [...counts].sort((a, b) => a[0] - b[0])
      .map(([v, km2]) => ({ label: fmt(v), min: v, max: v, km2, share: (km2 / total) * 100 }));
    return { kind: 'values', classes };
  }
  const s = valueStats(p, 1)!;
  const step = (s.max - s.min) / intervals;
  return byBreaks(p, Array.from({ length: intervals + 1 }, (_, i) => s.min + i * step));
}

/** Area per range [breaks[i], breaks[i+1]); the last range includes its top. */
function byBreaks(p: RegionPixels, breaks: number[], labels?: string[]): { kind: 'intervals'; classes: ClassShare[] } | null {
  const km2 = new Array(breaks.length - 1).fill(0);
  let total = 0;
  eachValid(p, (v, a) => {
    let k = breaks.length - 2;
    for (let i = 0; i < breaks.length - 1; i++) if (v < breaks[i + 1]) { k = i; break; }
    if (v < breaks[0]) return;
    km2[k] += a; total += a;
  });
  if (total === 0) return null;
  return {
    kind: 'intervals',
    classes: km2.map((x, i) => ({
      label: labels?.[i] ?? `${fmt(breaks[i])}–${fmt(breaks[i + 1])}`, min: breaks[i], max: breaks[i + 1], km2: x, share: (x / total) * 100,
    })),
  };
}

/** The area at or above (`gte`) or at or below (`lte`) a value, and its share of the valid area. */
export function thresholdShare(p: RegionPixels, op: 'gte' | 'lte', value: number): { km2: number; share: number; validKm2: number } | null {
  let hit = 0, total = 0;
  eachValid(p, (v, a) => { total += a; if (op === 'gte' ? v >= value : v <= value) hit += a; });
  return total === 0 ? null : { km2: hit, share: (hit / total) * 100, validKm2: total };
}

function fmt(v: number): string {
  return Number.isInteger(v) ? v.toLocaleString('vi-VN') : Number(v.toPrecision(4)).toLocaleString('vi-VN');
}
