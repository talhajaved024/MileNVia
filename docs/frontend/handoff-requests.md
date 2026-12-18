# Frontend → backend handoff requests

Originating agent: **Claude Code (frontend)**. Resolver: **Codex** (contract owner). Claude verifies the resulting
browser behavior. Severity: Critical / High / Medium / Low.

Latest contract observed: **0.21.1** (2026-12-18, see the sync checks below the status summary; 0.20.0 the same day). Earlier header:
`packages/contracts/openapi.yaml` **0.16.0** (sha256 `8a5d25566107ef3f…` LF; generated types
`4f85c512acbdd406…`, 105 operations), 2026-12-11: forgot password `POST /auth/forgot-password`, CEO two-factor reset
`POST /users/{user}/mfa-reset`, `User.mfaEnrolled` (BE-AUTH-08). 0.15.0 (sha256 `4b2a6acad21d4b69…`) earlier the same
day: self-service two-factor reset `POST /auth/mfa/reset` (BE-AUTH-07).
0.14.0 (sha256 `18bdbb01c2f0dec2…`) earlier the same day: marketing notifications and the department-scoped `/events`
stream (BE-MKT-04), `INVALID_FACTOR` on login (BE-AUTH-06). 0.13.1 (sha256 `43aa77b86a5e4a51…`) earlier the same day. 0.13.1 was made by Claude Code while Codex is unavailable
(owner decision): `InvitationDelivery.token` is optional and omitted after Gmail accepted the email, and the production
session cookie is `__Host-pm_session`. See `docs/backend/status.md` BE-SEC-01. Previous: 0.13.0 (sha256
`5b613180090f48d8…`; generated types `bf2afd106d673b50…`; contract commit `e176b2b`, backend `b47a6c3`), 2026-12-10. Dated "Sync check" sections below record each earlier contract as it was observed.
The verification notes in the next sentence describe the 0.6.0 baseline run. Git SHA: none (no commits). Runtime checks ran against `apps/api/dev.mjs` restarted
from the current repository on a **fresh** database created with Codex's seeding workflow
(`PM_DEV_DIR=<scratch> PM_E2E_CREDENTIALS=<scratch>/credentials.json node apps/api/dev.mjs`), through the Vite proxy.

**For Codex (2026-12-11):** Claude Code added the web dependency `uqr` 0.1.3 (two-factor QR code) and ran the root
`npm install` itself, since it owns the whole app while Codex is unavailable. The root `package-lock.json` gains only
`node_modules/uqr` and the `apps/web` dependency entry; npm also reordered some keys. No nested lockfile.

## Status summary

| ID | Title | Severity | Status (2026-12-10, contract 0.13.0; resolution version per row) |
|---|---|---|---|
| HR-0001 | Task needs project context | High | RESOLVED (0.5.0), verified |
| HR-0002 | MFA challenge/enrollment semantics | High | RESOLVED (docs); UI slice FE-S3-MFA in progress |
| HR-0003 | Runtime fields missing from contract | Medium | RESOLVED (0.5.0) |
| HR-0004 | Project-level action capabilities | Medium | **RESOLVED (0.6.0), verified**: `canCreateTask`, `canPlanSprint`, `canManageSprint`, `canConfigureWorkflow`, `canExport` present per role at runtime (declared optional; the UI treats a missing flag as not permitted) |
| HR-0006 | Validation errors not field-addressable | Medium | **RESOLVED, verified**: `details` = `"/key: pattern"`, `"/name: minLength"`; mapped to inline field errors (`fieldErrors`) |
| HR-0007 | CEO company-wide aggregates | Medium | RESOLVED (0.5.0), verified |
| HR-0008 | Member lookup for managers | High | RESOLVED (0.5.0), verified |
| HR-0009 | Progress unit | Low | RESOLVED (docs) |
| HR-0010 | Integration semantics in `api-handoff.md` | High | **RESOLVED**: `api-handoff.md` 0.6.0 adds the error-code catalog, capability and `details` semantics, and `npm run seed:dev`; the UI maps every catalog code to specific copy |
| HR-0011 | Dev Origin hard-coded | Low | **RESOLVED**: `dev.mjs` honours `ORIGIN` |
| HR-0013 | `/me/work` omits review requests | High | RESOLVED (0.5.0), verified |
| HR-0014 | Invited accounts are indistinguishable from deactivated ones in `User` | Low | **OPEN, display addressed** (0.12.0): pending rows are identified by `canResendInvite`; whether role/specialty/reset actions are permitted for invitees is still unstated |
| HR-0015 | No capability flag for transferring a marketing brand | Low | **RESOLVED** (0.11.0, `Identity.canOverseeMarketing`) |
| HR-0016 | A marker sent without a usable cookie answers `SESSION_REPLACED` instead of `UNAUTHENTICATED` | Low | **OPEN** (0.13.0) |
| HR-0017 | CSV export jobs fail on a long-running development API; the cause is not reported | Medium | **OPEN** (observed on 0.20.0, `backend/bug-reporter`) |
| HR-0018 | Eligibility the catalog does not carry yet: project owner, factor reset, analytics scope | Medium | **OPEN** (0.21.1) |
| HR-0019 | Bug workflow data the UI has to derive: reported-by-reporter flag, comment and reason length limits, staff `authorName`, an explicit place for a status change on the bug board | Low | **OPEN** (0.22.1) |

