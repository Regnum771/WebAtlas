import type { AnalysisOp, EditableLayerKey, LayerRef, RasterRef, Roi } from '@webatlas/shared';
import type { RoiTool } from '../../roi/model/toolAvailability';

/** Every op keeps its label: result cards and the print page name results by op. */
export const ANALYSIS_TOOL_LABELS: Record<AnalysisOp, string> = {
  buffer: 'Vùng đệm',
  select_within: 'Chọn trong vùng',
  nearest: 'Gần nhất',
  elevation_profile: 'Trắc diện độ cao',
  zonal_elevation: 'Thống kê độ cao',
  admin_summary: 'Thống kê theo đơn vị hành chính',
  density: 'Mật độ',
  enrich: 'Gắn thuộc tính',
  version_changes: 'Thay đổi giữa hai phiên bản',
  nearest_facility: 'Cơ sở gần nhất',
  rings: 'Vùng đệm nhiều vòng',
  distance: 'Khoảng cách',
  raster_stats: 'Thống kê raster',
  slope_aspect: 'Độ dốc và hướng dốc',
};

/** The "to" of Khoảng cách, picked on the map: a point, an official feature, or a personal one. */
export type DistanceTarget =
  | { point: [number, number]; label: string }
  | { feature: { layerKey: EditableLayerKey; featureId: string }; label: string }
  | { personalFeature: { mapId: string; layerId: string; featureId: string }; label: string };

export type AdminMeasure = 'count' | 'length' | 'area' | 'sum' | 'mean';
export type DensityMeasure = 'count' | 'length' | 'area' | 'sum';
export type EnrichColumn = 'province' | 'ward' | 'elevation' | 'nearest_river' | 'flood_zone';
export const ENRICH_COLUMNS: { key: EnrichColumn; label: string }[] = [
  { key: 'province', label: 'Tỉnh' },
  { key: 'ward', label: 'Xã' },
  { key: 'elevation', label: 'Độ cao' },
  { key: 'nearest_river', label: 'Sông gần nhất và khoảng cách' },
  { key: 'flood_zone', label: 'Vùng ngập lụt' },
];

/** Every tool's parameters, in one object so switching tools keeps what the reader chose. */
export interface AnalysisParams {
  /** Chọn trong vùng's layers. */
  layers: LayerRef[];
  /** The one layer of Gần nhất, the two Thống kê, Mật độ and Gắn thuộc tính. */
  layer: LayerRef;
  k: number;
  samples: number;
  level: 'province' | 'ward';
  adminMeasure: AdminMeasure;
  densityMeasure: DensityMeasure;
  field: string | null;
  cells: 'hex' | 'square' | 'ward';
  sizeKm: 1 | 2 | 5 | 10;
  columns: EnrichColumn[];
  versionLayerKey: EditableLayerKey;
  fromVersionId: string | null;
  toVersionId: string | null;
  target: { kind: 'shelters' } | LayerRef;
  /** Vùng đệm nhiều vòng's distances as typed, "1, 3, 5". */
  distancesText: string;
  ringLayers: LayerRef[];
  to: DistanceTarget | null;
  raster: RasterRef;
  rasterMode: 'values' | 'classes' | 'threshold';
  thresholdOp: 'gte' | 'lte';
  /** As typed; a number once valid. */
  thresholdText: string;
}

const DAMS: LayerRef = { kind: 'official', layerKey: 'dams' };

export const DEFAULT_PARAMS: AnalysisParams = {
  layers: [DAMS], layer: DAMS, k: 5, samples: 100,
  level: 'ward', adminMeasure: 'count', densityMeasure: 'count', field: null,
  cells: 'hex', sizeKm: 5, columns: ['province', 'ward', 'nearest_river'],
  versionLayerKey: 'dams', fromVersionId: null, toVersionId: null,
  target: { kind: 'shelters' }, distancesText: '1, 3, 5', ringLayers: [DAMS], to: null,
  raster: { kind: 'terrain', name: 'dem' }, rasterMode: 'values', thresholdOp: 'gte', thresholdText: '',
};

/** The threshold typed for Thống kê raster, accepting a decimal comma. */
export function parseThreshold(text: string): number | null {
  const t = text.trim().replace(',', '.');
  return t !== '' && Number.isFinite(Number(t)) ? Number(t) : null;
}

