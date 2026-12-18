# CLAUDE.md — frontend instructions for Claude Code

This file is **frontend-specific** (spec §15C). The authoritative requirements are in
[`Project_Management_SPEC.md`](./Project_Management_SPEC.md). Read it completely before changing anything;
it wins over this file. Contradictions are resolved in writing with the human owner, never silently.

## Role and ownership (spec §00, §15A)

Claude Code is the frontend owner: React architecture, UI/UX, responsive layout, motion, accessibility and
frontend performance.

| Claude Code writes | Claude Code must NOT write |
|---|---|
| `apps/web/**`, `tests/e2e/**`, `docs/frontend/**`, `CLAUDE.md` | `apps/api/**`, `db/**`, `packages/contracts/**`, `infra/**`, `scripts/**` (root), `docs/backend/**`, `AGENTS.md`, `compose.yaml`, root `package.json`, root lockfile, CI, `.env.example`, root README |

- **Whole-app ownership while Codex is unavailable (owner decision, 2026-12-11):** Codex is out of its usage limit for the
  week, so the human owner put Claude Code in charge of the whole application, including `apps/api/**`, `db/**` and
  `docs/backend/**`. Keep Codex's conventions (Prettier, `npm test` at the root, contract-first changes) and record each
  backend change in `docs/backend/status.md` so Codex can pick it up.
- **Production deployment (owner decision, 2026-12-10):** the human owner put Claude Code in charge of the whole app's
  production deployment to the shared Hostinger VPS (`https://pm.brandmatrix.net`). For that work Claude Code also writes
  `infra/**`, `compose.yaml`, `.github/workflows/**` and `docs/backend/hostinger.md`. API/database behaviour changes still
  go to Codex through `handoff-requests.md` unless they block the release.
- OpenAI Codex owns the Node.js API, SQLite, migrations, security, the OpenAPI contract and generated types.
- `packages/contracts` is **read-only**. Never hand-edit generated types.
- Never access SQLite directly, never duplicate server authorization, never simulate a missing endpoint.
  Missing behavior is shown as a visible `BlockedState` with a tracking ID (spec §00).
