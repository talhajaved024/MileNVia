import { Plus, Tag } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import type { Member, Project, Task } from '@/api/contract';
import { useCatalog } from '@/api/lookups';
import { fieldErrors } from '@/api/errors';
import { flattenPages, useEditTask } from '@/api/queries';
import { useMilestones, useSprints } from '@/api/planning';
import { useCreateLabel, usePlanTask, useProjectLabels, useTagTask, useTaskLabels } from '@/api/tasks-extra';
import { Checkbox, SwatchRadioGroup } from '@/design-system/checkbox';
import { CommitDateField } from '@/design-system/date-field';
import { ComboField } from '@/design-system/combo';
import { ChoiceField } from '@/design-system/choice';
import { catalogChoices, withNone } from '@/design-system/catalog-choices';
import { Button } from '@/design-system/button';
import { Dialog, DialogContent } from '@/design-system/dialog';
import { Field, Input } from '@/design-system/field';
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from '@/design-system/menu';
import { toast } from '@/design-system/toast';
import { formatDate, formatMinutes, parseDuration } from '@/lib/format';
import { PriorityBadge } from './meta';
import { CommitInput, Person, reportWriteError, useTaskHref } from './shared';
import { TaskStateMenu } from './TaskStateMenu';


function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="pt-1.5 text-sm text-muted">{label}</dt>
      <dd className="min-w-0 text-sm">{children}</dd>
    </>
  );
}

