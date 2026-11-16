import { z } from 'zod';
import { EDITABLE_LAYER_KEYS, type EditableLayerKey, type GeoJsonGeometry, type LayerRef } from '@webatlas/shared';
import { REFERENCE_LAYER_KEYS } from '../../reference/registry';
import { RoiSchema } from '../roi/schema';
import { MAX_INPUT_VERTICES, geometryInput } from './geometryInput';

export { MAX_INPUT_VERTICES };

type GeometryType = GeoJsonGeometry['type'];
const ALL_TYPES: GeometryType[] = ['Point', 'MultiPoint', 'LineString', 'MultiLineString', 'Polygon', 'MultiPolygon'];

export const FeatureRef = z.object({
  layerKey: z.enum(EDITABLE_LAYER_KEYS),
  featureId: z.string().uuid('Mã đối tượng không hợp lệ'),
});
export type FeatureRefInput = z.infer<typeof FeatureRef>;

const radiusKm = z.number().gt(0, 'Bán kính phải lớn hơn 0').max(100, 'Bán kính tối đa 100 km');

export const ReferenceRef = z.object({
  referenceLayer: z.enum(REFERENCE_LAYER_KEYS),
  entityId: z.string().min(1, 'Thiếu mã thực thể'),
  radiusKm: radiusKm.optional(),
});
export type ReferenceRefInput = z.infer<typeof ReferenceRef>;

const exactlyOne = (v: { geometry?: unknown; feature?: unknown; reference?: unknown }) =>
  [v.geometry, v.feature, v.reference].filter((x) => x !== undefined).length === 1;
const EXACTLY_ONE =
  'Cần đúng một trong ba: geometry (hình vẽ), feature (đối tượng) hoặc reference (thực thể nền bản đồ)';

/**
 * buffer keeps its pre-ROI body: only the assistant's buffer_feature calls it since the
 * toolbar's radius replaced the Vùng đệm tool (spec D7, C-9). Its source still goes
 * through resolveRoi (ops/buffer.ts).
 */
export const BufferInput = z
  .object({
    geometry: geometryInput(ALL_TYPES).optional(),
    feature: FeatureRef.optional(),
    reference: ReferenceRef.optional(),
    radiusKm,
  })
  .refine(exactlyOne, EXACTLY_ONE);
export type BufferInput = z.infer<typeof BufferInput>;

/** One of the 8 official layers, or a vector layer of a personal map (G2). */
export const LayerRefSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('official'), layerKey: z.enum(EDITABLE_LAYER_KEYS) }),
  z.object({ kind: z.literal('personal'), mapId: z.string().uuid('Mã bản đồ không hợp lệ'), layerId: z.string().uuid('Mã lớp không hợp lệ') }),
]);
const official = (layerKey: EditableLayerKey): LayerRef => ({ kind: 'official', layerKey });

/**
 * `layers` (any LayerRef) or the older `layerKeys` (official only), which the assistant's tools
 * still send; either way the op sees `layers`.
 */
export const SelectWithinInput = z
  .object({
    roi: RoiSchema,
    layers: z.array(LayerRefSchema).min(1).max(10).optional(),
    layerKeys: z.array(z.enum(EDITABLE_LAYER_KEYS)).min(1).max(EDITABLE_LAYER_KEYS.length).optional(),
  })
  .refine((v) => (v.layers === undefined) !== (v.layerKeys === undefined), 'Cần đúng một trong hai: layers hoặc layerKeys')
  .transform(({ roi, layers, layerKeys }) => ({ roi, layers: layers ?? layerKeys!.map(official) }));
export type SelectWithinInput = z.infer<typeof SelectWithinInput>;

export const NearestInput = z
  .object({
    roi: RoiSchema,
    layer: LayerRefSchema.optional(),
    layerKey: z.enum(EDITABLE_LAYER_KEYS).optional(),
    k: z.number().int().min(1).max(25).default(5),
  })
  .refine((v) => (v.layer === undefined) !== (v.layerKey === undefined), 'Cần đúng một trong hai: layer hoặc layerKey')
  .transform(({ roi, layer, layerKey, k }) => ({ roi, k, layer: layer ?? official(layerKey!) }));
export type NearestInput = z.infer<typeof NearestInput>;

