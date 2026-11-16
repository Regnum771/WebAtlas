import { useQueries, useQuery } from '@tanstack/react-query';
import { DICTIONARY, EDITABLE_LAYER_KEYS, type EditableLayerKey, type LayerRef, type RasterRef } from '@webatlas/shared';
import { useSession } from '../../../entities/session/model/session.store';
import * as ws from '../../my-maps/api/workspace.api';
import type { MapDetail } from '../../my-maps/api/workspace.api';
import { keys } from '../../my-maps/model/queries';

export type GeometryKind = 'point' | 'line' | 'polygon';

/** One layer a tool can read, as the layer pickers list it. */
export interface LayerOption {
  /** A stable string for the pickers' values. */
  value: string;
  ref: LayerRef;
  label: string;
  group: 'official' | 'personal';
  /** Null when the kind is not known up front (an imported layer). */
  geometry: GeometryKind | null;
  numericFields: { name: string; label: string }[];
  /** Set when the layer is listed but cannot be analysed here. */
  disabledReason?: string;
}

export const refKey = (ref: LayerRef): string =>
  ref.kind === 'official' ? `o:${ref.layerKey}` : `p:${ref.mapId}:${ref.layerId}`;

const GEOMETRY_OF: Record<string, GeometryKind> = {
  Point: 'point', MultiPoint: 'point', LineString: 'line', MultiLineString: 'line', Polygon: 'polygon', MultiPolygon: 'polygon',
};

function officialNumeric(key: EditableLayerKey): { name: string; label: string }[] {
  return DICTIONARY[key].attributes
    .filter((a) => a.valueType === 'number' && a.source === 'column')
    .map((a) => ({ name: a.name, label: a.label }));
}

/** The 8 official layers, named and typed from the data dictionary. */
export function officialOptions(): LayerOption[] {
  return EDITABLE_LAYER_KEYS.map((key) => ({
    value: refKey({ kind: 'official', layerKey: key }),
    ref: { kind: 'official', layerKey: key },
    label: DICTIONARY[key].name,
    group: 'official',
    geometry: GEOMETRY_OF[String(DICTIONARY[key].geometryType)] ?? null,
    numericFields: officialNumeric(key),
  }));
}

/**
 * The layers of the reader's own maps and the maps shared with them. Drawn, imported and
 * edit-copy layers can be analysed; a raster or a catalogue link is listed but disabled, with
 * what to do instead; annotation layers are left out.
 */
export function personalOptions(maps: MapDetail[]): LayerOption[] {
  const out: LayerOption[] = [];
  for (const m of maps) {
    for (const l of m.layers) {
      if (l.kind === 'annotation') continue;
      const ref: LayerRef = { kind: 'personal', mapId: m.id, layerId: l.id };
      const base = { value: refKey(ref), ref, label: `${m.title} › ${l.title}`, group: 'personal' as const };
      if (l.kind === 'raster') {
        out.push({ ...base, geometry: null, numericFields: [], disabledReason: 'Lớp raster — dùng Thống kê raster' });
      } else if (l.kind === 'catalogue') {
        out.push({ ...base, geometry: null, numericFields: [], disabledReason: 'Lớp liên kết Danh mục — sao chép vào Bản của tôi để phân tích' });
      } else if (l.kind === 'edit_copy' && l.layerKey && (EDITABLE_LAYER_KEYS as readonly string[]).includes(l.layerKey)) {
        const key = l.layerKey as EditableLayerKey;
        out.push({ ...base, geometry: GEOMETRY_OF[String(DICTIONARY[key].geometryType)] ?? null, numericFields: officialNumeric(key) });
      } else {
        out.push({
          ...base,
          geometry: (l.geometryType as GeometryKind | null) ?? null,
          numericFields: l.fields.filter((f) => f.type === 'number').map((f) => ({ name: f.name, label: f.name })),
        });
      }
    }
  }
  return out;
}

/** One raster Thống kê raster can read. */
export interface RasterOption { value: string; ref: RasterRef; label: string; group: 'terrain' | 'personal'; disabledReason?: string }

export const rasterKey = (ref: RasterRef): string =>
  ref.kind === 'terrain' ? `t:${ref.name}` : `p:${ref.mapId}:${ref.layerId}`;

/** The terrain rasters (atlas-data stage `terrain`), always listed; the API says when one is not built. */
export const TERRAIN_OPTIONS: RasterOption[] = ([
  ['dem', 'Độ cao (DEM)'], ['slope', 'Độ dốc'], ['aspect', 'Hướng dốc'],
] as const).map(([name, label]) => ({ value: `t:${name}`, ref: { kind: 'terrain', name }, label, group: 'terrain' }));

/** The raster layers of the reader's maps: one band can be analysed; images of several bands cannot yet. */
export function personalRasterOptions(maps: MapDetail[]): RasterOption[] {
  return maps.flatMap((m) => m.layers.filter((l) => l.kind === 'raster').map((l): RasterOption => {
    const ref: RasterRef = { kind: 'personal', mapId: m.id, layerId: l.id };
    const bands = Number((l.raster as { bands?: number } | null)?.bands ?? 1);
    return {
      value: rasterKey(ref), ref, label: `${m.title} › ${l.title}`, group: 'personal',
      ...(bands !== 1 ? { disabledReason: 'Ảnh nhiều kênh — chưa thống kê được' } : {}),
    };
  }));
}

/**
 * The layer options for the analysis forms. The personal group comes from the same queries as
 * Bản của tôi (keys.maps, keys.map), so it follows its changes; signed out, there is none.
 */
export function useLayerOptions(): { official: LayerOption[]; personal: LayerOption[]; rasters: RasterOption[]; loading: boolean } {
  const signedIn = useSession().status === 'authenticated';
  const lists = useQuery({ queryKey: keys.maps, queryFn: ws.listMaps, enabled: signedIn });
  const ids = signedIn && lists.data ? [...lists.data.mine, ...lists.data.sharedWithMe].map((m) => m.id) : [];
  const details = useQueries({
    queries: ids.map((id) => ({ queryKey: keys.map(id), queryFn: () => ws.getMap(id), staleTime: 60_000 })),
  });
  const maps = details.map((d) => d.data).filter((d): d is MapDetail => d !== undefined);
  return {
    official: officialOptions(),
    personal: signedIn ? personalOptions(maps) : [],
    rasters: [...TERRAIN_OPTIONS, ...(signedIn ? personalRasterOptions(maps) : [])],
    loading: signedIn && (lists.isLoading || details.some((d) => d.isLoading)),
  };
}