/** Task properties with in-place editing. Every control is gated by the task's server capabilities. */
export function TaskProperties({ task: t, project, members }: { task: Task; project: Project | undefined; members: Map<string, Member> }) {
  const edit = useEditTask(t.id);
  const plan = usePlanTask(t.id);
  const sprints = useSprints(t.canAssign ? t.projectId : undefined);
  const milestones = useMilestones(t.canAssign ? t.projectId : undefined);
  const busy = edit.isPending || plan.isPending;
  const memberList = [...members.values()].sort((a, b) => a.name.localeCompare(b.name));
  const href = useTaskHref();
  const catalog = useCatalog();

  const doPlan = (patch: Omit<Parameters<typeof plan.mutate>[0], 'expectedVersion'>, what: string) =>
    plan.mutate({ expectedVersion: t.version, ...patch }, { onSuccess: () => toast.success(`${what} updated`), onError: (e) => reportWriteError(e, `${what} not saved`) });
  const doEdit = (patch: Omit<Parameters<typeof edit.mutate>[0], 'expectedVersion'>, what: string) =>
    edit.mutate({ expectedVersion: t.version, ...patch }, { onSuccess: () => toast.success(`${what} updated`), onError: (e) => reportWriteError(e, `${what} not saved`) });

  const openSprints = flattenPages(sprints.data).filter((s) => s.state !== 'closed' || s.id === t.sprintId);
  const sprintName = (id: string | null) => (id ? (flattenPages(sprints.data).find((s) => s.id === id)?.name ?? 'Sprint') : 'No sprint');
  const milestoneName = (id: string | null) => (id ? (flattenPages(milestones.data).find((m) => m.id === id)?.title ?? 'Milestone') : 'No milestone');

  return (
    <dl className="grid grid-cols-[104px_minmax(0,1fr)] items-start gap-x-3 gap-y-2.5">
      <Row label="Status">
        <TaskStateMenu task={t} projectId={t.projectId} />
      </Row>

      <Row label="Type">
        {t.canEdit ? (
          <ChoiceField label="Type" hideLabel size="sm" value={t.type} disabled={busy} options={catalogChoices(catalog, 'taskTypes', { current: t.type })} onChange={(code) => doEdit({ type: code as Task['type'] }, 'Type')} />
        ) : (
          <span className="inline-block pt-1.5">{catalog.label('taskTypes', t.type)}</span>
        )}
      </Row>

      <Row label="Priority">
        {t.canAssign ? (
          <ChoiceField label="Priority" hideLabel size="sm" value={t.priority} disabled={busy} options={catalogChoices(catalog, 'taskPriorities', { current: t.priority })} onChange={(code) => doPlan({ priority: code as Task['priority'] }, 'Priority')} />
        ) : (
          <span className="inline-block pt-1"><PriorityBadge priority={t.priority} /></span>
        )}
      </Row>

      <Row label="Assignee">
        {t.canAssign ? (
          <ComboField label="Assignee" hideLabel size="sm" value={t.assigneeId ?? ''} disabled={busy} onChange={(id) => doPlan({ assigneeId: id || null }, 'Assignee')}
            options={withNone('Unassigned', [
              ...memberList.filter((m) => catalog.canBeAssignee(m.role) || m.id === t.assigneeId).map((m) => ({ id: m.id, label: m.name })),
              // The current assignee is always shown by the server's name, even outside the loaded roster (0.22.0).
              ...(t.assigneeId && !members.has(t.assigneeId) ? [{ id: t.assigneeId, label: t.assigneeName ?? 'Former member' }] : []),
            ])} />
        ) : (
          <span className="inline-block pt-1"><Person id={t.assigneeId} members={members} empty="Unassigned" fallback={t.assigneeName ?? undefined} /></span>
        )}
      </Row>

      <Row label="Reviewer">
        {t.canAssign ? (
          <ComboField label="Reviewer" hideLabel size="sm" value={t.reviewerId ?? ''} disabled={busy} onChange={(id) => doPlan({ reviewerId: id || null }, 'Reviewer')}
            options={withNone('No reviewer', memberList.filter((m) => catalog.canBeReviewer(m.role) || m.id === t.reviewerId).map((m) => ({ id: m.id, label: m.name })))} />
        ) : (
          <span className="inline-block pt-1"><Person id={t.reviewerId} members={members} empty="No reviewer" /></span>
        )}
      </Row>

      <Row label="Reporter">
        <span className="inline-block pt-1"><Person id={t.reporterId} members={members} empty="Unknown" /></span>
      </Row>

      <Row label="Due date">
        {t.canSetDates ? (
          <CommitDateField label="Due date" value={t.dueDate ?? ''} disabled={busy} onCommit={(v) => doPlan({ dueDate: v || null }, 'Due date')}
            validate={(v) => (v && t.startDate && v < t.startDate ? 'Due date cannot be before the start date.' : null)} />
        ) : (
          <span className="inline-block pt-1.5 tabular">{formatDate(t.dueDate)}</span>
        )}
      </Row>

      <Row label="Start date">
        {t.canSetDates && t.canEdit ? (
          <CommitDateField label="Start date" value={t.startDate ?? ''} disabled={busy} onCommit={(v) => doEdit({ startDate: v || null }, 'Start date')}
            validate={(v) => (v && t.dueDate && v > t.dueDate ? 'Start date cannot be after the due date.' : null)} />
        ) : (
          <span className="inline-block pt-1.5 tabular">{formatDate(t.startDate)}</span>
        )}
      </Row>

      <Row label="Estimate">
        {t.canAssign ? (
          <CommitInput label="Estimate" value={t.estimateMinutes ? formatMinutes(t.estimateMinutes) : ''} placeholder="e.g. 2h 30m" disabled={busy}
            validate={(v) => (v.trim() === '' || parseDuration(v) !== null ? null : 'Use a duration like 2h 30m or 45m.')}
            onCommit={(v) => doPlan({ estimateMinutes: parseDuration(v) ?? 0 }, 'Estimate')} />
        ) : (
          <span className="inline-block pt-1.5 tabular">{t.estimateMinutes ? formatMinutes(t.estimateMinutes) : '—'}</span>
        )}
      </Row>

      <Row label="Sprint">
        {t.canAssign ? (
          <ChoiceField label="Sprint" hideLabel size="sm" value={t.sprintId ?? ''} disabled={busy || sprints.isPending} onChange={(id) => doPlan({ sprintId: id || null }, 'Sprint')}
            placeholder={sprints.isPending ? 'Loading…' : 'Choose…'}
            options={withNone('No sprint', openSprints.map((s) => ({ id: s.id, label: s.name, description: s.state === 'active' || s.state === 'closed' ? catalog.label('sprintStates', s.state) : undefined })))} />
        ) : (
          <span className="inline-block pt-1.5">{sprintName(t.sprintId)}</span>
        )}
      </Row>

      <Row label="Milestone">
        {t.canAssign ? (
          <ChoiceField label="Milestone" hideLabel size="sm" value={t.milestoneId ?? ''} disabled={busy || milestones.isPending} onChange={(id) => doPlan({ milestoneId: id || null }, 'Milestone')}
            placeholder={milestones.isPending ? 'Loading…' : 'Choose…'}
            options={withNone('No milestone', flattenPages(milestones.data).map((m) => ({ id: m.id, label: m.title, description: formatDate(m.dueDate) })))} />
        ) : (
          <span className="inline-block pt-1.5">{milestoneName(t.milestoneId)}</span>
        )}
      </Row>

      <Row label="Labels">
        <TaskLabels task={t} project={project} />
      </Row>

      <Row label="Review">
        {t.canSetReviewRequired ? (
          <Checkbox className="pt-1.5" checked={t.reviewRequired} disabled={busy} onChange={(on) => doEdit({ reviewRequired: on }, 'Review requirement')}>Required before done</Checkbox>
        ) : (
          <span className="inline-block pt-1.5">{t.reviewRequired ? 'Required before done' : 'Not required'}</span>
        )}
      </Row>

      <Row label="Blocked">
        {t.canEdit ? (
          <CommitInput label="Blocked reason" value={t.blockedReason ?? ''} placeholder="Not blocked" maxLength={500} disabled={busy} onCommit={(v) => doEdit({ blockedReason: v.trim() || null }, 'Blocked reason')} />
        ) : (
          <span className="inline-block pt-1.5">{t.blockedReason ?? 'Not blocked'}</span>
        )}
      </Row>

      {t.parentId ? (
        <Row label="Parent">
          <Link to={href(t.parentId)} className="inline-block pt-1.5 text-accent hover:underline">Open parent task</Link>
        </Row>
      ) : null}
    </dl>
  );
}


