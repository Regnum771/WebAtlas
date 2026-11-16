import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { AnalysisResult } from '@webatlas/shared';
import { ApiError } from '../../../shared/api/apiClient';
import { showToast } from '../../../shared/ui/toast.store';
import { useSession } from '../../../entities/session/model/session.store';
import * as ws from '../../my-maps/api/workspace.api';
import { keys } from '../../my-maps/model/queries';
import { expandMap } from '../../my-maps/model/myMaps.store';
import { getShell, toggleContents } from '../../shell/model/shell.store';
import { saveResultFeatures } from '../api/analysis.api';
import { ANALYSIS_TOOL_LABELS } from './tools';

/** Tools whose region is part of the answer (the rings and cells are drawn around it). */
const KEEPS_REGION = new Set(['rings', 'density']);

/**
 * The shapes a result saves to Bản của tôi: its highlighted features and result shapes, each with
 * its label and tone as properties, plus the region itself for rings and density.
 */
export function resultFeatures(result: AnalysisResult) {
  return result.geometries
    .filter((g) => g.role !== 'input' || KEEPS_REGION.has(result.op))
    .map((g) => ({
      type: 'Feature' as const,
      geometry: g.geometry,
      properties: {
        ...(g.label ? { nhan: g.label } : {}),
        ...(g.tone !== undefined ? { lop: g.tone } : {}),
        ...(g.role === 'input' ? { vai_tro: 'vùng phân tích' } : {}),
      },
    }));
}

export const defaultSaveTitle = (result: AnalysisResult, roiLabel: string | null) =>
  `${ANALYSIS_TOOL_LABELS[result.op]}${roiLabel ? ` — ${roiLabel}` : ''}`;

/**
 * Saving a result: who may (signed in, a result with shapes), the maps it may go into (the
 * reader's own), and the save itself, which refreshes Bản của tôi and offers to open the map.
 */
export function useSaveResult(result: AnalysisResult | null) {
  const signedIn = useSession().status === 'authenticated';
  const qc = useQueryClient();
  const lists = useQuery({ queryKey: keys.maps, queryFn: ws.listMaps, enabled: signedIn });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const features = result ? resultFeatures(result) : [];
  const canSave = signedIn && features.length > 0;

  async function save(target: { title: string; mapId?: string }): Promise<boolean> {
    if (!result) return false;
    setSaving(true);
    setError(null);
    try {
      const own = lists.data?.mine.find((m) => m.id === target.mapId);
      const answer = await saveResultFeatures({
        title: target.title,
        ...(own ? { mapId: own.id, expectedRevision: own.revision } : {}),
        features,
      });
      await qc.invalidateQueries({ queryKey: keys.maps });
      await qc.invalidateQueries({ queryKey: keys.map(answer.mapId) });
      const mapTitle = own?.title ?? target.title;
      showToast({
        tone: 'success',
        title: `Đã lưu ${features.length.toLocaleString('vi-VN')} đối tượng vào "${mapTitle}"`,
        action: {
          label: 'Mở',
          run: () => {
            expandMap(answer.mapId);
            if (getShell().contentsCollapsed) toggleContents();
          },
        },
      });
      return true;
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Không lưu được kết quả.');
      return false;
    } finally {
      setSaving(false);
    }
  }

  return { canSave, count: features.length, maps: lists.data?.mine ?? [], saving, error, save };
}
