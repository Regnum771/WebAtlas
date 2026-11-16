import type { AnalysisResult, Roi } from '@webatlas/shared';
import type { Queryable } from '../../assistant/tools/data/helpers';
import { resolveRoi } from '../../roi/resolve';
import type { AnalysisContext } from '../layerSource';
import { readRegion } from '../raster/cog';
import { TERRAIN_MISSING, rasterSource } from '../raster/rasterSource';
import { classShares, eachValid, thresholdShare, valueStats } from '../raster/stats';
import type { SlopeAspectInput } from '../schemas';
import { requireAreaWithin, round2 } from './common';
import { classResult } from './rasterStats';

const TOOL = 'Độ dốc và hướng dốc';
/** The slope grades of Vietnamese land evaluation (cấp độ dốc), degrees. */
export const SLOPE_BREAKS = [0, 3, 8, 15, 20, 25, 90.0001];
export const SLOPE_LABELS = ['0–3°', '3–8°', '8–15°', '15–20°', '20–25°', '>25°'];
const DIRECTIONS = ['Bắc', 'Đông Bắc', 'Đông', 'Đông Nam', 'Nam', 'Tây Nam', 'Tây', 'Tây Bắc'];
/** Below this slope the ground counts as flat and has no aspect (the terrain stage leaves it nodata). */
export const FLAT_DEG = 1;

/**
 * G3: the region's slope by grade (area and share), its mean and maximum slope, and the share of
 * each of the eight aspect directions, with flat ground (slope under 1°) apart.
 */
export async function slopeAspectOp(db: Queryable, input: SlopeAspectInput, ctx: AnalysisContext): Promise<AnalysisResult> {
  const { resolved } = await resolveRoi(db, input.roi as Roi);
  requireAreaWithin(resolved, TOOL);
  const slope = await rasterSource(db, { kind: 'terrain', name: 'slope' }, ctx);
  const aspect = await rasterSource(db, { kind: 'terrain', name: 'aspect' }, ctx);
  const base = { op: 'slope_aspect' as const, geometries: [{ geometry: resolved.display, role: 'input' as const, label: resolved.label }] };
  if (!slope.path || !aspect.path) return { ...base, summary: { 'Trạng thái': TERRAIN_MISSING } };
  const sp = await readRegion(slope.path, resolved.display);
  const ap = await readRegion(aspect.path, resolved.display);
  const grades = sp && classShares(sp, { breaks: SLOPE_BREAKS, labels: SLOPE_LABELS });
  const s = sp && valueStats(sp);
  if (!sp || !grades || !s) return { ...base, summary: { 'Trạng thái': 'Vùng phân tích không có dữ liệu độ dốc.' } };

  const flat = thresholdShare(sp, 'lte', FLAT_DEG)!;
  const byDir = new Array(8).fill(0);
  let aspectKm2 = 0;
  if (ap) eachValid(ap, (deg, a) => { byDir[Math.round((((deg % 360) + 360) % 360) / 45) % 8] += a; aspectKm2 += a; });
  // Directions share the sloping part of the region; flat ground is its own share of the whole.
  const sloping = 100 - flat.share;
  const directions = Object.fromEntries(DIRECTIONS.map((d, i) => [
    `Hướng ${d} (%)`, aspectKm2 > 0 ? round2((byDir[i] / aspectKm2) * sloping) : 0,
  ]));
  return {
    ...base,
    summary: {
      'Độ dốc trung bình (°)': round2(s.mean),
      'Độ dốc lớn nhất (°)': round2(s.max),
      'Độ phân giải dùng (m)': Math.round(sp.resolutionM),
      'Bằng phẳng, dốc dưới 1° (%)': round2(flat.share),
      ...directions,
    },
    ...classResult(grades.classes, 'Cấp độ dốc', '°'),
    ...(slope.attribution ? { attribution: slope.attribution } : {}),
  };
}
