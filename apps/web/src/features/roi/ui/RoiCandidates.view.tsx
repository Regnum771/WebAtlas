import type { Roi } from '@webatlas/shared';
import { Button } from '../../../shared/ui/Button';
import type { RoiCandidate } from '../model/candidates';

/** The popup's "Dùng làm vùng phân tích:" section, most specific first (U-6). */
export function RoiCandidatesView({ candidates, onUse }: { candidates: RoiCandidate[]; onUse: (roi: Roi) => void }) {
  if (candidates.length === 0) return null;
  return (
    <div className="mt-2 border-0 border-t border-solid border-line pt-1.5 text-label">
      <div className="mb-1 text-ink-2">Dùng làm vùng phân tích:</div>
      <ul className="m-0 list-none p-0">
        {candidates.map((c) => (
          <li key={c.key} className="flex items-center justify-between gap-2 py-0.5">
            <span className="min-w-0">{c.label}{c.detail && <span className="text-ink-2"> · {c.detail}</span>}</span>
            {c.roi ? (
              <Button size="sm" className="h-6 shrink-0 px-2 text-label" aria-label={`Dùng ${c.label} làm vùng phân tích`} onClick={() => onUse(c.roi!)}>
                Dùng làm vùng
              </Button>
            ) : (
              <span className="text-ink-2">{c.note}</span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
