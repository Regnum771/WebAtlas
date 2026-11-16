import { describe, it, expect } from 'vitest';
import type { Roi } from '@webatlas/shared';
import { DEFAULT_PARAMS, buildInput, paramsProblem, parseDistances, parseThreshold } from './tools';

const roi: Roi = { source: 'admin', level: 'province', code: '66' };

describe('buildInput', () => {
  it('sends the ROI as it is, with each tool’s own parameters', () => {
    expect(buildInput('select_within', DEFAULT_PARAMS, roi)).toEqual({ roi, layers: [{ kind: 'official', layerKey: 'dams' }] });
    expect(buildInput('nearest', DEFAULT_PARAMS, roi)).toEqual({ roi, layer: { kind: 'official', layerKey: 'dams' }, k: 5 });
    expect(buildInput('elevation_profile', DEFAULT_PARAMS, roi)).toEqual({ roi, samples: 100 });
    expect(buildInput('zonal_elevation', DEFAULT_PARAMS, roi)).toEqual({ roi });
  });
});

describe('A2 parameters', () => {
  const roi = { source: 'drawn', geometry: { type: 'Point', coordinates: [108, 16] } } as never;

  it('parses ring distances and says what is wrong', () => {
    expect(parseDistances('1, 3, 5')).toEqual({ km: [1, 3, 5] });
    expect(parseDistances('0,5; 2')).toEqual({ km: [0.5, 2] });
    expect(parseDistances('5, 1')).toEqual({ error: 'Các khoảng cách phải tăng dần.' });
    expect(parseDistances('1')).toEqual({ error: 'Cần từ 2 đến 5 khoảng cách.' });
    expect(parseDistances('1, 60')).toEqual({ error: 'Mỗi vòng tối đa 50 km.' });
    expect(parseDistances('a, 2')).toEqual({ error: 'Khoảng cách phải là số lớn hơn 0.' });
  });

  it('Chạy waits for what each tool needs', () => {
    expect(paramsProblem('admin_summary', { ...DEFAULT_PARAMS, adminMeasure: 'sum' })).toBe('Chọn trường số.');
    expect(paramsProblem('admin_summary', { ...DEFAULT_PARAMS, adminMeasure: 'sum', field: 'wattage_mw' })).toBeNull();
    expect(paramsProblem('enrich', { ...DEFAULT_PARAMS, columns: [] })).toBe('Chọn ít nhất một thuộc tính.');
    expect(paramsProblem('version_changes', { ...DEFAULT_PARAMS, fromVersionId: 'a', toVersionId: 'a' })).toBe('Chọn hai phiên bản khác nhau.');
    expect(paramsProblem('rings', { ...DEFAULT_PARAMS, distancesText: '3, 1' })).toBe('Các khoảng cách phải tăng dần.');
    expect(paramsProblem('distance', DEFAULT_PARAMS)).toBe('Chọn điểm đến trên bản đồ.');
  });

  it('builds each new request body', () => {
    const dams = { kind: 'official', layerKey: 'dams' };
    expect(buildInput('admin_summary', { ...DEFAULT_PARAMS, adminMeasure: 'mean', field: 'wattage_mw' }, roi))
      .toEqual({ roi, layer: dams, level: 'ward', measure: 'mean', field: 'wattage_mw' });
    expect(buildInput('admin_summary', { ...DEFAULT_PARAMS, field: 'wattage_mw' }, roi))
      .toEqual({ roi, layer: dams, level: 'ward', measure: 'count' });
    expect(buildInput('density', DEFAULT_PARAMS, roi)).toEqual({ roi, layer: dams, cells: 'hex', sizeKm: 5, measure: 'count' });
    expect(buildInput('rings', DEFAULT_PARAMS, roi)).toEqual({ roi, distancesKm: [1, 3, 5], layers: [dams] });
    expect(buildInput('nearest_facility', DEFAULT_PARAMS, roi)).toEqual({ roi, target: { kind: 'shelters' }, k: 5 });
    expect(buildInput('distance', { ...DEFAULT_PARAMS, to: { point: [108.1, 16], label: '16, 108.1' } }, roi))
      .toEqual({ roi, to: { point: [108.1, 16] } });
  });
});

describe('A3 parameters', () => {
  const roi = { source: 'drawn', geometry: { type: 'Point', coordinates: [108, 16] } } as never;
  it('a threshold accepts a decimal comma, and Chạy waits for one', () => {
    expect(parseThreshold('0,3')).toBe(0.3);
    expect(parseThreshold(' ')).toBeNull();
    expect(paramsProblem('raster_stats', { ...DEFAULT_PARAMS, rasterMode: 'threshold' })).toBe('Nhập ngưỡng là một số.');
    expect(paramsProblem('raster_stats', DEFAULT_PARAMS)).toBeNull();
  });
  it('builds the raster requests', () => {
    expect(buildInput('raster_stats', DEFAULT_PARAMS, roi)).toEqual({ roi, raster: { kind: 'terrain', name: 'dem' }, mode: 'values' });
    expect(buildInput('raster_stats', { ...DEFAULT_PARAMS, rasterMode: 'threshold', thresholdOp: 'lte', thresholdText: '8' }, roi))
      .toEqual({ roi, raster: { kind: 'terrain', name: 'dem' }, mode: 'threshold', threshold: { op: 'lte', value: 8 } });
    expect(buildInput('slope_aspect', DEFAULT_PARAMS, roi)).toEqual({ roi });
  });
});
