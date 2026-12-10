# ADR 0002 — Per-tab session marker in sessionStorage

- Status: Accepted (frontend owner), **pending human-owner confirmation** · Date: 2026-12-10 · Owner: Claude Code
- Context: contract 0.13.0 / BE-AUTH-04 (`docs/backend/api-handoff.md`) allows one live session per account. Tabs of
  one browser share the HttpOnly cookie, so each tab must remember which login it belongs to. The handoff asks the
  frontend to "save the marker per tab in `sessionStorage`" and send it as `X-Session-Instance`.
- Tension: CLAUDE.md and our ESLint rule said "never persist auth or domain data in browser storage", and blocked
  `sessionStorage` outright. Spec §04/§11 forbids *credentials and authentication secrets* in browser storage
  ("never store authentication secrets in browser storage", "no credentials in localStorage").

## Decision

Store exactly two values in `sessionStorage`, only from `apps/web/src/api/session-instance.ts`:

| Key | Value | Why |
|---|---|---|
| `pm.session-instance.v1` | the server's `sessionInstance` marker | Sent as `X-Session-Instance` (and `?sessionInstance=` on EventSource). Survives a refresh so the first request after reload is still bound to this tab's login |
| `pm.session-displaced.v1` | `"1"` while displaced | The "signed in somewhere else" state survives a refresh until an explicit login |

The marker is not a credential. It is a server-side MAC of the session hash (`mac(secret, "instance:" + hash)`),
grants nothing without the HttpOnly cookie, and only lets the server tell this tab apart from a newer login. The
CSRF token stays in memory and the cookie stays HttpOnly. `sessionStorage` is per tab and is cleared when the tab
closes.

Enforcement: `no-restricted-globals` now also bans the bare `sessionStorage` global, and `window.sessionStorage` stays
banned. The single sanctioned use carries an inline justification, like `ui-preferences.ts` does for `localStorage`.
`tests/e2e/auth.spec.ts` asserts that sessionStorage holds only the marker, that it equals `/auth/me`
`sessionInstance`, and that neither the cookie value, the CSRF token nor the password appears anywhere in web storage.

## Rules implemented with it

- A tab with no marker may adopt the session it finds at bootstrap. A displaced tab never adopts. Only an explicit
  login installs a new marker and clears the displaced state.
- Login and redeem use their pre-authentication CSRF token for that request only. A failed password or MFA attempt
  ("Sign in again" from a signed-in tab) leaves the tab's session token usable. Their 401s are form errors, never a
  session ending.
- A 401 answering an older marker (this tab signed in again meanwhile) is dropped.
- `SESSION_REPLACED` (HTTP or the SSE `session.replaced` event) ends the tab locally with the notice and never calls
  logout, which could end the winning session that shares the cookie.
- Cross-tab BroadcastChannel messages (`login`, `logout` + marker) only trigger a recheck with each tab's own marker.

## Consequences

- E2E tests must not sign in a seeded role through the UI or a second API login, because that would replace the
  session other specs use. They use throwaway invited accounts, or the page's own request context.
- If the human owner rejects storing the marker, the fallback is memory only: a refresh would then lose the binding,
  and the first request after reload could not be told apart from a newer login.
