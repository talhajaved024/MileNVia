import { useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import type { Member, TaskType } from '@/api/contract';
import { useCatalog } from '@/api/lookups';
import { fieldErrors, isApiError } from '@/api/errors';
import { newIdempotencyKey, useCreateTask } from '@/api/queries';
import { ComboField } from '@/design-system/combo';
import { ChoiceField } from '@/design-system/choice';
import { catalogChoices, withNone } from '@/design-system/catalog-choices';
import { Button } from '@/design-system/button';
import { Dialog, DialogContent } from '@/design-system/dialog';
import { Field, Input, Textarea } from '@/design-system/field';
import { toast } from '@/design-system/toast';

type Errors = Partial<Record<'title' | 'description' | 'assigneeId' | 'reviewerId' | 'form', string>>;

export function CreateTaskDialog({ open, onOpenChange, projectId, projectKey, members }: { open: boolean; onOpenChange: (o: boolean) => void; projectId: string; projectKey: string; members: Member[] }) {
  const create = useCreateTask(projectId);
  const [, setParams] = useSearchParams();
  const [title, setTitle] = useState('');
  const [type, setType] = useState<TaskType | ''>('');
  const catalog = useCatalog();
  const [description, setDescription] = useState('');
  const [assigneeId, setAssigneeId] = useState('');
  const [reviewerId, setReviewerId] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const idem = useRef(newIdempotencyKey());

  const reset = () => {
    setTitle('');
    setType('');
    setDescription('');
    setAssigneeId('');
    setReviewerId('');
    setErrors({});
    idem.current = newIdempotencyKey();
  };

  const submit = () => {
    if (!title.trim()) return setErrors({ title: 'Enter a task title.' });
    if (assigneeId && assigneeId === reviewerId) return setErrors({ reviewerId: 'The reviewer must be someone other than the assignee.' });
    setErrors({});
    create.mutate(
      {
        title: title.trim(),
        ...(type && catalog.has('taskTypes', type) ? { type } : {}),
        ...(description.trim() ? { description: description.trim() } : {}),
        ...(assigneeId ? { assigneeId } : {}),
        ...(reviewerId ? { reviewerId } : {}),
        idempotencyKey: idem.current,
      },
      {
        onSuccess: (task) => {
          toast.success(`${projectKey}-${task.number} created`, task.title);
          onOpenChange(false);
          reset();
          setParams((prev) => { const n = new URLSearchParams(prev); n.set('task', task.id); return n; }, { preventScrollReset: true });
        },
        onError: (err) => {
          const fields = fieldErrors(err);
          if (Object.keys(fields).length) setErrors({ title: fields.title, description: fields.description, assigneeId: fields.assigneeId, reviewerId: fields.reviewerId, form: fields[''] });
          else if (isApiError(err, 'forbidden')) setErrors({ form: 'You cannot create tasks in this project, or assign them to that person.' });
          else if (isApiError(err) && err.code === 'INVALID_REVIEWER') setErrors({ reviewerId: 'Choose a member who can review this work (not the assignee).' });
          else toast.fromError(err, 'Task not created');
        },
      },
    );
  };

  // Bug Reporters (0.20.0) are members who are never given work: not offered as assignee or reviewer.
  // Eligibility from the catalog's role metadata (presentation only; the server re-checks every assignment).
  const person = (m: (typeof members)[number]) => ({ id: m.id, label: m.name, description: catalog.roleLabel(m.role) });
  const options = withNone('Unassigned', members.filter((m) => catalog.canBeAssignee(m.role)).map(person));
  // Presentation filter mirroring the server's reviewer eligibility (Team Lead included, 0.8.0); it still re-checks.
  const reviewerOptions = withNone('No reviewer', members.filter((m) => catalog.canBeReviewer(m.role)).map(person));
  return (
    <Dialog open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) reset(); }}>
      <DialogContent
        title="New task"
        description={`Creates a task in ${projectKey}. The task number is assigned by the server.`}
        footer={
          <>
            <Button onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button variant="primary" type="submit" form="create-task" loading={create.isPending}>Create task</Button>
          </>
        }
      >
        <form id="create-task" className="flex flex-col gap-4" noValidate onSubmit={(e) => { e.preventDefault(); submit(); }}>
          {errors.form ? <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">{errors.form}</p> : null}
          <Field label="Title" required error={errors.title}>
            {(p) => <Input {...p} value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} autoFocus placeholder="What needs to be done?" />}
          </Field>
          <ChoiceField label="Type" options={withNone('Not specified', catalogChoices(catalog, 'taskTypes'))} value={type} onChange={(code) => setType(code as TaskType | '')} />
          <Field label="Description" error={errors.description}>
            {(p) => <Textarea {...p} value={description} maxLength={8000} rows={3} onChange={(e) => setDescription(e.target.value)} placeholder="Context and acceptance criteria (optional)" />}
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <ComboField label="Assignee" error={errors.assigneeId} options={options} value={assigneeId} onChange={setAssigneeId} />
            <ComboField label="Reviewer" error={errors.reviewerId} options={reviewerOptions} value={reviewerId} onChange={setReviewerId} />
          </div>
          <p className="text-xs text-muted">Priority, dates, sprint and estimate can be set after creation. Eligibility is checked by the server.</p>
        </form>
      </DialogContent>
    </Dialog>
  );
}
