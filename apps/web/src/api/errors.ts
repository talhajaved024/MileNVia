import type { ErrorEnvelope } from './contract';

export type ApiErrorKind =
  | 'validation'
  | 'unauthenticated'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'too_large'
  | 'rate_limited'
  | 'busy'
  | 'server'
  | 'network'
  | 'aborted'
  | 'invalid_response';

const KIND_BY_STATUS: Record<number, ApiErrorKind> = {
  400: 'validation',
  401: 'unauthenticated',
  403: 'forbidden',
  404: 'not_found',
  409: 'conflict',
  413: 'too_large',
  429: 'rate_limited',
  503: 'busy',
};

/** Normalized error for every failed API call (spec §10 error envelope). */
export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  readonly status: number;
  readonly code: string;
  readonly details: string[];
  readonly requestId: string | null;
  readonly retryAfterSeconds: number | null;

  constructor(init: {
    kind: ApiErrorKind;
    status: number;
    code: string;
    message: string;
    details?: string[];
    requestId?: string | null;
    retryAfterSeconds?: number | null;
  }) {
    super(init.message);
    this.name = 'ApiError';
    this.kind = init.kind;
    this.status = init.status;
    this.code = init.code;
    this.details = init.details ?? [];
    this.requestId = init.requestId ?? null;
    this.retryAfterSeconds = init.retryAfterSeconds ?? null;
  }

  static fromResponse(status: number, body: unknown, headers: Headers): ApiError {
    const envelope = isEnvelope(body) ? body : null;
    const retry = Number(headers.get('retry-after'));
    return new ApiError({
      kind: KIND_BY_STATUS[status] ?? (status >= 500 ? 'server' : 'invalid_response'),
      status,
      code: envelope?.error.code ?? `HTTP_${status}`,
      message: envelope?.error.message ?? `Request failed with status ${status}`,
      details: envelope?.error.details ?? [],
      requestId: envelope?.requestId ?? headers.get('x-request-id'),
      retryAfterSeconds: Number.isFinite(retry) && retry > 0 ? retry : null,
    });
  }
}

function isEnvelope(body: unknown): body is ErrorEnvelope {
  if (typeof body !== 'object' || body === null || !('error' in body)) return false;
  const error = (body as { error: unknown }).error;
  return typeof error === 'object' && error !== null && typeof (error as { code?: unknown }).code === 'string';
}

export function isApiError(error: unknown, kind?: ApiErrorKind): error is ApiError {
  return error instanceof ApiError && (kind === undefined || error.kind === kind);
}

const KEYWORD_COPY: Record<string, string> = {
  required: 'This field is required.',
  minLength: 'This field is required or too short.',
  maxLength: 'This value is too long.',
  pattern: 'This value has an invalid format.',
  format: 'This value has an invalid format.',
  enum: 'Choose one of the allowed values.',
  minimum: 'This value is too small.',
  maximum: 'This value is too large.',
  minItems: 'Add at least one item.',
  maxItems: 'Too many items.',
  type: 'This value is not valid.',
};

/**
 * Maps 400 `details` entries of the form "/field: keyword" (contract 0.6.0, HR-0006) to per-field messages.
 * Keys are the pointer path joined with "." ("/columns/0/name" -> "columns.0.name"); the first error per
 * field wins. Entries without a pointer are collected under "".
 */
export function fieldErrors(error: unknown): Record<string, string> {
  if (!(error instanceof ApiError) || error.kind !== 'validation') return {};
  const out: Record<string, string> = {};
  for (const detail of error.details) {
    const match = /^(\/[^:]*):\s*([A-Za-z]+)/.exec(detail);
    const field = match?.[1] ? match[1].split('/').filter(Boolean).join('.') : '';
    const message = (match?.[2] && KEYWORD_COPY[match[2]]) ?? 'This value was not accepted.';
    if (!(field in out)) out[field] = message;
  }
  return out;
}

function humanField(field: string): string {
  const last = field.split('.').filter((part) => !/^\d+$/.test(part)).pop() ?? field;
  const words = last.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/Id$/, '').trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * Code-specific copy from the 0.6.0 error catalog (docs/backend/api-handoff.md "Error codes"). Codes not listed
 * fall back to the status-class copy below.
 */
/** Shown on sign-in after `401 SESSION_REPLACED` or the SSE `session.replaced` event (contract 0.13.0). */
export const SESSION_REPLACED_MESSAGE = 'You were signed out because your account was signed in somewhere else.';

