import { Plus, Tag } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { PRIORITIES, type Member, type Project, REVIEWER_ROLES, type Task, TASK_TYPES } from '@/api/contract';
import { fieldErrors } from '@/api/errors';
import { flattenPages, useEditTask } from '@/api/queries';
import { useMilestones, useSprints } from '@/api/planning';
import { useCreateLabel, usePlanTask, useProjectLabels, useTagTask, useTaskLabels } from '@/api/tasks-extra';
import { Button } from '@/design-system/button';
import { Dialog, DialogContent } from '@/design-system/dialog';
import { Field, Input, Select } from '@/design-system/field';
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from '@/design-system/menu';
import { toast } from '@/design-system/toast';
import { formatDate, formatMinutes, parseDuration } from '@/lib/format';
import { PRIORITY_META, PriorityBadge, TYPE_META } from './meta';
import { CommitInput, Person, reportWriteError, useTaskHref } from './shared';
import { TaskStateMenu } from './TaskStateMenu';

const selectSm = 'h-8 text-sm';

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
          <Select aria-label="Type" className={selectSm} value={t.type} disabled={busy} onChange={(e) => doEdit({ type: e.target.value as Task['type'] }, 'Type')}>
            {TASK_TYPES.map((type) => <option key={type} value={type}>{TYPE_META[type].label}</option>)}
          </Select>
        ) : (
          <span className="inline-block pt-1.5">{TYPE_META[t.type].label}</span>
        )}
      </Row>

      <Row label="Priority">
        {t.canAssign ? (
          <Select aria-label="Priority" className={selectSm} value={t.priority} disabled={busy} onChange={(e) => doPlan({ priority: e.target.value as Task['priority'] }, 'Priority')}>
            {PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY_META[p].label}</option>)}
          </Select>
        ) : (
          <span className="inline-block pt-1"><PriorityBadge priority={t.priority} /></span>
        )}
      </Row>

      <Row label="Assignee">
        {t.canAssign ? (
          <Select aria-label="Assignee" className={selectSm} value={t.assigneeId ?? ''} disabled={busy} onChange={(e) => doPlan({ assigneeId: e.target.value || null }, 'Assignee')}>
            <option value="">Unassigned</option>
            {memberList.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </Select>
        ) : (
          <span className="inline-block pt-1"><Person id={t.assigneeId} members={members} empty="Unassigned" /></span>
        )}
      </Row>

      <Row label="Reviewer">
        {t.canAssign ? (
          <Select aria-label="Reviewer" className={selectSm} value={t.reviewerId ?? ''} disabled={busy} onChange={(e) => doPlan({ reviewerId: e.target.value || null }, 'Reviewer')}>
            <option value="">No reviewer</option>
            {memberList.filter((m) => REVIEWER_ROLES.includes(m.role)).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </Select>
        ) : (
          <span className="inline-block pt-1"><Person id={t.reviewerId} members={members} empty="No reviewer" /></span>
        )}
      </Row>

      <Row label="Reporter">
        <span className="inline-block pt-1"><Person id={t.reporterId} members={members} empty="Unknown" /></span>
      </Row>

      <Row label="Due date">
        {t.canSetDates ? (
          <CommitInput type="date" label="Due date" value={t.dueDate ?? ''} disabled={busy} onCommit={(v) => doPlan({ dueDate: v || null }, 'Due date')}
            validate={(v) => (v && t.startDate && v < t.startDate ? 'Due date cannot be before the start date.' : null)} />
        ) : (
          <span className="inline-block pt-1.5 tabular">{formatDate(t.dueDate)}</span>
        )}
      </Row>

      <Row label="Start date">
        {t.canSetDates && t.canEdit ? (
          <CommitInput type="date" label="Start date" value={t.startDate ?? ''} disabled={busy} onCommit={(v) => doEdit({ startDate: v || null }, 'Start date')}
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
          <Select aria-label="Sprint" className={selectSm} value={t.sprintId ?? ''} disabled={busy || sprints.isPending} onChange={(e) => doPlan({ sprintId: e.target.value || null }, 'Sprint')}>
            <option value="">No sprint</option>
            {openSprints.map((s) => <option key={s.id} value={s.id}>{s.name}{s.state === 'active' ? ' (active)' : s.state === 'closed' ? ' (closed)' : ''}</option>)}
          </Select>
        ) : (
          <span className="inline-block pt-1.5">{sprintName(t.sprintId)}</span>
        )}
      </Row>

      <Row label="Milestone">
        {t.canAssign ? (
          <Select aria-label="Milestone" className={selectSm} value={t.milestoneId ?? ''} disabled={busy || milestones.isPending} onChange={(e) => doPlan({ milestoneId: e.target.value || null }, 'Milestone')}>
            <option value="">No milestone</option>
            {flattenPages(milestones.data).map((m) => <option key={m.id} value={m.id}>{m.title} · {formatDate(m.dueDate)}</option>)}
          </Select>
        ) : (
          <span className="inline-block pt-1.5">{milestoneName(t.milestoneId)}</span>
        )}
      </Row>

      <Row label="Labels">
        <TaskLabels task={t} project={project} />
      </Row>

      <Row label="Review">
        {t.canSetReviewRequired ? (
          <label className="inline-flex items-center gap-2 pt-1.5">
            <input type="checkbox" className="size-4 accent-[var(--accent)]" checked={t.reviewRequired} disabled={busy} onChange={(e) => doEdit({ reviewRequired: e.target.checked }, 'Review requirement')} />
            Required before done
          </label>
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

const LABEL_COLORS = ['#4f46e5', '#0369a1', '#15803d', '#a16207', '#c0262d', '#7c3aed', '#be185d', '#475569'];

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
  const [name, setName] = useState('');
  const [color, setColor] = useState(LABEL_COLORS[0] ?? '#4f46e5');
  const [error, setError] = useState<string | null>(null);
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
          <fieldset>
            <legend className="mb-2 text-sm font-medium">Colour</legend>
            <div className="flex flex-wrap gap-2">
              {LABEL_COLORS.map((c) => (
                <label key={c} className="relative">
                  <input type="radio" name="label-color" value={c} checked={color === c} onChange={() => setColor(c)} className="peer sr-only" />
                  <span className="block size-7 rounded-full border-2 border-transparent ring-offset-2 ring-offset-surface peer-checked:ring-2 peer-checked:ring-ink peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-accent" style={{ backgroundColor: c }} />
                  <span className="sr-only">{c}</span>
                </label>
              ))}
            </div>
          </fieldset>
        </form>
      </DialogContent>
    </Dialog>
  );
}
