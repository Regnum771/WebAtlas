/**
 * Commands that mutate the map view. This is the single contract shared by the
 * UI (buttons, search results) and the assistant's tool layer — both emit these,
 * and `features/map/model/mapCommands.ts` is the only code that executes them.
 *
 * Hand-written validation, no Zod: this module is imported by the browser bundle
 * and must not add a validator dependency to it.
 */
import { EDITABLE_LAYER_KEYS, type EditableLayerKey } from './index.js';
import { REGION_PROVINCE_CODES } from './region.js';
// Imported directly from layer-attributes.js, not via index.js: index.js itself
// re-exports this module, and routing through it would make LAYER_STATE_IDS'
// top-level initialization depend on module-cycle load order.
import { LAYER_ATTRIBUTE_MAP } from './layer-attributes.js';
import { isGeoJsonGeometry, countVertices, type GeoJsonGeometry } from './geometry.js';
import { isFloodScenarioId, type FloodScenarioId } from './flood.js';

export const MAP_COMMAND_KINDS = [
  'zoomToRegion',
  'zoomToFeature',
  'zoomTo',
  'resetView',
  'setLayerVisible',
  'setLayerOpacity',
  'setBasemap',
  'highlightFeatures',
  'clearHighlights',
  'showGeometries',
  'showRoi',
  'clearRoi',
  'proposeFeatureEdit',
  'showFloodScenario',
  'showEvacuationPlan',
  'clearFloodScenario',
] as const;

export type MapCommandKind = (typeof MAP_COMMAND_KINDS)[number];

export const BASEMAP_TYPES = ['street', 'satellite', 'dem'] as const;
export type BasemapName = (typeof BASEMAP_TYPES)[number];

/**
 * The two client-only administrative boundary layers: not editable data (no
 * EditableLayerKey/LAYER_ATTRIBUTE_MAP entry), but real rows in the layers
 * panel and real `layersState` ids in `MapModel`. Defined once here so
 * `layerDisplay.ts` (web) and `LAYER_STATE_IDS` below both read the same two
 * strings instead of each hand-typing them — see layer-attributes' terrain/dem
 * and legend-colour drift for what happens when a list like this gets copied.
 */
export const ADMIN_BOUNDARY_LAYER_STATE_IDS = ['layer_provinces_2026', 'layer_wards_2026'] as const;

/**
 * Basemap context layers: raster tiles served from GeoServer (OpenStreetMap data,
 * ODbL), each its own layer group with its own tile cache so they toggle
 * independently. Not editable data, but real rows in the layers panel and real
 * `layersState` ids — and deliberately valid command targets, so an assistant can
 * be asked to turn the roads off.
 */
export const BASEMAP_CONTEXT_LAYER_STATE_IDS = [
  'layer_bm_roads',
  'layer_bm_railways',
  'layer_bm_water',
  'layer_bm_landuse',
] as const;

/**
 * Lớp địa hình dẫn xuất từ DEM. Tách khỏi BASEMAP_CONTEXT_* vì đây không phải ngữ cảnh
 * nền OSM: nó sinh ra từ basemap.dem_region, và hàng xóm tương lai của nó là lớp đổ bóng
 * địa hình, không phải đường sá.
 *
 * Là mục tiêu lệnh hợp lệ, nên trợ lý bật/tắt được khi người dùng yêu cầu.
 */
export const TERRAIN_LAYER_STATE_IDS = ['layer_contours'] as const;

/**
 * Every valid `layerStateId`: the 8 editable layers' ids (derived from
 * LAYER_ATTRIBUTE_MAP, not hand-copied), the 2 admin-boundary ids, the 4
 * basemap context ids, and the terrain layer ids above.
 */
export const LAYER_STATE_IDS: readonly string[] = [
  ...Object.values(LAYER_ATTRIBUTE_MAP).map((info) => info.layerStateId),
  ...ADMIN_BOUNDARY_LAYER_STATE_IDS,
  ...BASEMAP_CONTEXT_LAYER_STATE_IDS,
  ...TERRAIN_LAYER_STATE_IDS,
];

function isLayerStateId(value: unknown): value is string {
  return typeof value === 'string' && LAYER_STATE_IDS.includes(value);
}

/**
 * A point the assistant wants drawn on the map. Coordinates, not feature ids:
 * every data tool already returns lonLat for the rows it reports, so the browser
 * needs no second lookup and the executor needs no WFS access.
 */
export interface HighlightPoint {
  lonLat: [number, number];
  label?: string;
}

/** Cap on one highlight command. Beyond this the map is noise, and a runaway
 *  tool result would push an unbounded payload through the route. */
export const MAX_HIGHLIGHT_POINTS = 50;

/** How a drawn result reads on the map: a feature the answer points at, a shape
 *  the user supplied, or a shape an analysis produced. */
export const RESULT_ROLES = ['highlight', 'input', 'result'] as const;
export type ResultRole = (typeof RESULT_ROLES)[number];

/** One shape to draw. Geometry travels inside the command, never through the
 *  model, so it costs no tokens — but it does cost payload, hence the caps. */
