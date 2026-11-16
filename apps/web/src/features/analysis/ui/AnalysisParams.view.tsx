import { useId, type ReactNode } from 'react';
import { EDITABLE_LAYER_KEYS, type EditableLayerKey } from '@webatlas/shared';
import { Checkbox } from '../../../shared/ui/shadcn/checkbox';
import { Input } from '../../../shared/ui/shadcn/input';
import { Label } from '../../../shared/ui/shadcn/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../../shared/ui/shadcn/select';
import { Button } from '../../../shared/ui/Button';
import { Message } from '../../../shared/ui/Message';
import type { RoiTool } from '../../roi/model/toolAvailability';
import { ANALYSIS_TOOL_LABELS, type AnalysisParams } from '../model/tools';
import type { AnalysisStatus } from '../model/useAnalysis';

const LAYER_NAMES: Record<EditableLayerKey, string> = {
  dams: 'Đập & hồ chứa', rivers: 'Sông ngòi', lakes: 'Hồ', stations: 'Trạm quan trắc',
  flood_zones: 'Vùng ngập lụt', drought_points: 'Điểm hạn hán', saltwater_intrusion: 'Xâm nhập mặn',
  flood_generation: 'Vùng sinh lũ',
};

const HINT: Record<RoiTool, string> = {
  select_within: 'Đếm và tô sáng các đối tượng nằm trong vùng phân tích.',
  zonal_elevation: 'Độ cao thấp nhất, cao nhất và trung bình trong vùng (tối đa 5.000 km²).',
  elevation_profile: 'Trắc diện độ cao dọc theo tuyến.',
  nearest: 'Các đối tượng gần nhất, tính từ điểm — hoặc từ trọng tâm nếu vùng phân tích là đường hay vùng.',
};

export interface AnalysisParamsViewProps {
  tool: RoiTool;
  roiLabel: string | null;
  params: AnalysisParams;
  status: AnalysisStatus;
  error: string | null;
  onParams: (patch: Partial<AnalysisParams>) => void;
  onRun: () => void;
  onCancel: () => void;
}

/** Only the tool's own parameters: the ROI is already chosen, so there is no draw step. */
export function AnalysisParamsView({ tool, roiLabel, params, status, error, onParams, onRun, onCancel }: AnalysisParamsViewProps) {
  const busy = status === 'running';
  const id = useId();
  return (
    <section className="flex flex-col gap-gap text-body text-ink" aria-label={ANALYSIS_TOOL_LABELS[tool]}>
      <h3 className="m-0 text-panel font-semibold">{ANALYSIS_TOOL_LABELS[tool]}</h3>
      {roiLabel && <p className="m-0 text-label text-ink-2">Vùng phân tích: {roiLabel}</p>}
      <p className="m-0 text-label text-ink-2">{HINT[tool]}</p>

      {tool === 'select_within' && (
        <fieldset className="m-0 min-w-0 border-0 p-0">
          <legend className="mb-1.5 p-0 text-label font-semibold text-ink-2">Lớp cần chọn</legend>
          {/* The grid sits inside: Chrome does not lay a fieldset out as a grid reliably. */}
          <div className="grid grid-cols-2 gap-x-2 gap-y-1.5">
          {EDITABLE_LAYER_KEYS.map((k) => (
            <div key={k} className="flex items-center gap-1.5">
              <Checkbox
                id={`${id}-${k}`} checked={params.layerKeys.includes(k)}
                onCheckedChange={(on) => onParams({
                  layerKeys: on === true ? [...params.layerKeys, k] : params.layerKeys.filter((x) => x !== k),
                })}
              />
              <Label htmlFor={`${id}-${k}`} className="font-normal">{LAYER_NAMES[k]}</Label>
            </div>
          ))}
          </div>
        </fieldset>
      )}
      {tool === 'nearest' && (
        <>
          <Field label="Lớp" htmlFor={`${id}-layer`}>
            <Select value={params.layerKey} onValueChange={(v) => onParams({ layerKey: v as EditableLayerKey })}>
              <SelectTrigger id={`${id}-layer`} className="w-44"><SelectValue /></SelectTrigger>
              <SelectContent>
                {EDITABLE_LAYER_KEYS.map((k) => <SelectItem key={k} value={k}>{LAYER_NAMES[k]}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Số đối tượng" htmlFor={`${id}-k`}>
            <Input id={`${id}-k`} type="number" min={1} max={25} className="w-20 font-num" value={params.k}
              onChange={(e) => onParams({ k: Number(e.target.value) })} />
          </Field>
        </>
      )}
      {tool === 'elevation_profile' && (
        <Field label="Số điểm lấy mẫu" htmlFor={`${id}-samples`}>
          <Input id={`${id}-samples`} type="number" min={2} max={200} className="w-20 font-num" value={params.samples}
            onChange={(e) => onParams({ samples: Number(e.target.value) })} />
        </Field>
      )}

      {error && <Message tone="error" title={error} />}
      <div className="flex flex-wrap gap-1.5">
        <Button
          variant="solid" size="sm" busy={busy} busyLabel="Đang tính" onClick={onRun}
          disabled={tool === 'select_within' && params.layerKeys.length === 0}
        >
          Chạy
        </Button>
        <Button variant="quiet" size="sm" onClick={onCancel}>Huỷ</Button>
      </div>
    </section>
  );
}

/** A label left, its control right, on one row. */
function Field({ label, htmlFor, children }: { label: string; htmlFor: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <Label htmlFor={htmlFor} className="font-normal">{label}</Label>
      {children}
    </div>
  );
}
