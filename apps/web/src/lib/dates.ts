/*
 * Calendar-date helpers. Date-only fields are YYYY-MM-DD strings (spec §06); "today" is evaluated in a
 * timezone (the user's display timezone or the project's timezone for overdue semantics).
 */
export function todayIn(timeZone: string | undefined, offsetDays = 0): string {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  } catch {
    return d.toISOString().slice(0, 10);
  }
}

export function parseIso(iso: string): Date {
  const [y = 1970, m = 1, d = 1] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function toIso(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function addDays(iso: string, days: number): string {
  const d = parseIso(iso);
  d.setUTCDate(d.getUTCDate() + days);
  return toIso(d);
}

export function diffDays(fromIso: string, toIsoDate: string): number {
  return Math.round((parseIso(toIsoDate).getTime() - parseIso(fromIso).getTime()) / 86_400_000);
}

/** First day (Monday) of the week containing `iso`. */
export function startOfWeek(iso: string): string {
  const day = parseIso(iso).getUTCDay(); // 0 = Sunday
  return addDays(iso, -((day + 6) % 7));
}

export function startOfMonth(iso: string): string {
  return `${iso.slice(0, 7)}-01`;
}

export function addMonths(iso: string, months: number): string {
  const d = parseIso(startOfMonth(iso));
  d.setUTCMonth(d.getUTCMonth() + months);
  return toIso(d);
}

export function endOfMonth(iso: string): string {
  return addDays(addMonths(iso, 1), -1);
}

/** 6x7 Monday-first grid of ISO dates covering the month of `iso`. */
export function monthGrid(iso: string): string[] {
  const start = startOfWeek(startOfMonth(iso));
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}

export function isOverdue(dueDate: string | null, state: string, today: string): boolean {
  return Boolean(dueDate && dueDate < today && state !== 'done' && state !== 'cancelled');
}
