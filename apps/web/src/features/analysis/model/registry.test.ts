import { describe, expect, it } from 'vitest';
import { ROI_TOOLS } from '../../roi/model/toolAvailability';
import { ANALYSIS_GROUPS, ANALYSIS_TOOLS, menuGroups } from './registry';

describe('analysis registry', () => {
  it('lists every region tool exactly once', () => {
    expect(ANALYSIS_TOOLS.map((t) => t.tool).sort()).toEqual([...ROI_TOOLS].sort());
  });

  it('puts every tool in a known group', () => {
    const ids = new Set<string>(ANALYSIS_GROUPS.map((g) => g.id));
    for (const t of ANALYSIS_TOOLS) expect(ids.has(t.group)).toBe(true);
  });

  it('menu groups keep menu order and skip empty groups', () => {
    expect(menuGroups().map((g) => [g.label, g.tools.map((t) => t.label)])).toEqual([
      ['Trong vùng', ['Chọn trong vùng', 'Thống kê theo đơn vị hành chính', 'Mật độ', 'Gắn thuộc tính', 'Thay đổi giữa hai phiên bản']],
      ['Khoảng cách', ['Gần nhất', 'Cơ sở gần nhất', 'Vùng đệm nhiều vòng', 'Khoảng cách']],
      ['Địa hình và dòng chảy', ['Thống kê độ cao', 'Độ dốc và hướng dốc', 'Trắc diện độ cao']],
      ['Raster', ['Thống kê raster']],
    ]);
  });
});
