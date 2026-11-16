import type { ResolvedRoi } from '@webatlas/shared';
import { formatKm2 } from './format';

export const ROI_TOOLS = [
  'select_within', 'zonal_elevation', 'elevation_profile', 'nearest',
  'admin_summary', 'density', 'enrich', 'version_changes', 'nearest_facility', 'rings', 'distance',
  'raster_stats', 'slope_aspect',
] as const;
export type RoiTool = (typeof ROI_TOOLS)[number];

/** The area tools sharing the DEM statistics' 5,000 km² ceiling (design "Shared rules"), named as in the limit message. */
const BOUNDED_AREA_TOOLS: Partial<Record<RoiTool, string>> = {
  zonal_elevation: 'thống kê độ cao',
  admin_summary: 'thống kê theo đơn vị hành chính',
  density: 'mật độ',
  enrich: 'gắn thuộc tính',
  version_changes: 'thay đổi giữa hai phiên bản',
  raster_stats: 'thống kê raster',
  slope_aspect: 'độ dốc và hướng dốc',
};

/** Mirrors apps/api/src/modules/analysis/ops/zonalElevation.ts's ceiling (spec C-3). */
export const MAX_ZONAL_AREA_KM2 = 5000;

export type Availability = { enabled: true } | { enabled: false; reason: string };

const ON: Availability = { enabled: true };
const off = (reason: string): Availability => ({ enabled: false, reason });

/**
 * Spec §8's availability table as one pure function (FR-7). Every disabled reason names
 * what would enable the tool (U-10).
 */
export function toolAvailability(tool: RoiTool, roi: ResolvedRoi | null): Availability {
  if (!roi) return off('Chưa có vùng phân tích');
  const bounded = BOUNDED_AREA_TOOLS[tool];
  if (bounded) {
    if (roi.kind !== 'area') return off('Cần một vùng — thêm bán kính');
    const areaKm2 = (roi.measure as { areaKm2: number }).areaKm2;
    return areaKm2 > MAX_ZONAL_AREA_KM2
      ? off(`Vùng ${formatKm2(areaKm2)} km² vượt giới hạn ${formatKm2(MAX_ZONAL_AREA_KM2)} km² của ${bounded}`)
      : ON;
  }
  switch (tool) {
    case 'select_within':
      return roi.kind === 'area' ? ON : off(`Thêm bán kính để dùng cho ${roi.kind === 'line' ? 'đường' : 'điểm'} này`);
    case 'elevation_profile':
      return roi.kind === 'line' ? ON : off('Cần một đường, ví dụ một con sông');
    default:
      // Gần nhất, Cơ sở gần nhất, Vùng đệm nhiều vòng and Khoảng cách take any region.
      return ON;
  }
}
