import { describe, expect, it } from 'vitest';
import type { MarketingTask } from '@/api/contract';
import { ApiError } from '@/api/errors';
import { cellDate, cellProgress, diffDraft, draftFrom, normalizeBrandCode, BRAND_CODE, PLANNING_FIELDS, PROGRESS_FIELDS, safeHref, taskErrorsFrom, validateDraft } from './model';

const TASK: MarketingTask = {
  id: 't1', brandId: 'b1', taskCode: 'HC-001', title: 'Reel edit', description: '', assignedDate: '2026-12-01', deadline: null,
  progress: 0, status: null, priority: 'high', completionDate: null, remarks: '', link: null,
  owners: [{ id: 'c1', name: 'Cara' }], assignedBy: { id: 'm1', name: 'Mona' }, version: 3, canManage: true, canUpdateProgress: true,
  creatorId: 'm1', canDelete: true,
};
const ALL = [...PLANNING_FIELDS, ...PROGRESS_FIELDS];

describe('tracker values', () => {
  it('renders missing values blank and keeps an explicit 0%', () => {
    expect(cellProgress(null)).toBe('');
    expect(cellProgress(0)).toBe('0%');
    expect(cellProgress(90)).toBe('90%');
    expect(cellDate(null)).toBe('');
    expect(cellDate('2026-12-01')).not.toBe('');
  });

  it('only links plain http(s) URLs', () => {
    expect(safeHref('https://drive.example.com/x')).toBe('https://drive.example.com/x');
    expect(safeHref('http://example.com')).toBe('http://example.com/');
    expect(safeHref('javascript:alert(1)')).toBeNull();
    expect(safeHref('data:text/html,hi')).toBeNull();
    expect(safeHref('https://user:pw@example.com')).toBeNull();
    expect(safeHref('example.com')).toBeNull();
    expect(safeHref(null)).toBeNull();
  });

  it('normalizes brand codes to the contract pattern', () => {
    expect(normalizeBrandCode('hc-1 x')).toBe('HC1X');
    expect(normalizeBrandCode('abcdefghijklm')).toBe('ABCDEFGHIJ');
    expect(BRAND_CODE.test('HC')).toBe(true);
    expect(BRAND_CODE.test('1HC')).toBe(false);
  });
});

describe('edit diff', () => {
  it('sends nothing when nothing changed, including a stored 0%', () => {
    expect(diffDraft(TASK, draftFrom(TASK), ALL)).toEqual({});
  });

  it('sends only the edited fields; blank clears to null', () => {
    const d = { ...draftFrom(TASK), progress: '90', status: 'completed' as const, priority: '' as const, remarks: 'Done' };
    expect(diffDraft(TASK, d, ALL)).toEqual({ progress: 90, status: 'completed', priority: null, remarks: 'Done' });
  });

  it('allows Completed at 90% with a blank completion date (no client rule against it)', () => {
    const d = { ...draftFrom(TASK), progress: '90', status: 'completed' as const };
    expect(validateDraft(d)).toEqual({});
    expect(diffDraft(TASK, d, ALL)).not.toHaveProperty('completionDate');
  });

  it('never sends planning fields for a contributor', () => {
    const d = { ...draftFrom(TASK), title: 'Changed', deadline: '2026-12-20', owners: [], remarks: 'Update' };
    expect(diffDraft(TASK, d, PROGRESS_FIELDS)).toEqual({ remarks: 'Update' });
  });

  it('replaces the owner list only when membership changes', () => {
    const add = { ...draftFrom(TASK), owners: [...TASK.owners, { id: 'c2', name: 'Cole' }] };
    expect(diffDraft(TASK, add, ALL)).toEqual({ ownerIds: ['c1', 'c2'] });
    expect(diffDraft(TASK, { ...draftFrom(TASK), owners: [] }, ALL)).toEqual({ ownerIds: [] });
  });
});

describe('validation and error mapping', () => {
  it('checks progress, link and the date range', () => {
    const base = draftFrom(TASK);
    expect(validateDraft({ ...base, progress: '101' }).progress).toBeTruthy();
    expect(validateDraft({ ...base, progress: '4.5' }).progress).toBeTruthy();
    expect(validateDraft({ ...base, link: 'ftp://x' }).link).toBeTruthy();
    expect(validateDraft({ ...base, deadline: '2026-11-30' }).deadline).toBeTruthy();
    expect(validateDraft({ ...base, completionDate: '2026-11-30' }).completionDate).toBeTruthy();
    expect(validateDraft({ ...base, title: '  ' }).title).toBeTruthy();
  });

  it('maps the 0.9.0 codes to the affected fields', () => {
    const d = { assignedDate: '2026-12-05', deadline: '2026-12-01', completionDate: '' };
    expect(taskErrorsFrom(new ApiError({ status: 400, kind: 'validation', code: 'INVALID_LINK', message: 'x' }), d)).toHaveProperty('link');
    expect(taskErrorsFrom(new ApiError({ status: 400, kind: 'validation', code: 'INVALID_MARKETING_OWNER', message: 'x' }), d)).toHaveProperty('owners');
    expect(taskErrorsFrom(new ApiError({ status: 400, kind: 'validation', code: 'INVALID_DATE_RANGE', message: 'x' }), d)).toHaveProperty('deadline');
    expect(taskErrorsFrom(new ApiError({ status: 409, kind: 'conflict', code: 'REASSIGN_FIRST', message: 'x' }), d)).toHaveProperty('owners');
  });
});
