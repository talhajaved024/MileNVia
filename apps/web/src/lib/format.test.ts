import { describe, expect, it } from 'vitest';
import { safeNext } from '@/auth/LoginPage';
import { needsReason } from '@/features/tasks/TaskStateMenu';
import { formatProgress, initials } from './format';

describe('formatProgress', () => {
  it('shows N/A for an empty denominator (spec §06), never 0%', () => {
    expect(formatProgress(null)).toBe('N/A');
  });
  it('formats fractions as whole percentages', () => {
    expect(formatProgress(0)).toBe('0%');
    expect(formatProgress(0.426)).toBe('43%');
    expect(formatProgress(1)).toBe('100%');
  });
});

describe('initials', () => {
  it.each([
    ['Ada Lovelace', 'AL'],
    ['ceo', 'CE'],
    ['  grace  brewster hopper ', 'GH'],
    ['', '?'],
  ])('%s -> %s', (name, expected) => expect(initials(name)).toBe(expected));
});

describe('safeNext (post-login redirect)', () => {
  it.each([
    [null, '/'],
    ['/projects/1?task=2', '/projects/1?task=2'],
    ['https://evil.example', '/'],
    ['//evil.example', '/'],
    ['/\\evil.example', '/'],
    ['javascript:alert(1)', '/'],
    ['/\t/evil.example', '/'],
    ['/\n/evil.example', '/'],
    ['/%09/evil.example', '/%09/evil.example'],
  ])('%s -> %s', (raw, expected) => expect(safeNext(raw)).toBe(expected));
});

describe('needsReason (transition UX)', () => {
  it('requires a reason to reopen or to send review back to in progress', () => {
    expect(needsReason('done', 'active')).toBe(true);
    expect(needsReason('cancelled', 'todo')).toBe(true);
    expect(needsReason('review', 'active')).toBe(true);
  });
  it('does not require a reason for forward moves', () => {
    expect(needsReason('todo', 'active')).toBe(false);
    expect(needsReason('active', 'review')).toBe(false);
    expect(needsReason('review', 'done')).toBe(false);
  });
});

describe('durations, bytes and dates', () => {
  it('formats and parses durations', async () => {
    const { formatMinutes, parseDuration, formatBytes, formatDate } = await import('./format');
    expect(formatMinutes(90)).toBe('1h 30m');
    expect(formatMinutes(480)).toBe('8h');
    expect(formatMinutes(0)).toBe('0m');
    expect(parseDuration('1h 30m')).toBe(90);
    expect(parseDuration('1.5h')).toBe(90);
    expect(parseDuration('45m')).toBe(45);
    expect(parseDuration('20')).toBe(20);
    expect(parseDuration('abc')).toBeNull();
    expect(formatBytes(16)).toBe('16 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatDate('2026-12-01')).toBe('Dec 1, 2026');
    expect(formatDate(null)).toBe('—');
  });
  it('builds a Monday-first month grid and date math', async () => {
    const { monthGrid, addDays, diffDays, startOfWeek, isOverdue, addMonths, endOfMonth } = await import('./dates');
    const grid = monthGrid('2026-12-15');
    expect(grid).toHaveLength(42);
    expect(grid[0]).toBe('2026-11-30');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(diffDays('2026-12-01', '2026-12-10')).toBe(9);
    expect(startOfWeek('2026-12-06')).toBe('2026-11-30');
    expect(addMonths('2026-12-15', 1)).toBe('2027-01-01');
    expect(endOfMonth('2026-02-10')).toBe('2026-02-28');
    expect(isOverdue('2026-12-01', 'active', '2026-12-08')).toBe(true);
    expect(isOverdue('2026-12-01', 'done', '2026-12-08')).toBe(false);
  });
});

describe('cn', () => {
  it('lets size overrides replace design-system spacing tokens', async () => {
    const { cn } = await import('./cn');
    expect(cn('h-control px-3', 'h-8')).toBe('px-3 h-8');
  });
});
