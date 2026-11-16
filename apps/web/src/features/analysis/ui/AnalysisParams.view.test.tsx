import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DEFAULT_PARAMS } from '../model/tools';
import { TERRAIN_OPTIONS, officialOptions } from '../model/layerOptions';
import { AnalysisParamsView, type AnalysisParamsViewProps } from './AnalysisParams.view';

const LAYERS = { official: officialOptions(), personal: [] };
const props = (over: Partial<AnalysisParamsViewProps> = {}): AnalysisParamsViewProps => ({
  tool: 'nearest', roiLabel: 'Sông Thu Bồn', params: DEFAULT_PARAMS, status: 'params', error: null, layers: LAYERS,
  onParams: vi.fn(), onRun: vi.fn(), onCancel: vi.fn(), ...over,
});

describe('AnalysisParamsView', () => {
  it('runs and cancels from its two buttons', async () => {
    const p = props();
    render(<AnalysisParamsView {...p} />);
    await userEvent.click(screen.getByRole('button', { name: 'Chạy' }));
    await userEvent.click(screen.getByRole('button', { name: 'Huỷ' }));
    expect(p.onRun).toHaveBeenCalledTimes(1);
    expect(p.onCancel).toHaveBeenCalledTimes(1);
  });

  it('while running, the run button says so and ignores a second press', async () => {
    const p = props({ status: 'running' });
    render(<AnalysisParamsView {...p} />);
    const run = screen.getByRole('button', { name: 'Đang tính' });
    expect(run).toHaveAttribute('aria-busy', 'true');
    await userEvent.click(run);
    expect(p.onRun).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Chạy' })).toBeNull();
  });

  it('a run that fails says why as an alert', () => {
    const { container } = render(<AnalysisParamsView {...props({ error: 'Vùng quá lớn' })} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Vùng quá lớn');
    expect(container.querySelector('.msg.bad')).not.toBeNull();
  });

  it('shows no alert when nothing failed', () => {
    render(<AnalysisParamsView {...props()} />);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('cannot run Chọn trong vùng with no layer chosen', () => {
    render(<AnalysisParamsView {...props({ tool: 'select_within', params: { ...DEFAULT_PARAMS, layers: [] } })} />);
    expect(screen.getByRole('button', { name: 'Chạy' })).toBeDisabled();
  });

  it('Chọn trong vùng lists the layers as checkboxes and toggles one', async () => {
    const p = props({ tool: 'select_within' });
    render(<AnalysisParamsView {...p} />);
    const dams = screen.getByRole('checkbox', { name: 'Đập & Hồ chứa' });
    expect(dams).toBeChecked();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Mạng lưới sông ngòi' }));
    expect(p.onParams).toHaveBeenCalledWith({
      layers: [{ kind: 'official', layerKey: 'dams' }, { kind: 'official', layerKey: 'rivers' }],
    });
    await userEvent.click(dams);
    expect(p.onParams).toHaveBeenLastCalledWith({ layers: [] });
  });

  it('Gần nhất picks its layer from a list and keeps the count bounds', async () => {
    const p = props();
    render(<AnalysisParamsView {...p} />);
    screen.getByRole('combobox', { name: 'Lớp' }).focus();
    await userEvent.keyboard('{ArrowDown}');
    await userEvent.click(await screen.findByRole('option', { name: 'Hồ & Hồ chứa' }));
    expect(p.onParams).toHaveBeenCalledWith({ layer: { kind: 'official', layerKey: 'lakes' }, field: null });
    const k = screen.getByRole('spinbutton', { name: 'Số đối tượng' });
    expect(k).toHaveAttribute('min', '1');
    expect(k).toHaveAttribute('max', '25');
  });

  it('Trắc diện độ cao keeps the sample bounds', () => {
    render(<AnalysisParamsView {...props({ tool: 'elevation_profile' })} />);
    const n = screen.getByRole('spinbutton', { name: 'Số điểm lấy mẫu' });
    expect(n).toHaveAttribute('min', '2');
    expect(n).toHaveAttribute('max', '200');
  });

  it('sits in the tool menu as a plain block, not a glass card', () => {
    const { container } = render(<AnalysisParamsView {...props()} />);
    expect(container.querySelector('.glass-panel')).toBeNull();
  });

  it('Thống kê raster: terrain and personal rasters grouped; the threshold field shows in threshold mode', async () => {
    const rasters = [...TERRAIN_OPTIONS, { value: 'p:m:r', ref: { kind: 'personal' as const, mapId: 'm', layerId: 'r' }, label: 'Khảo sát › Mưa', group: 'personal' as const }];
    const p = props({ tool: 'raster_stats', rasters });
    const { rerender } = render(<AnalysisParamsView {...p} />);
    screen.getByRole('combobox', { name: 'Raster' }).focus();
    await userEvent.keyboard('{ArrowDown}');
    expect(await screen.findByRole('group', { name: 'Địa hình' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('option', { name: 'Khảo sát › Mưa' }));
    expect(p.onParams).toHaveBeenCalledWith({ raster: { kind: 'personal', mapId: 'm', layerId: 'r' } });
    expect(screen.queryByRole('textbox', { name: 'Ngưỡng' })).toBeNull();
    rerender(<AnalysisParamsView {...p} params={{ ...DEFAULT_PARAMS, rasterMode: 'threshold' }} />);
    expect(screen.getByRole('textbox', { name: 'Ngưỡng' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Chạy' })).toBeDisabled();
  });
});
