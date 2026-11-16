import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SaveResultView } from './SaveResult.view';

describe('SaveResultView', () => {
  it('saves into a new map by default, with the title it suggests', async () => {
    const onSave = vi.fn(async () => true);
    render(<SaveResultView count={3} maps={[{ id: 'm1', title: 'Khảo sát' }]} defaultTitle="Mật độ — Hình vẽ" saving={false} error={null} onSave={onSave} />);
    await userEvent.click(screen.getByRole('button', { name: 'Lưu vào Bản của tôi' }));
    expect(screen.getByRole('dialog', { name: 'Lưu kết quả vào Bản của tôi' })).toHaveTextContent('3 đối tượng');
    expect(screen.getByRole('textbox', { name: 'Tên lớp' })).toHaveValue('Mật độ — Hình vẽ');
    await userEvent.click(screen.getByRole('button', { name: 'Lưu' }));
    expect(onSave).toHaveBeenCalledWith({ title: 'Mật độ — Hình vẽ' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('into one of the reader’s maps, and shows a failure in the dialog', async () => {
    const onSave = vi.fn(async () => false);
    const { rerender } = render(<SaveResultView count={1} maps={[{ id: 'm1', title: 'Khảo sát' }]} defaultTitle="x" saving={false} error={null} onSave={onSave} />);
    await userEvent.click(screen.getByRole('button', { name: 'Lưu vào Bản của tôi' }));
    screen.getByRole('combobox', { name: 'Lưu vào' }).focus();
    await userEvent.keyboard('{ArrowDown}');
    await userEvent.click(await screen.findByRole('option', { name: 'Khảo sát' }));
    await userEvent.click(screen.getByRole('button', { name: 'Lưu' }));
    expect(onSave).toHaveBeenCalledWith({ title: 'x', mapId: 'm1' });
    rerender(<SaveResultView count={1} maps={[{ id: 'm1', title: 'Khảo sát' }]} defaultTitle="x" saving={false} error="Bản đồ đã thay đổi ở nơi khác." onSave={onSave} />);
    expect(screen.getByRole('dialog')).toHaveTextContent('Bản đồ đã thay đổi ở nơi khác.');
  });
});