const CODE_COPY: Record<string, { title: string; message: string }> = {
  MFA_REQUIRED: { title: 'Verification code required', message: 'Enter the 6-digit code from your authenticator app.' },
  INVALID_TOKEN: { title: 'Link expired or used', message: 'This link is no longer valid. Ask an administrator for a new one.' },
  INVALID_FACTOR: { title: 'Code not accepted', message: 'The verification code is wrong or expired. Check your authenticator app and try again.' },
  INVALID_FILE: { title: 'File not accepted', message: 'Only plain-text (.txt) files up to 1 MB can be attached.' },
  INVALID_MULTIPART: { title: 'File not accepted', message: 'The upload was not in the expected format. Choose the file again.' },
  INVALID_INTERVAL: { title: 'Check the dates', message: 'The end must be after the start.' },
  INVALID_EDGE: { title: 'Invalid workflow', message: 'A transition references a column that does not exist.' },
  TASK_IN_REVIEW: { title: 'Task is in review', message: 'The assignee cannot change while the task waits for review. Approve it or send it back first.' },
  INVALID_REVIEWER: { title: 'Reviewer not allowed', message: 'Choose a project member who can review this work (not the assignee).' },
  INVALID_TIMEZONE: { title: 'Unknown timezone', message: 'Choose a timezone from the list.' },
  REASON_REQUIRED: { title: 'Reason required', message: 'Add a short reason for this change.' },
  DUPLICATE_ITEM: { title: 'Already added', message: 'This item is already present.' },
  SEARCH_REQUIRED: { title: 'Enter a search term', message: 'Type at least one character to search.' },
  FORBIDDEN: { title: 'Not permitted', message: 'Your role does not allow this action or field.' },
  KEY_REUSED: { title: 'Request already used', message: 'This form was already submitted with different values. Reload and try again.' },
  ARCHIVED: { title: 'Archived', message: 'Archived items are read-only.' },
  INACTIVE: { title: 'Account inactive', message: 'This person has been deactivated.' },
  NO_TIMER: { title: 'No timer running', message: 'There is no running timer for this task.' },
  TIMER_ACTIVE: { title: 'Timer already running', message: 'Stop the running timer before starting another.' },
  LAST_CEO: { title: 'Last CEO', message: 'At least one active CEO must remain.' },
  MEMBER_IN_USE: { title: 'Member still has work', message: 'Reassign their open tasks before removing them.' },
  REASSIGN_FIRST: { title: 'Reassign work first', message: 'Move this person’s responsibilities to someone else first.' },
  STAFFING_APPROVAL_REQUIRED: { title: 'Manager approval required', message: 'This person was assigned to another project in the meantime. The project manager can add them as a shared assignment.' },
  USE_LEAD_ASSIGNMENT: { title: 'Use Assign Team Lead', message: 'Team Leads join a project through the Team Lead control on the project overview, not Add member.' },
  INVALID_TRANSITION: { title: 'Move not allowed', message: "The project's workflow does not allow this status change." },
  REVIEW_REQUIRED: { title: 'Review required', message: 'This task must be approved by its reviewer before it can be done.' },
  REVIEWER_REQUIRED: { title: 'Reviewer required', message: 'Assign a reviewer before sending this task to review.' },
  SPRINT_STATE: { title: 'Sprint state changed', message: 'This sprint can no longer be changed this way. Refresh to see its current state.' },
  INVALID_DESTINATION: { title: 'Invalid destination', message: 'The selected column or sprint cannot receive this task.' },
  PARENT_CYCLE: { title: 'Circular subtask', message: 'A task cannot be nested under one of its own subtasks.' },
  DEPENDENCY_CYCLE: { title: 'Circular dependency', message: 'This would make tasks block each other.' },
  COLUMN_LIMIT: { title: 'Too many columns', message: 'Remove a column before adding another.' },
  COLUMN_MISMATCH: { title: 'Column still in use', message: 'Move tasks out of a column before removing it, and keep one column per required status.' },
  INVALID_CURRENT_PASSWORD: { title: 'Current password incorrect', message: 'The current password is incorrect.' },
  PASSWORD_UNCHANGED: { title: 'Choose a new password', message: 'The new password must be different from your current one.' },
  ALREADY_ENROLLED: { title: 'Already enrolled', message: 'Two-factor authentication is already set up for this account.' },
  CEO_FACTOR: { title: 'Not available for CEOs', message: 'A CEO resets their own two-factor in Settings → Security. If they lost their phone and recovery codes, the server operator replaces it.' },
  NOT_ENROLLED: { title: 'Not set up', message: 'Two-factor authentication is not set up for this account. Reload the page to set it up.' },
  EXPORT_EXPIRED: { title: 'Export expired', message: 'Request a fresh export.' },
  STORAGE_LIMIT: { title: 'Storage full', message: 'The upload quota is full. Ask an administrator to free space.' },
  JOB_LIMIT: { title: 'Queue full', message: 'Too many jobs are running. Try again in a minute.' },
  NOT_READY: { title: 'Server starting', message: 'The server is not ready yet. Try again shortly.' },
  // Marketing tracker (contract 0.9.0, BE-MKT-01). The forms also map these to the affected field.
  INVALID_MARKETING_MANAGER: { title: 'Choose a marketing manager', message: 'Pick an active marketing manager for this brand.' },
  INVALID_MARKETING_OWNER: { title: 'Owner not available', message: 'Every owner must be an active marketing contributor. Remove anyone who is no longer one.' },
  INVALID_DATE_RANGE: { title: 'Check the dates', message: 'The deadline and completion date cannot be before the assigned date.' },
  INVALID_LINK: { title: 'Link not accepted', message: 'Enter a full web address that starts with http:// or https://.' },
  INVALID_SPECIALTY: { title: 'Specialty not allowed', message: 'Choose a specialty from this person’s department, or none.' },
  DOMAIN_ROLE_MISMATCH: { title: 'Role not in this department', message: 'Choose one of the selected department’s roles.' },
  // One live session per account (contract 0.13.0, BE-AUTH-04).
  SESSION_REPLACED: { title: 'Signed out', message: SESSION_REPLACED_MESSAGE },
  // Invitations (contract 0.12.0, BE-INV-01).
  INVITE_NOT_PENDING: { title: 'Invitation no longer pending', message: 'This person has already set a password or their account changed. The latest details are loaded.' },
  // Bug Reporter (contract 0.20.0): a role change into or out of it needs the person off every active project.
  REMOVE_MEMBERSHIP_FIRST: { title: 'Remove project memberships first', message: 'This person still belongs to an active project. Remove them from every active project, then change the role.' },
  DOMAIN_ROLE_LOCKED: { title: 'Department is permanent', message: 'A person’s department cannot change, so their role can only change within it. Invite them again for another department.' },
};

