/*
 * DEVELOPMENT-ONLY design-system gallery (/__dev/ui). Renders primitives with static props for visual,
 * contrast and keyboard review. It performs no API calls and is excluded from production builds.
 */
import { Plus, Trash2 } from 'lucide-react';
import { useContext, useState } from 'react';
import { CatalogContext } from '@/api/lookups';
import { Checkbox } from '@/design-system/checkbox';
import { ChoiceField, type ChoiceOption } from '@/design-system/choice';
import { ComboField } from '@/design-system/combo';
import { DateField, DateRangeField, DateTimeField } from '@/design-system/date-field';
import { ApiError } from '@/api/errors';
import { usePreferences } from '@/app/preferences';
import { Avatar, AvatarGroup } from '@/design-system/avatar';
import { Badge, RoleBadge, SpecialtyTag, StatusChip } from '@/design-system/badge';
import { Button, IconButton } from '@/design-system/button';
import { ConfirmDialog, Dialog, DialogContent, DialogTrigger } from '@/design-system/dialog';
import { Field, Input, Textarea } from '@/design-system/field';
import { Kbd } from '@/design-system/kbd';
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from '@/design-system/menu';
import { Panel } from '@/design-system/page';
import { Sheet } from '@/design-system/sheet';
import { BlockedState, EmptyState, ErrorState, ListSkeleton } from '@/design-system/states';
import { toast } from '@/design-system/toast';

/** Status, role and specialty badges need the server catalog, which this API-free page does not load. */
function CatalogBadges() {
  const catalog = useContext(CatalogContext);
  if (!catalog) return <span className="text-sm text-muted">Status, role and specialty badges take their labels from GET /lookups; preview them in the signed-in app.</span>;
  return (
    <>
      {catalog.options('taskStates').map((s) => <StatusChip key={s.code} state={s.code} />)}
      {catalog.lookups.roles.map((r) => <RoleBadge key={r.code} role={r.code} />)}
      {catalog.lookups.specialties.slice(0, 1).map((sp) => <SpecialtyTag key={sp.code} specialty={sp.code} />)}
    </>
  );
}

/** Neutral demo data (development gallery only): a short list, a long list, dates, a range, a date-time, checkboxes. */
const SHORT: ChoiceOption[] = [{ id: '', label: 'Any' }, { id: 'a', label: 'Option A' }, { id: 'b', label: 'Option B', description: 'With secondary text' }, { id: 'c', label: 'Option C (no longer available)', disabled: true }];
const LONG: ChoiceOption[] = Array.from({ length: 120 }, (_, i) => ({ id: `item-${i + 1}`, label: `Item ${i + 1}` }));

function PickerDemo() {
  const [short, setShort] = useState('');
  const [required, setRequired] = useState<string | null>(null);
  const [long, setLong] = useState('item-42');
  const [date, setDate] = useState('2028-02-29');
  const [range, setRange] = useState({ from: '2028-02-01', to: '2028-02-29' });
  const [when, setWhen] = useState('2028-03-26T02:30');
  const [checks, setChecks] = useState([true, false]);
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <ChoiceField label="Short list" options={SHORT} value={short} onChange={setShort} />
      <ChoiceField label="Required, nothing chosen" required options={SHORT.slice(1)} value={required} onChange={setRequired} placeholder="Choose an option" error={required ? null : 'Choose an option.'} />
      <ComboField label="Long searchable list" options={LONG} value={long} onChange={setLong} hint="Type to filter; only listed items can be chosen." />
      <ChoiceField label="Compact toolbar choice" hideLabel size="sm" valuePrefix="Sort: " options={LONG.slice(0, 4)} value={long} onChange={setLong} placeholder="Default order" />
      <DateField label="Date (leap day)" value={date} onChange={setDate} min="2028-01-01" max="2028-12-31" hint="Monday-first weeks, today marked." />
      <DateRangeField label="Closed range" from={range.from} to={range.to} onChange={setRange} />
      <DateTimeField label="Started" value={when} onChange={setWhen} timeZoneLabel="Europe/London" />
      <div className="flex flex-col gap-2">
        <Checkbox checked={checks.every(Boolean)} indeterminate={checks.some(Boolean) && !checks.every(Boolean)} onChange={(on) => setChecks(checks.map(() => on))}>All</Checkbox>
        {checks.map((on, i) => <Checkbox key={i} checked={on} onChange={(next) => setChecks(checks.map((c, j) => (j === i ? next : c)))}>Item {i + 1}</Checkbox>)}
        <Checkbox checked disabled onChange={() => undefined}>Disabled</Checkbox>
      </div>
    </div>
  );
}

