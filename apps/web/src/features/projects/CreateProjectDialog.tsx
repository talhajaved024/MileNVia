import { useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import type { Project, ProjectStatus } from '@/api/contract';
import { useCatalog } from '@/api/lookups';
import { describeError, fieldErrors, isApiError } from '@/api/errors';
import { useUsers } from '@/api/account';
import { flattenPages, newIdempotencyKey, useCreateProject, useEditProject } from '@/api/queries';
import { useIdentity } from '@/auth/session';
import { catalogChoices, withNone } from '@/design-system/catalog-choices';
import { ChoiceField, type ChoiceOption } from '@/design-system/choice';
import { ComboField } from '@/design-system/combo';
import { DateField } from '@/design-system/date-field';
import { Button } from '@/design-system/button';
import { Dialog, DialogContent } from '@/design-system/dialog';
import { Field, Input, Textarea } from '@/design-system/field';
import { toast } from '@/design-system/toast';

/** Mirrors the contract's key pattern for immediate feedback; the server remains authoritative. */
export const PROJECT_KEY_PATTERN = /^[A-Z][A-Z0-9]{1,9}$/;

type Errors = Partial<Record<'key' | 'name' | 'description' | 'startDate' | 'dueDate' | 'timezone' | 'ownerId' | 'form', string>>;

interface Values {
  key: string;
  name: string;
  description: string;
  /** Empty on create until chosen: the server applies its default and nothing is preselected here. */
  status: ProjectStatus | '';
  startDate: string;
  dueDate: string;
  timezone: string;
  ownerId: string;
}

function fromProject(p: Project | undefined, timezone: string): Values {
  return {
    key: p?.key ?? '',
    name: p?.name ?? '',
    description: p?.description ?? '',
    status: p?.status ?? '',
    startDate: p?.startDate ?? '',
    dueDate: p?.dueDate ?? '',
    timezone: p?.timezone ?? timezone,
    ownerId: p?.ownerId ?? '',
  };
}

function mapErrors(error: unknown): Errors | null {
  const f = fieldErrors(error);
  if (Object.keys(f).length === 0) return null;
  return { key: f.key, name: f.name, description: f.description, startDate: f.startDate, dueDate: f.dueDate, timezone: f.timezone, ownerId: f.ownerId, form: f[''] };
}

/** Create (no `project`) or edit (with `project`, expectedVersion) dialog sharing one form. */
export function ProjectFormDialog({ open, onOpenChange, project }: { open: boolean; onOpenChange: (open: boolean) => void; project?: Project }) {
  const identity = useIdentity();
  const editing = Boolean(project);
  const create = useCreateProject();
  const edit = useEditProject(project?.id ?? '');
  const [v, setV] = useState<Values>(() => fromProject(project, identity.timezone));
  const navigate = useNavigate();
  const catalog = useCatalog();
  // Only administrators can list users (GET /users); others create projects they own. The catalog has no
  // project-owner eligibility yet (HR-0018), so active people are offered and the server decides (404 → inline).
  // The Team Lead is chosen afterwards from the server-scoped `purpose=lead` candidates on the project overview.
  const users = useUsers(open && identity.canManageUsers);
  const owners = flattenPages(users.data).filter((u) => u.active);
  // Server list order; a saved zone the server no longer lists stays visible (and saved) but cannot be chosen again.
  const zones: ChoiceOption[] = [
    ...(v.timezone && !catalog.timezones.includes(v.timezone) ? [{ id: v.timezone, label: `${v.timezone} (no longer offered)`, disabled: true }] : []),
    ...catalog.timezones.map((tz) => ({ id: tz, label: tz })),
  ];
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
      ...(v.status && catalog.has('projectStatuses', v.status) ? { status: v.status } : {}),
      startDate: v.startDate || null,
      dueDate: v.dueDate || null,
      timezone: v.timezone,
      ...(v.ownerId ? { ownerId: v.ownerId } : {}),
    };
    const onError = (error: Error) => {
      const mapped = mapErrors(error);
      if (mapped) setErrors(mapped);
      else if (isApiError(error, 'conflict') && error.code === 'CONFLICT' && !editing) setErrors({ key: 'This key is already used by another project.' });
      else if (isApiError(error, 'not_found') && v.ownerId) setErrors({ ownerId: 'This person cannot own projects. Choose someone else.' })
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
      create.mutate({ key: v.key, ...common, idempotencyKey: idem.current }, {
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
        description={editing ? undefined : identity.canManageUsers ? 'You will be the project owner unless you choose another. Assign a Team Lead from the project overview after creating it.' : 'You will be the project owner. Assign a Team Lead from the project overview after creating it.'}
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
            <ChoiceField label="Status" value={v.status} onChange={(code) => set('status', code as ProjectStatus | '')}
              options={editing ? catalogChoices(catalog, 'projectStatuses', { current: v.status }) : withNone('Not set', catalogChoices(catalog, 'projectStatuses'))} />
            <ComboField label="Timezone" required error={errors.timezone} hint="Defines when tasks become overdue." options={zones} value={v.timezone} onChange={(tz) => set('timezone', tz)} />
            <DateField label="Start date" error={errors.startDate} value={v.startDate} max={v.dueDate || undefined} onChange={(d) => set('startDate', d)} />
            <DateField label="Due date" error={errors.dueDate} value={v.dueDate} min={v.startDate || undefined} onChange={(d) => set('dueDate', d)} />
          </div>
          {identity.canManageUsers ? (
            <ComboField label="Manager / Owner" error={errors.ownerId} hint="The owner manages the project." value={v.ownerId} onChange={(id) => set('ownerId', id)}
              loading={users.isPending} loadError={users.isError ? describeError(users.error).message : null} onRetry={() => void users.refetch()}
              options={[...(editing ? [] : [{ id: '', label: `Me (${identity.name})` }]), ...owners.map((u) => ({ id: u.id, label: u.name, description: catalog.roleLabel(u.role) }))]} />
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
