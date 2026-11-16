import type { EditableLayerKey, LayerRef } from '@webatlas/shared';
import { AppError, NotFoundError, ValidationError } from '../../errors';
import { getLayer } from '../../layers/registry';
import type { CurrentUser } from '../../types/fastify';
import { LAYER_LABELS, entityPredicate, layerView, type Queryable } from '../assistant/tools/data/helpers';
import { editCopyQuerySource } from '../layers/repository';
import { assertCanRead } from '../workspace/access';
import { draftOf } from '../workspace/editCopies';
import { LAYER_NOT_FOUND } from '../workspace/freeLayers';
import { editCopyColumns, inferredColumns } from '../workspace/layerTable';

export const SIGN_IN_FOR_PERSONAL = 'Đăng nhập để phân tích lớp cá nhân.';
export const NOT_VECTOR = 'Lớp này không phải lớp vector.';

/**
 * A layer an analysis reads, as SQL. `with` defines the CTE named `alias` with the columns
 * `id text, name text, geom geometry(4326), props jsonb`, whatever the layer's kind: an official
 * layer's `_active` view (its entity rows only), a free layer's `workspace.features`, or an edit
 * copy's resolved rows through `workspace.edit_copy_rows`. It also has `province_codes` and
 * `ward_codes`, stamped on official rows and NULL on personal ones. Its parameters are numbered from the
 * `firstParam` the caller passed, and only registry names and fixed SQL are interpolated.
 */
export interface LayerSource {
  with: string;
  params: unknown[];
  /** Vietnamese, for summaries and table headers. */
  label: string;
  /** Number-valued properties, for sums, means and enrich. */
  numericFields: string[];
  ref: LayerRef;
}

export interface AnalysisContext { user: CurrentUser | null }

function officialSource(key: EditableLayerKey, alias: string): LayerSource {
  const def = getLayer(key);
  const attrs = def.attributeColumns.map((c) => `'${c}', v.${c}`).join(', ');
  const numericFields = editCopyColumns(def).filter((c) => c.type === 'number').map((c) => c.name);
  return {
    with: `${alias} AS (
             SELECT v.id::text AS id, v.name::text AS name, v.geom, jsonb_build_object(${attrs}) AS props,
                    v.province_codes, v.ward_codes
               FROM ${layerView(key)} v
              WHERE v.geom IS NOT NULL AND ${entityPredicate(key, 'v.')}
           )`,
    params: [],
    label: LAYER_LABELS[key],
    numericFields,
    ref: { kind: 'official', layerKey: key },
  };
}

/**
 * Resolves a layer reference. A personal one needs a signed-in user who may read its map; anyone
 * else gets the map's own 404, so a stranger cannot tell a private map from a missing one.
 */
export async function layerSource(
  db: Queryable, ref: LayerRef, ctx: AnalysisContext, alias: string, firstParam: number
): Promise<LayerSource> {
  if (ref.kind === 'official') return officialSource(ref.layerKey, alias);
  if (!ctx.user) throw new AppError(401, 'UNAUTHENTICATED', SIGN_IN_FOR_PERSONAL);
  await assertCanRead(db, ref.mapId, ctx.user);
  const { rows } = await db.query<{
    kind: string; title: string; mapTitle: string; fields: { name: string; type: string }[] | null;
    layerKey: string | null; draftId: string | null;
  }>(
    `SELECT l.kind, l.title, m.title AS "mapTitle", l.fields, l.layer_key AS "layerKey", l.draft_id AS "draftId"
       FROM workspace.map_layers l JOIN workspace.maps m ON m.id = l.map_id
      WHERE l.id = $1 AND l.map_id = $2`,
    [ref.layerId, ref.mapId]
  );
  const layer = rows[0];
  if (!layer) throw new NotFoundError(LAYER_NOT_FOUND);
  const label = `${layer.mapTitle} › ${layer.title}`;
  const p = (i: number) => `$${firstParam + i}`;

  if (layer.kind === 'free') {
    const declared = layer.fields ?? [];
    const columns = declared.length > 0 ? declared : await inferredColumns(db, ref.layerId);
    const textField = columns.find((c) => c.type === 'text')?.name ?? null;
    return {
      with: `${alias} AS (
               SELECT f.id::text AS id, ${textField === null ? 'NULL::text' : `f.properties->>${p(1)}`} AS name,
                      f.geom, coalesce(f.properties, '{}'::jsonb) AS props,
                      NULL::text[] AS province_codes, NULL::text[] AS ward_codes
                 FROM workspace.features f
                WHERE f.layer_id = ${p(0)}::uuid AND f.geom IS NOT NULL
             )`,
      params: textField === null ? [ref.layerId] : [ref.layerId, textField],
      label,
      numericFields: columns.filter((c) => c.type === 'number').map((c) => c.name),
      ref,
    };
  }
  if (layer.kind === 'edit_copy') {
    const def = getLayer(layer.layerKey!);
    const draftId = draftOf({ id: ref.layerId, layerKey: layer.layerKey!, draftId: layer.draftId });
    const src = editCopyQuerySource(def, draftId, firstParam);
    // editCopyQuerySource defines `src` and `r(id, properties, geom)`; name them for this alias so
    // two edit copies can sit in one statement.
    const renamed = src.with.replace(/\bsrc\b/g, `${alias}_src`).replace(/\br AS NOT MATERIALIZED/, `${alias}_r AS NOT MATERIALIZED`);
    return {
      with: `${renamed},
             ${alias} AS (
               SELECT r.id::text AS id, r.properties->>'name' AS name, r.geom, r.properties AS props,
                      NULL::text[] AS province_codes, NULL::text[] AS ward_codes
                 FROM ${alias}_r r WHERE r.geom IS NOT NULL
             )`,
      params: src.params,
      label,
      numericFields: editCopyColumns(def).filter((c) => c.type === 'number').map((c) => c.name),
      ref,
    };
  }
  throw new ValidationError(NOT_VECTOR);
}