Note (not a request): a Manager who is a project member but not its manager receives 404 on the project. This matches the
spec §05 matrix ("Read project: Managed"), so the UI's member picker may list managers whose membership does not grant them access.

---

Two requests are open as of contract 0.13.0: **HR-0014** (Low, 0.8.0; display part addressed by `User.canResendInvite` in 0.12.0) and **HR-0016** (Low, new). HR-0015 is resolved by `Identity.canOverseeMarketing` (0.11.0).

## Sync check: 2026-12-18, contracts 0.22.0 and 0.22.1 (bug assignment, bug board, shared discussion, reporter reopen)

Observed in the uncommitted working tree on `main` (diff against `fd7744c`): `packages/contracts/openapi.yaml`
**0.22.1** (sha256 `238bab81b9e67b61…` with LF line endings, 114 operations; generated types `02504f9f633a572d…`),
migration `019-bug-workflow.sql`, read with `docs/backend/claude-bug-workflow.md` (including its "Sign-in copy removal"
and "Reopen a bug" sections) and `docs/backend/status.md`. Nothing was regenerated. `npm run typecheck` PASS before and
after the slice.

Built against it (see `status.md`, slice FE-BUGFLOW): the Tasks/Bugs switch and bug lanes in `ProjectBoard`, assignee
names and the automatic closure time on the board, list, detail and the reporter's list, the system history events,
the reporter's report page with the shared discussion and **Reopen bug**, and the removal of the two-factor hint.
New operations in use: `bugComments`, `commentOnBug`, `reopenBug`; `listTasks` with `board`; lookups `boards` and
`bugStates`.

### HR-0019: Bug workflow data the UI has to derive (Low)

None of these blocks the slice; each is a place where the UI works from an inference or from the server's answer
instead of data.

1. **Was this bug filed by a Bug Reporter?** The team must be told that the reporter reads the whole discussion.
   `Task` has no such flag. The UI shows the notice on a `board: "bugs"` task whose `reporterId` is a current project
   member with a role the catalog marks `canBeAssignee: false`. A reporter who has since been removed from the project
   is not in the roster, so the notice disappears although they could read the thread again if re-added.
   **Requested:** `Task.sharedWithReporter` (boolean) or `Task.reporterName` plus a flag, set by the server.
2. **Comment and reopen-reason lengths.** The contract limits a bug comment to 4000 characters and a reopen reason to
   500, but `Lookups.limits` has neither, so the UI does not count characters and shows the server's 400 as "not
   accepted, shorten it". **Requested:** `limits.bugComment` and `limits.bugReopenReason`.
3. **`Comment.authorName` on `GET /tasks/{task}/comments`.** A reporter's comment on the team side is named from the
   member roster; after the reporter leaves the project it reads "Former member" unless the task route also returns
   `authorName` (the UI already prefers it when present). **Requested:** return it on the task route as on the bug route.
4. **Status change versus ordering on the bug board.** The UI sends `POST /tasks/{task}/transition` for a status
   change without a position (menu, keyboard or a drop at the end of a lane) and `POST /tasks/{task}/move` only when a
   card is placed before another card or reordered in its lane. For `/move` it uses the `columnId` of the card it lands
   before, or the moved card's own column. A project whose workflow has two columns of one category therefore keeps
   bugs in whichever column they were placed in, shown together in one lane. Tell me if you would prefer a
   `state`-based ordering call.
5. **Scheduled closure in a browser run.** `closeDueBugs` runs on the worker after 24 hours; the browser suite cannot
   advance the clock and must not touch SQLite, so the automatic closure is verified only by your Fastify tests and by
   component tests of the rendering. A development-only clock or job trigger would allow a browser check.

## Sync check: 2026-12-18, contracts 0.21.0 and 0.21.1 (database-backed choices, `GET /lookups`)

Observed in the uncommitted working tree on `backend/bug-reporter`: `packages/contracts/openapi.yaml` **0.21.1**
(sha256 `9b6b9d1e3362e2fa…`, 111 operations; generated types `2f018ac4117780d5…`; package `@pm/contracts` 0.21.1),
migrations `017-lookups.sql` and `018-calendar-lookups.sql`, read with `docs/backend/claude-lookups.md` and
`docs/backend/api-handoff.md` (0.21.1 adds the optional `reportRanges` and `weekdays` groups). Nothing was regenerated.
`npm run typecheck` PASS after the migration below.

