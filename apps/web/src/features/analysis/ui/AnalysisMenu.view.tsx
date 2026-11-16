import { useId, type ReactNode } from 'react';
import { SquareDashed, Sigma, TrendingUp, LocateFixed, Landmark, Hexagon, Tags, History, House, Target, MoveHorizontal, Mountain, Grid3x3 } from 'lucide-react';
import { Button } from '../../../shared/ui/Button';
import { ToolSection } from '../../../shared/ui/ToolSection';
import type { Availability, RoiTool } from '../../roi/model/toolAvailability';
import { menuGroups } from '../model/registry';

const ICONS: Record<RoiTool, ReactNode> = {
  select_within: <SquareDashed size={16} aria-hidden="true" />,
  zonal_elevation: <Sigma size={16} aria-hidden="true" />,
  elevation_profile: <TrendingUp size={16} aria-hidden="true" />,
  nearest: <LocateFixed size={16} aria-hidden="true" />,
  admin_summary: <Landmark size={16} aria-hidden="true" />,
  density: <Hexagon size={16} aria-hidden="true" />,
  enrich: <Tags size={16} aria-hidden="true" />,
  version_changes: <History size={16} aria-hidden="true" />,
  nearest_facility: <House size={16} aria-hidden="true" />,
  rings: <Target size={16} aria-hidden="true" />,
  distance: <MoveHorizontal size={16} aria-hidden="true" />,
  raster_stats: <Grid3x3 size={16} aria-hidden="true" />,
  slope_aspect: <Mountain size={16} aria-hidden="true" />,
};

const NO_REGION = 'Vẽ hoặc chọn một vùng trước.';

export interface AnalysisMenuViewProps {
  active: RoiTool | null;
  availability: Record<RoiTool, Availability>;
  /** False: there is no region at all, so the tools share one line instead of a reason each. */
  hasRegion: boolean;
  onOpen: (tool: RoiTool) => void;
}

/**
 * Passive view: the analysis tools in their groups (design "The tool menu"), each a full-width
 * button. A tool that cannot run is aria-disabled, not `disabled`: it stays focusable, so its
 * reason, the line under it tied with aria-describedby, is reachable (U-10). With no region at
 * all, one shared line under the first group heading says what to do.
 */
export function AnalysisMenuView({ active, availability, hasRegion, onOpen }: AnalysisMenuViewProps) {
  const baseId = useId();
  const sharedReasonId = `${baseId}-no-region`;
  const groups = menuGroups();
  return (
    <ToolSection label="Phân tích" className="gap-3">
      {groups.map((group, gi) => (
        <div key={group.id} role="group" aria-labelledby={`${baseId}-${group.id}`} className="flex flex-col gap-1">
          <h4 id={`${baseId}-${group.id}`} className="m-0 text-label font-semibold uppercase tracking-wide text-ink-2">
            {group.label}
          </h4>
          {gi === 0 && !hasRegion && <p id={sharedReasonId} className="m-0 text-label text-ink-2">{NO_REGION}</p>}
          {group.tools.map(({ tool, label }) => {
            const a = availability[tool];
            const reasonId = a.enabled ? undefined : hasRegion ? `${baseId}-${tool}` : sharedReasonId;
            return (
              <div key={tool} className="flex flex-col gap-0.5">
                <Button
                  size="sm" variant={active === tool ? 'solid' : 'outline'} className="w-full justify-start"
                  aria-pressed={active === tool} aria-disabled={a.enabled ? undefined : true} aria-describedby={reasonId}
                  data-analysis-tool={tool}
                  onClick={() => onOpen(tool)}
                >
                  {ICONS[tool]}{label}
                </Button>
                {!a.enabled && hasRegion && <p id={reasonId} className="m-0 text-label text-ink-2">{a.reason}</p>}
              </div>
            );
          })}
        </div>
      ))}
    </ToolSection>
  );
}