/**
 * Copy for `REASSIGN_FIRST` when it concerns a marketing account or task (contract 0.9.0): brands and open work have
 * to be handed off before a person's role changes or they are deactivated.
 */
export const MARKETING_REASSIGN_COPY = {
  account: { title: 'Hand off marketing work first', message: 'Transfer the brands this person manages and reassign their open tracker tasks, then try again.' },
  task: { title: 'Update the owners', message: 'An owner of this task is no longer an active marketing contributor. Change the owners (or mark it completed) and save again.' },
} as const;

/** Safe, human-readable copy per failure class (spec §10 "Validation/errors"). */
export function describeError(error: unknown): { title: string; message: string } {
  if (!(error instanceof ApiError)) {
    return { title: 'Something went wrong', message: 'An unexpected error occurred in the app. Reload the page and try again.' };
  }
  const known = CODE_COPY[error.code];
  if (known && error.kind !== 'validation') return known;
  if (known && error.code !== 'INVALID_REQUEST' && error.details.length === 0) return known;
  switch (error.kind) {
    case 'validation':
      return {
        title: 'Check the highlighted fields',
        message:
          Object.entries(fieldErrors(error))
            .map(([field, message]) => (field ? `${humanField(field)}: ${message.charAt(0).toLowerCase()}${message.slice(1)}` : message))
            .join(' ') || 'Some values were not accepted.',
      };
    case 'unauthenticated':
      return { title: 'Session ended', message: 'Your session has expired. Sign in again to continue.' };
    case 'forbidden':
      return error.code === 'BAD_CSRF' || error.code === 'BAD_ORIGIN'
        ? { title: 'Security check failed', message: 'Your security token was refreshed. Please try the action again.' }
        : { title: 'Not permitted', message: 'You do not have permission to do this.' };
    case 'not_found':
      return { title: 'Not available', message: 'This item does not exist or you do not have access to it.' };
    case 'conflict':
      if (error.code === 'INVALID_TRANSITION') return { title: 'Move not allowed', message: "The project's workflow does not allow this status change." };
      if (error.code === 'STALE_VERSION') return { title: 'Changed by someone else', message: 'This item was updated since you opened it. Review the latest version and try again.' };
      return { title: 'Conflict', message: 'This conflicts with existing data (for example, a key that is already used).' };
    case 'too_large':
      return { title: 'Too large', message: 'The request is larger than the server accepts.' };
    case 'rate_limited':
      return { title: 'Too many requests', message: `Please wait ${error.retryAfterSeconds ?? 60} seconds before trying again.` };
    case 'busy':
      return { title: 'Server is busy', message: `Try again in ${error.retryAfterSeconds ?? 'a few'} seconds.` };
    case 'network':
      return { title: 'Cannot reach the server', message: 'Check your connection. The server may be offline.' };
    case 'aborted':
      return { title: 'Cancelled', message: 'The request was cancelled.' };
    default:
      return { title: 'Server error', message: `The server could not complete the request${error.requestId ? ` (reference ${error.requestId})` : ''}.` };
  }
}
