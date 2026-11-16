import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ResolvedRoi } from '@webatlas/shared';
import { ROI_TOOLS, toolAvailability, type Availability, type RoiTool } from '../../roi/model/toolAvailability';
import { AnalysisMenuView } from './AnalysisMenu.view';

const availabilityFor = (roi: ResolvedRoi | null) =>
  Object.fromEntries(ROI_TOOLS.map((tool) => [tool, toolAvailability(tool, roi)])) as Record<RoiTool, Availability>;

const line: ResolvedRoi = {
  label: 'Sông Thu Bồn', kind: 'line', measure: { lengthKm: 212.4 },
  display: { type: 'LineString', coordinates: [[108, 15], [108.1, 15.1]] }, bbox: [108, 15, 108.1, 15.1], centroid: [108.05, 15.05],
};
const area: ResolvedRoi = { ...line, label: 'Tỉnh Đắk Lắk', kind: 'area', measure: { areaKm2: 896 } };

describe('AnalysisMenuView', () => {
  it('labels every tool with text, in menu order, with no Vùng đệm', () => {
    render(<AnalysisMenuView active={null} availability={availabilityFor(area)} hasRegion onOpen={vi.fn()} />);
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Chọn trong vùng', 'Thống kê theo đơn vị hành chính', 'Mật độ', 'Gắn thuộc tính', 'Thay đổi giữa hai phiên bản',
      'Gần nhất', 'Cơ sở gần nhất', 'Vùng đệm nhiều vòng', 'Khoảng cách', 'Thống kê độ cao', 'Độ dốc và hướng dốc', 'Trắc diện độ cao',
      'Thống kê raster',
    ]);
  });

  it('groups the tools under their headings, and only groups that have tools', () => {
    render(<AnalysisMenuView active={null} availability={availabilityFor(area)} hasRegion onOpen={vi.fn()} />);
    expect(screen.getAllByRole('heading', { level: 4 }).map((h) => h.textContent)).toEqual([
      'Trong vùng', 'Khoảng cách', 'Địa hình và dòng chảy', 'Raster',
    ]);
    const terrain = screen.getByRole('group', { name: 'Địa hình và dòng chảy' });
    expect(within(terrain).getAllByRole('button').map((b) => b.textContent)).toEqual(['Thống kê độ cao', 'Độ dốc và hướng dốc', 'Trắc diện độ cao']);
    expect(screen.queryByRole('group', { name: 'Thiên tai' })).toBeNull();
    expect(screen.getByRole('group', { name: 'Phân tích' })).toBeInTheDocument();
  });

  it('with no region, every tool is disabled and one line says why', () => {
    render(<AnalysisMenuView active={null} availability={availabilityFor(null)} hasRegion={false} onOpen={vi.fn()} />);
    expect(screen.getAllByText('Vẽ hoặc chọn một vùng trước.')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Chọn trong vùng' })).toHaveAccessibleDescription('Vẽ hoặc chọn một vùng trước.');
    for (const button of screen.getAllByRole('button')) {
      expect(button).toHaveAttribute('aria-disabled', 'true');
      expect(button).toHaveAccessibleDescription('Vẽ hoặc chọn một vùng trước.');
    }
    expect(screen.queryByText('Chưa có vùng phân tích')).toBeNull();
  });

  it('a tool the region does not suit says its own reason beside it', () => {
    render(<AnalysisMenuView active={null} availability={availabilityFor(line)} hasRegion onOpen={vi.fn()} />);
    const zonal = screen.getByRole('button', { name: 'Thống kê độ cao' });
    expect(zonal).toHaveAttribute('aria-disabled', 'true');
    expect(zonal).toHaveAccessibleDescription('Cần một vùng — thêm bán kính');
    expect(screen.getByRole('button', { name: 'Chọn trong vùng' })).toHaveAccessibleDescription('Thêm bán kính để dùng cho đường này');
    expect(screen.queryByText('Vẽ hoặc chọn một vùng trước.')).toBeNull();
  });

  it('a tool that can run is not disabled and carries no reason', () => {
    render(<AnalysisMenuView active={null} availability={availabilityFor(line)} hasRegion onOpen={vi.fn()} />);
    const profile = screen.getByRole('button', { name: 'Trắc diện độ cao' });
    expect(profile).not.toHaveAttribute('aria-disabled');
    expect(profile).not.toHaveAttribute('aria-describedby');
  });

  it('pressing a disabled tool does not open it', async () => {
    const onOpen = vi.fn();
    render(<AnalysisMenuView active={null} availability={availabilityFor(line)} hasRegion onOpen={onOpen} />);
    const zonal = screen.getByRole('button', { name: 'Thống kê độ cao' });
    expect(zonal).not.toBeDisabled();
    await userEvent.click(zonal);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('pressing a tool that can run opens it, and the open one is pressed', async () => {
    const onOpen = vi.fn();
    render(<AnalysisMenuView active="nearest" availability={availabilityFor(line)} hasRegion onOpen={onOpen} />);
    expect(screen.getByRole('button', { name: 'Gần nhất' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Trắc diện độ cao' })).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(screen.getByRole('button', { name: 'Trắc diện độ cao' }));
    expect(onOpen).toHaveBeenCalledWith('elevation_profile');
  });
});
