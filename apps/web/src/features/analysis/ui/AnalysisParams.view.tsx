import { useId, type ReactNode } from 'react';
import { Button } from '../../../shared/ui/Button';
import { Message } from '../../../shared/ui/Message';
import { Checkbox } from '../../../shared/ui/shadcn/checkbox';
import { Input } from '../../../shared/ui/shadcn/input';
import { Label } from '../../../shared/ui/shadcn/label';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '../../../shared/ui/shadcn/select';
import type { RoiTool } from '../../roi/model/toolAvailability';
import type { LayerVersion } from '../api/analysis.api';
import { rasterKey, refKey, type LayerOption, type RasterOption } from '../model/layerOptions';
import {
  ANALYSIS_TOOL_LABELS, ENRICH_COLUMNS, paramsProblem, parseDistances,
  type AdminMeasure, type AnalysisParams, type DensityMeasure,
} from '../model/tools';
import type { AnalysisStatus } from '../model/useAnalysis';
import { LayerChecklistView, LayerSelectView, type LayerPickerOptions } from './LayerPicker.view';

const HINT: Record<RoiTool, string> = {
  select_within: 'Đếm và tô sáng các đối tượng nằm trong vùng phân tích; đường và vùng được đo phần nằm trong vùng.',
  zonal_elevation: 'Độ cao thấp nhất, cao nhất và trung bình trong vùng (tối đa 5.000 km²).',
  elevation_profile: 'Trắc diện độ cao dọc theo tuyến.',
  nearest: 'Các đối tượng gần nhất, tính từ điểm — hoặc từ trọng tâm nếu vùng phân tích là đường hay vùng.',
  admin_summary: 'Số lượng, chiều dài, diện tích hoặc tổng một trường số theo từng tỉnh hay xã trong vùng.',
  density: 'Mật độ của một lớp trên lưới ô hoặc theo xã, tô màu theo lớp giá trị.',
  enrich: 'Gắn cho mỗi đối tượng trong vùng nơi nó nằm: tỉnh, xã, độ cao, sông gần nhất, vùng ngập lụt.',
  version_changes: 'Các đối tượng được thêm, xoá hoặc sửa trong vùng giữa hai phiên bản của một lớp.',
  nearest_facility: 'Điểm sơ tán hoặc đối tượng gần nhất, kèm khoảng cách và hướng.',
  rings: 'Các vòng cách vùng phân tích theo khoảng cách, đếm và đo đối tượng trong từng vòng.',
  distance: 'Khoảng cách theo đường chim bay từ vùng phân tích tới một điểm hoặc đối tượng chọn trên bản đồ.',
  raster_stats: 'Giá trị của một raster trong vùng, hoặc mật độ: diện tích và tỉ lệ theo lớp hay trên/dưới một ngưỡng.',
  slope_aspect: 'Diện tích theo cấp độ dốc và tỉ lệ tám hướng dốc trong vùng, tính từ mô hình độ cao.',
};

const ADMIN_MEASURES: { key: AdminMeasure; label: string }[] = [
  { key: 'count', label: 'Số đối tượng' }, { key: 'length', label: 'Chiều dài' }, { key: 'area', label: 'Diện tích' },
  { key: 'sum', label: 'Tổng trường số' }, { key: 'mean', label: 'Trung bình trường số' },
];
const DENSITY_MEASURES = ADMIN_MEASURES.filter((m) => m.key !== 'mean') as { key: DensityMeasure; label: string }[];

/** The measures a layer allows: length for lines, area for polygons, sums when it has number fields. */
function allowed<T extends string>(measures: { key: T; label: string }[], o: LayerOption | undefined) {
  return measures.filter(({ key }) => {
    if (key === 'length') return !o?.geometry || o.geometry === 'line';
    if (key === 'area') return !o?.geometry || o.geometry === 'polygon';
    if (key === 'sum' || key === 'mean') return (o?.numericFields.length ?? 0) > 0;
    return true;
  });
}

export interface AnalysisParamsViewProps {
  tool: RoiTool;
  roiLabel: string | null;
  params: AnalysisParams;
  status: AnalysisStatus;
  error: string | null;
  layers: LayerPickerOptions;
  /** Versions of the layer chosen in Thay đổi giữa hai phiên bản; null while loading. */
  versions?: LayerVersion[] | null;
  picking?: boolean;
  onPick?: () => void;
  /** Thống kê raster's choices: terrain rasters and the reader's own. */
  rasters?: RasterOption[];
  onParams: (patch: Partial<AnalysisParams>) => void;
  onRun: () => void;
  onCancel: () => void;
}

