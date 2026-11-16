import type { AnalysisTable } from '@webatlas/shared';
import { DataTable } from '../../../shared/ui/DataTable';

type Row = AnalysisTable['rows'][number];
const num = (v: string | number | null | undefined): string => (typeof v === 'number' ? v.toLocaleString('vi-VN', { maximumFractionDigits: 2 }) : v ?? '—');

/** A result's full table: units in the headers, numbers right-aligned in the number font. */
export function ResultTableView({ table, caption }: { table: AnalysisTable; caption: string }) {
  return (
    <DataTable<Row>
      caption={caption} maxHeight={280} rows={table.rows} rowKey={(_, i) => String(i)} empty="Không có dòng nào."
      columns={table.columns.map((c) => ({
        key: c.key,
        label: c.unit ? `${c.label} (${c.unit})` : c.label,
        numeric: c.numeric,
        cell: (r: Row) => (c.numeric ? num(r[c.key]) : String(r[c.key] ?? '—')),
      }))}
    />
  );
}
