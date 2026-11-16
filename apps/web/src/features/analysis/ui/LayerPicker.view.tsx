import { useId } from 'react';
import type { LayerRef } from '@webatlas/shared';
import { Checkbox } from '../../../shared/ui/shadcn/checkbox';
import { Label } from '../../../shared/ui/shadcn/label';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '../../../shared/ui/shadcn/select';
import { refKey, type LayerOption } from '../model/layerOptions';

const GROUPS = [
  { key: 'official', label: 'Lớp chính thức' },
  { key: 'personal', label: 'Bản của tôi' },
] as const;

export interface LayerPickerOptions { official: LayerOption[]; personal: LayerOption[] }

/** Options in group order, the personal group only when it has any. */
function grouped(options: LayerPickerOptions, officialOnly: boolean) {
  return GROUPS
    .filter((g) => !(officialOnly && g.key === 'personal'))
    .map((g) => ({ ...g, items: options[g.key] }))
    .filter((g) => g.items.length > 0);
}

/** One layer, from a list grouped into Lớp chính thức and Bản của tôi. */
export function LayerSelectView({
  label, options, value, onChange, officialOnly = false,
}: { label: string; options: LayerPickerOptions; value: LayerRef; onChange: (ref: LayerRef) => void; officialOnly?: boolean }) {
  const id = useId();
  const all = [...options.official, ...options.personal];
  return (
    <div className="flex items-center justify-between gap-2">
      <Label htmlFor={id} className="font-normal">{label}</Label>
      <Select
        value={refKey(value)}
        onValueChange={(v) => { const o = all.find((x) => x.value === v); if (o && !o.disabledReason) onChange(o.ref); }}
      >
        <SelectTrigger id={id} className="w-48 min-w-0"><SelectValue /></SelectTrigger>
        <SelectContent>
          {grouped(options, officialOnly).map((g) => (
            <SelectGroup key={g.key}>
              <SelectLabel>{g.label}</SelectLabel>
              {g.items.map((o) => (
                <SelectItem key={o.value} value={o.value} disabled={Boolean(o.disabledReason)} title={o.disabledReason}>
                  {o.label}{o.disabledReason ? ` — ${o.disabledReason}` : ''}
                </SelectItem>
              ))}
            </SelectGroup>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/** Several layers, as checkboxes under the two group headings. */
export function LayerChecklistView({
  legend, options, value, onChange,
}: { legend: string; options: LayerPickerOptions; value: LayerRef[]; onChange: (refs: LayerRef[]) => void }) {
  const id = useId();
  const chosen = new Set(value.map(refKey));
  const toggle = (o: LayerOption, on: boolean) =>
    onChange(on ? [...value, o.ref] : value.filter((r) => refKey(r) !== o.value));
  return (
    <fieldset className="m-0 min-w-0 border-0 p-0">
      <legend className="mb-1.5 p-0 text-label font-semibold text-ink-2">{legend}</legend>
      {grouped(options, false).map((g) => (
        <div key={g.key} role="group" aria-label={g.label} className="mb-1.5">
          {options.personal.length > 0 && <div className="mb-1 text-label text-ink-2">{g.label}</div>}
          <div className="grid grid-cols-2 gap-x-2 gap-y-1.5">
            {g.items.map((o, i) => (
              <div key={o.value} className="flex min-w-0 items-center gap-1.5" title={o.disabledReason}>
                <Checkbox
                  id={`${id}-${g.key}-${i}`} checked={chosen.has(o.value)} disabled={Boolean(o.disabledReason)}
                  onCheckedChange={(on) => toggle(o, on === true)}
                />
                <Label htmlFor={`${id}-${g.key}-${i}`} className="min-w-0 truncate font-normal">{o.label}</Label>
              </div>
            ))}
          </div>
        </div>
      ))}
    </fieldset>
  );
}
