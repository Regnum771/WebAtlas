import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AnalysisResult } from '@webatlas/shared';
import { DICTIONARY, attributeOf } from '@webatlas/shared';
import { resultToCsv } from '../model/csv';
import { AnalysisResultCardView } from './AnalysisResultCard.view';

if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as never;
}

const admin: AnalysisResult = {
  op: 'admin_summary',
  summary: { 'Lớp': 'đập & hồ chứa', 'Số đơn vị': 2 },
  table: {
    columns: [
      { key: 'unit', label: 'Xã' }, { key: 'share', label: 'Phần trong vùng', unit: '%', numeric: true },
      { key: 'value', label: 'Số đối tượng', numeric: true },
    ],
    rows: [{ unit: 'Xã A', share: 40.5, value: 3 }, { unit: 'Xã B', share: 100, value: 1 }],
  },
  chart: { kind: 'bar', label: 'Số đối tượng theo xã', categoryKey: 'unit', valueKey: 'value' },
  legend: { label: 'Số đối tượng', classes: [{ tone: 0, min: 0, max: 0 }, { tone: 1, min: 1, max: 1 }, { tone: 4, min: 1, max: 3 }] },
  geometries: [],
};
const elevation = attributeOf(DICTIONARY, 'dem', '1')!;

describe('result views', () => {
  it('a chart result shows bars with a Bảng tab holding the full table, and the legend', async () => {
    render(<AnalysisResultCardView result={admin} elevation={elevation} onRow={() => {}} onClear={() => {}} />);
    expect(screen.getByRole('figure', { name: 'Số đối tượng theo xã' })).toBeInTheDocument();
    const legend = screen.getByRole('region', { name: 'Chú giải: Số đối tượng' });
    expect(within(legend).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['0', '1', '1–3']);
    await userEvent.click(screen.getByRole('tab', { name: 'Bảng' }));
    const table = screen.getByRole('table', { name: 'Số đối tượng theo xã' });
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Xã', 'Phần trong vùng (%)', 'Số đối tượng']);
    expect(within(table).getByText('40,5')).toBeInTheDocument();
  });

  it('a table without a chart renders the table directly', () => {
    const enrich: AnalysisResult = { ...admin, op: 'enrich', chart: undefined, legend: undefined };
    render(<AnalysisResultCardView result={enrich} elevation={elevation} onRow={() => {}} onClear={() => {}} />);
    expect(screen.getByRole('table', { name: 'Gắn thuộc tính' })).toBeInTheDocument();
    expect(screen.queryByRole('figure')).toBeNull();
  });

  it('Xuất CSV writes the full table with units in the headers', () => {
    const csv = resultToCsv(admin).split('\r\n');
    expect(csv).toContain('Xã,Phần trong vùng (%),Số đối tượng');
    expect(csv).toContain('Xã A,40.5,3');
  });

  it('ordered classes keep their order in the bars and the table; one source line', async () => {
    const slope: AnalysisResult = {
      op: 'slope_aspect', summary: {}, geometries: [], attribution: 'FABDEM',
      table: { columns: [{ key: 'cls', label: 'Lớp' }, { key: 'km2', label: 'Diện tích', unit: 'km²', numeric: true }],
        rows: [{ cls: '0–3°', km2: 5 }, { cls: '3–8°', km2: 9 }, { cls: '>25°', km2: 1 }] },
      chart: { kind: 'bar', label: 'Diện tích theo lớp — Cấp độ dốc', categoryKey: 'cls', valueKey: 'km2', keepOrder: true },
    };
    render(<AnalysisResultCardView result={slope} elevation={elevation} onRow={() => {}} onClear={() => {}} />);
    expect(screen.getByRole('figure')).toHaveTextContent('Cao nhất: 3–8°');
    await userEvent.click(screen.getByRole('tab', { name: 'Bảng' }));
    const rows = within(screen.getByRole('table', { name: 'Diện tích theo lớp — Cấp độ dốc' })).getAllByRole('row').slice(1);
    expect(rows.map((r) => r.textContent?.split(' ')[0])).toEqual(['0–3°5', '3–8°9', '>25°1']);
    expect(screen.getAllByText(/^Nguồn:/)).toHaveLength(1);
  });
});
