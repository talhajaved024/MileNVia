import { useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { type Member, REVIEWER_ROLES, TASK_TYPES, type TaskType } from '@/api/contract';
import { fieldErrors, isApiError } from '@/api/errors';
import { newIdempotencyKey, useCreateTask } from '@/api/queries';
import { ROLE_LABEL } from '@/design-system/badge';
import { Button } from '@/design-system/button';
import { Dialog, DialogContent } from '@/design-system/dialog';
import { Field, Input, Select, Textarea } from '@/design-system/field';
import { toast } from '@/design-system/toast';
import { TYPE_META } from '../tasks/meta';

type Errors = Partial<Record<'title' | 'description' | 'assigneeId' | 'reviewerId' | 'form', string>>;

export function CreateTaskDialog({ open, onOpenChange, projectId, projectKey, members }: { open: boolean; onOpenChange: (o: boolean) => void; projectId: string; projectKey: string; members: Member[] }) {
  const create = useCreateTask(projectId);
  const [, setParams] = useSearchParams();
  const [title, setTitle] = useState('');
  const [type, setType] = useState<TaskType>('task');
  const [description, setDescription] = useState('');
  const [assigneeId, setAssigneeId] = useState('');
  const [reviewerId, setReviewerId] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const idem = useRef(newIdempotencyKey());

  const reset = () => {
    setTitle('');
    setType('task');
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
        type,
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

  const options = members.map((m) => <option key={m.id} value={m.id}>{m.name} · {ROLE_LABEL[m.role]}</option>);
  // Presentation filter mirroring the server's reviewer eligibility (Team Lead included, 0.8.0); it still re-checks.
  const reviewerOptions = members.filter((m) => REVIEWER_ROLES.includes(m.role)).map((m) => <option key={m.id} value={m.id}>{m.name} · {ROLE_LABEL[m.role]}</option>);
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
          <Field label="Type">
            {(p) => (
              <Select {...p} value={type} onChange={(e) => setType(e.target.value as TaskType)}>
                {TASK_TYPES.map((t) => <option key={t} value={t}>{TYPE_META[t].label}</option>)}
              </Select>
            )}
          </Field>
          <Field label="Description" error={errors.description}>
            {(p) => <Textarea {...p} value={description} maxLength={8000} rows={3} onChange={(e) => setDescription(e.target.value)} placeholder="Context and acceptance criteria (optional)" />}
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Assignee" error={errors.assigneeId}>
              {(p) => <Select {...p} value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)}><option value="">Unassigned</option>{options}</Select>}
            </Field>
            <Field label="Reviewer" error={errors.reviewerId}>
              {(p) => <Select {...p} value={reviewerId} onChange={(e) => setReviewerId(e.target.value)}><option value="">No reviewer</option>{reviewerOptions}</Select>}
            </Field>
          </div>
          <p className="text-xs text-muted">Priority, dates, sprint and estimate can be set after creation. Eligibility is checked by the server.</p>
        </form>
      </DialogContent>
    </Dialog>
  );
}
