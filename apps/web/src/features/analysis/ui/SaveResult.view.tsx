import { useEffect, useId, useState } from 'react';
import { Button } from '../../../shared/ui/Button';
import { Dialog } from '../../../shared/ui/Dialog';
import { Message } from '../../../shared/ui/Message';
import { Input } from '../../../shared/ui/shadcn/input';
import { Label } from '../../../shared/ui/shadcn/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../../shared/ui/shadcn/select';

export interface SaveResultViewProps {
  count: number;
  maps: { id: string; title: string }[];
  defaultTitle: string;
  saving: boolean;
  error: string | null;
  onSave: (target: { title: string; mapId?: string }) => Promise<boolean>;
}

const NEW_MAP = 'new';

/** Lưu vào Bản của tôi: a button, and a dialog choosing a new map (default) or one of the reader's own. */
export function SaveResultView({ count, maps, defaultTitle, saving, error, onSave }: SaveResultViewProps) {
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState(NEW_MAP);
  const [title, setTitle] = useState(defaultTitle);
  const id = useId();
  useEffect(() => { if (open) { setTitle(defaultTitle); setTarget(NEW_MAP); } }, [open, defaultTitle]);
  const submit = async () => {
    const ok = await onSave(target === NEW_MAP ? { title: title.trim() } : { title: title.trim(), mapId: target });
    if (ok) setOpen(false);
  };
  return (
    <>
      <Button size="sm" variant="quiet" onClick={() => setOpen(true)}>Lưu vào Bản của tôi</Button>
      <Dialog open={open} title="Lưu kết quả vào Bản của tôi" onClose={() => setOpen(false)}>
        <div className="flex flex-col gap-gap text-body">
          <p className="m-0 text-label text-ink-2">{count.toLocaleString('vi-VN')} đối tượng, mỗi loại hình một lớp.</p>
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor={`${id}-map`} className="font-normal">Lưu vào</Label>
            <Select value={target} onValueChange={setTarget}>
              <SelectTrigger id={`${id}-map`} className="w-56 min-w-0"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={NEW_MAP}>Bản đồ mới</SelectItem>
                {maps.map((m) => <SelectItem key={m.id} value={m.id}>{m.title}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor={`${id}-title`} className="font-normal">Tên lớp</Label>
            <Input id={`${id}-title`} className="w-56" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
          </div>
          {error && <Message tone="error" title={error} />}
          <div className="flex justify-end gap-1.5">
            <Button size="sm" variant="quiet" onClick={() => setOpen(false)}>Huỷ</Button>
            <Button size="sm" variant="solid" busy={saving} busyLabel="Đang lưu" disabled={title.trim() === ''} onClick={() => void submit()}>Lưu</Button>
          </div>
        </div>
      </Dialog>
    </>
  );
}
