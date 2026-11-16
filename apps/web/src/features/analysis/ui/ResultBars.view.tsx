import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts';
import type { AnalysisChart, AnalysisTable } from '@webatlas/shared';
import { ChartContainer, ChartTooltip, type ChartConfig } from '@/shared/ui/shadcn/chart';
import { ChartFrame } from '@/shared/ui/ChartFrame';
import { ResultTableView } from './ResultTable.view';

const COLOR = 'var(--color-series-1)';
const AXIS_LINE = { stroke: 'var(--color-line)' };
const MAX_BARS = 20;
const fmt = (v: number) => v.toLocaleString('vi-VN', { maximumFractionDigits: 2 });

type Datum = { name: string; value: number };

function TooltipBody({ active, payload, unit }: { active?: boolean; payload?: { payload?: Datum }[]; unit?: string }) {
  const d = payload?.[0]?.payload;
  if (!active || !d) return null;
  return (
    <div className="grid gap-0.5 rounded-lg border border-solid border-line bg-surface px-2 py-1.5 text-label text-ink shadow-pop">
      <span>{d.name}</span>
      <span className="font-num">{fmt(d.value)}{unit ? ` ${unit}` : ''}</span>
    </div>
  );
}

/**
 * One measure per category as horizontal bars, largest first, one hue (a single series: the title
 * names it, so there is no legend box). The first MAX_BARS are drawn; the Bảng view has them all.
 */
export function ResultBarsView({ chart, table, source }: { chart: AnalysisChart; table: AnalysisTable; source?: string }) {
  const data: Datum[] = table.rows
    .map((r) => ({ name: String(r[chart.categoryKey] ?? '—'), value: Number(r[chart.valueKey] ?? 0) }))
    .sort((a, b) => (chart.keepOrder ? 0 : b.value - a.value))
    .slice(0, chart.keepOrder ? table.rows.length : MAX_BARS);
  const unit = chart.unit ?? table.columns.find((c) => c.key === chart.valueKey)?.unit;
  const config = { value: { label: chart.label, color: COLOR } } satisfies ChartConfig;
  const height = Math.max(120, data.length * 22 + 24);
  const top = [...data].sort((a, b) => b.value - a.value)[0];

  const drawing = (
    <ChartContainer config={config} className="w-full" style={{ height }} initialDimension={{ width: 460, height }}>
      <BarChart data={data} layout="vertical" margin={{ top: 4, right: 16, bottom: 0, left: 0 }} barCategoryGap={2}>
        <CartesianGrid horizontal={false} />
        <XAxis type="number" tickLine={false} axisLine={AXIS_LINE} tickFormatter={fmt} />
        <YAxis type="category" dataKey="name" width={120} tickLine={false} axisLine={AXIS_LINE} interval={0} tick={{ fontSize: 11 }} />
        <ChartTooltip cursor={{ fill: 'var(--color-surface-2)' }} content={<TooltipBody unit={unit} />} />
        <Bar dataKey="value" fill={COLOR} radius={[0, 4, 4, 0]} isAnimationActive={false} />
      </BarChart>
    </ChartContainer>
  );
  return (
    <ChartFrame
      title={chart.label}
      summary={top ? `Cao nhất: ${top.name}, ${fmt(top.value)}${unit ? ` ${unit}` : ''}; ${table.rows.length} dòng.` : 'Không có dữ liệu.'}
      legend={[]}
      source={source ?? ''}
      chart={drawing}
      table={<ResultTableView table={table} caption={chart.label} />}
    />
  );
}
