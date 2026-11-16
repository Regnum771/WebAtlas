import { describe, expect, it } from 'vitest';
import type { AnalysisResult } from '@webatlas/shared';
import { personalRowRoi } from './personalRows';

const result = (type: string): AnalysisResult => ({
  op: 'select_within', summary: {},
  geometries: [
    { role: 'input', geometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] } },
    { role: 'highlight', featureId: '7', geometry: (type === 'Point' ? { type, coordinates: [108, 16] } : { type, coordinates: [[108, 16], [108.1, 16]] }) as never },
  ],
});
const row = { mapId: 'm', layerId: 'l', featureId: '7', name: 'A', lon: 108, lat: 16 };

describe('personal result rows', () => {
  it('become a drawn region from their own shape', () => {
    expect(personalRowRoi(result('Point'), row)).toEqual({ source: 'drawn', geometry: { type: 'Point', coordinates: [108, 16] } });
  });
  it('a multi-part shape, or an official row, gives none', () => {
    expect(personalRowRoi(result('MultiLineString'), row)).toBeNull();
    expect(personalRowRoi(result('Point'), { layerKey: 'dams', featureId: '7', name: 'A' })).toBeNull();
  });
});
