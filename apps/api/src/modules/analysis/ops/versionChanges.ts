import { capResultItems, type AnalysisResult, type GeoJsonGeometry, type ResultGeometry, type Roi } from '@webatlas/shared';
import { CONTENT_EXCLUDED_KEYS, resolvedSql } from '@webatlas/versioning';
import { ValidationError } from '../../../errors';
import { simplifiedGeoJsonSql } from '../../../lib/resultGeometry';
import type { Queryable } from '../../assistant/tools/data/helpers';
import { resolveRoi } from '../../roi/resolve';
import type { VersionChangesInput } from '../schemas';
import { requireAreaWithin } from './common';

const TOOL = 'Thay đổi giữa hai phiên bản';
const MAX_ROWS = 2000;
const KIND_LABEL = { added: 'Thêm', deleted: 'Xoá', changed: 'Sửa' } as const;
/** Bookkeeping, plus the geometry, which is reported as "Đổi vị trí" instead of as an attribute. */
const NOT_ATTRIBUTES = new Set<string>([...CONTENT_EXCLUDED_KEYS, 'geom', 'deleted', 'external_id']);
const EXCLUDED_SQL = `ARRAY[${CONTENT_EXCLUDED_KEYS.map((k) => `'${k}'`).join(', ')}]::text[]`;

/** A version of this layer that is not a draft, or a 400. */
async function requireVersion(db: Queryable, layerKey: string, id: string): Promise<{ label: string }> {
  const { rows } = await db.query<{ label: string }>(
    `SELECT label FROM app.dataset_versions WHERE id = $1 AND layer_key = $2 AND draft_status IS NULL`, [id, layerKey]
  );
  if (!rows[0]) throw new ValidationError('Phiên bản không thuộc lớp này.');
  return rows[0];
}

/**
 * E5: what changed in one official layer between two of its versions, inside the region: the
 * features added, deleted and changed, and for a change the attributes that differ and whether
 * the feature moved. Both versions are resolved in full (resolvedSql) and compared by content,
 * the same comparison the draft rebase uses (rebase.ts changedFeatures); a feature counts when it
 * touches the region in either version. For rivers only the river entities (level 1) count.
 */
export async function versionChangesOp(db: Queryable, input: VersionChangesInput): Promise<AnalysisResult> {
  const { resolved, geojson } = await resolveRoi(db, input.roi as Roi);
  requireAreaWithin(resolved, TOOL);
  const from = await requireVersion(db, input.layerKey, input.fromVersionId);
  const to = await requireVersion(db, input.layerKey, input.toVersionId);
  const level = input.layerKey === 'rivers' ? 'feature_level' : '1';
  const select = `external_id::text AS ext, name::text AS name, geom, ${level} AS lvl,
                  to_jsonb(resolved) - ${EXCLUDED_SQL} AS content`;

  const { rows } = await db.query<{
    ext: string; name: string | null; before: Record<string, unknown> | null; after: Record<string, unknown> | null;
    moved: boolean | null; ag: GeoJsonGeometry | null; bg: GeoJsonGeometry | null;
  }>(
    `WITH reg AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON($3), 4326) AS g),
          a AS (${resolvedSql(input.layerKey, select, '$1')}),
          b AS (${resolvedSql(input.layerKey, select, '$2')})
     SELECT coalesce(a.ext, b.ext) AS ext, coalesce(b.name, a.name) AS name,
            a.content AS before, b.content AS after,
            CASE WHEN a.geom IS NOT NULL AND b.geom IS NOT NULL THEN NOT ST_Equals(a.geom, b.geom) END AS moved,
            ${simplifiedGeoJsonSql('a.geom')} AS ag, ${simplifiedGeoJsonSql('b.geom')} AS bg
       FROM a FULL JOIN b ON a.ext = b.ext, reg
      WHERE coalesce(a.lvl, b.lvl) = 1
        AND (a.ext IS NULL OR b.ext IS NULL OR a.content IS DISTINCT FROM b.content)
        AND ((a.geom && reg.g AND ST_Intersects(a.geom, reg.g)) OR (b.geom && reg.g AND ST_Intersects(b.geom, reg.g)))
      ORDER BY coalesce(b.name, a.name) NULLS LAST, coalesce(a.ext, b.ext)
      LIMIT ${MAX_ROWS + 1}`,
    [input.fromVersionId, input.toVersionId, geojson]
  );
  const truncated = rows.length > MAX_ROWS;
  const list = rows.slice(0, MAX_ROWS);

  const counts = { added: 0, deleted: 0, changed: 0 };
  const geoms: ResultGeometry[] = [];
  const table = list.map((r) => {
    const kind = r.before === null ? 'added' : r.after === null ? 'deleted' : 'changed';
    counts[kind] += 1;
    let what = '';
    if (kind === 'changed') {
      const keys = new Set([...Object.keys(r.before!), ...Object.keys(r.after!)]);
      const attrs = [...keys].filter((k) => !NOT_ATTRIBUTES.has(k) && JSON.stringify(r.before![k]) !== JSON.stringify(r.after![k]));
      what = [...attrs, ...(r.moved ? ['Đổi vị trí'] : [])].join(', ');
    }
    if (r.ag && kind !== 'added') geoms.push({ geometry: r.ag, role: 'input', label: `${r.name ?? r.ext} (trước)` });
    if (r.bg) geoms.push({ geometry: r.bg, role: 'highlight', ...(r.name ? { label: r.name } : {}) });
    return { name: r.name ?? `(mã ${r.ext})`, kind: KIND_LABEL[kind], what: what || (kind === 'changed' ? '—' : '') };
  });
  const capped = capResultItems([{ geometry: resolved.display, role: 'input', label: resolved.label }, ...geoms]);
  return {
    op: 'version_changes',
    summary: {
      'Từ phiên bản': from.label,
      'Đến phiên bản': to.label,
      'Thêm': counts.added,
      'Xoá': counts.deleted,
      'Sửa': counts.changed,
    },
    table: {
      columns: [
        { key: 'name', label: 'Đối tượng' },
        { key: 'kind', label: 'Thay đổi' },
        { key: 'what', label: 'Thuộc tính thay đổi' },
      ],
      rows: table,
    },
    geometries: capped.items,
    truncated: truncated || capped.truncated,
  };
}