function TaskLabels({ task: t, project }: { task: Task; project: Project | undefined }) {
  const labels = useTaskLabels(t.id);
  const projectLabels = useProjectLabels(t.canEdit ? t.projectId : undefined);
  const tag = useTagTask(t.id);
  const [creating, setCreating] = useState(false);
  const current = labels.data?.items ?? [];
  const available = (projectLabels.data?.items ?? []).filter((l) => !current.some((c) => c.id === l.id));
  return (
    <div className="flex flex-wrap items-center gap-1.5 pt-1">
      {current.length === 0 && !t.canEdit ? <span className="text-muted">None</span> : null}
      {current.map((l) => (
        <span key={l.id} className="inline-flex h-6 items-center gap-1.5 rounded-full border border-border bg-surface px-2 text-xs font-medium">
          <span className="size-2 rounded-full" style={{ backgroundColor: l.color }} aria-hidden="true" />
          {l.name}
        </span>
      ))}
      {t.canEdit ? (
        <Menu>
          <MenuTrigger asChild>
            <Button size="sm" variant="ghost" className="h-6 px-1.5" disabled={tag.isPending} aria-label="Add label"><Plus aria-hidden="true" /> Label</Button>
          </MenuTrigger>
          <MenuContent align="start">
            <MenuLabel>Add label</MenuLabel>
            {available.length === 0 ? <MenuItem disabled>No other labels</MenuItem> : null}
            {available.map((l) => (
              <MenuItem key={l.id} onSelect={() => tag.mutate({ expectedVersion: t.version, labelId: l.id }, { onError: (e) => reportWriteError(e, 'Label not added') })}>
                <span className="size-2.5 rounded-full" style={{ backgroundColor: l.color }} aria-hidden="true" /> {l.name}
              </MenuItem>
            ))}
            {project?.canManageSprint && !project.archived ? (
              <>
                <MenuSeparator />
                <MenuItem onSelect={() => setCreating(true)}><Tag aria-hidden="true" /> Create label…</MenuItem>
              </>
            ) : null}
          </MenuContent>
        </Menu>
      ) : null}
      {creating ? <CreateLabelDialog projectId={t.projectId} onClose={() => setCreating(false)} /> : null}
    </div>
  );
}

function CreateLabelDialog({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const create = useCreateLabel(projectId);
  // Colours from the catalog (`labelColors`); none is preselected, the person chooses one.
  const colors = useCatalog().options('labelColors');
  const [name, setName] = useState('');
  const [color, setColor] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [colorError, setColorError] = useState<string | null>(null);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title="Create label"
        footer={
          <>
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="primary" form="create-label" type="submit" loading={create.isPending}>Create label</Button>
          </>
        }
      >
        <form
          id="create-label"
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return setError('Enter a label name.');
            if (!colors.some((c) => c.code === color)) return setColorError('Choose a colour.');
            create.mutate(
              { name: name.trim(), color },
              {
                onSuccess: () => { toast.success(`Label "${name.trim()}" created`); onClose(); },
                onError: (err) => { const f = fieldErrors(err); if (f.name) setError(f.name); else toast.fromError(err, 'Label not created'); },
              },
            );
          }}
        >
          <Field label="Name" required error={error}>
            {(p) => <Input {...p} value={name} maxLength={200} autoFocus onChange={(e) => { setName(e.target.value); setError(null); }} />}
          </Field>
          <SwatchRadioGroup label="Colour" required error={colorError} value={color} onChange={(code) => { setColor(code); setColorError(null); }}
            options={colors.map((c) => ({ id: c.code, label: c.label, color: c.code }))} />
        </form>
      </DialogContent>
    </Dialog>
  );
}
