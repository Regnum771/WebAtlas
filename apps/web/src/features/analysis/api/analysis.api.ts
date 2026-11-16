import type { AnalysisOp, AnalysisResult } from '@webatlas/shared';
import { apiRequest } from '../../../shared/api/apiClient';

export function runAnalysis(op: AnalysisOp, input: object): Promise<AnalysisResult> {
  return apiRequest<AnalysisResult>(`/api/analysis/${op}`, { method: 'POST', body: JSON.stringify(input) });
}

export interface LayerVersion {
  id: string; label: string; kind: string; createdAt: string; isActive: boolean; featureCount: number | null;
}

/** GET /api/layers/:key/versions: the newest 50, drafts left out. */
export async function listLayerVersions(layerKey: string): Promise<LayerVersion[]> {
  const r = await apiRequest<{ versions: LayerVersion[] }>(`/api/layers/${encodeURIComponent(layerKey)}/versions`);
  return r.versions;
}

export interface SavedFeaturesAnswer { mapId: string; layerIds: string[]; revision: number }

/** POST /api/workspace/maps/from-features: a result's shapes saved to Bản của tôi. */
export function saveResultFeatures(body: {
  title: string; mapId?: string; expectedRevision?: number;
  features: { type: 'Feature'; geometry: unknown; properties: Record<string, unknown> }[];
}): Promise<SavedFeaturesAnswer> {
  return apiRequest<SavedFeaturesAnswer>('/api/workspace/maps/from-features', { method: 'POST', body: JSON.stringify(body) });
}
