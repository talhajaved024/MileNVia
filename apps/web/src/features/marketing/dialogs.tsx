import { useRef, useState } from 'react';
import { MARKETING_PRIORITIES, type MarketingBrand, type MarketingPerson, type MarketingTaskCreate } from '@/api/contract';
import { newIdempotencyKey } from '@/api/client';
import { describeError, fieldErrors, isApiError } from '@/api/errors';
import { useCreateBrand, useCreateMarketingTask, useEditBrand, useMarketingPeople } from '@/api/marketing';
import { useAccess } from '@/auth/access';
import { MARKETING_PRIORITY_META } from '@/design-system/badge';
import { Button } from '@/design-system/button';
import { Dialog, DialogContent } from '@/design-system/dialog';
import { Field, Input, Select, Textarea } from '@/design-system/field';
import { toast } from '@/design-system/toast';
import { BRAND_CODE, type FieldErrors, normalizeBrandCode, taskErrorsFrom, type TaskDraft, validateDraft } from './model';
import { OwnersPicker } from './OwnersPicker';

function FormAlert({ message }: { message?: string }) {
  return message ? <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">{message}</p> : null;
}

/** Picker of active Marketing Managers (`/marketing/people?purpose=manager`): department Manager and CEO only. */
function ManagerSelect({ value, onChange, error, label }: { value: string; onChange: (id: string) => void; error?: string; label: string }) {
  const people = useMarketingPeople('manager', '', true, 100);
  const options: MarketingPerson[] = people.data?.items ?? [];
  return (
    <Field label={label} required error={error ?? (people.isError ? describeError(people.error).message : undefined)} hint={people.isSuccess && options.length === 0 ? 'There are no active Marketing Managers yet. The CEO invites them in Admin.' : undefined}>
      {(p) => (
        <Select {...p} value={value} disabled={people.isPending} onChange={(e) => onChange(e.target.value)}>
          <option value="">{people.isPending ? 'Loading managers…' : 'Choose a marketing manager'}</option>
          {options.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </Select>
      )}
    </Field>
  );
}

/**
 * New brand: name + permanent uppercase code. A Marketing Manager owns the brands they create; the department Manager
 * and the CEO designate its Marketing Manager (`canOverseeMarketing`, contract 0.11.0).
 */
export function CreateBrandDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const access = useAccess();
  const create = useCreateBrand();
  const key = useRef(newIdempotencyKey());
  const [v, setV] = useState({ name: '', code: '', managerId: '' });
  const [errors, setErrors] = useState<Partial<Record<'name' | 'code' | 'managerId' | 'form', string>>>({});
  const choosesManager = access.overseeMarketing;

  const submit = () => {
    const next: typeof errors = {};
    if (!v.name.trim()) next.name = 'Enter the brand name.';
    if (!BRAND_CODE.test(v.code)) next.code = 'Start with a letter; use up to 10 capital letters or digits.';
    if (choosesManager && !v.managerId) next.managerId = 'Choose the marketing manager for this brand.';
    setErrors(next);
    if (Object.keys(next).length) return;
    create.mutate(
      { name: v.name.trim(), code: v.code, ...(choosesManager ? { managerId: v.managerId } : {}), idempotencyKey: key.current },
      {
        onSuccess: (brand) => {
          toast.success('Brand created', `${brand.name} (${brand.code})`);
          key.current = newIdempotencyKey();
          setV({ name: '', code: '', managerId: '' });
          onOpenChange(false);
        },
        onError: (error) => {
          if (isApiError(error) && error.code === 'INVALID_MARKETING_MANAGER') return setErrors({ managerId: 'Choose an active marketing manager.' });
          if (isApiError(error, 'conflict') && error.code === 'CONFLICT') return setErrors({ code: 'This code is already used by another brand.' });
          const fields = fieldErrors(error);
          setErrors({ name: fields.name, code: fields.code, managerId: fields.managerId, form: Object.keys(fields).length ? undefined : describeError(error).message });
        },
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="New brand"
        description="Tasks in this brand get codes from it, such as HC-001."
        footer={<><Button onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" type="submit" form="create-brand" loading={create.isPending}>Create brand</Button></>}
      >
        <form id="create-brand" className="flex flex-col gap-4" noValidate onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <FormAlert message={errors.form} />
          <Field label="Brand name" required error={errors.name}>{(p) => <Input {...p} value={v.name} maxLength={200} autoFocus onChange={(e) => setV({ ...v, name: e.target.value })} />}</Field>
          <Field label="Brand code" required error={errors.code} hint="Permanent. Starts with a letter, up to 10 capital letters or digits.">
            {(p) => <Input {...p} value={v.code} maxLength={10} autoCapitalize="characters" spellCheck={false} className="font-mono uppercase" onChange={(e) => setV({ ...v, code: normalizeBrandCode(e.target.value) })} />}
          </Field>
          {choosesManager ? <ManagerSelect label="Marketing manager" value={v.managerId} error={errors.managerId} onChange={(managerId) => setV({ ...v, managerId })} /> : null}
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Rename (`brand.canManage`) and transfer to another Marketing Manager (`canOverseeMarketing`). The code never changes. */
export function EditBrandDialog({ brand, onClose }: { brand: MarketingBrand; onClose: () => void }) {
  const access = useAccess();
  const edit = useEditBrand();
  const [name, setName] = useState(brand.name);
  const [managerId, setManagerId] = useState(brand.manager.id);
  const [errors, setErrors] = useState<Partial<Record<'name' | 'managerId' | 'form', string>>>({});
  const changes = {
    ...(name.trim() !== brand.name ? { name: name.trim() } : {}),
    ...(access.overseeMarketing && managerId && managerId !== brand.manager.id ? { managerId } : {}),
  };
  const unchanged = Object.keys(changes).length === 0;

  const submit = () => {
    if (!name.trim()) return setErrors({ name: 'Enter the brand name.' });
    if (unchanged) return onClose();
    edit.mutate(
      { brand, changes },
      {
        onSuccess: (saved) => {
          toast.success(changes.managerId ? 'Brand transferred' : 'Brand renamed', `${saved.name} · managed by ${saved.manager.name}`);
          onClose();
        },
        onError: (error) => {
          if (isApiError(error, 'not_found')) {
            toast.fromError(error, 'Brand no longer available');
            return onClose();
          }
          if (isApiError(error) && error.code === 'STALE_VERSION') return setErrors({ form: 'This brand was changed by someone else. The latest version is loaded; check it and save again.' });
          if (isApiError(error) && error.code === 'INVALID_MARKETING_MANAGER') return setErrors({ managerId: 'Choose an active marketing manager.' });
          const fields = fieldErrors(error);
          setErrors({ name: fields.name, form: fields.name ? undefined : describeError(error).message });
        },
      },
    );
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={`Edit ${brand.name}`}
        description={`Code ${brand.code} is permanent.`}
        footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" form="edit-brand" loading={edit.isPending} disabled={unchanged}>Save</Button></>}
      >
        <form id="edit-brand" className="flex flex-col gap-4" noValidate onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <FormAlert message={errors.form} />
          <Field label="Brand name" required error={errors.name}>{(p) => <Input {...p} value={name} maxLength={200} autoFocus onChange={(e) => setName(e.target.value)} />}</Field>
          {access.overseeMarketing ? (
            <ManagerSelect label="Marketing manager" value={managerId} error={errors.managerId} onChange={setManagerId} />
          ) : (
            <p className="text-sm text-muted">Managed by {brand.manager.name}. Only the marketing department Manager or the CEO can transfer a brand.</p>
          )}
        </form>
      </DialogContent>
    </Dialog>
  );
}

type NewTask = Pick<TaskDraft, 'title' | 'description' | 'assignedDate' | 'deadline' | 'priority' | 'owners'>;
const EMPTY: NewTask = { title: '', description: '', assignedDate: '', deadline: '', priority: '', owners: [] };

/** Add a row to a brand. Only a title is required; the server allocates the next code (e.g. HC-003). */
export function CreateMarketingTaskDialog({ brand, onClose }: { brand: MarketingBrand; onClose: () => void }) {
  const create = useCreateMarketingTask(brand.id);
  const key = useRef(newIdempotencyKey());
  const [v, setV] = useState<NewTask>(EMPTY);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string>();
  const set = <K extends keyof NewTask>(field: K, value: NewTask[K]) => {
    setV((d) => ({ ...d, [field]: value }));
    setErrors((e) => ({ ...e, [field]: undefined }));
  };

  const submit = () => {
    const local = validateDraft({ ...v, progress: '', completionDate: '', link: '' });
    setErrors(local);
    setFormError(undefined);
    if (Object.keys(local).length) return;
    const body: MarketingTaskCreate = {
      title: v.title.trim(),
      ...(v.description ? { description: v.description } : {}),
      ...(v.assignedDate ? { assignedDate: v.assignedDate } : {}),
      ...(v.deadline ? { deadline: v.deadline } : {}),
      ...(v.priority ? { priority: v.priority } : {}),
      ...(v.owners.length ? { ownerIds: v.owners.map((o) => o.id) } : {}),
    };
    create.mutate(
      { ...body, idempotencyKey: key.current },
      {
        onSuccess: (task) => {
          toast.success('Task added', `${task.taskCode} ${task.title}`);
          key.current = newIdempotencyKey();
          onClose();
        },
        onError: (error) => {
          const mapped = taskErrorsFrom(error, { ...v, completionDate: '' });
          setErrors(mapped);
          setFormError(Object.keys(mapped).length ? undefined : describeError(error).message);
        },
      },
    );
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={`Add task to ${brand.name}`}
        description={`It gets the next ${brand.code} code. Only the title is required.`}
        className="max-w-xl"
        footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" form="create-marketing-task" loading={create.isPending}>Add task</Button></>}
      >
        <form id="create-marketing-task" className="flex flex-col gap-4" noValidate onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <FormAlert message={formError} />
          <Field label="Task title" required error={errors.title}>{(p) => <Input {...p} value={v.title} maxLength={200} autoFocus onChange={(e) => set('title', e.target.value)} />}</Field>
          <Field label="Task description" error={errors.description}>{(p) => <Textarea {...p} value={v.description} maxLength={8000} onChange={(e) => set('description', e.target.value)} />}</Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Assigned date" error={errors.assignedDate}>{(p) => <Input {...p} type="date" value={v.assignedDate} onChange={(e) => set('assignedDate', e.target.value)} />}</Field>
            <Field label="Deadline" error={errors.deadline}>{(p) => <Input {...p} type="date" value={v.deadline} onChange={(e) => set('deadline', e.target.value)} />}</Field>
          </div>
          <Field label="Priority" error={errors.priority}>
            {(p) => (
              <Select {...p} value={v.priority} onChange={(e) => set('priority', e.target.value as NewTask['priority'])}>
                <option value="">Not set</option>
                {MARKETING_PRIORITIES.map((x) => <option key={x} value={x}>{MARKETING_PRIORITY_META[x].label}</option>)}
              </Select>
            )}
          </Field>
          <OwnersPicker value={v.owners} onChange={(owners) => set('owners', owners)} error={errors.owners} />
        </form>
      </DialogContent>
    </Dialog>
  );
}
