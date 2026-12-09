/** Formatting helpers. Instants are UTC epoch ms (spec §06); display uses the identity's timezone. */
export function formatInstant(ms: number, timeZone: string | undefined, opts: Intl.DateTimeFormatOptions = {}): string {
  try {
    return new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short', timeZone, ...opts }).format(ms);
  } catch {
    return new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short', ...opts }).format(ms);
  }
}

const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
export function formatRelative(ms: number, now = Date.now()): string {
  const diff = ms - now;
  const abs = Math.abs(diff);
  const minute = 60_000, hour = 3_600_000, day = 86_400_000;
  if (abs < minute) return 'just now';
  if (abs < hour) return rtf.format(Math.round(diff / minute), 'minute');
  if (abs < day) return rtf.format(Math.round(diff / hour), 'hour');
  if (abs < 30 * day) return rtf.format(Math.round(diff / day), 'day');
  return new Intl.DateTimeFormat('en', { dateStyle: 'medium' }).format(ms);
}

/** Progress is null when the denominator is empty; spec §06 requires "N/A", never 0%. */
export function formatProgress(progress: number | null): string {
  if (progress === null || Number.isNaN(progress)) return 'N/A';
  const pct = progress <= 1 ? progress * 100 : progress;
  return `${Math.round(pct)}%`;
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? '?';
  const second = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : (parts[0]?.[1] ?? '');
  return (first + second).toUpperCase();
}

/** Date-only fields (YYYY-MM-DD) are calendar dates, not instants: format without timezone shifts. */
export function formatDate(iso: string | null | undefined, opts: Intl.DateTimeFormatOptions = { dateStyle: 'medium' }): string {
  if (!iso) return '—';
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  return new Intl.DateTimeFormat('en', { ...opts, timeZone: 'UTC' }).format(Date.UTC(y, m - 1, d));
}

/** 0 → "0m", 90 → "1h 30m", 480 → "8h". */
export function formatMinutes(total: number): string {
  if (!Number.isFinite(total) || total <= 0) return '0m';
  const h = Math.floor(total / 60);
  const m = Math.round(total % 60);
  return [h ? `${h}h` : '', m ? `${m}m` : ''].filter(Boolean).join(' ') || '0m';
}

/** Parses "1h 30m", "2h", "45m", "1.5h" or a bare number of minutes; null when invalid. */
export function parseDuration(input: string): number | null {
  const text = input.trim().toLowerCase();
  if (!text) return null;
  if (/^\d+$/.test(text)) return Number(text);
  const match = /^(?:(\d+(?:\.\d+)?)\s*h)?\s*(?:(\d+)\s*m)?$/.exec(text);
  if (!match || (!match[1] && !match[2])) return null;
  return Math.round(Number(match[1] ?? 0) * 60 + Number(match[2] ?? 0));
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}