/** Only the tool's own parameters: the ROI is already chosen, so there is no draw step. */
export function AnalysisParamsView(props: AnalysisParamsViewProps) {
  const { tool, roiLabel, params, status, error, onRun, onCancel } = props;
  const busy = status === 'running';
  const problem = paramsProblem(tool, params);
  return (
    <section className="flex flex-col gap-gap text-body text-ink" aria-label={ANALYSIS_TOOL_LABELS[tool]}>
      <h3 className="m-0 text-panel font-semibold">{ANALYSIS_TOOL_LABELS[tool]}</h3>
      {roiLabel && <p className="m-0 text-label text-ink-2">Vùng phân tích: {roiLabel}</p>}
      <p className="m-0 text-label text-ink-2">{HINT[tool]}</p>

      <ToolForm {...props} />

      {error && <Message tone="error" title={error} />}
      <div className="flex flex-wrap items-center gap-1.5">
        <Button variant="solid" size="sm" busy={busy} busyLabel="Đang tính" onClick={onRun} disabled={problem !== null}>
          Chạy
        </Button>
        <Button variant="quiet" size="sm" onClick={onCancel}>Huỷ</Button>
      </div>
      {problem && <p className="m-0 text-label text-ink-2">{problem}</p>}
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

function Choice<T extends string>({ label, value, options, onChange, disabled }: {
  label: string; value: T; options: { key: T; label: string }[]; onChange: (v: T) => void; disabled?: boolean;
}) {
  const id = useId();
  return (
    <Field label={label} htmlFor={id}>
      <Select value={value} onValueChange={(v) => onChange(v as T)} disabled={disabled}>
        <SelectTrigger id={id} className="w-44 min-w-0"><SelectValue placeholder="Chọn…" /></SelectTrigger>
        <SelectContent>{options.map((o) => <SelectItem key={o.key} value={o.key}>{o.label}</SelectItem>)}</SelectContent>
      </Select>
    </Field>
  );
}

function NumberField({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (n: number) => void }) {
  const id = useId();
  return (
    <Field label={label} htmlFor={id}>
      <Input id={id} type="number" min={min} max={max} className="w-20 font-num" value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </Field>
  );
}

function ToolForm({ tool, params: p, layers, versions, picking, onPick, onParams, rasters = [] }: AnalysisParamsViewProps) {
  const chosen = [...layers.official, ...layers.personal].find((o) => o.value === refKey(p.layer));
  const fieldChoice = chosen && chosen.numericFields.length > 0 && (
    <Choice
      label="Trường số" value={p.field ?? ''}
      options={chosen.numericFields.map((f) => ({ key: f.name, label: f.label }))}
      onChange={(field) => onParams({ field })}
    />
  );
  // Picking another layer clears a field that belongs to the old one.
  const pickLayer = (layer: AnalysisParams['layer']) => onParams({ layer, field: null });

  switch (tool) {
    case 'select_within':
      return <LayerChecklistView legend="Lớp cần chọn" options={layers} value={p.layers} onChange={(v) => onParams({ layers: v })} />;
    case 'nearest':
      return (
        <>
          <LayerSelectView label="Lớp" options={layers} value={p.layer} onChange={pickLayer} />
          <NumberField label="Số đối tượng" value={p.k} min={1} max={25} onChange={(k) => onParams({ k })} />
        </>
      );
    case 'elevation_profile':
      return <NumberField label="Số điểm lấy mẫu" value={p.samples} min={2} max={200} onChange={(samples) => onParams({ samples })} />;
    case 'zonal_elevation':
      return null;
    case 'admin_summary': {
      const measures = allowed(ADMIN_MEASURES, chosen);
      return (
        <>
          <LayerSelectView label="Lớp" options={layers} value={p.layer} onChange={pickLayer} />
          <Choice label="Cấp" value={p.level} options={[{ key: 'province', label: 'Tỉnh' }, { key: 'ward', label: 'Xã' }]} onChange={(level) => onParams({ level })} />
          <Choice
            label="Đo" value={measures.some((m) => m.key === p.adminMeasure) ? p.adminMeasure : 'count'} options={measures}
            onChange={(adminMeasure) => onParams({ adminMeasure })}
          />
          {(p.adminMeasure === 'sum' || p.adminMeasure === 'mean') && fieldChoice}
        </>
      );
    }
    case 'density': {
      const measures = allowed(DENSITY_MEASURES, chosen);
      return (
        <>
          <LayerSelectView label="Lớp" options={layers} value={p.layer} onChange={pickLayer} />
          <Choice
            label="Ô" value={p.cells}
            options={[{ key: 'hex', label: 'Lục giác' }, { key: 'square', label: 'Ô vuông' }, { key: 'ward', label: 'Xã' }]}
            onChange={(cells) => onParams({ cells })}
          />
          <Choice
            label="Cỡ ô" value={String(p.sizeKm) as '1' | '2' | '5' | '10'} disabled={p.cells === 'ward'}
            options={(['1', '2', '5', '10'] as const).map((k) => ({ key: k, label: `${k} km` }))}
            onChange={(v) => onParams({ sizeKm: Number(v) as 1 | 2 | 5 | 10 })}
          />
          <Choice
            label="Đo" value={measures.some((m) => m.key === p.densityMeasure) ? p.densityMeasure : 'count'} options={measures}
            onChange={(densityMeasure) => onParams({ densityMeasure })}
          />
          {p.densityMeasure === 'sum' && fieldChoice}
        </>
      );
    }
    case 'enrich':
      return (
        <>
          <LayerSelectView label="Lớp" options={layers} value={p.layer} onChange={pickLayer} />
          <EnrichColumns value={p.columns} onChange={(columns) => onParams({ columns })} />
        </>
      );
    case 'version_changes': {
      const list = versions ?? [];
      const options = list.map((v) => ({
        key: v.id,
        label: `${v.label} · ${new Date(v.createdAt).toLocaleDateString('vi-VN')}${v.isActive ? ' (hiện hành)' : ''}`,
      }));
      return (
        <>
          <LayerSelectView
            label="Lớp" options={layers} officialOnly value={{ kind: 'official', layerKey: p.versionLayerKey }}
            onChange={(r) => { if (r.kind === 'official') onParams({ versionLayerKey: r.layerKey, fromVersionId: null, toVersionId: null }); }}
          />
          {versions === null && <p className="m-0 text-label text-ink-2">Đang tải các phiên bản…</p>}
          {versions && list.length < 2 && <p className="m-0 text-label text-ink-2">Lớp này chỉ có một phiên bản.</p>}
          {list.length >= 2 && (
            <>
              <Choice label="Từ phiên bản" value={p.fromVersionId ?? ''} options={options} onChange={(fromVersionId) => onParams({ fromVersionId })} />
              <Choice label="Đến phiên bản" value={p.toVersionId ?? ''} options={options} onChange={(toVersionId) => onParams({ toVersionId })} />
            </>
          )}
        </>
      );
    }
    case 'nearest_facility': {
      const value = p.target.kind === 'shelters' ? 'shelters' : refKey(p.target);
      const all = [...layers.official, ...layers.personal].filter((o) => !o.disabledReason);
      return (
        <>
          <Choice
            label="Tìm" value={value}
            options={[{ key: 'shelters', label: 'Điểm sơ tán' }, ...all.map((o) => ({ key: o.value, label: o.label }))]}
            onChange={(v) => onParams({ target: v === 'shelters' ? { kind: 'shelters' } : all.find((o) => o.value === v)!.ref })}
          />
          <NumberField label="Số đối tượng" value={p.k} min={1} max={25} onChange={(k) => onParams({ k })} />
        </>
      );
    }
    case 'rings':
      return (
        <>
          <DistancesField value={p.distancesText} onChange={(distancesText) => onParams({ distancesText })} />
          <LayerChecklistView legend="Lớp cần đếm" options={layers} value={p.ringLayers} onChange={(ringLayers) => onParams({ ringLayers })} />
        </>
      );
    case 'slope_aspect':
      return null;
    case 'raster_stats':
      return (
        <>
          <RasterSelect options={rasters} value={p.raster} onChange={(raster) => onParams({ raster })} />
          <Choice
            label="Chế độ" value={p.rasterMode}
            options={[{ key: 'values', label: 'Giá trị' }, { key: 'classes', label: 'Mật độ theo lớp' }, { key: 'threshold', label: 'Mật độ theo ngưỡng' }]}
            onChange={(rasterMode) => onParams({ rasterMode })}
          />
          {p.rasterMode === 'threshold' && <ThresholdField op={p.thresholdOp} text={p.thresholdText} onParams={onParams} />}
        </>
      );
    case 'distance':
      return (
        <div className="flex flex-col gap-1.5">
          <span className="text-label font-semibold text-ink-2">Đến</span>
          {p.to ? (
            <div className="flex items-center justify-between gap-2 rounded-md border border-solid border-line px-2 py-1">
              <span className="min-w-0 truncate">{p.to.label}</span>
              <Button variant="quiet" size="sm" className="h-6 px-1.5" aria-label="Bỏ điểm đến" onClick={() => onParams({ to: null })}>✕</Button>
            </div>
          ) : null}
          <Button size="sm" variant={picking ? 'solid' : 'outline'} aria-pressed={Boolean(picking)} onClick={onPick}>
            {picking ? 'Nhấp lên bản đồ… (Esc để huỷ)' : 'Chọn trên bản đồ'}
          </Button>
        </div>
      );
  }
}

function EnrichColumns({ value, onChange }: { value: AnalysisParams['columns']; onChange: (v: AnalysisParams['columns']) => void }) {
  const id = useId();
  return (
    <fieldset className="m-0 min-w-0 border-0 p-0">
      <legend className="mb-1.5 p-0 text-label font-semibold text-ink-2">Thuộc tính cần gắn</legend>
      <div className="flex flex-col gap-1.5">
        {ENRICH_COLUMNS.map((c) => (
          <div key={c.key} className="flex items-center gap-1.5">
            <Checkbox
              id={`${id}-${c.key}`} checked={value.includes(c.key)}
              onCheckedChange={(on) => onChange(on === true ? [...value, c.key] : value.filter((x) => x !== c.key))}
            />
            <Label htmlFor={`${id}-${c.key}`} className="font-normal">{c.label}</Label>
          </div>
        ))}
      </div>
    </fieldset>
  );
}

function DistancesField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const id = useId();
  const parsed = parseDistances(value);
  return (
    <div className="flex flex-col gap-1">
      <Field label="Khoảng cách (km)" htmlFor={id}>
        <Input
          id={id} className="w-32 font-num" value={value} onChange={(e) => onChange(e.target.value)}
          aria-invalid={'error' in parsed} aria-describedby={'error' in parsed ? `${id}-err` : undefined}
        />
      </Field>
      {'error' in parsed && <p id={`${id}-err`} className="m-0 text-label text-alert">{parsed.error}</p>}
    </div>
  );
}

function RasterSelect({ options, value, onChange }: { options: RasterOption[]; value: AnalysisParams['raster']; onChange: (r: AnalysisParams['raster']) => void }) {
  const id = useId();
  const groups = [
    { key: 'terrain', label: 'Địa hình', items: options.filter((o) => o.group === 'terrain') },
    { key: 'personal', label: 'Bản của tôi', items: options.filter((o) => o.group === 'personal') },
  ].filter((g) => g.items.length > 0);
  return (
    <Field label="Raster" htmlFor={id}>
      <Select value={rasterKey(value)} onValueChange={(v) => { const o = options.find((x) => x.value === v); if (o && !o.disabledReason) onChange(o.ref); }}>
        <SelectTrigger id={id} className="w-48 min-w-0"><SelectValue /></SelectTrigger>
        <SelectContent>
          {groups.map((g) => (
            <SelectGroup key={g.key}>
              <SelectLabel>{g.label}</SelectLabel>
              {g.items.map((o) => (
                <SelectItem key={o.value} value={o.value} disabled={Boolean(o.disabledReason)}>
                  {o.label}{o.disabledReason ? ` — ${o.disabledReason}` : ''}
                </SelectItem>
              ))}
            </SelectGroup>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}

function ThresholdField({ op, text, onParams }: { op: 'gte' | 'lte'; text: string; onParams: (p: Partial<AnalysisParams>) => void }) {
  const id = useId();
  return (
    <div className="flex items-center justify-between gap-2">
      <Label htmlFor={id} className="font-normal">Ngưỡng</Label>
      <div className="flex items-center gap-1.5">
        <Select value={op} onValueChange={(v) => onParams({ thresholdOp: v as 'gte' | 'lte' })}>
          <SelectTrigger aria-label="So sánh" className="w-16"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="gte">≥</SelectItem>
            <SelectItem value="lte">≤</SelectItem>
          </SelectContent>
        </Select>
        <Input id={id} inputMode="decimal" className="w-24 font-num" value={text} onChange={(e) => onParams({ thresholdText: e.target.value })} />
      </div>
    </div>
  );
}