export const ProfileInput = z.object({
  roi: RoiSchema,
  samples: z.number().int().min(2).max(200).default(100),
});
export type ProfileInput = z.infer<typeof ProfileInput>;

export const ZonalInput = z.object({ roi: RoiSchema });
export type ZonalInput = z.infer<typeof ZonalInput>;

export const AdminSummaryInput = z.object({
  roi: RoiSchema,
  layer: LayerRefSchema,
  level: z.enum(['province', 'ward']),
  measure: z.enum(['count', 'length', 'area', 'sum', 'mean']),
  field: z.string().min(1).max(100).optional(),
});
export type AdminSummaryInput = z.infer<typeof AdminSummaryInput>;

export const RingsInput = z.object({
  roi: RoiSchema,
  distancesKm: z.array(z.number().gt(0, 'Khoảng cách phải lớn hơn 0').max(50, 'Mỗi vòng tối đa 50 km'))
    .min(2, 'Cần từ 2 đến 5 vòng').max(5, 'Cần từ 2 đến 5 vòng')
    .refine((d) => d.every((v, i) => i === 0 || v > d[i - 1]), 'Các khoảng cách phải tăng dần'),
  layers: z.array(LayerRefSchema).min(1).max(5),
});
export type RingsInput = z.infer<typeof RingsInput>;

export const DensityInput = z.object({
  roi: RoiSchema,
  layer: LayerRefSchema,
  cells: z.enum(['hex', 'square', 'ward']),
  sizeKm: z.union([z.literal(1), z.literal(2), z.literal(5), z.literal(10)]).default(5),
  measure: z.enum(['count', 'length', 'area', 'sum']),
  field: z.string().min(1).max(100).optional(),
});
export type DensityInput = z.infer<typeof DensityInput>;

export const ENRICH_COLUMNS = ['province', 'ward', 'elevation', 'nearest_river', 'flood_zone'] as const;
export const EnrichInput = z.object({
  roi: RoiSchema,
  layer: LayerRefSchema,
  columns: z.array(z.enum(ENRICH_COLUMNS)).min(1, 'Chọn ít nhất một thuộc tính')
    .transform((cs) => ENRICH_COLUMNS.filter((c) => cs.includes(c))),
});
export type EnrichInput = z.infer<typeof EnrichInput>;

export const VersionChangesInput = z.object({
  roi: RoiSchema,
  layerKey: z.enum(EDITABLE_LAYER_KEYS),
  fromVersionId: z.string().uuid('Mã phiên bản không hợp lệ'),
  toVersionId: z.string().uuid('Mã phiên bản không hợp lệ'),
});
export type VersionChangesInput = z.infer<typeof VersionChangesInput>;

export const NearestFacilityInput = z.object({
  roi: RoiSchema,
  target: z.union([z.object({ kind: z.literal('shelters') }), LayerRefSchema]),
  k: z.number().int().min(1).max(25).default(5),
});
export type NearestFacilityInput = z.infer<typeof NearestFacilityInput>;

const lonLat = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);
export const DistanceInput = z.object({
  roi: RoiSchema,
  to: z.union([
    z.object({ point: lonLat }),
    z.object({ feature: FeatureRef }),
    z.object({ personalFeature: z.object({ mapId: z.string().uuid(), layerId: z.string().uuid(), featureId: z.string().min(1).max(40) }) }),
  ]),
});
export type DistanceInput = z.infer<typeof DistanceInput>;

export const RasterRefSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('personal'), mapId: z.string().uuid(), layerId: z.string().uuid() }),
  z.object({ kind: z.literal('terrain'), name: z.enum(['dem', 'slope', 'aspect']) }),
]);
export const RasterStatsInput = z
  .object({
    roi: RoiSchema,
    raster: RasterRefSchema,
    mode: z.enum(['values', 'classes', 'threshold']),
    threshold: z.object({ op: z.enum(['gte', 'lte']), value: z.number().finite() }).optional(),
  })
  .refine((v) => v.mode !== 'threshold' || v.threshold !== undefined, 'Chế độ theo ngưỡng cần một ngưỡng');
export type RasterStatsInput = z.infer<typeof RasterStatsInput>;

export const SlopeAspectInput = z.object({ roi: RoiSchema });
export type SlopeAspectInput = z.infer<typeof SlopeAspectInput>;