export function Gallery() {
  const prefs = usePreferences();
  const [confirm, setConfirm] = useState(false);
  const [sheet, setSheet] = useState(false);
  const sample = new ApiError({ kind: 'conflict', status: 409, code: 'STALE_VERSION', message: 'stale', requestId: 'req-demo' });
  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-6 p-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Design system</h1>
          <p className="text-sm text-muted">Development-only gallery. Not part of the product build.</p>
        </div>
        <div className="flex gap-2">
          <Button onClick={() => prefs.update({ theme: prefs.theme === 'dark' ? 'light' : 'dark' })}>Toggle theme</Button>
          <Button onClick={() => prefs.update({ density: prefs.density === 'compact' ? 'comfortable' : 'compact' })}>Density: {prefs.density}</Button>
        </div>
      </header>
      <Panel title="Buttons">
        <div className="flex flex-wrap items-center gap-2 p-4">
          <Button variant="primary"><Plus aria-hidden="true" /> Primary</Button>
          <Button>Secondary</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="danger"><Trash2 aria-hidden="true" /> Danger</Button>
          <Button variant="primary" loading>Saving</Button>
          <Button disabled>Disabled</Button>
          <Button size="sm">Small</Button>
          <IconButton label="Delete item" icon={<Trash2 />} />
          <Kbd>Ctrl</Kbd><Kbd>K</Kbd>
        </div>
      </Panel>
      <Panel title="Status and identity">
        <div className="flex flex-wrap items-center gap-2 p-4">
          <CatalogBadges />
          <Badge tone="danger">Overdue</Badge>
          <Avatar name="Ada Lovelace" /><Avatar name="Grace Hopper" size="lg" />
          <AvatarGroup label="Team" people={['Ada Lovelace', 'Alan Turing', 'Grace Hopper', 'Linus T', 'Barbara Liskov'].map((n) => ({ id: n, name: n }))} />
        </div>
      </Panel>
      <Panel title="Form controls">
        <div className="grid gap-4 p-4 sm:grid-cols-2">
          <Field label="Title" required hint="Up to 200 characters.">{(p) => <Input {...p} placeholder="Placeholder" />}</Field>
          <Field label="Key" error="Use 2–10 characters.">{(p) => <Input {...p} defaultValue="1x" />}</Field>
          <Field label="Comment">{(p) => <Textarea {...p} />}</Field>
        </div>
      </Panel>
      <Panel title="Pickers (React Aria)">
        <div className="p-4"><PickerDemo /></div>
        <div className="flex flex-wrap gap-2 border-t border-border p-4">
          <Dialog>
            <DialogTrigger asChild><Button>Pickers in a dialog</Button></DialogTrigger>
            <DialogContent title="Pickers in a modal" description="The first Escape closes the open picker; the dialog stays open." footer={<Button variant="primary">Done</Button>}><PickerDemo /></DialogContent>
          </Dialog>
          <Button onClick={() => setSheet(true)}>Pickers in a drawer</Button>
        </div>
      </Panel>
      <Panel title="Overlays">
        <div className="flex flex-wrap gap-2 p-4">
          <Menu>
            <MenuTrigger asChild><Button>Open menu</Button></MenuTrigger>
            <MenuContent align="start"><MenuLabel>Move to</MenuLabel><MenuItem>In Progress</MenuItem><MenuSeparator /><MenuItem tone="danger">Archive</MenuItem></MenuContent>
          </Menu>
          <Dialog>
            <DialogTrigger asChild><Button>Open dialog</Button></DialogTrigger>
            <DialogContent title="Dialog title" description="Supporting description." footer={<Button variant="primary">Done</Button>}>Body content.</DialogContent>
          </Dialog>
          <Button onClick={() => setConfirm(true)}>Confirm dialog</Button>
          <Button onClick={() => setSheet(true)}>Open drawer</Button>
          <Button onClick={() => toast.success('Saved', 'Your change was committed.')}>Success toast</Button>
          <Button onClick={() => toast.fromError(sample)}>Error toast</Button>
        </div>
      </Panel>
      <Panel title="States">
        <div className="grid gap-px bg-border md:grid-cols-2">
          <div className="bg-surface"><EmptyState compact title="No tasks yet">Create the first task.</EmptyState></div>
          <div className="bg-surface"><ErrorState compact error={sample} onRetry={() => undefined} /></div>
          <div className="bg-surface"><BlockedState compact feature="Sprints" tracking="FE-S3-SPRINTS" needs="Example blocker copy." /></div>
          <div className="bg-surface"><ListSkeleton rows={3} /></div>
        </div>
      </Panel>
      <ConfirmDialog open={confirm} onOpenChange={setConfirm} title="Archive project?" description="History is kept." confirmLabel="Archive" onConfirm={() => undefined} />
      <Sheet open={sheet} onOpenChange={setSheet} title="Drawer"><div className="p-5"><PickerDemo /></div></Sheet>
    </main>
  );
}