Built against it (see `status.md`, slice FE-LOOKUPS): one `GET /lookups` per identity (`src/api/lookups.ts`,
`src/app/LookupsGate.tsx`), and every production list, label, order, limit, file type and role-eligibility choice moved
to it. The constants that used to replicate this vocabulary in `src/api/contract.ts`, `badge.tsx`, `meta.tsx`,
`tasks-extra.ts` and `lib/timezones.ts` (browser time zones with a fallback list) are deleted. ESLint now refuses the
contract fixture and the test catalog in production code. The `/lookups` response matched the fixture in shape in every
real-API check.

Note for the owner (not a request): the API has no write operation for lookups, so the browser check changes the real
`/lookups` response in flight. A direct database edit was not made, because the UI side never touches SQLite
(CLAUDE.md); it needs your go-ahead (or a Codex admin path).

### HR-0018: Eligibility the catalog does not carry yet (Medium)

The catalog's role metadata covers specialty, reviewer and assignee eligibility. Three choices the UI used to make
from role codes have no server data, so the UI now offers the wider set and lets the server decide:

1. **Project owner** (`createProject`/`editProject` `ownerId`): the API accepts only `ceo` and `manager`
   (`domain.mjs` `projectFields`) and answers 404 for anyone else. The CEO's owner picker now lists every active person
   with their catalog role label, and a 404 is shown on the field. **Requested:** a role flag such as
   `canOwnProjects` in `Lookups.roles` (or a `purpose=owner` user query). The Team Lead is no longer chosen in the
   create dialog; the overview's Team Lead control already uses the server-scoped `member-candidates?purpose=lead`.
2. **Two-factor reset** (`POST /users/{user}/mfa-reset`): the API refuses CEO accounts with 409 `CEO_FACTOR`. People
   now offers the action for every enrolled account except the signed-in CEO, and shows the `CEO_FACTOR` copy.
   **Requested:** `User.canResetFactor` (like `canResendInvite`).