export interface ResultGeometry {
  geometry: GeoJsonGeometry;
  role: ResultRole;
  label?: string;
  layerKey?: EditableLayerKey;
  featureId?: string;
  /** A sequential class (0–4) for choropleth results; the map fills the shape by it. */
  tone?: 0 | 1 | 2 | 3 | 4;
}

export const MAX_RESULT_ITEMS = 200;
export const MAX_RESULT_VERTICES = 20_000;
/**
 * Toned items (choropleth cells and units from the analysis tools) have their own, larger budget:
 * a density grid holds up to 2,000 cells. The untoned budget above is unchanged, so the assistant's
 * commands keep the caps they have always had.
 */
export const MAX_TONED_ITEMS = 2_000;
export const MAX_TONED_VERTICES = 80_000;

/** Whether a list of result items fits both budgets: untoned and toned items are counted apart. */
function fitsBudgets(items: ResultGeometry[]): boolean {
  let plain = 0, plainV = 0, toned = 0, tonedV = 0;
  for (const i of items) {
    const n = countVertices(i.geometry);
    if (i.tone === undefined) { plain += 1; plainV += n; } else { toned += 1; tonedV += n; }
  }
  return plain <= MAX_RESULT_ITEMS && plainV <= MAX_RESULT_VERTICES && toned <= MAX_TONED_ITEMS && tonedV <= MAX_TONED_VERTICES;
}
export const MAX_SOURCE_DOCUMENT_LENGTH = 500;
export const MAX_SOURCE_PROVIDER_LENGTH = 200;

/** Keeps the leading items that fit both caps. The server calls this before
 *  building a command so it never emits one its own validator rejects. */
export function capResultItems(items: ResultGeometry[]): { items: ResultGeometry[]; truncated: boolean } {
  const kept: ResultGeometry[] = [];
  let plain = 0, plainV = 0, toned = 0, tonedV = 0;
  for (const item of items) {
    const n = countVertices(item.geometry);
    const isToned = item.tone !== undefined;
    const over = isToned
      ? toned >= MAX_TONED_ITEMS || tonedV + n > MAX_TONED_VERTICES
      : plain >= MAX_RESULT_ITEMS || plainV + n > MAX_RESULT_VERTICES;
    if (over) return { items: kept, truncated: true };
    kept.push(item);
    if (isToned) { toned += 1; tonedV += n; } else { plain += 1; plainV += n; }
  }
  return { items: kept, truncated: false };
}

const NOT_PROPOSABLE = new Set(['external_id', 'managing_unit']);
/** Columns an assistant proposal may touch: the layer's attributes minus `external_id`,
 *  which is identity, not data (the API's attributeSchema excludes it too), and minus
 *  `managing_unit`: a proposal never moves a feature to another unit (P1); that is done in
 *  the edit form's "Đơn vị chủ quản" field, which knows the user's jurisdiction. */
export function editableColumns(layerKey: EditableLayerKey): string[] {
  return Object.keys(LAYER_ATTRIBUTE_MAP[layerKey].attributes).filter((c) => !NOT_PROPOSABLE.has(c));
}

export interface FeatureEditProposal {
  kind: 'proposeFeatureEdit';
  layerKey: EditableLayerKey;
  featureId: string;
  name?: string;
  /** DB column → current value (as text). */
  current: Record<string, string | null>;
  /** Only the columns the proposal changes. */
  proposed: Record<string, string | null>;
  sourceDocument?: string;
  sourceProvider?: string;
}

export type MapCommand =
  | { kind: 'zoomToRegion'; provinceCode: string }
  | { kind: 'zoomToFeature'; layerKey: EditableLayerKey; featureId: string; lonLat: [number, number] }
  | { kind: 'zoomTo'; zoom: number }
  // Whole working region (all 6 provinces), not any single province — see
  // features/map/model/zoomScale.ts INITIAL_CENTER_4326/INITIAL_ZOOM, the same
  // view the app opens on. zoomToRegion always targets one provinceCode, so it
  // cannot express "back to the whole region".
  | { kind: 'resetView' }
  | { kind: 'setLayerVisible'; layerStateId: string; visible: boolean }
  | { kind: 'setLayerOpacity'; layerStateId: string; opacity: number }
  | { kind: 'setBasemap'; basemap: BasemapName }
  | { kind: 'highlightFeatures'; points: HighlightPoint[] }
  | { kind: 'clearHighlights' }
  | { kind: 'showGeometries'; items: ResultGeometry[]; fit?: boolean }
  /** The active ROI's outline on its own layer (Phase 4). `fit: 'ifOutside'` frames it
   *  only if it has left the viewport — used after a radius change (U-5). */
  | { kind: 'showRoi'; geometry: GeoJsonGeometry; label: string; fit?: boolean | 'ifOutside' }
  | { kind: 'clearRoi' }
  /** Opens the Kịch bản lũ dock on a scenario, at an hour, optionally playing. */
  | { kind: 'showFloodScenario'; scenarioId: FloodScenarioId; hour?: number; play?: boolean }
  | { kind: 'showEvacuationPlan'; scenarioId: FloodScenarioId }
  | { kind: 'clearFloodScenario' }
  | FeatureEditProposal;

