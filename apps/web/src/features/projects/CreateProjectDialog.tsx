import { useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { type Project, PROJECT_STATUSES, type ProjectStatus } from '@/api/contract';
import { fieldErrors, isApiError } from '@/api/errors';
import { useUsers } from '@/api/account';
import { flattenPages, newIdempotencyKey, useCreateProject, useEditProject } from '@/api/queries';
import { useIdentity } from '@/auth/session';
import { ROLE_LABEL, SPECIALTY_LABEL } from '@/design-system/badge';
import { Button } from '@/design-system/button';
import { Dialog, DialogContent } from '@/design-system/dialog';
import { Field, Input, Select, Textarea } from '@/design-system/field';
import { toast } from '@/design-system/toast';
import { TIMEZONES } from '@/lib/timezones';

/** Mirrors the contract's key pattern for immediate feedback; the server remains authoritative. */
export const PROJECT_KEY_PATTERN = /^[A-Z][A-Z0-9]{1,9}$/;

export const PROJECT_STATUS_LABEL: Record<ProjectStatus, string> = { planned: 'Planned', active: 'Active', on_hold: 'On hold', completed: 'Completed' };

type Errors = Partial<Record<'key' | 'name' | 'description' | 'startDate' | 'dueDate' | 'timezone' | 'ownerId' | 'teamLeadId' | 'form', string>>;

interface Values {
  key: string;
  name: string;
  description: string;
  status: ProjectStatus;
  startDate: string;
  dueDate: string;
  timezone: string;
  ownerId: string;
  /** Create only: the lead is changed later through the dedicated Team Lead control (contract 0.8.0). */
  teamLeadId: string;
}

function fromProject(p: Project | undefined, timezone: string): Values {
  return {
    key: p?.key ?? '',
    name: p?.name ?? '',
    description: p?.description ?? '',
    status: p?.status ?? 'active',
    startDate: p?.startDate ?? '',
    dueDate: p?.dueDate ?? '',
    timezone: p?.timezone ?? timezone,
    ownerId: p?.ownerId ?? '',
    teamLeadId: '',
  };
}

function mapErrors(error: unknown): Errors | null {
  const f = fieldErrors(error);
  if (Object.keys(f).length === 0) return null;
  return { key: f.key, name: f.name, description: f.description, startDate: f.startDate, dueDate: f.dueDate, timezone: f.timezone, ownerId: f.ownerId, teamLeadId: f.teamLeadId, form: f[''] };
}

/** Create (no `project`) or edit (with `project`, expectedVersion) dialog sharing one form. */
export function ProjectFormDialog({ open, onOpenChange, project }: { open: boolean; onOpenChange: (open: boolean) => void; project?: Project }) {
  const identity = useIdentity();
  const editing = Boolean(project);
  const create = useCreateProject();
  const edit = useEditProject(project?.id ?? '');
  const navigate = useNavigate();
  // Only administrators can list users (GET /users); others create projects they own.
  const users = useUsers(open && identity.canManageUsers);
  const owners = flattenPages(users.data).filter((u) => u.active && (u.role === 'ceo' || u.role === 'manager'));
  const leads = flattenPages(users.data).filter((u) => u.active && u.role === 'team_lead');
  const [v, setV] = useState<Values>(() => fromProject(project, identity.timezone));
  const [errors, setErrors] = useState<Errors>({});
  const idem = useRef(newIdempotencyKey());
  const set = <K extends keyof Values>(k: K, value: Values[K]) => setV((prev) => ({ ...prev, [k]: value }));

  const reset = () => {
    setV(fromProject(project, identity.timezone));
    setErrors({});
    idem.current = newIdempotencyKey();
  };

  const submit = () => {
    const next: Errors = {};
    if (!v.name.trim()) next.name = 'Enter a project name.';
    if (!editing && !PROJECT_KEY_PATTERN.test(v.key)) next.key = 'Use 2–10 characters: a letter followed by letters or digits.';
    if (v.startDate && v.dueDate && v.dueDate < v.startDate) next.dueDate = 'The due date cannot be before the start date.';
    setErrors(next);
    if (Object.keys(next).length) return;
    const common = {
      name: v.name.trim(),
      description: v.description.trim(),
      status: v.status,
      startDate: v.startDate || null,
      dueDate: v.dueDate || null,
      timezone: v.timezone,
      ...(v.ownerId ? { ownerId: v.ownerId } : {}),
    };
    const onError = (error: Error) => {
      const mapped = mapErrors(error);
      if (mapped) setErrors(mapped);
      else if (isApiError(error, 'conflict') && error.code === 'CONFLICT' && !editing) setErrors({ key: 'This key is already used by another project.' });
      else if (isApiError(error) && error.code === 'INVALID_TIMEZONE') setErrors({ timezone: 'Choose a timezone from the list.' });
      else if (isApiError(error) && error.code === 'INVALID_INTERVAL') setErrors({ dueDate: 'The due date cannot be before the start date.' });
      else if (isApiError(error) && error.code === 'STALE_VERSION') toast.error('Project changed by someone else', 'The latest version is loaded. Review it and save again.');
      else toast.fromError(error, editing ? 'Project not saved' : 'Project not created');
    };
    if (project) {
      edit.mutate({ expectedVersion: project.version, ...common }, {
        onSuccess: () => { toast.success('Project updated'); onOpenChange(false); },
        onError,
      });
    } else {
      create.mutate({ key: v.key, ...common, ...(v.teamLeadId ? { teamLeadId: v.teamLeadId } : {}), idempotencyKey: idem.current }, {
        onSuccess: (created) => {
          toast.success('Project created', `${created.key} · ${created.name}`);
          onOpenChange(false);
          reset();
          navigate(`/projects/${created.id}`);
        },
        onError,
      });
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { onOpenChange(o); if (o) reset(); }}>
      <DialogContent
        title={editing ? 'Edit project' : 'Create project'}
        description={editing ? undefined : identity.canManageUsers ? 'You will be the project owner unless you choose another.' : 'You will be the project owner. Assign a Team Lead from the project overview after creating it.'}
        className="max-w-xl"
        footer={
          <>
            <Button onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button variant="primary" type="submit" form="project-form" loading={create.isPending || edit.isPending}>{editing ? 'Save changes' : 'Create project'}</Button>
          </>
        }
      >
        <form id="project-form" className="flex flex-col gap-4" noValidate onSubmit={(e) => { e.preventDefault(); submit(); }}>
          {errors.form ? <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">{errors.form}</p> : null}
          <Field label="Name" required error={errors.name}>
            {(p) => <Input {...p} value={v.name} maxLength={200} onChange={(e) => set('name', e.target.value)} autoFocus placeholder="Customer portal" />}
          </Field>
          {editing ? null : (
            <Field label="Key" required error={errors.key} hint="Prefix for task numbers, e.g. PORTAL-12. Cannot be reused.">
              {(p) => <Input {...p} value={v.key} maxLength={10} onChange={(e) => set('key', e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} className="font-mono uppercase" placeholder="PORTAL" autoCapitalize="characters" />}
            </Field>
          )}
          <Field label="Description" error={errors.description}>
            {(p) => <Textarea {...p} value={v.description} maxLength={8000} rows={3} onChange={(e) => set('description', e.target.value)} placeholder="Goals and scope (optional)" />}
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Status">
              {(p) => <Select {...p} value={v.status} onChange={(e) => set('status', e.target.value as ProjectStatus)}>{PROJECT_STATUSES.map((s) => <option key={s} value={s}>{PROJECT_STATUS_LABEL[s]}</option>)}</Select>}
            </Field>
            <Field label="Timezone" error={errors.timezone} hint="Defines when tasks become overdue.">
              {(p) => <Select {...p} value={v.timezone} onChange={(e) => set('timezone', e.target.value)}>{[...new Set([v.timezone, ...TIMEZONES])].map((tz) => <option key={tz} value={tz}>{tz}</option>)}</Select>}
            </Field>
            <Field label="Start date" error={errors.startDate}>
              {(p) => <Input {...p} type="date" value={v.startDate} onChange={(e) => set('startDate', e.target.value)} />}
            </Field>
            <Field label="Due date" error={errors.dueDate}>
              {(p) => <Input {...p} type="date" value={v.dueDate} min={v.startDate || undefined} onChange={(e) => set('dueDate', e.target.value)} />}
            </Field>
          </div>
          {identity.canManageUsers ? (
            <Field label="Manager / Owner" error={errors.ownerId} hint="The owner manages the project.">
              {(p) => (
                <Select {...p} value={v.ownerId} onChange={(e) => set('ownerId', e.target.value)} disabled={users.isPending}>
                  {editing ? null : <option value="">Me ({identity.name})</option>}
                  {owners.map((u) => <option key={u.id} value={u.id}>{u.name} · {ROLE_LABEL[u.role]}</option>)}
                </Select>
              )}
            </Field>
          ) : null}
          {identity.canManageUsers && !editing ? (
            <Field label="Team Lead" error={errors.teamLeadId} hint="Optional. Runs sprints, plans and reviews work. You can assign or change it later.">
              {(p) => (
                <Select {...p} value={v.teamLeadId} onChange={(e) => set('teamLeadId', e.target.value)} disabled={users.isPending}>
                  <option value="">Unassigned</option>
                  {leads.map((u) => <option key={u.id} value={u.id}>{u.name}{u.specialty ? ` · ${SPECIALTY_LABEL[u.specialty]}` : ''}</option>)}
                </Select>
              )}
            </Field>
          ) : null}
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Backwards-compatible name used by the projects page. */
export function CreateProjectDialog(props: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return <ProjectFormDialog {...props} />;
}