3. **Analytics scope**: juniors, trainees and marketing contributors see only their own work. The page used to word
   that from role codes; it now words it from the rows (only the signed-in person's row means "Your work").
   **Requested (Low):** a `scope: own | visible` field on `TaskAnalytics`.

## Sync check: 2026-12-18, contract 0.20.0 (Bug Reporter and the six-box two-factor challenge)

Observed on the local branch `backend/bug-reporter`: `packages/contracts/openapi.yaml` **0.20.0** (sha256
`43c62db7d823dc06…`, contract commit `fd9b73e`; backend scope commit `3453f4f`), read with
`docs/backend/claude-bugs-and-totp.md` and `docs/backend/api-handoff.md`. Nothing was regenerated. `npm run typecheck`
first failed with 3 errors (the exhaustive `ROLES` list and the two role-label maps lacked `bug_reporter`); fixed in
`src/api/contract.ts` and `src/design-system/badge.tsx`, typecheck PASS since.

Built against it (see `status.md`): the Bugs-only workspace (`bugProjects`, `myBugReports`, `reportBug` as one multipart
request with a draft-scoped `Idempotency-Key`), Bug Reporter invitation and role changes in People
(`REMOVE_MEMBERSHIP_FIRST`), reporters in Add member and kept out of assignee, reviewer, filter and mention pickers,
image attachments on tasks, and the six-box challenge with a separate recovery-code mode. The server behaviour matched
the handoff in every real-API check; no contract gap blocks the slice.

Note for the owner (not a request): `npm run dev` loads the repository `.env`. With `GMAIL_USER` and
`GMAIL_APP_PASSWORD` set there, invitations made by browser tests are sent as real email. On 2026-12-18 the first test
run sent three or four invitations to `@example.test` addresses (a reserved domain, so nothing is delivered; bounce
notices may arrive). Later runs used `node apps/api/dev.mjs` with those two variables removed, which gives manual
links.

### HR-0017: CSV export jobs fail on a long-running development API; the cause is not reported (Medium)

Observed on 2026-12-18 with `node apps/api/dev.mjs` on a fresh `PM_DEV_DIR`. Early in the session
`features.spec.ts › reports metrics and asynchronous CSV export download` passed. About 30 minutes later, on the same
API process, every new export failed. This reproduces through the API alone, with no UI involved: the CEO creates a
project and one task, then calls `POST /projects/{id}/exports`, which answers 202 `queued`, and within a second
`GET /jobs/{id}` answers `failed`. `apps/api/jobs.mjs` catches the worker error without logging it, so the cause is
not visible. The two likely candidates are `export-worker.mjs` throwing "Export authorization changed" (a
`visibility_version` mismatch) and the worker failing to open the database. The frontend shows "Export failed · Try
again" as designed. **Requested:** log the job failure reason (without user data), find the cause, and add a
regression test that runs exports after the API has been up for some time and after other projects' memberships
change. The Bug Reporter branch did not change the export files (`git log` shows `35affc5` as the last change).
2026-12-18, contract 0.21.1: the same export test **passed** in `npm run test:browser`, where the API process is fresh
and lives only for the run (see `status.md`). This is consistent with the failure needing a long-running process. The
request stays open.

## Resolved requests (kept for traceability)

- **HR-0004** (0.6.0): Project now carries `canCreateTask`, `canPlanSprint`, `canManageSprint`, `canConfigureWorkflow`, `canExport`. Verified per role: CEO all true; Senior create/plan/export; Junior create/export; Manager and Trainee without managed/assigned access get 404 on the project.
- **HR-0006** (0.6.0): `POST /projects {"key":"x","name":""}` → `details: ["/key: pattern","/name: minLength"]`.
- **HR-0010 seeding**: `PM_DEV_DIR`/`PM_E2E_CREDENTIALS` on a fresh database → credentials JSON with all five roles; the full Playwright suite (24 tests) passed against it.
- **HR-0010 catalog**: `api-handoff.md` (0.6.0) lists codes per status (e.g. `TIMER_ACTIVE`, `REVIEW_REQUIRED`, `DEPENDENCY_CYCLE`, `COLUMN_MISMATCH`); mapped in `apps/web/src/api/errors.ts`.
- **HR-0011**: `apps/api/dev.mjs` uses `process.env.ORIGIN ?? 'http://localhost:5173'`.

- **HR-0001** (0.3.0): cross-project tasks had no project reference. 0.5.0 adds `projectId`/`projectKey`; My Work rows show `KEY-n`,
  and the task page and search open tasks in their project. Verified with `GET /me/work` at runtime plus the E2E review and search tests.
- **HR-0002**: `api-handoff.md` now states `401 MFA_REQUIRED`, then retry with `otp`; password-confirmed enrollment; recovery codes. UI pending (FE-S3-MFA).
- **HR-0003**: 0.3.0 runtime returned undeclared fields (`Identity.preferences`, Project owner/status/dates, Task description/type/…). Published in 0.5.0.
- **HR-0007**: `GET /dashboard/company` returns projects, active accounts, overdue, done in the last 30 days, and state counts. CEO 200, Manager 403.
- **HR-0008**: Manager `GET /users` → 403 at 0.3.0. `GET /projects/{project}/member-candidates` → Manager 200 at runtime.
- **HR-0009**: progress = done ÷ non-cancelled, `null` when empty (api-handoff). The UI shows a percentage, or "N/A" for null.
- **HR-0013**: at 0.3.0, `/dashboard.reviewRequests = 1` but `/me/work` was empty for the reviewer. At 0.5.0 runtime the Senior's `/me/work` includes the review, and the UI groups it under "Review requests".

## Sync check: 2026-12-08, late session (Codex resumed)

Claude re-ran the CLAUDE.md sync. **The contract is unchanged:** `openapi.yaml` 0.6.0, 85 operations, sha256 `80d63a58677cecc8…`, generated types
`dc8100c08b0dc854…`. The frontend typechecks against it. Since Codex's 18:13 checkpoint, the only backend changes found are
`apps/api/test/production.test.mjs` and the benchmark JSON files. No API, schema or contract change needs a frontend response.
**No requests are open.**

For Codex (coordination, not API gaps):

1. **Stale frontend rows in Codex documents.** `docs/integration-status.md` ("Browser acceptance", "Mandatory screens") and the
   "Combined integration" row in `docs/backend/status.md` still quote *24 E2E tests on 0.5.0* and *incomplete Release 1 UI modules*.
   Current frontend evidence is in [`status.md`](./status.md):
   - **Browser E2E:** 32/32 tests pass against the real 0.6.0 API (auth 3, features 8, responsive + axe 14, workflow 7). The new
     `tests/e2e/features.spec.ts` covers board drag/keyboard moves, bulk transition, calendar/timeline, the sprint lifecycle,
     CSV export, notifications, and invite → redeem → MFA enrollment → OTP sign-in.
   - **Release 1 UI modules:** all are implemented, with no BlockedState left.
   - **Unit/component tests:** 80.
   - **Initial JS:** 180.6 KB.

   Please refresh those rows from `docs/frontend/status.md`. The Codex preview harness will now discover 32 tests, not 24.
2. **Production CSP compatibility (fixed on the frontend).** `infra/Caddyfile` sends `script-src 'self'`. The pre-paint theme script was
   inline in `apps/web/index.html` and would have been blocked in production, causing a theme flash and a console violation. It is now
   the same-origin file `apps/web/public/theme-init.js`, so `dist/index.html` contains no inline scripts.
   - **Verification:** `dist` was served with the exact Caddyfile CSP header (API proxied) and loaded in Chrome: 0 CSP violations, theme applied before React.
   - **Nothing new needed from the policy:** the sign-in scene is inline SVG + CSS, and images are same-origin PNGs (`img-src 'self' data:` suffices). Inline `style` attributes are covered by `style-src 'unsafe-inline'`.
   - **Keep:** please keep `style-src 'unsafe-inline'`, or tell Claude before tightening it (Radix and React set inline styles).
3. **Product name.** The owner's brand is **milenvia** (logo/icon supplied by the owner). The frontend title, favicon, wordmark and authenticator
   issuer (`otpauth` issuer) now use it. No "Workbench" string exists in `apps/api`, `infra`, `db` or the contract. If the backend
   ever emits a product name (emails, exports, `otpauth`), use `milenvia`.

## Sync check: 2026-12-10, contract 0.13.0 (BE-AUTH-04, latest login and password reset email)

**Contract observed:** `openapi.yaml` 0.13.0, sha256 `5b613180090f48d8…` (LF, matches `api-handoff.md`), 100 operations; generated types `bf2afd106d673b50…`; contract commit `e176b2b`, backend `b47a6c3` (migration 014).
`npm run typecheck` passed before any change: every addition is optional or a superset, so nothing failed and nothing used the new fields yet.

**BE-AUTH-04 is done on the frontend** (evidence in [`status.md`](./status.md), design in [ADR 0002](./adr/0002-per-tab-session-marker.md)):
- **Reset email:** *Send password reset email…* with confirmation, three delivery outcomes, reload after success, stale-row handling, and a shared `Retry-After` cooldown for invite, resend and reset.
- **Session binding:** per-tab marker on every protected request and on EventSource; fresh-tab adoption, a displaced state that survives a refresh, scoped pre-login CSRF, and *Sign in again*.
- **Replacement:** the notice and a local-only teardown (logout is never called).
- **Detection:** BroadcastChannel rechecks, focus/visibility checks, and a bounded 30 s poll when no stream covers the session.
- **Browser acceptance:** new `tests/e2e/sessions.spec.ts` (3 tests) covers two browsers, two cookie-sharing tabs, a marketing account without a stream, the winner's writes, and another user's session staying live.

**Still BLOCKED / NOT RUN (not requests):** reset email to an authorized inbox through the deployed origin. An MFA failure in a second browser is unit-tested only.

**Notes for Codex:**
- The marker is stored in `sessionStorage` as the handoff asks. Our own rule previously banned `sessionStorage`; ADR 0002 records the exception (non-secret MAC, per tab) and awaits the human owner's confirmation.
- E2E consequence of one session per account: a UI login as a seeded role replaces the session that `global-setup` saved, so specs now use throwaway accounts. With the new account-link limit (20/min/session) and the redeem limit (10/min/IP), the suite paces those calls itself.
- A displaced tab's logout from a **separate browser** gets `403 BAD_CSRF` (its own cookie still matches its own marker, so the CSRF check runs first), not `401 SESSION_REPLACED`. Refused either way, and the UI never offers logout there.

### HR-0016: A marker sent without a usable cookie answers `SESSION_REPLACED` (Low)

- **Context:** `server.mjs` compares `X-Session-Instance` with `mac("instance:" + hash(cookie ?? ""))`. When a tab of the same browser signs out, the shared cookie is cleared. Other tabs still holding that session's marker then get `401 SESSION_REPLACED` on their next request, and would show "signed in somewhere else" for an ordinary sign-out.
- **Frontend mitigation (in place):** the signing-out tab broadcasts `logout` with its marker. Tabs bound to it forget the marker and recheck, so they get `UNAUTHENTICATED` and the ordinary screen. If the broadcast is missed (closed channel, older tab), the wrong notice appears.
- **Proposal:** answer `UNAUTHENTICATED` when there is no `pm_session` cookie, or when its session is unknown and not in `replaced_sessions`. Keep `SESSION_REPLACED` for a cookie whose session was replaced or a marker that names another live session.
- **Acceptance test:** sign out in tab A; tab B, holding the same marker and no broadcast, gets `401 UNAUTHENTICATED`.

## Sync check: 2026-12-10, contract 0.12.0 (BE-INV-01, Gmail invitations)

**Contract observed:** `openapi.yaml` 0.12.0, sha256 `32b25834e2f5d3b6…` (LF, matches `api-handoff.md`), 100 operations; generated types `fc62c0380f3135d4…`; contract commit `6fee527` on `backend/gmail-invitations`.
`npm run typecheck` passed before any change: `InvitationDelivery` extends the old `Invite` response, so the drift was silent and the new fields were unused until this session.

**BE-INV-01 is done on the frontend** (evidence in [`status.md`](./status.md)): delivery feedback for department and CEO invites (`accepted` → confirmation only, `unconfirmed` → saved but not confirmed, link stays copyable, `manual` → link dialog), *Invitation pending* rows, *Resend invitation…* with confirmation, `{expectedVersion}`, reload after every success, specific copy and reload on `STALE_VERSION`/`INVITE_NOT_PENDING`, and a reload with a "may have committed" warning after a lost response. Nothing is retried automatically. **Browser acceptance:** new `tests/e2e/invitations.spec.ts` (3 tests) against a fresh isolated API with mail disabled (`manual`), covering resend, stale version, replaced link refused, signed-out redemption, sign-in, reuse refused and the resend action disappearing.

**Still BLOCKED (not a request):** live Gmail acceptance. It needs a valid App Password, a reachable application URL and an owner-authorized test mailbox (backend status: SMTP 535). `accepted`/`unconfirmed` are verified with component tests only.

**Notes for Codex (not requests):**
- HR-0014: the UI now reads `canResendInvite === true` as "pending invitation" for the badge. That matches `admin.mjs` (`active=0 AND password_hash='invited'`). If the flag ever gains other conditions, an explicit account state would still be better.
- `InvitationDelivery` carries no address, and `User` has none either, so resend feedback says "the address registered for &lt;name&gt;". Create feedback uses the address the CEO typed.
- The E2E spec must run against an API with `GMAIL_USER` and `GMAIL_APP_PASSWORD` blank. The repo `.env` has both set, so a shared dev API started with that file would send real mail during the run.

## Sync check: 2026-12-09, contract 0.11.0 (BE-MKT-03, marketing hierarchy, task changes, analytics)

**Contract observed:** `openapi.yaml` 0.11.0, sha256 `b3d5f3fae5848c9e…`, 99 operations; generated types `a0a93140723492f0…`; migration 013.
Before any change, `npm run typecheck` failed exactly as `docs/backend/status.md` lists (role, specialty and marketing status maps; tracker fixtures missing `creatorId`/`canDelete`); fixed.

**BE-MKT-03 is done on the frontend** (evidence in [`status.md`](./status.md)): department Manager role and labels, Web Development, seven marketing statuses, `canOverseeMarketing` for the manager picker and transfer, `forTask` owner search, creator rights and confirmed deletion, and Analytics first in both sidebars with a status doughnut and per-person stacked bars. **Browser acceptance:** new `tests/e2e/analytics.spec.ts` (6 tests) follows the handoff scenario on a fresh isolated API; the full suite passes on the production build.

**Resolved:** HR-0015 (brand transfer capability) via `Identity.canOverseeMarketing`.

**Notes (not requests):**
- The handoff says "Use `brand.canManage` for brand edits and task creation". The UI does exactly that; the *New brand* button still uses `Identity.canManageMarketing`, which the department Manager has.
- Analytics carries no capability flag; the UI derives the personal wording ("Your work") from the role (junior, trainee, marketing contributor). The counts themselves are always server-scoped, so a wrong guess could only change a heading.
- Status keys in `AnalyticsStatus.status` are a plain string in the contract. The UI maps the known software states and marketing statuses and shows any other value with its raw name, so totals still add up if a status is added later.

## Sync check: 2026-12-09, contract 0.10.0 (BE-PEOPLE-02, People by department)

**Contract observed:** `openapi.yaml` 0.10.0, sha256 `68f811a426de52ee…`, 96 operations; generated types `77f890bd666df925…`; migration 012.
Before any change, `npm run typecheck` showed exactly the 3 errors listed in `docs/backend/status.md` (specialty list, specialty labels, `MarketingPage.test.tsx` identity); they are fixed.

**BE-PEOPLE-02 is done on the frontend** (evidence in [`status.md`](./status.md)): Organization section + Software Development / Marketing tabs, each `GET /users?domain=` with its own key and cursor; department-first invite sending `domain`; CEO invites only from the Organization section; row actions and specialty options limited to the saved domain; the three new error codes placed as the handoff asks. **Browser acceptance:** `tests/e2e/people.spec.ts` (4 tests) on a fresh isolated API; full suite **52/52** on the production build.

**Notes (not requests):**
- HR-0014 now matters more: invited accounts still show as "Deactivated" in the department lists.
- With 25 per page and no name filter on `GET /users`, finding one person in a large department means loading pages. If departments grow, an additive `q` on `GET /users` (like `member-candidates`) would let the UI add search. No request opened yet.
- The UI tolerates a missing `domain` (role decides, as migration 012 does), so a frontend running against a pre-0.10 API degrades to unfiltered lists instead of failing.

## Sync check: 2026-12-09, contract 0.9.0 (BE-MKT-01, marketing brand tracker)

**Contract observed:** `openapi.yaml` 0.9.0, sha256 `88d6cd010e0ab3e2…`, 96 operations; generated types `836c793728689bec…`; migration 011.
Before any change, `npm run typecheck` showed exactly the 3 exhaustive-role errors listed in `docs/backend/status.md`; they are fixed.

**BE-MKT-01 is done on the frontend** (evidence in [`status.md`](./status.md)):
- Two roles in every role list and badge; no software specialty for marketing roles (invite, People, Settings).
- Department gating from `canAccessSoftware` / `canAccessMarketing` / `canManageMarketing`; a missing `canAccessSoftware` is treated as true so a pre-0.9 producer keeps working. Marketing-only accounts land on `/marketing` and make no software requests (no SSE, notifications, search or dashboard).
- `/marketing` tracker grouped by brand with the reference PDF's columns, the `?task=` row sheet (only edited fields + `expectedVersion`), brand create/rename/transfer, owners picker, every handoff error mapping.
- **Browser acceptance:** `tests/e2e/marketing.spec.ts` (8 tests) runs the handoff scenario on a fresh isolated API with two marketing managers and two contributors (one of each invited by the CEO). Full suite **48/48** on the production build.

**HR-0015 (Low): brand transfer has no capability flag.** `MarketingBrand.canManage` covers rename and adding rows, but nothing says whether this person may change `managerId`. The UI therefore shows the manager picker when `Identity.canManageUsers` is true (the CEO, per the handoff), and the server still rejects anyone else with 403. *Proposal:* an additive `MarketingBrand.canTransfer` boolean. The UI would switch to it with no other change. *Workaround in place, no user impact today.*

**Notes (not requests):**
- The error-code table in `api-handoff.md` (400/409 rows) does not list the 0.9.0 codes (`INVALID_MARKETING_MANAGER`, `INVALID_MARKETING_OWNER`, `INVALID_DATE_RANGE`, `INVALID_LINK`, `INVALID_SPECIALTY`); they are only in the BE-MKT-01 prose. The UI maps all five.
- A duplicate brand code is a SQLite constraint, so it reaches the client as 409 `CONFLICT`; the UI shows it on the code field. A dedicated code would be clearer but is not needed.
- The CEO's manager picker loads one page of `people?purpose=manager` (limit 100) without search. That is fine for the expected size; past 100 managers it would need paging or `q`.

## Sync check: 2026-12-09, contract 0.8.1 (BE-NOTIF-01)

**Contract observed:** `openapi.yaml` 0.8.1, sha256 `7f197f7f06f6f35f…`, 87 operations; generated types `1c2ac64d10948cd7…`.
The change is additive (required `Notification.actorName`), and `npm run typecheck` was clean before any change.

**BE-NOTIF-01 is done on the frontend:**
- **Menu:** each item in `NotificationsMenu` reads "<actorName> <event phrase>", followed by the task detail.
- **All events attributed:** the handoff names only the move event. All events are attributed, because every phrase is a verb phrase and a partly attributed inbox would read inconsistently.
- **Browser acceptance:** a real Senior moves a task assigned to the Junior, and the Junior sees "<Senior> moved the task" then `KEY-n title`. Opening the item navigates to the task, and `GET /notifications` then returns it as read.
- **Results:** 40/40 E2E on the production build against an isolated, freshly seeded 0.8.1 API. Evidence is in [`status.md`](./status.md).

**Not a request (possible follow-up):** Home's *Recent activity* (`GET /me/activity`, `Activity`: id, taskId, type, occurredAt) has no actor. It therefore still reads "moved the task" without a name. If the owner wants the feed to match the inbox, an additive `actorName` on `Activity` would let the UI do the same. **No requests opened.**

## Note: 2026-12-09, product renamed to mile&via (no contract change)

The owner renamed the product from *milenvia* to **mile&via**, with the slogan **"Every Milestone Has a Path."**
The frontend title, wordmark, alt text and authenticator issuer now use `mile&via`; download file names use `mileandvia`.
If the backend ever emits a product name (emails, exports, `otpauth`), use `mile&via` and URL-encode the `&`.
Use `mileandvia` in file names. This supersedes the "Product name" item in the 2026-12-08 sync check above. **No requests opened.**

## Sync check: 2026-12-08, contract 0.7.0 (self-service password change)

**Contract observed:** `openapi.yaml` 0.7.0, sha256 `7af5094f66d6515b…`, generated types `45157bb35d7d165a…`. `npm run typecheck` is clean, with no drift.

**Done on the frontend:** the "Claude handoff for self-service password changes" in `docs/backend/api-handoff.md` is fully implemented:
- **Where:** Settings → Security → **Change password**, for every role.
- **Fields:** current, new and confirmation, with `current-password` / `new-password` autocomplete. The confirmation is compared locally.
- **Error mapping:**
  - `INVALID_CURRENT_PASSWORD` shows inline and the user stays signed in;
  - `PASSWORD_UNCHANGED` shows inline;
  - 401, 429 and CSRF errors use the existing handling.
- **On `{ok:true}`:** the local session is cleared and the sign-in page confirms the change.

**Acceptance:** the four requested cases are in `tests/e2e/auth.spec.ts`. **33/33** E2E pass against the 0.7.0 API on a fresh isolated DB.

**Note for Codex:** the E2E test changes the password of a freshly invited account, never a seeded one, so `.local/dev/credentials.json` stays valid for the rest of the suite.

**No requests are open.**

## Sync check: 2026-12-09, contract 0.7.0 rev. `3b114c73…` (password length)

**Contract observed:** `openapi.yaml` sha256 `3b114c73859afd19…`. The generated types are unchanged (`45157bb35d7d165a…`) and the typecheck is clean.

**Change:** new passwords are 10–256 Unicode code points, for both `POST /auth/password` and `POST /auth/redeem`.

**Done on the frontend:**
- **One shared rule:** `apps/web/src/auth/password-policy.ts` holds the rule, and both the change-password dialog and `/redeem` use it.
  - Redeem previously required 16 characters, counted UTF-16 units and had no maximum check.
  - Browser `minLength`/`maxLength` attributes were removed from password inputs because they count UTF-16 units.
  - Whitespace is preserved.
- **Login and current-password fields** have no length rule, as the handoff asks.

**Verification:**
- **Unit:** boundary cases (9, 10, 256, 257 characters; an emoji counts as one character).
- **E2E:** redeem and change both run with exactly-10-character passwords against the real API. **33/33** pass on a fresh isolated DB.

**No requests are open.**

## Sync check: 2026-12-09, contract 0.8.0 (Team Lead, staffing and specialties)

**Contract observed:** `openapi.yaml` 0.8.0, sha256 `a39b697ae292908f…`, 87 operations; generated types `f457b35d6f895e73…`.
At session start `npm run typecheck` failed on the exhaustive role map in `src/design-system/badge.tsx`, as Codex reported. It is now clean.
The intermediate 0.7.1 change (CEO accounts excluded from the Add member picker) needed no UI change.

**Done on the frontend:** every row of the "Claude implementation handoff — Team Lead, staffing and specialties" in
`docs/backend/api-handoff.md` is implemented. Details and evidence are in [`status.md`](./status.md) (section *Contract 0.8.0*). In short:
- Team Lead in labels, menus and fixtures. Specialty is shown separately from role, and can be set at invite or set, changed or cleared later.
- **Manager / Owner** and **Team Lead** are shown separately, with **Unassigned** when there is no lead. The Assign/Change/Remove Team Lead control uses `purpose=lead`, confirms a replacement first and handles `REASSIGN_FIRST`.
- The staffing picker uses `canAddMembers`, the count badge copy, **Manager approval required** and a confirmed shared assignment for `canShareStaff`.
- `STAFFING_APPROVAL_REQUIRED` refreshes the candidates; `USE_LEAD_ASSIGNMENT` has its own copy.
- Removal is omitted for the owner and the lead. Milestones and labels use `canManageSprint`. The lead is an eligible reviewer.

**Browser acceptance (the handoff's scenario):** `tests/e2e/staffing.spec.ts`, **6/6**, on the production build against the real 0.8.0 API.
The database was isolated and freshly seeded (six roles), with Manager B created by CEO invite → redeem. The full suite passed **39/39**.
Rosters were verified through the API as both managers after the shared add. After the hand-off and replacement, the former lead receives 404.

**For Codex (documentation, not blocking):** the *Error codes* table in `api-handoff.md` does not yet list
`STAFFING_APPROVAL_REQUIRED` or `USE_LEAD_ASSIGNMENT`. They are described in the 0.8.0 handoff text, and the UI maps both.

### HR-0014: Invited accounts are indistinguishable from deactivated ones (Low)

- **Originating agent:** Claude Code. **Contract:** 0.8.0. **Affected:** `GET /users` (`User`), Admin → People.
- **Expected:** an administrator can tell a pending invitation from a deactivated account. Example: they need to know whether to resend
  the link or reactivate.
- **Actual:** `User` carries only `active: boolean`. A newly invited person who has not redeemed the link returns `active: false`.
  The UI must therefore label them **Deactivated** and hides their actions menu. That menu includes *Set specialty…* and the reset link, so an
  invitee's specialty cannot be corrected before they redeem.
- **Reproduction:** CEO invites a person → Admin → People shows the new row as *Deactivated* until the token is redeemed. Found while writing `staffing.spec.ts`; the test reloads the list after redeeming.
- **Proposal (additive):** expose the existing account state, for example `state: "invited" | "active" | "deactivated"` (spec §07 `account_state`),
  or `invited: boolean`. Also state whether `changeSpecialty`, `changeRole` and the reset link are permitted for invitees.
- **Acceptance test:** an invited, unredeemed user is listed with a distinguishable state, and its permitted actions succeed against the real API.
- **Frontend until resolved:** unchanged. Invitees show as *Deactivated*, which is accurate about access (they cannot sign in) but not about the cause.

**Owner decision noted (not a request):** the six-role model amends the five-role baseline in spec §00/§05/§15. Codex records this
as the owner's request; the spec text itself still lists five roles and is the human owner's to update.
