import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { officialOptions, type LayerOption } from '../model/layerOptions';
import { LayerChecklistView, LayerSelectView } from './LayerPicker.view';

const personal: LayerOption[] = [
  { value: 'p:m:a', ref: { kind: 'personal', mapId: 'm', layerId: 'a' }, label: 'Khảo sát › Điểm', group: 'personal', geometry: 'point', numericFields: [] },
  { value: 'p:m:r', ref: { kind: 'personal', mapId: 'm', layerId: 'r' }, label: 'Khảo sát › Mưa', group: 'personal', geometry: null, numericFields: [], disabledReason: 'Lớp raster — dùng Thống kê raster' },
];
const options = { official: officialOptions(), personal };

describe('layer pickers', () => {
  it('the select groups official and personal layers, disables a raster, and returns a LayerRef', async () => {
    const onChange = vi.fn();
    render(<LayerSelectView label="Lớp" options={options} value={{ kind: 'official', layerKey: 'dams' }} onChange={onChange} />);
    screen.getByRole('combobox', { name: 'Lớp' }).focus();
    await userEvent.keyboard('{ArrowDown}');
    expect(await screen.findByRole('group', { name: 'Bản của tôi' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /Khảo sát › Mưa/ })).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(screen.getByRole('option', { name: 'Khảo sát › Điểm' }));
    expect(onChange).toHaveBeenCalledWith({ kind: 'personal', mapId: 'm', layerId: 'a' });
  });

  it('officialOnly leaves the personal group out', async () => {
    render(<LayerSelectView label="Lớp" options={options} officialOnly value={{ kind: 'official', layerKey: 'dams' }} onChange={vi.fn()} />);
    screen.getByRole('combobox', { name: 'Lớp' }).focus();
    await userEvent.keyboard('{ArrowDown}');
    await screen.findByRole('group', { name: 'Lớp chính thức' });
    expect(screen.queryByRole('group', { name: 'Bản của tôi' })).toBeNull();
  });

  it('the checklist adds and removes layers', async () => {
    const onChange = vi.fn();
    render(<LayerChecklistView legend="Lớp cần chọn" options={options} value={[{ kind: 'official', layerKey: 'dams' }]} onChange={onChange} />);
    await userEvent.click(screen.getByRole('checkbox', { name: 'Khảo sát › Điểm' }));
    expect(onChange).toHaveBeenCalledWith([{ kind: 'official', layerKey: 'dams' }, { kind: 'personal', mapId: 'm', layerId: 'a' }]);
    expect(screen.getByRole('checkbox', { name: 'Khảo sát › Mưa' })).toBeDisabled();
  });

  it('signed out (no personal layers), there is no group heading in the checklist', () => {
    render(<LayerChecklistView legend="Lớp cần chọn" options={{ official: officialOptions(), personal: [] }} value={[]} onChange={vi.fn()} />);
    expect(screen.queryByText('Bản của tôi')).toBeNull();
  });
});
