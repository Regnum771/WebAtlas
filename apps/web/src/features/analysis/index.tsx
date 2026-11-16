import { useEffect, type ReactNode } from 'react';
import { DICTIONARY, attributeOf, type AnalysisResult } from '@webatlas/shared';
import { openDock } from '../shell/model/shell.store';
import { useDictionary } from '../dictionary';
import { useMapCommands } from '../map/model/useMapCommands';
import { useRoi } from '../roi/model/roi.store';
import { ROI_TOOLS, toolAvailability, type Availability, type RoiTool } from '../roi/model/toolAvailability';
import { useAnalysis } from './model/useAnalysis';
import { takeAnalysisRequest, useAnalysisRequest } from './model/request.store';
import { AnalysisMenuView } from './ui/AnalysisMenu.view';
import { AnalysisParamsView } from './ui/AnalysisParams.view';
import { UseAsRoiButton } from '../roi/ui/UseAsRoiButton';
import { Button } from '../../shared/ui/Button';
import { AnalysisResultCardView } from './ui/AnalysisResultCard.view';

export interface AnalysisResultSlot {
  /** The result card, for the dock's Phân tích tab. */
  node: ReactNode;
  /** Xuất CSV in the dock's tab row. */
  exportCsv: () => void;
  /** Changes with each new result, so the dock can open on it. */
  result: AnalysisResult;
}

/**
 * Returns the tool buttons, the parameter form and the result, sharing one presenter. MapScreen
 * lays the buttons and the form out in the Vùng phân tích menu, and hands the result to the dock's
 * Phân tích tab; while there is a result, the menu points to it.
 */
export function useAnalysisTools(): { buttons: ReactNode; panel: ReactNode; result: AnalysisResultSlot | null } {
  const run = useMapCommands();
  const roi = useRoi();
  const a = useAnalysis({ run });
  // A tool asked for from the command palette: open it when the region suits it, otherwise
  // open() puts the reason on the chip. Either way its button gets focus, once the menu shows.
  const requested = useAnalysisRequest();
  const { open } = a;
  useEffect(() => {
    if (requested === null) return;
    const tool = takeAnalysisRequest();
    if (tool === null) return;
    open(tool);
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-analysis-tool="${tool}"]`)?.focus());
  }, [requested, open]);
  // A served copy missing the band falls back to the code copy rather than blanking the page.
  const dem = attributeOf(useDictionary(), 'dem', '1') ?? attributeOf(DICTIONARY, 'dem', '1')!;
  const availability = Object.fromEntries(
    ROI_TOOLS.map((tool) => [tool, toolAvailability(tool, roi.resolved)])
  ) as Record<RoiTool, Availability>;

  const buttons = (
    <AnalysisMenuView active={a.active} availability={availability} hasRegion={roi.resolved !== null} onOpen={a.open} />
  );
  const panel = a.active ? (
    <AnalysisParamsView
      tool={a.active} roiLabel={roi.resolved?.label ?? null} params={a.params} status={a.status} error={a.error}
      onParams={a.setParams} onRun={() => void a.execute()} onCancel={a.cancel}
    />
  ) : a.result ? (
    <p className="m-0 flex flex-wrap items-center gap-1.5 text-label text-ink-2">
      Kết quả ở khung Phân tích.
      <Button variant="quiet" size="sm" onClick={() => openDock('analysis')}>Xem kết quả</Button>
    </p>
  ) : null;

  const result = a.result ? {
    result: a.result,
    exportCsv: a.exportCsv,
    node: (
    <AnalysisResultCardView
      result={a.result}
      elevation={dem}
      roiLabel={a.resultRoiLabel}
      onRow={(row) => {
        if (row.layerKey && row.featureId && row.lon !== undefined && row.lat !== undefined) {
          run({ kind: 'zoomToFeature', layerKey: row.layerKey, featureId: row.featureId, lonLat: [row.lon, row.lat] });
        }
      }}
      renderRowAction={(row) =>
        row.layerKey && row.featureId
          ? <UseAsRoiButton roi={{ source: 'feature', layerKey: row.layerKey, featureId: row.featureId }} label={row.name ?? 'đối tượng'} />
          : null}
      onClear={a.clear}
    />
    ),
  } : null;

  return { buttons, panel, result };
}
