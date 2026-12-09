/*
 * DEVELOPMENT-ONLY design-system gallery (/__dev/ui). Renders primitives with static props for visual,
 * contrast and keyboard review. It performs no API calls and is excluded from production builds.
 */
import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { TASK_STATES } from '@/api/contract';
import { ApiError } from '@/api/errors';
import { usePreferences } from '@/app/preferences';
import { Avatar, AvatarGroup } from '@/design-system/avatar';
import { Badge, RoleBadge, SpecialtyTag, StatusChip } from '@/design-system/badge';
import { Button, IconButton } from '@/design-system/button';
import { ConfirmDialog, Dialog, DialogContent, DialogTrigger } from '@/design-system/dialog';
import { Field, Input, Select, Textarea } from '@/design-system/field';
import { Kbd } from '@/design-system/kbd';
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from '@/design-system/menu';
import { Panel } from '@/design-system/page';
import { Sheet } from '@/design-system/sheet';
import { BlockedState, EmptyState, ErrorState, ListSkeleton } from '@/design-system/states';
import { toast } from '@/design-system/toast';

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
          {TASK_STATES.map((s) => <StatusChip key={s} state={s} />)}
          <Badge tone="danger">Overdue</Badge>
          <RoleBadge role="ceo" /><RoleBadge role="team_lead" /><RoleBadge role="trainee" /><SpecialtyTag specialty="full_stack" />
          <Avatar name="Ada Lovelace" /><Avatar name="Grace Hopper" size="lg" />
          <AvatarGroup label="Team" people={['Ada Lovelace', 'Alan Turing', 'Grace Hopper', 'Linus T', 'Barbara Liskov'].map((n) => ({ id: n, name: n }))} />
        </div>
      </Panel>
      <Panel title="Form controls">
        <div className="grid gap-4 p-4 sm:grid-cols-2">
          <Field label="Title" required hint="Up to 200 characters.">{(p) => <Input {...p} placeholder="Placeholder" />}</Field>
          <Field label="Key" error="Use 2–10 characters.">{(p) => <Input {...p} defaultValue="1x" />}</Field>
          <Field label="Assignee">{(p) => <Select {...p}><option>Unassigned</option></Select>}</Field>
          <Field label="Comment">{(p) => <Textarea {...p} />}</Field>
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
      <Sheet open={sheet} onOpenChange={setSheet} title="Drawer"><p className="p-5">Drawer content.</p></Sheet>
    </main>
  );
}
