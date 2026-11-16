import { describe, expect, it } from 'vitest';
import type { MapDetail } from '../../my-maps/api/workspace.api';
import { TERRAIN_OPTIONS, officialOptions, personalOptions, personalRasterOptions, refKey } from './layerOptions';

const layer = (over: Record<string, unknown>) => ({
  id: 'l1', kind: 'free', title: 'Điểm', position: 0, style: {}, geometryType: 'point', fields: [], layerKey: null,
  draftId: null, featureCount: 3, raster: null, catalogue: null, ...over,
});
const map = (layers: Record<string, unknown>[]) =>
  ({ id: 'm1', title: 'Khảo sát', layers, description: '', ownerId: 'u', ownerName: 'A', revision: 1, updatedAt: '', layerCount: layers.length, role: 'owner' }) as unknown as MapDetail;

describe('layer options', () => {
  it('lists the 8 official layers with their geometry and number fields', () => {
    const o = officialOptions();
    expect(o).toHaveLength(8);
    const dams = o.find((x) => x.value === 'o:dams')!;
    expect(dams).toMatchObject({ label: 'Đập & Hồ chứa', geometry: 'point', group: 'official' });
    expect(dams.numericFields.map((f) => f.name)).toEqual(['wattage_mw', 'annual_output']);
    expect(o.find((x) => x.value === 'o:rivers')!.geometry).toBe('line');
  });

  it('personal layers: drawn and edit copies analysable, raster and catalogue disabled, annotation left out', () => {
    const o = personalOptions([map([
      layer({ id: 'free', fields: [{ name: 'muc_nuoc', type: 'number' }, { name: 'ten', type: 'text' }] }),
      layer({ id: 'copy', kind: 'edit_copy', layerKey: 'lakes', geometryType: null }),
      layer({ id: 'r', kind: 'raster', geometryType: null }),
      layer({ id: 'c', kind: 'catalogue', geometryType: null }),
      layer({ id: 'n', kind: 'annotation' }),
    ])]);
    expect(o.map((x) => x.ref)).toEqual([
      { kind: 'personal', mapId: 'm1', layerId: 'free' }, { kind: 'personal', mapId: 'm1', layerId: 'copy' },
      { kind: 'personal', mapId: 'm1', layerId: 'r' }, { kind: 'personal', mapId: 'm1', layerId: 'c' },
    ]);
    expect(o[0]).toMatchObject({ label: 'Khảo sát › Điểm', geometry: 'point', numericFields: [{ name: 'muc_nuoc', label: 'muc_nuoc' }] });
    expect(o[1]).toMatchObject({ geometry: 'polygon' });
    expect(o[2].disabledReason).toBe('Lớp raster — dùng Thống kê raster');
    expect(o[3].disabledReason).toMatch(/^Lớp liên kết Danh mục/);
    expect(refKey(o[0].ref)).toBe('p:m1:free');
  });
});

describe('raster options', () => {
  it('terrain rasters always; personal rasters with one band enabled, several bands disabled', () => {
    expect(TERRAIN_OPTIONS.map((o) => o.label)).toEqual(['Độ cao (DEM)', 'Độ dốc', 'Hướng dốc']);
    const o = personalRasterOptions([map([
      layer({ id: 'r1', kind: 'raster', geometryType: null, raster: { bands: 1 } }),
      layer({ id: 'r3', kind: 'raster', geometryType: null, raster: { bands: 4 } }),
      layer({ id: 'f', kind: 'free' }),
    ])]);
    expect(o.map((x) => [x.value, x.disabledReason ?? null])).toEqual([
      ['p:m1:r1', null], ['p:m1:r3', 'Ảnh nhiều kênh — chưa thống kê được'],
    ]);
  });
});
