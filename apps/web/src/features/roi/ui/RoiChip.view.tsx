import { useEffect, useState, type ButtonHTMLAttributes, type KeyboardEvent, type ReactNode } from 'react';
import { CircleAlert } from 'lucide-react';
import { ROI_MAX_RADIUS_KM, type Roi } from '@webatlas/shared';
import { Spinner } from '../../../shared/ui/Spinner';
import { Button } from '../../../shared/ui/Button';
import { Input } from '../../../shared/ui/shadcn/input';
import { KIND_LABELS, formatMeasure } from '../model/format';
import type { RoiDrawKind, RoiState } from '../model/roi.store';

const DRAW_HINTS: Record<RoiDrawKind, string> = {
  Polygon: 'Nhấp để vẽ · nhấp đúp hoặc Enter để kết thúc · giữ Shift và kéo để vẽ tay · giữ Alt để tắt bắt dính · Backspace xoá điểm · Esc để huỷ',
  Box: 'Nhấp hai góc đối nhau · Esc để huỷ',
  LineString: 'Nhấp để vẽ · nhấp đúp hoặc Enter để kết thúc · giữ Shift và kéo để vẽ tay · giữ Alt để tắt bắt dính · Backspace xoá điểm · Esc để huỷ',
  Point: 'Nhấp để chọn điểm · Esc để huỷ',
};
const PRESETS = [1, 2, 5, 10];

const MUTED = 'text-ink-2';
const MEASURE = 'whitespace-nowrap text-ink-2';
const LABEL = 'max-w-full truncate font-semibold';

/** A compact text action inside the status row: a quiet button no taller than the text line. */
function ChipAction(props: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <Button variant="quiet" size="sm" className="h-6 px-1.5 font-normal text-water" {...props} />;
}

function radiusOf(roi: Roi | null): number | null {
  return roi && roi.source !== 'admin' ? roi.radiusKm ?? null : null;
}
const validRadius = (n: number) => Number.isFinite(n) && n > 0 && n <= ROI_MAX_RADIUS_KM;

export interface RoiChipViewProps {
  state: RoiState;
  /** While drawing, the aid's current hint (U-11), overriding the default for the kind. */
  drawHint?: string | null;
  liveMeasure?: string | null;
  onRadius: (km: number | null) => void;
  onClear: () => void;
  onDismiss: () => void;
}

/**
 * The region status at the top of the Vùng phân tích menu: its five states (U-3) and the
 * radius editor (U-4). Idle with no region and nothing to report, it renders nothing.
 */
export function RoiChipView({ state, drawHint, liveMeasure, onRadius, onClear, onDismiss }: RoiChipViewProps) {
  const [editing, setEditing] = useState(false);
  useEffect(() => { setEditing(false); }, [state.resolved]);
  const current = radiusOf(state.roi);
  const [draft, setDraft] = useState(String(current ?? 5));
  const r = state.resolved;
  const canRadius = !!r && (r.kind !== 'area' || current !== null);

  const apply = (km: number | null) => {
    if (km !== null && !validRadius(km)) return;
    setEditing(false);
    onRadius(km);
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') apply(Number(draft));
    if (e.key === 'Escape') {
      // Esc belongs to the editor here: it must not also close the menu around it.
      e.stopPropagation();
      setEditing(false);
    }
  };

  let body: ReactNode;
  if (state.status === 'drawing' && state.drawKind) {
    body = (
      <>
        <span className={MUTED}>{drawHint ?? DRAW_HINTS[state.drawKind]}</span>
        {liveMeasure && <span className={MEASURE}>{liveMeasure}</span>}
      </>
    );
  } else if (state.status === 'resolving') {
    body = (<><Spinner /><span className={MUTED}>Đang xác định vùng…</span></>);
  } else if (!r) {
    // No region: the analysis tools' shared line below already says what to do.
    body = null;
  } else if (editing) {
    body = (
      <>
        <b className={LABEL} title={r.label}>{r.label}</b>
        <span className={MUTED}>+</span>
        <Input
          type="number" min={0.1} max={ROI_MAX_RADIUS_KM} step={0.1} value={draft} autoFocus
          aria-label="Bán kính (km)" onChange={(e) => setDraft(e.target.value)} onKeyDown={onKey}
          className="h-control-sm w-[72px] font-num"
        />
        <span className={MUTED}>km</span>
        {PRESETS.map((km) => (
          <ChipAction key={km} aria-label={`${km} km`} onClick={() => apply(km)}>{km}</ChipAction>
        ))}
        <ChipAction aria-label="Áp dụng bán kính" disabled={!validRadius(Number(draft))} onClick={() => apply(Number(draft))}>✓</ChipAction>
        {current !== null && <ChipAction onClick={() => apply(null)}>Bỏ bán kính</ChipAction>}
      </>
    );
  } else {
    const measure = formatMeasure(r.measure);
    body = (
      <>
        <span className={MUTED}>Vùng phân tích:</span>
        <b className={LABEL} title={r.label}>{r.label}</b>
        <span className={MEASURE}>{`· ${KIND_LABELS[r.kind]}${measure ? ` · ${measure}` : ''}`}</span>
        {canRadius && (
          <ChipAction onClick={() => { setDraft(String(current ?? 5)); setEditing(true); }}>
            {current === null ? 'Bán kính' : `Bán kính: ${current} km`}
          </ChipAction>
        )}
        <ChipAction aria-label="Bỏ vùng phân tích" onClick={onClear}>✕</ChipAction>
      </>
    );
  }

  if (body === null && !state.error && !state.hint) return null;

  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-body tabular-nums" role="status">
      {body}
      {(state.error || state.hint) && (
        <>
          <span className={state.error ? 'inline-flex items-center gap-1 font-semibold text-alert' : MUTED} role={state.error ? 'alert' : undefined}>
            {state.error && <CircleAlert size={14} aria-hidden="true" />}
            {state.error ?? state.hint}
          </span>
          <ChipAction aria-label="Đóng thông báo" onClick={onDismiss}>×</ChipAction>
        </>
      )}
    </div>
  );
}