/** The distances typed for Vùng đệm nhiều vòng, or the reason they cannot be used. */
export function parseDistances(text: string): { km: number[] } | { error: string } {
  // As for a typed "lat, lon": with a semicolon the values are split on it and a comma is a
  // decimal comma ("0,5; 2"); otherwise commas and spaces separate them ("1, 3, 5").
  const parts = (text.includes(';') ? text.split(';') : text.split(/[,\s]+/)).map((p) => p.trim()).filter(Boolean);
  const km = parts.map((p) => Number(p.replace(',', '.')));
  if (km.some((n) => !Number.isFinite(n) || n <= 0)) return { error: 'Khoảng cách phải là số lớn hơn 0.' };
  if (km.length < 2 || km.length > 5) return { error: 'Cần từ 2 đến 5 khoảng cách.' };
  if (km.some((n) => n > 50)) return { error: 'Mỗi vòng tối đa 50 km.' };
  if (km.some((n, i) => i > 0 && n <= km[i - 1])) return { error: 'Các khoảng cách phải tăng dần.' };
  return { km };
}

/** Why Chạy is disabled for these parameters, or null when the tool can run. */
export function paramsProblem(tool: RoiTool, p: AnalysisParams): string | null {
  switch (tool) {
    case 'select_within': return p.layers.length === 0 ? 'Chọn ít nhất một lớp.' : null;
    case 'admin_summary': return (p.adminMeasure === 'sum' || p.adminMeasure === 'mean') && !p.field ? 'Chọn trường số.' : null;
    case 'density': return p.densityMeasure === 'sum' && !p.field ? 'Chọn trường số.' : null;
    case 'enrich': return p.columns.length === 0 ? 'Chọn ít nhất một thuộc tính.' : null;
    case 'version_changes':
      if (!p.fromVersionId || !p.toVersionId) return 'Chọn hai phiên bản.';
      return p.fromVersionId === p.toVersionId ? 'Chọn hai phiên bản khác nhau.' : null;
    case 'rings': {
      const d = parseDistances(p.distancesText);
      if ('error' in d) return d.error;
      return p.ringLayers.length === 0 ? 'Chọn ít nhất một lớp.' : null;
    }
    case 'distance': return p.to ? null : 'Chọn điểm đến trên bản đồ.';
    case 'raster_stats':
      return p.rasterMode === 'threshold' && parseThreshold(p.thresholdText) === null ? 'Nhập ngưỡng là một số.' : null;
    default: return null;
  }
}

/** The request body: the ROI as it is, plus the tool's own parameters (spec §8). */
export function buildInput(tool: RoiTool, params: AnalysisParams, roi: Roi): object {
  const p = params;
  switch (tool) {
    case 'select_within': return { roi, layers: p.layers };
    case 'nearest': return { roi, layer: p.layer, k: p.k };
    case 'elevation_profile': return { roi, samples: p.samples };
    case 'zonal_elevation': return { roi };
    case 'admin_summary':
      return { roi, layer: p.layer, level: p.level, measure: p.adminMeasure, ...(p.field && (p.adminMeasure === 'sum' || p.adminMeasure === 'mean') ? { field: p.field } : {}) };
    case 'density':
      return { roi, layer: p.layer, cells: p.cells, sizeKm: p.sizeKm, measure: p.densityMeasure, ...(p.field && p.densityMeasure === 'sum' ? { field: p.field } : {}) };
    case 'enrich': return { roi, layer: p.layer, columns: p.columns };
    case 'version_changes': return { roi, layerKey: p.versionLayerKey, fromVersionId: p.fromVersionId, toVersionId: p.toVersionId };
    case 'nearest_facility': return { roi, target: p.target, k: p.k };
    case 'rings': {
      const d = parseDistances(p.distancesText);
      return { roi, distancesKm: 'km' in d ? d.km : [], layers: p.ringLayers };
    }
    case 'distance': {
      const { label: _label, ...to } = p.to ?? { point: [0, 0], label: '' };
      return { roi, to };
    }
    case 'raster_stats':
      return {
        roi, raster: p.raster, mode: p.rasterMode,
        ...(p.rasterMode === 'threshold' ? { threshold: { op: p.thresholdOp, value: parseThreshold(p.thresholdText) ?? 0 } } : {}),
      };
    case 'slope_aspect': return { roi };
  }
}
