import type { AnalysisResult, AnalysisRow, Roi } from '@webatlas/shared';

const SINGLE = new Set(['Point', 'LineString', 'Polygon']);

/**
 * The drawn region a personal result row stands for: its own shape from the result (matched by
 * feature id), when that shape is a single point, line or polygon. A multi-part shape cannot be a
 * drawn region (as for a personal feature's card), so there is none.
 */
export function personalRowRoi(result: AnalysisResult, row: AnalysisRow): Roi | null {
  if (!row.mapId || !row.featureId) return null;
  const shape = result.geometries.find((g) => g.role === 'highlight' && !g.layerKey && g.featureId === row.featureId);
  if (!shape || !SINGLE.has(shape.geometry.type)) return null;
  return { source: 'drawn', geometry: shape.geometry } as Roi;
}
