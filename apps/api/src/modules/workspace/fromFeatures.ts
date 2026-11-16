import type { Pool } from 'pg';
import { isGeoJsonGeometry } from '@webatlas/shared';
import { GeometryError, ValidationError } from '../../errors';
import { inTransaction } from '../../lib/transaction';
import type { CurrentUser } from '../../types/fastify';
import { bumpMap, lockMapForWrite } from './access';
import { NEXT_POSITION } from './freeLayers';

export const MAX_SAVED_FEATURES = 2000;
export const MAX_SAVED_FIELDS = 30;

type Kind = 'point' | 'line' | 'polygon';
const KIND_OF: Record<string, Kind> = {
  Point: 'point', MultiPoint: 'point', LineString: 'line', MultiLineString: 'line', Polygon: 'polygon', MultiPolygon: 'polygon',
};
const KIND_WORD: Record<Kind, string> = { point: 'Điểm', line: 'Đường', polygon: 'Vùng' };

export interface SavedFeature { geometry: { type: string; coordinates: unknown }; properties?: Record<string, unknown> | null }

/**
 * The fields a set of properties needs: every key (at most MAX_SAVED_FIELDS, `id` left out, names
 * cut to 63 characters). A field is a `number` when it holds at least one value and every value is
 * a JSON number; otherwise `text`.
 */
export function inferFields(props: Record<string, unknown>[]): { name: string; type: 'text' | 'number' }[] {
  const seen = new Map<string, { numeric: boolean; any: boolean }>();
  for (const p of props) {
    for (const [k, v] of Object.entries(p)) {
      const name = k.slice(0, 63);
      if (name.toLowerCase() === 'id') continue;
      if (!seen.has(name)) {
        if (seen.size >= MAX_SAVED_FIELDS) continue;
        seen.set(name, { numeric: true, any: false });
      }
      if (v === null || v === undefined) continue;
      const s = seen.get(name)!;
      s.any = true;
      if (typeof v !== 'number') s.numeric = false;
    }
  }
  return [...seen].map(([name, s]) => ({ name, type: s.any && s.numeric ? 'number' : 'text' }));
}

/** Properties kept to the declared fields: numbers as numbers, everything else as text. */
function shape(props: Record<string, unknown>, fields: { name: string; type: string }[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    const v = props[f.name] ?? Object.entries(props).find(([k]) => k.slice(0, 63) === f.name)?.[1];
    if (v === null || v === undefined) continue;
    out[f.name] = f.type === 'number' && typeof v === 'number' ? v : typeof v === 'object' ? JSON.stringify(v) : String(v);
  }
  return out;
}

/**
 * Save an analysis result's features to Bản của tôi (design A-7): into the caller's own map
 * (`mapId`, under its revision guard) or a new one titled `title`, as one free layer per geometry
 * kind (`<title> · Điểm|Đường|Vùng`). Every geometry is checked as a drawn feature's is (parsable,
 * valid, not empty) before anything is written; one transaction writes it all or nothing.
 */
export async function saveFeatures(
  pg: Pool, user: CurrentUser,
  input: { title: string; mapId?: string; expectedRevision?: number; features: SavedFeature[] }
): Promise<{ mapId: string; layerIds: string[]; revision: number }> {
  if (input.features.length > MAX_SAVED_FEATURES) {
    throw new ValidationError(`Tối đa ${MAX_SAVED_FEATURES.toLocaleString('vi-VN')} đối tượng mỗi lần lưu.`);
  }
  const groups = new Map<Kind, SavedFeature[]>();
  for (const [i, f] of input.features.entries()) {
    if (!isGeoJsonGeometry(f.geometry)) throw new GeometryError(`Đối tượng thứ ${i + 1} có hình không hợp lệ.`);
    const kind = KIND_OF[f.geometry.type];
    if (!kind) throw new GeometryError(`Không lưu được hình dạng ${String(f.geometry.type)}.`);
    groups.set(kind, [...(groups.get(kind) ?? []), f]);
  }

  return inTransaction(pg, async (client) => {
    let mapId = input.mapId;
    if (mapId) {
      await lockMapForWrite(client, mapId, user, input.expectedRevision ?? -1);
    } else {
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO workspace.maps (owner_id, title, description) VALUES ($1, $2, '') RETURNING id`, [user.id, input.title]
      );
      mapId = rows[0].id;
    }

    // Every geometry at once: the first that is invalid or empty refuses the save. Their GeoJSON
    // structure was checked before the transaction, so parsing here cannot fail.
    const { rows: bad } = await client.query<{ i: number }>(
      `SELECT i::int FROM (SELECT i, ST_GeomFromGeoJSON(e::text) AS g
                             FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY AS t(e, i)) s
        WHERE ST_IsEmpty(g) OR NOT ST_IsValid(g)
        ORDER BY i LIMIT 1`,
      [JSON.stringify(input.features.map((f) => f.geometry))]
    );
    if (bad[0]) throw new GeometryError(`Đối tượng thứ ${bad[0].i} có hình không hợp lệ.`);

    const layerIds: string[] = [];
    for (const [kind, features] of groups) {
      const props = features.map((f) => f.properties ?? {});
      const fields = inferFields(props);
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO workspace.map_layers (map_id, kind, title, position, style, geometry_type, fields)
         VALUES ($1, 'free', $2, ${NEXT_POSITION}, '{}'::jsonb, $3, $4::jsonb) RETURNING id`,
        [mapId, `${input.title} · ${KIND_WORD[kind]}`, kind, JSON.stringify(fields)]
      );
      await client.query(
        `INSERT INTO workspace.features (layer_id, geom, properties)
         SELECT $1, ST_Force2D(ST_SetSRID(ST_GeomFromGeoJSON(e->>'g'), 4326)), e->'p'
           FROM jsonb_array_elements($2::jsonb) e`,
        [rows[0].id, JSON.stringify(features.map((f, i) => ({ g: JSON.stringify(f.geometry), p: shape(props[i], fields) })))]
      );
      layerIds.push(rows[0].id);
    }
    return { mapId, layerIds, revision: await bumpMap(client, mapId) };
  });
}
