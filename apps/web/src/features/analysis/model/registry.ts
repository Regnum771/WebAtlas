import type { RoiTool } from '../../roi/model/toolAvailability';
import { ANALYSIS_TOOL_LABELS } from './tools';

/**
 * The analysis menu's groups, in menu order (design "The tool menu"). Groups with no tool yet are
 * listed so that later sub-projects (A2–A6) only add entries to ANALYSIS_TOOLS; the menu skips a
 * group that has none.
 */
export const ANALYSIS_GROUPS = [
  { id: 'trong-vung', label: 'Trong vùng' },
  { id: 'khoang-cach', label: 'Khoảng cách' },
  { id: 'dia-hinh', label: 'Địa hình và dòng chảy' },
  { id: 'raster', label: 'Raster' },
  { id: 'thien-tai', label: 'Thiên tai' },
  { id: 'thoi-gian', label: 'Theo thời gian' },
] as const;
export type AnalysisGroupId = (typeof ANALYSIS_GROUPS)[number]['id'];

export interface AnalysisToolEntry { tool: RoiTool; group: AnalysisGroupId; label: string }

/** Every analysis tool, in menu order within its group. */
export const ANALYSIS_TOOLS: readonly AnalysisToolEntry[] = (
  [
    ['select_within', 'trong-vung'],
    ['admin_summary', 'trong-vung'],
    ['density', 'trong-vung'],
    ['enrich', 'trong-vung'],
    ['version_changes', 'trong-vung'],
    ['nearest', 'khoang-cach'],
    ['nearest_facility', 'khoang-cach'],
    ['rings', 'khoang-cach'],
    ['distance', 'khoang-cach'],
    ['zonal_elevation', 'dia-hinh'],
    ['slope_aspect', 'dia-hinh'],
    ['elevation_profile', 'dia-hinh'],
    ['raster_stats', 'raster'],
  ] as const
).map(([tool, group]) => ({ tool, group, label: ANALYSIS_TOOL_LABELS[tool] }));

/** The groups that have tools, each with its tools, in menu order. */
export function menuGroups(): { id: AnalysisGroupId; label: string; tools: AnalysisToolEntry[] }[] {
  return ANALYSIS_GROUPS
    .map((g) => ({ id: g.id, label: g.label, tools: ANALYSIS_TOOLS.filter((t) => t.group === g.id) }))
    .filter((g) => g.tools.length > 0);
}
