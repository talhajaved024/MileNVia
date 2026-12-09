/*
 * Pure tracker logic (contract 0.9.0, BE-MKT-01): value presentation, client-side checks that mirror the server's
 * rules, the "send only edited fields" diff, and server-error → field mapping. Kept free of React for unit tests.
 */
import type { MarketingPerson, MarketingPriority, MarketingStatus, MarketingTask, MarketingTaskEdit } from '@/api/contract';
import { ApiError, fieldErrors, MARKETING_REASSIGN_COPY } from '@/api/errors';
import { formatDate } from '@/lib/format';

/** Missing values render as blank (handoff): never "—", "N/A" or "0%" for an unset value. */
export const cellDate = (iso: string | null) => (iso ? formatDate(iso) : '');
/** Explicit 0% is preserved; `null` is blank. */
export const cellProgress = (progress: number | null) => (progress === null ? '' : `${progress}%`);
export const ownerNames = (owners: MarketingPerson[]) => owners.map((o) => o.name).join(', ');

/** Stored links are rendered as references only when they are plain http(s) URLs (defence in depth; the server checks too). */
export function safeHref(link: string | null): string | null {
  if (!link) return null;
  try {
    const url = new URL(link);
    return (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

export const isHttpUrl = (value: string) => safeHref(value) !== null;

/** Brand codes are permanent: a capital letter, then up to 9 capitals or digits (contract pattern). */
export const BRAND_CODE = /^[A-Z][A-Z0-9]{0,9}$/;
export const normalizeBrandCode = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);

/** Editable form state. Text inputs stay strings until the diff converts them. */
export interface TaskDraft {
  title: string;
  description: string;
  assignedDate: string;
  deadline: string;
  priority: MarketingPriority | '';
  owners: MarketingPerson[];
  progress: string;
  status: MarketingStatus | '';
  completionDate: string;
  remarks: string;
  link: string;
}

export type DraftField = keyof TaskDraft;
export const PLANNING_FIELDS: readonly DraftField[] = ['title', 'description', 'assignedDate', 'deadline', 'priority', 'owners'];
/** What a contributor may change (server: progress, status, completion date, remarks, link). */
export const PROGRESS_FIELDS: readonly DraftField[] = ['progress', 'status', 'completionDate', 'remarks', 'link'];

export function draftFrom(task: MarketingTask): TaskDraft {
  return {
    title: task.title,
    description: task.description,
    assignedDate: task.assignedDate ?? '',
    deadline: task.deadline ?? '',
    priority: task.priority ?? '',
    owners: task.owners,
    progress: task.progress === null ? '' : String(task.progress),
    status: task.status ?? '',
    completionDate: task.completionDate ?? '',
    remarks: task.remarks,
    link: task.link ?? '',
  };
}

export type FieldErrors = Partial<Record<DraftField | 'form', string>>;

/** Client checks that mirror the server's rules, so most mistakes are caught before a round trip. */
export function validateDraft(d: Pick<TaskDraft, 'title' | 'assignedDate' | 'deadline' | 'progress' | 'completionDate' | 'link'>): FieldErrors {
  const errors: FieldErrors = {};
  if (!d.title.trim()) errors.title = 'Enter a task title.';
  if (d.progress.trim() !== '') {
    const n = Number(d.progress);
    if (!Number.isInteger(n) || n < 0 || n > 100) errors.progress = 'Enter a whole number from 0 to 100, or leave it blank.';
  }
  if (d.link.trim() && !isHttpUrl(d.link.trim())) errors.link = 'Enter a full web address that starts with http:// or https://.';
  if (d.assignedDate) {
    if (d.deadline && d.deadline < d.assignedDate) errors.deadline = 'The deadline cannot be before the assigned date.';
    if (d.completionDate && d.completionDate < d.assignedDate) errors.completionDate = 'The completion date cannot be before the assigned date.';
  }
  return errors;
}

type Changes = Omit<MarketingTaskEdit, 'expectedVersion'>;

/**
 * Only the fields that differ from the server's row, limited to what this person may edit (handoff: "Send only
 * edited fields"; a contributor sending a planning field gets 403). `null` clears a value; blank text clears text.
 */
export function diffDraft(task: MarketingTask, d: TaskDraft, allowed: readonly DraftField[]): Changes {
  const out: Changes = {};
  const can = (f: DraftField) => allowed.includes(f);
  const orNull = (v: string) => (v.trim() === '' ? null : v);
  if (can('title') && d.title.trim() !== task.title) out.title = d.title.trim();
  if (can('description') && d.description !== task.description) out.description = d.description;
  if (can('assignedDate') && orNull(d.assignedDate) !== task.assignedDate) out.assignedDate = orNull(d.assignedDate);
  if (can('deadline') && orNull(d.deadline) !== task.deadline) out.deadline = orNull(d.deadline);
  if (can('priority') && (d.priority || null) !== task.priority) out.priority = d.priority || null;
  if (can('owners')) {
    const before = task.owners.map((o) => o.id);
    const after = d.owners.map((o) => o.id);
    if (before.length !== after.length || after.some((id) => !before.includes(id))) out.ownerIds = after;
  }
  if (can('progress')) {
    const progress = d.progress.trim() === '' ? null : Number(d.progress);
    if (progress !== task.progress) out.progress = progress;
  }
  if (can('status') && (d.status || null) !== task.status) out.status = d.status || null;
  if (can('completionDate') && orNull(d.completionDate) !== task.completionDate) out.completionDate = orNull(d.completionDate);
  if (can('remarks') && d.remarks !== task.remarks) out.remarks = d.remarks;
  if (can('link')) {
    const link = d.link.trim() === '' ? null : d.link.trim();
    if (link !== task.link) out.link = link;
  }
  return out;
}

const POINTER_FIELD: Record<string, DraftField> = { ownerIds: 'owners' };

/** Maps a failed create/edit to the affected fields (handoff: map the 0.9.0 codes "to the affected fields"). */
export function taskErrorsFrom(error: unknown, draft: Pick<TaskDraft, 'assignedDate' | 'deadline' | 'completionDate'>): FieldErrors {
  if (!(error instanceof ApiError)) return {};
  switch (error.code) {
    case 'INVALID_LINK':
      return { link: 'Enter a full web address that starts with http:// or https://.' };
    case 'INVALID_MARKETING_OWNER':
      return { owners: 'Every owner must be an active marketing contributor.' };
    case 'INVALID_DATE_RANGE': {
      const out: FieldErrors = {};
      if (draft.deadline && draft.deadline < draft.assignedDate) out.deadline = 'The deadline cannot be before the assigned date.';
      if (draft.completionDate && draft.completionDate < draft.assignedDate) out.completionDate = 'The completion date cannot be before the assigned date.';
      // The conflicting value may be the stored one: point at the assigned date when neither draft date explains it.
      return Object.keys(out).length ? out : { assignedDate: 'This is after the deadline or completion date.' };
    }
    case 'REASSIGN_FIRST':
      return { owners: MARKETING_REASSIGN_COPY.task.message };
  }
  const out: FieldErrors = {};
  for (const [pointer, message] of Object.entries(fieldErrors(error))) {
    const field = (POINTER_FIELD[pointer.split('.')[0] ?? ''] ?? pointer.split('.')[0]) as DraftField;
    if (field) out[field] ??= message;
  }
  return out;
}
