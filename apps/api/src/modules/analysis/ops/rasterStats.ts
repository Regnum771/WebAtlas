import type { AnalysisLegend, AnalysisResult, Roi, Tone } from '@webatlas/shared';
import type { Queryable } from '../../assistant/tools/data/helpers';
import { resolveRoi } from '../../roi/resolve';
import type { AnalysisContext } from '../layerSource';
import { readRegion } from '../raster/cog';
import { TERRAIN_MISSING, rasterSource } from '../raster/rasterSource';
import { classShares, thresholdShare, valueStats, type ClassShare } from '../raster/stats';
import type { RasterStatsInput } from '../schemas';
import { requireAreaWithin, roundSig, round2 } from './common';

const TOOL = 'Thống kê raster';
const fmt = (v: number) => roundSig(v, 4);

/** Tones spread over the classes in order (a sequential ramp, 1–4; tone 0 is "nothing"). */
export function classLegend(classes: ClassShare[], label: string, unit?: string): AnalysisLegend {
  const n = classes.length;
  const toneAt = (i: number) => (n === 1 ? 4 : 1 + Math.round((i * 3) / (n - 1))) as Tone;
  return { label, ...(unit ? { unit } : {}), classes: classes.map((c, i) => ({ tone: toneAt(i), min: fmt(c.min), max: fmt(c.max) })) };
}

/** The class table, chart and legend shared by Thống kê raster and Độ dốc và hướng dốc. */
export function classResult(classes: ClassShare[], label: string, unit?: string) {
  return {
    table: {
      columns: [
        { key: 'cls', label: 'Lớp' },
        { key: 'km2', label: 'Diện tích', unit: 'km²', numeric: true },
        { key: 'share', label: 'Tỉ lệ', unit: '%', numeric: true },
      ],
      rows: classes.map((c) => ({ cls: c.label, km2: round2(c.km2), share: round2(c.share) })),
    },
    chart: { kind: 'bar' as const, label: `Diện tích theo lớp — ${label}`, unit: 'km²', categoryKey: 'cls', valueKey: 'km2' },
    legend: classLegend(classes, label, unit),
  };
}

/**
 * G1: a single-band raster over the region, read from its COG in the API (A3 R-1): its values
 * (area-weighted minimum, maximum, mean, standard deviation, a histogram), or mật độ by class or
 * against a threshold. Every figure is per area, so pixels of a 4326 raster near the region's
 * north count for a little less than those near its south.
 */
export async function rasterStatsOp(db: Queryable, input: RasterStatsInput, ctx: AnalysisContext): Promise<AnalysisResult> {
  const { resolved } = await resolveRoi(db, input.roi as Roi);
  const regionKm2 = requireAreaWithin(resolved, TOOL);
  const src = await rasterSource(db, input.raster, ctx);
  const base = { op: 'raster_stats' as const, geometries: [{ geometry: resolved.display, role: 'input' as const, label: resolved.label }] };
  if (!src.path) return { ...base, summary: { 'Raster': src.label, 'Trạng thái': TERRAIN_MISSING } };
  const px = await readRegion(src.path, resolved.display);
  if (!px) return { ...base, summary: { 'Raster': src.label, 'Trạng thái': 'Vùng phân tích không chạm raster này.' } };

  const head: Record<string, string | number> = {
    'Raster': src.label,
    'Độ phân giải dùng (m)': Math.round(px.resolutionM),
    ...(px.level > 0 ? { 'Ghi chú': 'Vùng lớn: tính trên ảnh thu nhỏ' } : {}),
  };
  const u = src.unit ? ` (${src.unit})` : '';
  const attribution = src.attribution;
  const none = { ...base, summary: { ...head, 'Trạng thái': 'Không có điểm ảnh có dữ liệu trong vùng.' }, ...(attribution ? { attribution } : {}) };

  if (input.mode === 'values') {
    const s = valueStats(px);
    if (!s) return none;
    return {
      ...base,
      summary: {
        ...head,
        [`Thấp nhất${u}`]: fmt(s.min), [`Cao nhất${u}`]: fmt(s.max), [`Trung bình${u}`]: fmt(s.mean), [`Độ lệch chuẩn${u}`]: fmt(s.std),
        'Diện tích có dữ liệu (km²)': round2(s.validKm2), 'Tỉ lệ vùng có dữ liệu (%)': round2((s.validKm2 / regionKm2) * 100),
      },
      table: {
        columns: [{ key: 'bin', label: `Khoảng giá trị${u}` }, { key: 'km2', label: 'Diện tích', unit: 'km²', numeric: true }],
        rows: s.histogram.map((b) => ({ bin: `${fmt(b.from)}–${fmt(b.to)}`, km2: round2(b.km2) })),
      },
      chart: { kind: 'bar', label: `Phân bố giá trị — ${src.label}`, unit: 'km²', categoryKey: 'bin', valueKey: 'km2' },
      ...(attribution ? { attribution } : {}),
    };
  }
  if (input.mode === 'classes') {
    const c = classShares(px);
    if (!c) return none;
    return {
      ...base,
      summary: { ...head, 'Số lớp': c.classes.length, 'Cách chia': c.kind === 'values' ? 'Mỗi giá trị một lớp' : '5 khoảng đều nhau' },
      ...classResult(c.classes, src.label, src.unit ?? undefined),
      ...(attribution ? { attribution } : {}),
    };
  }
  const t = thresholdShare(px, input.threshold!.op, input.threshold!.value);
  if (!t) return none;
  const sign = input.threshold!.op === 'gte' ? '≥' : '≤';
  return {
    ...base,
    summary: {
      ...head,
      [`Diện tích ${sign} ${input.threshold!.value}${src.unit ? ` ${src.unit}` : ''} (km²)`]: round2(t.km2),
      'Tỉ lệ trong phần có dữ liệu (%)': round2(t.share),
      'Diện tích có dữ liệu (km²)': round2(t.validKm2),
    },
    ...(attribution ? { attribution } : {}),
  };
}