- Dependency changes: edit `apps/web/package.json` (pinned exact versions), then ask Codex to run the
  synchronized root `npm install` / lockfile update (root lockfile is Codex's). Do not commit a nested lockfile.
  Prefer building on installed packages (React, Radix, TanStack Query, native pointer events, SVG) over new dependencies.
- Sync at the start of every session: compare `packages/contracts/openapi.yaml` version/hash, `docs/backend/api-handoff.md`
  and `docs/backend/status.md` with the versions recorded in `docs/frontend/handoff-requests.md`; regenerate nothing
  (Codex owns generation), run `npm run typecheck`, and record resolved/new requests before building.
- Communicate through repository artifacts only: `docs/frontend/handoff-requests.md` for API gaps.
- Never `git reset --hard`, force-push, or overwrite another agent's work. Never commit or push (owner rule, 2026-12-11): the human owner always commits and pushes. Leave changes uncommitted and list the changed files.

## Integration rules

- Single origin: Vite (port **5173**, strict) proxies `/api` to `127.0.0.1:3001` (override with `PM_API_TARGET`).
  The API's Origin check expects `http://localhost:5173` in development.
- All API calls go through `apps/web/src/api/client.ts` (typed by `@pm/contracts` → `packages/contracts/generated`).
  DTO aliases live only in `src/api/contract.ts`. Contract drift must surface as a typecheck error.
- CSRF: `GET /auth/csrf` before login; afterwards use `Identity.csrfToken` (memory only) as `X-CSRF-Token`
  on unsafe requests. Cookies are HttpOnly and never read by JS. No credentials or tokens in browser storage
  (ESLint forbids `localStorage`/`sessionStorage` except the non-sensitive UI-preferences module and the per-tab,
  non-secret `sessionInstance` marker in `src/api/session-instance.ts`, ADR 0002).
- One live session per account (0.13.0): protected requests send `X-Session-Instance`; `SESSION_REPLACED` ends the tab
  locally with the notice and never calls logout. E2E specs must not sign seeded roles in again (use throwaway accounts).
- Capabilities come from the server (`canCreateProject`, `canManageUsers`, `canManage`, `canEdit`, `canReview`).
  Hide/disable controls accordingly, but always handle 403/404 from the server.
- Errors: 400 inline, 401 → session recovery, 403/404 → safe access state, 409 → code-specific conflict copy
  (`STALE_VERSION`, `INVALID_TRANSITION`, `CONFLICT`), 429/503 → bounded retry guidance. Writes are never auto-retried.
- Mutations send `expectedVersion` from the last server entity and `Idempotency-Key` where the contract accepts one.
  Optimistic updates roll back on failure and are replaced by the committed entity.
- Query keys come from `src/api/query-keys.ts`; the whole cache is cleared on login/logout.
- **Database-driven data (owner rule, 2026-12-18, applies to every feature; `docs/backend/claude-lookups.md`):** no
  production list, dropdown, label, ordering, limit, file type, role mapping or eligibility rule is written in the
  frontend. Vocabulary comes from `GET /lookups` through `useCatalog()` (loaded once per identity by `LookupsGate`,
  server order and labels); records come from their scoped, paginated endpoints; access comes from `Identity`/entity
  capabilities. Icons, tones, colours and hint text may be keyed by code but never generate choices. No fallback data:
  a failed load shows Retry and Sign out; an unknown code shows its raw value; a dropped saved value stays visible but
  disabled (`CatalogOptions`) and is never submitted; nothing is preselected silently. Missing data goes to Codex in
  `handoff-requests.md` before a control is added. The contract fixture is for tests only (`src/test/catalog.tsx`;
  ESLint enforces it).

## Commands (run from `apps/web`)

| Purpose | Command |
|---|---|
| Dev server (needs API on :3001: `npm run dev` at repo root, Codex-owned) | `npm run dev` |
| Strict typecheck (app + configs + E2E) | `npm run typecheck` |
| Lint (zero warnings) | `npm run lint` |
| Unit/component tests (Vitest + Testing Library + axe-core) | `npm test` |
| Production build | `npm run build` |
| Initial-JS budget check (≤ 250 KB gzip) | `npm run bundle:report` |
| Browser E2E against the real API (Playwright, installed Chrome) | `npm run e2e` (optionally `PM_E2E_CREDENTIALS=<file>`) |

E2E prerequisites: API running (`npm run dev` at the repo root). On its first start against a fresh database, Codex's
`apps/api/dev.mjs` seeds the five roles and writes their logins to `.local/dev/credentials.json` (gitignored), which the
E2E fixtures read by default. For an isolated run use `PM_DEV_DIR=<dir> PM_E2E_CREDENTIALS=<file> npm run dev` and pass the
same `PM_E2E_CREDENTIALS` to `npm run e2e`. Never commit credentials. Set `PM_E2E_BROWSER=chromium` to use Playwright's
bundled browser.
Design-system gallery (development only, excluded from production builds): `http://localhost:5173/__dev/ui`.

## Definition of done for a frontend slice

1. Uses only real, typed contract operations; no mock data outside `*.test.*` files.
2. Loading, empty, error, permission-denied, conflict and stale states implemented.
3. Keyboard and touch operable; visible focus; focus restored after overlays; axe clean (WCAG 2.2 AA) in light and dark.
4. No page-level horizontal overflow at 320/390/768/1024/1440/1920.
5. `typecheck`, `lint`, `test`, `build`, `bundle:report` pass; Playwright workflow passes against the real API.
6. `docs/frontend/status.md` updated with PASS/FAIL/BLOCKED/NOT RUN and the actual commands/results.
   Never claim product or deployment readiness from frontend evidence alone (spec §14).

## Key documents

- `docs/frontend/implementation-plan.md` — roadmap and slices
- `docs/frontend/status.md` — requirement status and evidence
- `docs/frontend/ui-handoff.md` — screen → operation map, UI states, tokens, accessibility/responsive evidence
- `docs/frontend/handoff-requests.md` — API/contract gaps for Codex
- `docs/frontend/adr/` — frontend architecture decisions
