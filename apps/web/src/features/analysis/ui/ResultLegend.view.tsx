import type { AnalysisLegend } from '@webatlas/shared';

const fmt = (n: number) => n.toLocaleString('vi-VN', { maximumFractionDigits: 2 });

/** The classes of a choropleth result: a swatch in the tone's colour beside its range. */
export function ResultLegendView({ legend }: { legend: AnalysisLegend }) {
  return (
    <section aria-label={`Chú giải: ${legend.label}`} className="flex flex-col gap-1 text-label text-ink">
      <span className="font-semibold text-ink-2">{legend.label}{legend.unit ? ` (${legend.unit})` : ''}</span>
      <ul className="m-0 flex list-none flex-wrap gap-x-3 gap-y-1 p-0">
        {legend.classes.map((c) => (
          <li key={c.tone} className="flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="inline-block size-3 rounded-sm border border-solid"
              style={{ background: `var(--color-seq-${c.tone})`, borderColor: `var(--color-seq-${Math.max(1, c.tone)})` }}
            />
            <span className="font-num">{c.min === c.max ? fmt(c.min) : `${fmt(c.min)}–${fmt(c.max)}`}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
