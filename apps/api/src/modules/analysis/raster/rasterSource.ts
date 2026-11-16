import { existsSync } from 'node:fs';
import path from 'node:path';
import type { RasterRef } from '@webatlas/shared';
import { terrainDir } from '../../../config/env';
import { AppError, NotFoundError, ValidationError } from '../../../errors';
import type { Queryable } from '../../assistant/tools/data/helpers';
import { assertCanRead } from '../../workspace/access';
import { resolveInStore } from '../../workspace/fileStore';
import { LAYER_NOT_FOUND } from '../../workspace/freeLayers';
import { SIGN_IN_FOR_PERSONAL, type AnalysisContext } from '../layerSource';

export const NOT_RASTER = 'Lớp này không phải lớp raster.';
export const MULTI_BAND = 'Ảnh nhiều kênh — chưa thống kê được.';
export const TERRAIN_MISSING = 'Chưa có dữ liệu địa hình (chạy atlas:build -- --only terrain)';

const TERRAIN = {
  dem: { label: 'Độ cao (DEM)', unit: 'm' },
  slope: { label: 'Độ dốc', unit: '°' },
  aspect: { label: 'Hướng dốc', unit: '°' },
} as const;

/** A raster to read: its file (null when a terrain raster is not built), label and unit. */
export interface RasterSource { path: string | null; label: string; unit: string | null; attribution?: string }

/**
 * Resolves a raster reference. A personal raster needs a signed-in user who may read its map (the
 * map's own 404 otherwise, as layerSource), a raster layer, and one band.
 */
export async function rasterSource(db: Queryable, ref: RasterRef, ctx: AnalysisContext): Promise<RasterSource> {
  if (ref.kind === 'terrain') {
    const file = path.join(terrainDir(), `${ref.name}.tif`);
    return {
      path: existsSync(file) ? file : null, label: TERRAIN[ref.name].label, unit: TERRAIN[ref.name].unit,
      attribution: 'Dựng từ FABDEM V1-2 (University of Bristol), CC BY-NC-SA 4.0',
    };
  }
  if (!ctx.user) throw new AppError(401, 'UNAUTHENTICATED', SIGN_IN_FOR_PERSONAL);
  await assertCanRead(db, ref.mapId, ctx.user);
  const { rows } = await db.query<{ kind: string; title: string; mapTitle: string; raster: { bands?: number } | null; file: string | null }>(
    `SELECT l.kind, l.title, m.title AS "mapTitle", l.raster, f.path AS file
       FROM workspace.map_layers l JOIN workspace.maps m ON m.id = l.map_id
       LEFT JOIN workspace.files f ON f.id = l.file_id
      WHERE l.id = $1 AND l.map_id = $2`,
    [ref.layerId, ref.mapId]
  );
  const layer = rows[0];
  if (!layer) throw new NotFoundError(LAYER_NOT_FOUND);
  if (layer.kind !== 'raster' || !layer.file) throw new ValidationError(NOT_RASTER);
  if ((layer.raster?.bands ?? 1) !== 1) throw new ValidationError(MULTI_BAND);
  return { path: resolveInStore(layer.file), label: `${layer.mapTitle} › ${layer.title}`, unit: null };
}
