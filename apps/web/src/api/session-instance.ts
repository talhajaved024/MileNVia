/*
 * Per-tab session binding (contract 0.13.0, BE-AUTH-04; ADR 0002).
 *
 * The server allows one live session per account. Tabs of one browser share the HttpOnly cookie, so each tab keeps
 * the non-secret `sessionInstance` marker of the login it belongs to and sends it as `X-Session-Instance`. When
 * another login replaces that session, the server answers `401 SESSION_REPLACED` for this tab only.
 *
 * The marker is a server-side MAC: it cannot authenticate anything without the cookie, so it is not a credential
 * (spec §11 forbids credentials in browser storage). It lives in `sessionStorage` (per tab, survives a refresh, gone
 * when the tab closes). This is the only module allowed to use `sessionStorage`. CSRF stays in memory.
 *
 * Rules:
 *  - A tab with no marker may adopt the current session on bootstrap. A displaced tab never adopts; only an
 *    explicit login installs a new marker and clears the displaced state.
 *  - The displaced state survives a refresh until that explicit login.
 *  - Other tabs are told about logins and logouts on a BroadcastChannel. A message only asks them to recheck with
 *    their own marker. It never signs anyone out by itself.
 */

const MARKER_KEY = 'pm.session-instance.v1';
const DISPLACED_KEY = 'pm.session-displaced.v1';
const MARKER = /^[A-Za-z0-9_-]{1,200}$/;

function storage(): Storage | null {
  try {
    // eslint-disable-next-line no-restricted-properties -- sanctioned: non-secret per-tab session marker (ADR 0002)
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function read(key: string): string | null {
  try {
    return storage()?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function write(key: string, value: string | null) {
  try {
    if (value === null) storage()?.removeItem(key);
    else storage()?.setItem(key, value);
  } catch {
    // Storage can be unavailable (privacy modes): the in-memory value still binds this page load.
  }
}

let marker: string | null = (() => {
  const stored = read(MARKER_KEY);
  return stored && MARKER.test(stored) ? stored : null;
})();
let displaced = read(DISPLACED_KEY) === '1';

export const sessionInstance = {
  /** The marker this tab sends, or null (fresh tab, signed out, or a pre-0.13 API that issues none). */
  get: (): string | null => marker,
  /** Install after a successful explicit login or a fresh-tab bootstrap. Clears the displaced state. */
  install(value: string | null | undefined) {
    marker = value && MARKER.test(value) ? value : null;
    displaced = false;
    write(MARKER_KEY, marker);
    write(DISPLACED_KEY, null);
  },
  /** The session ended normally (logout, expiry, revocation): forget the marker. */
  clear() {
    marker = null;
    write(MARKER_KEY, null);
  },
  isDisplaced: (): boolean => displaced,
  /** Another login replaced this tab's session. The marker is kept so a refresh is still refused by the server. */
  markDisplaced() {
    displaced = true;
    write(DISPLACED_KEY, '1');
  },
  /** May a bootstrap without a marker adopt the session it finds? */
  mayAdopt: (): boolean => marker === null && !displaced,
};

// ---- cross-tab notices --------------------------------------------------------------------------------
export type SessionBroadcast = { type: 'login' } | { type: 'logout'; marker: string | null };
const CHANNEL = 'pm.session.v1';

function channel(): BroadcastChannel | null {
  return typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(CHANNEL);
}

export function broadcastSession(message: SessionBroadcast) {
  const ch = channel();
  if (!ch) return;
  ch.postMessage(message);
  ch.close();
}

export function onSessionBroadcast(listener: (message: SessionBroadcast) => void): () => void {
  const ch = channel();
  if (!ch) return () => undefined;
  ch.onmessage = (event: MessageEvent<SessionBroadcast>) => {
    const data = event.data;
    if (data && (data.type === 'login' || data.type === 'logout')) listener(data);
  };
  return () => ch.close();
}

/** Test helper: the keys this module has stored (it must never store anything else). */
export function storedSessionKeysForTests(): string[] {
  const s = storage();
  return s ? Array.from({ length: s.length }, (_, i) => s.key(i) ?? '').filter(Boolean).sort() : [];
}

/** Test helper: forget everything, as a newly opened tab would. */
export function resetSessionInstanceForTests() {
  storage()?.clear();
  reloadSessionInstanceForTests();
}

/** Test helper: reset the module state to what a fresh page load would read from storage. */
export function reloadSessionInstanceForTests() {
  const stored = read(MARKER_KEY);
  marker = stored && MARKER.test(stored) ? stored : null;
  displaced = read(DISPLACED_KEY) === '1';
}