function isLonLat(value: unknown): value is [number, number] {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    value.every((n) => typeof n === 'number' && Number.isFinite(n))
  );
}

function isLayerKey(value: unknown): value is EditableLayerKey {
  return typeof value === 'string' && (EDITABLE_LAYER_KEYS as readonly string[]).includes(value);
}

function isResultGeometry(value: unknown): value is ResultGeometry {
  if (typeof value !== 'object' || value === null) return false;
  const r = value as Record<string, unknown>;
  return (
    isGeoJsonGeometry(r.geometry) &&
    typeof r.role === 'string' &&
    (RESULT_ROLES as readonly string[]).includes(r.role) &&
    (r.label === undefined || typeof r.label === 'string') &&
    (r.layerKey === undefined || isLayerKey(r.layerKey)) &&
    (r.featureId === undefined || typeof r.featureId === 'string') &&
    (r.tone === undefined || (Number.isInteger(r.tone) && (r.tone as number) >= 0 && (r.tone as number) <= 4))
  );
}

function isValueRecord(value: unknown, allowed: string[]): value is Record<string, string | null> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  return Object.entries(value).every(
    ([k, v]) => allowed.includes(k) && (v === null || typeof v === 'string')
  );
}

function isOptionalText(value: unknown, max: number): boolean {
  return value === undefined || (typeof value === 'string' && value.length <= max);
}

/**
 * Runtime guard. The API validates assistant-produced commands with this before
 * sending them to the browser, so an out-of-region province code, an unknown
 * layer key (zoomToFeature), or an unknown layerStateId (setLayerVisible,
 * setLayerOpacity) never reaches the map.
 */
export function isMapCommand(value: unknown): value is MapCommand {
  if (typeof value !== 'object' || value === null) return false;
  const c = value as Record<string, unknown>;

  switch (c.kind) {
    case 'zoomToRegion':
      return (
        typeof c.provinceCode === 'string' &&
        (REGION_PROVINCE_CODES as readonly string[]).includes(c.provinceCode)
      );
    case 'zoomToFeature':
      return isLayerKey(c.layerKey) && typeof c.featureId === 'string' && isLonLat(c.lonLat);
    case 'zoomTo':
      return typeof c.zoom === 'number' && Number.isFinite(c.zoom);
    case 'resetView':
      return true;
    case 'setLayerVisible':
      return isLayerStateId(c.layerStateId) && typeof c.visible === 'boolean';
    case 'setLayerOpacity':
      return (
        isLayerStateId(c.layerStateId) &&
        typeof c.opacity === 'number' &&
        c.opacity >= 0 &&
        c.opacity <= 1
      );
    case 'setBasemap':
      return typeof c.basemap === 'string' && (BASEMAP_TYPES as readonly string[]).includes(c.basemap);
    case 'highlightFeatures':
      return (
        Array.isArray(c.points) &&
        c.points.length > 0 &&
        c.points.length <= MAX_HIGHLIGHT_POINTS &&
        c.points.every((p) => {
          if (typeof p !== 'object' || p === null) return false;
          const point = p as Record<string, unknown>;
          if (!isLonLat(point.lonLat)) return false;
          return point.label === undefined || typeof point.label === 'string';
        })
      );
    case 'clearHighlights':
      return true;
    case 'showGeometries': {
      if (!Array.isArray(c.items) || c.items.length === 0 || c.items.length > MAX_RESULT_ITEMS + MAX_TONED_ITEMS) return false;
      if (!c.items.every(isResultGeometry)) return false;
      return fitsBudgets(c.items as ResultGeometry[]) && (c.fit === undefined || typeof c.fit === 'boolean');
    }
    case 'showRoi':
      return (
        isGeoJsonGeometry(c.geometry) &&
        countVertices(c.geometry) <= MAX_RESULT_VERTICES &&
        typeof c.label === 'string' &&
        (c.fit === undefined || typeof c.fit === 'boolean' || c.fit === 'ifOutside')
      );
    case 'clearRoi':
      return true;
    case 'showFloodScenario':
      return (
        isFloodScenarioId(c.scenarioId) &&
        (c.hour === undefined || (Number.isInteger(c.hour) && (c.hour as number) >= 0)) &&
        (c.play === undefined || typeof c.play === 'boolean')
      );
    case 'showEvacuationPlan':
      return isFloodScenarioId(c.scenarioId);
    case 'clearFloodScenario':
      return true;
    case 'proposeFeatureEdit': {
      if (!isLayerKey(c.layerKey) || typeof c.featureId !== 'string') return false;
      const allowed = editableColumns(c.layerKey);
      return (
        isValueRecord(c.current, allowed) &&
        isValueRecord(c.proposed, allowed) &&
        Object.keys(c.proposed as object).length > 0 &&
        (c.name === undefined || typeof c.name === 'string') &&
        isOptionalText(c.sourceDocument, MAX_SOURCE_DOCUMENT_LENGTH) &&
        isOptionalText(c.sourceProvider, MAX_SOURCE_PROVIDER_LENGTH)
      );
    }
    default:
      return false;
  }
}
