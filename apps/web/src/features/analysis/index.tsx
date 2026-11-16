import { useEffect, type ReactNode } from 'react';
import { DICTIONARY, attributeOf, type AnalysisResult } from '@webatlas/shared';
import { openDock } from '../shell/model/shell.store';
import { useDictionary } from '../dictionary';
import { useMapCommands } from '../map/model/useMapCommands';
import { useRoi } from '../roi/model/roi.store';
import { ROI_TOOLS, toolAvailability, type Availability, type RoiTool } from '../roi/model/toolAvailability';
import { useAnalysis } from './model/useAnalysis';
import { takeAnalysisRequest, useAnalysisRequest } from './model/request.store';
import { useLayerOptions } from './model/layerOptions';
import { usePickTarget } from './model/pickTarget';
import { listLayerVersions } from './api/analysis.api';
import { useQuery } from '@tanstack/react-query';
import { fromLonLat } from 'ol/proj';
import { useMapContext } from '../../app/providers/MapProvider';
import { personalRowRoi } from './model/personalRows';
import { defaultSaveTitle, useSaveResult } from './model/saveResult';
import { SaveResultView } from './ui/SaveResult.view';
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
  const { map } = useMapContext();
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
  const layerOptions = useLayerOptions();
  // Thay đổi giữa hai phiên bản: the chosen layer's versions, fetched while its form is open, and
  // by default the active version and the one before it.
  const versionKey = a.params.versionLayerKey;
  const versions = useQuery({
    queryKey: ['analysis', 'versions', versionKey],
    queryFn: () => listLayerVersions(versionKey),
    enabled: a.active === 'version_changes',
    staleTime: 60_000,
  });
  const versionsFor = a.active === 'version_changes' ? (versions.data ?? null) : null;
  const { setParams } = a;
  const { fromVersionId, toVersionId } = a.params;
  useEffect(() => {
    const list = versions.data;
    if (!list || list.length < 2 || fromVersionId || toVersionId) return;
    const activeIdx = Math.max(0, list.findIndex((v) => v.isActive));
    const to = list[activeIdx];
    const from = list[activeIdx + 1] ?? list.find((v) => v.id !== to.id)!;
    setParams({ fromVersionId: from.id, toVersionId: to.id });
  }, [versions.data, fromVersionId, toVersionId, setParams]);
  const pick = usePickTarget((to) => setParams({ to }));
  const saver = useSaveResult(a.result);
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
      layers={layerOptions} rasters={layerOptions.rasters} versions={versionsFor} picking={pick.picking} onPick={pick.picking ? pick.cancel : pick.start}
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
        if (row.lon === undefined || row.lat === undefined) return;
        if (row.layerKey && row.featureId) {
          run({ kind: 'zoomToFeature', layerKey: row.layerKey, featureId: row.featureId, lonLat: [row.lon, row.lat] });
        } else if (row.mapId && map) {
          // A personal feature: no official highlight to draw, so the view only flies there.
          const view = map.getView();
          view.animate({ center: fromLonLat([row.lon, row.lat]), zoom: Math.max(view.getZoom() ?? 0, 12), duration: 400 });
        }
      }}
      renderRowAction={(row) => {
        if (row.layerKey && row.featureId) {
          return <UseAsRoiButton roi={{ source: 'feature', layerKey: row.layerKey, featureId: row.featureId }} label={row.name ?? 'đối tượng'} />;
        }
        // A personal row becomes a drawn region from its own shape, so no personal id leaves the browser in a region.
        const roiOf = personalRowRoi(a.result!, row);
        return roiOf ? <UseAsRoiButton roi={roiOf} label={row.name ?? 'đối tượng'} /> : null;
      }}
      onClear={a.clear}
      saveAction={saver.canSave ? (
        <SaveResultView
          count={saver.count} maps={saver.maps} defaultTitle={defaultSaveTitle(a.result, a.resultRoiLabel)}
          saving={saver.saving} error={saver.error} onSave={saver.save}
        />
      ) : null}
    />
    ),
  } : null;

  return { buttons, panel, result };
}
