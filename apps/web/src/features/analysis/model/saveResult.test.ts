import { describe, expect, it } from 'vitest';
import type { AnalysisResult } from '@webatlas/shared';
import { defaultSaveTitle, resultFeatures } from './saveResult';

const square = { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] } as never;
const base = (op: AnalysisResult['op']): AnalysisResult => ({
  op, summary: {},
  geometries: [
    { role: 'input', geometry: square, label: 'Hình vẽ' },
    { role: 'result', geometry: square, label: '0–1 km', tone: 4 },
    { role: 'highlight', geometry: { type: 'Point', coordinates: [1, 1] } as never, label: 'Đập A' },
  ],
});

describe('saving a result', () => {
  it('saves highlights and result shapes with their label and tone, not the region', () => {
    const f = resultFeatures(base('select_within'));
    expect(f.map((x) => x.properties)).toEqual([{ nhan: '0–1 km', lop: 4 }, { nhan: 'Đập A' }]);
  });
  it('rings and density keep the region too', () => {
    expect(resultFeatures(base('rings'))[0].properties).toEqual({ nhan: 'Hình vẽ', vai_tro: 'vùng phân tích' });
  });
  it('names the save after the tool and the region', () => {
    expect(defaultSaveTitle(base('rings'), 'Hình vẽ')).toBe('Vùng đệm nhiều vòng — Hình vẽ');
  });
});
