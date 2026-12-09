/** IANA timezones offered in pickers: the browser's full list when available, else a common subset. */
const FALLBACK = ['UTC', 'Europe/London', 'Europe/Berlin', 'America/New_York', 'America/Chicago', 'America/Los_Angeles', 'Asia/Karachi', 'Asia/Kolkata', 'Asia/Dubai', 'Asia/Singapore', 'Asia/Tokyo', 'Australia/Sydney'];

function supported(): string[] {
  try {
    const list = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.('timeZone');
    return list && list.length ? ['UTC', ...list.filter((z) => z !== 'UTC')] : FALLBACK;
  } catch {
    return FALLBACK;
  }
}

export const TIMEZONES: readonly string[] = supported();
