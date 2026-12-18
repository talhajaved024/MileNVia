# Frontend status and evidence

Owner: Claude Code · Updated 2026-12-18 · Contract `@pm/contracts` **0.22.1** (see `handoff-requests.md` for hashes) ·
production at `https://pm.brandmatrix.net` since 2026-12-11 (`docs/backend/hostinger.md`). Status values: **PASS / FAIL / BLOCKED / NOT RUN**, with **PARTIAL** for a module whose integrated part
passes while the rest is not built yet.

**2026-12-18, contract 0.22.1: bug board, assignment display, shared discussion, reporter reopen (slice FE-BUGFLOW).**
Built from `docs/backend/claude-bug-workflow.md` on `main`, uncommitted and undeployed, on top of Codex's uncommitted
0.22.1 API (migration 019). Frontend files only (`apps/web`, `tests/e2e`, `docs/frontend`).

- **Project board:** a Tasks/Bugs switch from the `boards` catalog, kept in `?board=`. Tasks keeps the project
  workflow and now asks for `board=tasks`. Bugs has one lane per `bugStates` entry (Backlog, To Do, In Progress,
  Resolved, Closed), each paged on `board=bugs&state=`. Only `Task.allowedStates` are offered by the menu, the
  keyboard and the pointer; Cancelled is never offered. Returning to In Progress from Resolved or Closed asks for a
  reason. A status change is a `/transition`; ordering is a `/move`.
- **Assignment and closure:** the server's `assigneeName` is shown on the board card, task list, task detail and the
  reporter's pages; the automatic closure time is shown in the profile time zone wherever `autoCloseAt` is set.
  History shows `autoCloseBug` and `assignBugReporter` as "System".
- **Shared discussion:** the reporter's new report page (`/bugs/:projectId/reports/:reportId`) has the paged thread
  with names and nested replies, a composer, Reply and Refresh. On the team side the Discussion tab of a reported bug
  says the reporter can read the whole thread, including earlier comments.
- **Reopen bug (0.22.1):** shown to the reporter only with `canReopen`; one request with the reason; conflicts keep
  the reason and reload the report.
- **Sign-in:** the hint under the six two-factor boxes is removed, as requested in the handoff.

| Gate | Command | Result | Status |
|---|---|---|---|
| Strict typecheck (app, configs, E2E) | `npm run typecheck` | 0 errors | PASS |
| Lint, zero warnings | `npm run lint` | 0 problems | PASS |
| Unit / component | `npm test` | 25 files, **242 tests passed** (new `board.test.tsx` 6; `bugs.test.tsx` +6; `LoginPage.test.tsx` asserts the hint is absent) | PASS |
| Production build + initial JS | `npm run build`, `npm run bundle:report` | **192.1 KB** / 250 KB | PASS |
| Native picker audit | `node scripts/audit-web-controls.mjs --check` (repo root) | 0 blocking sites, exit 0 | PASS |
| Browser E2E, canonical (fresh database, production preview, real 0.22.1 API, Gmail variables unset, 1 retry) | `npm run test:browser` (repo root) | Final build, run twice. Run A: **106 passed, 1 failed** (9.3 min): `features.spec.ts` "an invited CEO signs in…" got no recovery codes after Verify in the Settings two-factor set-up, on the first attempt and on the retry. Run B, same build: **107 passed, 0 failed, 0 flaky** (8.6 min), including `bugs` 12/12. See the note below | PASS on run B; one intermittent failure outside this slice on run A |
| Scheduled closure after 24 hours, in a browser | — | The browser suite cannot advance the server clock and the UI side must not touch SQLite. Covered by Codex's Fastify tests and by component tests of the rendering (`autoCloseAt`, `autoCloseBug`); `handoff-requests.md` HR-0019 item 5 | NOT RUN |
| Manual screen reader, 200 % zoom, touch drag on a real device for the bug board | — | — | NOT RUN |

What the browser run verifies against the real API (`tests/e2e/bugs.spec.ts`, 12 tests, reporters are throwaway
accounts):
- `GET /lookups` returns `boards` Tasks, Bugs and `bugStates` Backlog, To Do, In Progress, Resolved, Closed; the board
  shows exactly those.
- A new report is assigned to its reporter: the form says so, and the reporter's list, the board card, the task list
  and the task detail show the reporter's name.
- A bug moves To Do by the menu (`/transition`), to In Progress by the keyboard and another bug to To Do by the
  pointer. Resolving shows "Closes automatically"; reopening from the board asks for a reason first and clears it.
  No menu ever lists Cancelled. The Tasks view shows only the ordinary task.
- The team's comment reaches the reporter with the author's name; 25 further comments put the thread on two pages
  (25, `hasMore`); a reply nests under its parent with `parentId`; a repeated `Idempotency-Key` returns the same
  comment and a changed body answers 409.
- Another reporter gets 404 on the thread and on reopen, also in a project both belong to; a reporter gets 403/404
  on the task routes.
- The reporter's page has no assignment, status, close or mention control, only comment, reply, refresh and the
  server-authorized Reopen.
- Reopen from Resolved: reason required, body is exactly `expectedVersion` and `reason`, the status returns to In
  Progress, the closure time disappears, the assignee is kept and the reason appears in the thread. After a planner
  reassigns the bug, Refresh shows the developer's name. The team then closes the bug by hand while the reporter's
  form is open: the reporter gets the conflict message with the reason kept, sees Closed, and reopens again.
- A reporter who still holds an open report cannot be removed (409 `MEMBER_IN_USE`); after reassignment removal works.

Intermittent two-factor failure (not explained): on run A the existing test "an invited CEO signs in and regains
access after reactivation in People" failed twice at the one-time code step of the Settings set-up dialog. The same
test passed on run B, on an earlier full run of this slice, and 3 of 3 times alone. Running `features.spec.ts` on its
own gave 5 passes and 1 failure, that one in the neighbouring test "invite → redeem → sign in → enroll MFA…" at the
URL check after a one-time code. Both steps verify a time-based code; neither the set-up dialog nor the server check
changed in this slice (the only sign-in change is the removed hint). The cause was not found and the failure context
of run A was not kept, so treat the two-factor tests as intermittent until someone captures one.

Found while verifying:
1. The API refuses to change the assignee of a Resolved bug (409 `TASK_IN_REVIEW`). The task detail shows the
   existing conflict message; the bug has to be reopened or closed first. Recorded here in case Codex wants a bug in
   Resolved to stay reassignable.
2. A team member's reason for sending a bug back to In Progress goes to the history only. Only the reporter's reopen
   reason is posted to the discussion.
3. My Work still groups an assigned bug under the task heading for its state ("In Review"), while its chip reads
   Resolved. The grouping vocabulary there is `myWorkStates`, which has no bug variant.

**2026-12-18, contract 0.21.1: themed pickers, database-driven vocabulary, Bug Reporter and two-factor challenge.**
Three slices on the local branch `backend/bug-reporter`, all uncommitted, verified together:

- **Bug Reporter and the six-box two-factor challenge (0.20.0)** cover People invites with no specialty, project
  membership, the Bugs-only workspace, the report form with screenshot or text evidence, and submission tracking. The
  challenge has six digit boxes over one input, submits on its own, and accepts recovery codes. Screens and states are
  in `ui-handoff.md`.
- **Database-driven vocabulary (0.21.x)** takes every list, label, order, limit, file type and eligibility rule from
  `GET /lookups` (`useCatalog()`, behind `LookupsGate`) or from scoped endpoints, with no fallback data. The inventory is
  `ui-handoff.md` §1a; the rule is in CLAUDE.md.
- **Themed controls (React Aria)** replace every dropdown, date and date-time input, searchable selector and checkbox
  with design-system components (`ui-handoff.md` §1b). `node scripts/audit-web-controls.mjs --check` **exits 0**: no
  native `<select>`, `<datalist>` or date/time input remains. The only native inputs left are the two file inputs,
  behind their buttons.

| Gate | Command | Result | Status |
|---|---|---|---|
| Strict typecheck (app, configs, E2E) | `npm run typecheck` | 0 errors | PASS |
| Lint, zero warnings | `npm run lint` | 0 problems | PASS |
| Unit / component | `npm test` | 24 files, **230 tests passed** (new `pickers.test.tsx` 12, `lookups.test.tsx` 7) | PASS |
| Production build + initial JS | `npm run build`, `npm run bundle:report` | **191.9 KB** / 250 KB; React Aria absent from the entry chunk, so sign-in loads no picker code | PASS |
| Native picker audit | `node scripts/audit-web-controls.mjs --check` (repo root) | 0 blocking sites, exit 0 | PASS |
| Browser E2E, canonical (fresh database, production preview, real 0.21.1 API, Gmail variables unset, 1 retry) | `npm run test:browser` (repo root) | **101 passed, 0 failed, 2 flaky**, 7.9 min. Includes `bugs` 8/8, `totp` 3/3, `lookups` 6/6, `update`, CSV export, responsive and axe | PASS (2 flaky, fixed below) |
| Browser E2E, new `controls.spec.ts` after the flaky fix (dev server + isolated 0.21.1 API) | `npx playwright test controls.spec.ts --retries=0 --repeat-each=2` | **20/20 passed** | PASS |
| Database-level lookup edit appearing without a rebuild | — | The API has no lookup write endpoint and the UI must not touch SQLite. A changed `/lookups` response is shown after a refresh in the browser (`lookups.spec.ts`). A real database edit needs the owner's approval and a Codex-run step | NOT RUN |
| Manual screen reader, 200 % zoom of the pickers, touch on a real device | — | — | NOT RUN |

`controls.spec.ts` checks the pickers against the real API:
- In the Create project dialog, the first Escape closes the listbox, calendar or search list and the next closes the
  dialog. Focus returns to the trigger.
- The task drawer saves one exact `YYYY-MM-DD` from a calendar pick. Opening the calendar, browsing months and typing
  save nothing, and Escape restores the saved date.
- An open listbox and calendar cause no page overflow at 320, 390, 768, 1024, 1440 and 1920 px.
- axe passes with an open listbox and an open calendar in light and dark.

The two flaky tests were these axe checks. On the first attempt axe measured while the theme's colour transitions were
still running. They now wait until no finite animation is running.

Bugs found and fixed while verifying the controls:
1. A calendar popover in the task drawer ran off the right edge. React Aria clamps popovers wrongly when their
   container is offset from the viewport. Modals now portal pickers into a full-viewport, click-through layer, and
   dialogs are centred without a transform.
2. While a list was open, the field's accessible name gained the required asterisk ("Timezone *"). The asterisk now
   sits outside the `<Label>`.
3. Focus stayed on the dialog container after a picker closed inside a modal. It now returns to the trigger.
4. Escape on an unsaved typed date inside the task drawer closed the drawer. The first Escape now only discards the
   draft.
5. Leaving a search list re-sent the same selection, which would save twice on fields that save on change. A choice
   equal to the current value is now ignored.
6. Days of the neighbouring months were struck through as if unavailable. They are now dimmed; strikethrough means
   outside the allowed range.

Behaviour changes:
- Closing a sprint defaults to "Return to the backlog" instead of silently preselecting the next sprint.
- A saved time zone that the catalog no longer lists is shown disabled, not offered again.
- Manual time entries are read in the profile time zone shown next to the field, which is also the zone the entry list
  uses. A time skipped by a clock change is refused.

Updated specs:
- `selectOption`, date `fill` and `.check()` calls now go through `tests/e2e/pickers.ts`.
- `bugs.spec.ts` follows the catalog-driven evidence wording: "not a real PNG image" and "Files can be at most
  4,999,999 bytes".

**Contract 0.19.0.** People highlights the signed-in CEO with the theme accent and a You badge. Active department accounts show Online or Offline with a filled or outlined dot and text. The department list refreshes every 30 seconds while visible. All 66 real-API browser tests passed, including presence and the People axe check; all 183 frontend unit/component tests passed.

**2026-12-11, contract 0.18.0.** CEO accounts have both self-service authenticator actions in Settings. People shows Activate for a deactivated user. A new real-browser scenario verifies inviting a second CEO, password setup, first sign-in, authenticator controls, deactivation, session revocation, reactivation and fresh sign-in. All 66 browser tests passed; 183 web unit/component tests passed.

**2026-12-11, contract 0.17.0.** Settings → Security distinguishes replacing an authenticator from turning two-factor off. The disable action requires the password and a current authenticator or recovery code and is unavailable to CEOs. Browser verification passed on the isolated production preview, including disable, reload and re-enrollment. The full run passed 65 browser tests and 183 frontend unit/component tests. Contract commit `01991f9`.

> **2026-12-11, "Nothing changed" on an unfinished replacement (no contract change):** closing **Replace
> authenticator** after the new QR code appears, without verifying, shows "Nothing changed — your current
> authenticator and recovery codes still work". The owner had closed the dialog at that step and expected two-factor
> to be gone. `Security.test.tsx` covers it (8 tests); web `test` 184/184, `typecheck`, `lint`, `build` PASS.
> Playwright NOT RUN for this copy-only change.
>
> **2026-12-11, "app was updated" banner (no contract change):** every production build gets an id, compiled in as
> `__APP_BUILD__` and written to `/version.json` (Caddy serves it `no-cache`; the client fetches it `no-store`). Signed-in
> tabs check it on start, every five minutes, when the tab becomes visible and when the network returns; a different
> id shows a polite status banner under the header: "mile&via was updated. Reload to get the latest version. You stay
> signed in". **Later** hides it until a newer build appears. Deployments never sign anyone out (owner decision
> 2026-12-11: sessions survive restarts; `revoke-sessions` stays for security incidents). Errors, offline, 404 and the
> dev server are ignored. `app-update.test.tsx` (4: same build, errors, new build on visibility, Later then a newer
> build via the timer; axe clean); `update.spec.ts` simulates a deployment in the browser and checks the session
> survives the reload. Web `test` 183/183, `typecheck`, `lint`, `bundle:report` 188.7 KB PASS. Playwright PASS
> 65/65 with no retries (`npm run test:browser`).
>
> **2026-12-11, two-factor QR code (no contract change):** setup and reset show a QR code of the standard
> `otpauth://totp/…` key URI first; the typed key, Copy key and *Open in authenticator app* stay below for devices
> that cannot scan. The code is drawn locally as SVG from the `uqr` 0.1.3 module grid (MIT, no dependencies, only in
> the lazy Settings chunk, +~10 KB gzip there; initial JS unchanged at 188.2 KB), so the secret never goes to an online
> QR service and no library HTML is injected. An independent decoder (`jsQR` 1.4.0, outside the repository) read the
> rendered grid back to the exact key URI. New dependency in `apps/web/package.json`, root lockfile updated (adds only
> `node_modules/uqr`), `npm audit` 0 vulnerabilities. `qr-code.test.tsx` (key URI format, drawn grid equals encoded
> grid, axe clean); `Security.test.tsx` checks the QR and the URI. Web `test` 179/179, `typecheck`, `lint`, `build`,
> `bundle:report` PASS. Playwright 64/64. NOT RUN: a scan with a real phone (owner, after deployment).
>
> **2026-12-11, contract 0.16.0 (forgot password and CEO two-factor reset, BE-AUTH-08):** `/login` has **Forgot
> password?**, which opens the public `/forgot-password` page with the typed email. It shows the same "Check your
> email" confirmation for any address (the server never reveals whether an account exists) and a wait message on 429.
> An expired link on `/redeem` now points to Forgot password. Admin → People offers **Reset two-factor…** for enrolled
> people outside the CEO role; the dialog asks for the CEO's password and shows a wrong one on the field.
> `ForgotPasswordPage.test.tsx` (3, axe clean), `People.test.tsx` (2 new, axe clean); `features.spec.ts` continues the
> MFA journey with the CEO reset in People, a password-only sign-in, and Forgot password from the sign-in page. Web
> `test` 177/177, `typecheck`, `lint`, `build`, `bundle:report` 188.2 KB PASS. Playwright PASS 64/64 with no retries (`npm run test:browser`, fresh API, with the QR
> code).
>
> **2026-12-11, contract 0.15.0 (two-factor reset, BE-AUTH-07):** Settings → Security shows **Reset two-factor** once
> enrolled. The dialog asks for the password and a current code or a recovery code (lost phone), then shows the new
> key; confirming it shows eight new recovery codes and signs out everywhere, as enrollment does. The old
> authenticator keeps working until the new key is confirmed. A rejected code stays in the dialog with "That code was
> not accepted". `Security.test.tsx` (3 new, axe clean); `features.spec.ts` extends the MFA journey with a reset by
> recovery code, an old recovery code refused at sign-in and a new one accepted. Web `test` 172/172, `typecheck`,
> `lint`, `build`, `bundle:report` 188.0 KB PASS. Playwright PASS 64/64 with no retries (`npm run test:browser`, fresh API),
> including the reset journey.
>
> **2026-12-11, contract 0.14.0 (marketing notifications, BE-MKT-04; MFA error, BE-AUTH-06):** the bell is shown to
> marketing accounts with their tracker inbox, which opens `/marketing?task=` (or the tracker when the task cannot be
> opened). The CEO gets one badge for both inboxes and Software and Marketing tabs that open on the current workspace;
> the inboxes never mix. The live stream runs for marketing accounts and `marketing.changed` refreshes marketing views
> and the inbox. A wrong verification code is shown on the code field. `NotificationsMenu.test.tsx` (8, axe clean),
> `session-flow.test.tsx`; web `test` 169/169, `typecheck`, `lint`, `build`, `bundle:report` 188.0 KB PASS. Playwright
> PASS 64/64 with no retries (`npm run test:browser`, fresh API). `marketing.spec.ts` now checks the marketing bell
> (no department tabs) and that an assignment notification opens the row. `people.spec.ts` waits out the 20
> account-links-per-minute limit instead of exceeding it.
>
> **2026-12-11, contract 0.13.1 (security hardening, BE-SEC-01):** People shows a reset or invite link only when the
> response carries a token (`unconfirmed` or `manual`). `TASK_IN_REVIEW` has its own error copy. `safeNext` rejects
> control characters and backslashes and checks the resolved origin (`format.test.ts`). Production source maps are
> `hidden` and stripped from the edge image. `typecheck`, `lint`, `test` 164/164, `build` and `bundle:report`
> (186.4 KB) PASS. Playwright E2E: see the 0.14.0 entry above (64/64).

> This is frontend evidence only. It does not establish product or deployment readiness. The spec §14 combined release
> gate requires both owners' evidence and human approval.

## Sync check (CLAUDE.md, session start)

| Item | Observed | Recorded in `handoff-requests.md` | Result |
|---|---|---|---|
| `packages/contracts/openapi.yaml` | **0.13.0**, sha256 `5b613180090f48d8…` (LF, matches `api-handoff.md`), 100 operations (generated types `bf2afd106d673b50…`); `Identity.sessionInstance`, optional `X-Session-Instance` header on 96 protected operations, `?sessionInstance=` on `GET /events`, `resetToken` now returns `InvitationDelivery` | 0.13.0, `5b613180…` | `npm run typecheck` passed before any change (all additions optional or supersets), so nothing used them yet. Implemented (below) |
| `docs/backend/status.md` | Updated 2026-12-10 for 0.13.0 (BE-AUTH-04, migration 014); reset delivery to an inbox and Claude's browser integration NOT RUN | — | Browser integration done (below); live inbox delivery still BLOCKED |
| `docs/backend/api-handoff.md` | 0.13.0: **BE-AUTH-04** latest login and password reset email (earlier: BE-INV-01) | Implemented | In sync |
| Open handoff requests | HR-0014 (Low), **HR-0016** (Low, new) | HR-0014, HR-0016 | See `handoff-requests.md` |

## Environment of the recorded run

| Item | Value |
|---|---|
| OS / browser | Windows 11 Home (10.0.26300); Playwright driving installed Google Chrome (`channel: 'chrome'`) |
| Node | 26.13.0 |
| API | `node apps/api/dev.mjs` from the current repo on a **fresh** database (`PM_DEV_DIR` and `PM_E2E_CREDENTIALS` in a scratch directory outside the repo), `PORT=3101`, `ORIGIN=http://localhost:5175` |
| Frontend | Production build served by `vite preview` on `http://localhost:5175`, proxy `/api` → `127.0.0.1:3101` (`PM_API_TARGET`) |
| Credentials | Seeded by Codex's `dev.mjs` into a JSON file **outside the repo**, passed via `PM_E2E_CREDENTIALS` |

## Quality gates (commands run from `apps/web`)

| Gate | Command | Result | Status |
|---|---|---|---|
| Strict typecheck (app, configs, E2E) | `npm run typecheck` | 0 errors | PASS |
| Lint, zero warnings | `npm run lint` | 0 problems | PASS |
| Unit / component (incl. axe, token contrast, charts, error catalog, staffing, marketing tracker incl. delete, People by department and invitation delivery/resend, analytics) | `npm test` | 16 files, **161 tests passed** (incl. session binding and tab flow) | PASS |
| Production build | `npm run build` | built; dev gallery absent from `dist` | PASS |
| Initial JS budget ≤ 250 KB gzip | `npm run bundle:report` | **186.3 KB** initial (largest lazy chunks: TaskDetail 13.5 KB; MarketingPage 9.4 KB; AdminPage 6.9 KB; the analytics page is smaller) | PASS |
| Browser E2E: **production build** against the real **0.13.0** API (fresh isolated DB seeded with all nine roles, API :3101 with `GMAIL_USER`/`GMAIL_APP_PASSWORD` blank so delivery is `manual` and no mail is sent, `vite preview` :5175) | `PM_E2E_BASE_URL=http://localhost:5175 PM_E2E_CREDENTIALS=… npx playwright test` | Full run: **58 passed / 1 failed / 5 did not run** (6.2 min), including the new `sessions.spec.ts` (3). The failure is `workflow.spec.ts` "CEO adds members…" (the *added* toast not seen after a shared-assignment step). It failed the same way in the 0.12.0 run before any session work, passes alone and with `sessions`+`staffing` before it (16/16), and depends on state left by an earlier spec: **known flaky, pre-existing**. Re-run `npx playwright test workflow`: **7/7 passed** | PASS (1 known flaky test) |
| Browser E2E on the Vite dev server (:5173 → :3001) | `npm run e2e` | Not re-run: the shared :3001 API predates 0.9.0 and its seeded CEO login is rejected (401), so the isolated stack above was used instead | NOT RUN |
| Field metrics (LCP/INP/CLS p75) | — | Not measured | NOT RUN |
| Manual screen reader (NVDA/VoiceOver), 200 % zoom | — | — | NOT RUN |
| Production build served by the API / reverse proxy | — | Phase 5, Codex-owned serving | NOT RUN |

Vite warns that the main chunk is about 593 KB raw. The budget is defined on compressed initial JS, and that passes.

## Contract 0.13.0: BE-AUTH-04, latest login wins and password reset email

| Item (api-handoff.md 0.13.0) | Evidence | Status |
|---|---|---|
| **Reset email:** People action renamed *Send password reset email…* and confirmed (any earlier reset link stops working). Same `POST /users/{u}/password-reset` with `expectedVersion`. `accepted` → "Gmail accepted the password reset email for &lt;name&gt;." with no link; `unconfirmed` → "The password reset was created, but delivery… could not be confirmed" with the link copyable; `manual` → the existing link dialog. People reloads after every success (the version advances) | `People.test.tsx` (exact path/body, three outcomes, no token in the success toast, axe); `invitations.spec.ts` (new label in the browser) | PASS (`accepted`/`unconfirmed` component-level only) |
| **Stale row / limit:** `STALE_VERSION` closes the confirmation, reloads and asks for a new explicit action. A 429 honours `Retry-After`: invite, resend and reset stay disabled for that long (one shared cooldown, like the server's shared limit) | `People.test.tsx` (stale; 429 with `retry-after: 20` disables the menu item and *Create invitation*, re-enabled after 20 s) | PASS |
| **Marker binding:** `X-Session-Instance` on every protected JSON, upload and download request including logout. Not on `csrf`/`login`/`redeem`/`health`. `?sessionInstance=` on EventSource. Stored per tab in `sessionStorage` (ADR 0002); CSRF in memory | `session-binding.test.ts` (all transports, public ops, EventSource URL, storage keys); `auth.spec.ts` (storage holds only the marker = `/auth/me` `sessionInstance`, never the cookie, CSRF or password) | PASS |
| **Adoption rules:** a fresh tab adopts at bootstrap; a refreshed tab reuses its marker on the very first protected request; a displaced tab never adopts, and stays displaced across refresh until an explicit login, which installs the new marker | `session-flow.test.tsx` (5 bootstrap cases); `sessions.spec.ts` tests 1–2 (refresh after displacement) | PASS |
| **Scoped pre-login CSRF; "Sign in again":** login/redeem send their pre-auth token for that request only; their 401s (`UNAUTHENTICATED`, `MFA_REQUIRED`) are form errors. Account menu *Sign in again…* → `/login?reauth=1` shows the form in a signed-in tab ("You are signed in as … Stay signed in") | `session-binding.test.ts`; `session-flow.test.tsx` (wrong password keeps the tab's CSRF and session); `sessions.spec.ts` test 2 (wrong password in tab 2, then a real write from tab 2 still succeeds) | PASS |
| **Replacement notice and teardown:** on `401 SESSION_REPLACED` or SSE `session.replaced`: SSE closed, inflight cancelled, cache, identity and CSRF cleared, redirect to sign-in with "You were signed out because your account was signed in somewhere else." Logout is never called. Answers and events for an older marker are ignored. Ordinary expiry, bad credentials and MFA keep their messages | `session-flow.test.tsx` (notice, no `/auth/logout` request, CSRF cleared; expiry has no notice); `session-binding.test.ts` (superseded 401 dropped); `sessions.spec.ts` | PASS |
| **Prompt detection:** BroadcastChannel `login` after a successful sign-in → other tabs recheck with their own marker (a message never signs anyone out); `logout` + marker → tabs bound to that session end with the ordinary screen. Immediate check on focus/visibility. When no software stream covers the session (marketing accounts, stream down), one visible-tab `/auth/me` check every 30 s, doubling to 5 min while unreachable, stopped when hidden or signed out | `session-flow.test.tsx` (visibility, login and logout broadcasts, 30 s poll); `sessions.spec.ts` test 1 (software: notice within 15 s without interaction, via the stream), test 3 (marketing: notice via the bounded check) | PASS |
| **Two browsers / two tabs / other user** (handoff browser acceptance) | `sessions.spec.ts` (3 tests, throwaway accounts): failed password leaves the first browser working; second login shows the notice in the first; the winner saves a preference; the displaced browser's logout is refused (401/403) and the winner still writes; tab sharing via *Sign in again*; the CEO's session stays live throughout | PASS |
| **Live reset email** to an authorized inbox through the deployed origin, then redeem and sign in | Needs an authorized test mailbox and a reachable origin | BLOCKED |
| **MFA attempt in a second browser** leaving the first working | Same code path as a wrong password (scoped CSRF, public 401) by unit test; not run in a browser with an MFA-enrolled account | NOT RUN (browser) |
| **Bug fixed on the way:** session teardown used `queryClient.clear()` before `setQueryData(null)`, which detached `RequireAuth` from the session query, so a mid-session 401 did not redirect until something re-rendered. Teardown now publishes `null` on the live query, then removes the rest. A deliberate sign-out passes its destination (`/login`, `/login?notice=password-changed`), so the redirect lands there | `session-flow.test.tsx`; `auth.spec.ts` (sign-out URL, password-change notice) | PASS |
| **E2E suite adapted to the new server rules:** seeded roles are never signed in again (throwaway accounts in `auth.spec.ts`; `analytics.spec.ts` uses the page's own session for API checks); a module ledger in `fixtures.ts` paces redeem (10/min/IP) and account-link writes (20/min/session) instead of hitting 429 | full suite above | PASS |

## Contract 0.12.0: BE-INV-01, Gmail invitation delivery and resend

| Item (api-handoff.md 0.12.0) | Evidence | Status |
|---|---|---|
| **Delivery feedback, department and CEO invites:** both use `InvitationDelivery`. `accepted` closes the dialog, shows no link and confirms "Gmail accepted the invitation for &lt;typed address&gt;". `unconfirmed` says the person was registered but delivery could not be confirmed and keeps the link copyable. `manual` keeps the one-time link dialog | `People.test.tsx` (accepted, unconfirmed with axe, manual for department and CEO); `invitations.spec.ts` test 1 (manual, real API) | PASS (`accepted`/`unconfirmed` component-level only) |
| **Pending rows:** `canResendInvite === true` shows an *Invitation pending* badge instead of *Deactivated*; the row menu then offers only *Resend invitation…* (other account actions stay limited to active accounts). Accounts without the flag never offer it | `People.test.tsx` (pending vs deactivated, axe; active account without the flag); `invitations.spec.ts` tests 1 and 3 | PASS |
| **Resend:** confirmation says a new link goes to the saved address, the previous link stops working and the new one expires after one hour; `POST /users/{u}/resend-invite` with the row's `{expectedVersion}` and CSRF, never retried. The outcome uses the same delivery feedback ("Invitation resent", or the new link for manual/unconfirmed) | `People.test.tsx` (exact path and body, all three outcomes); `invitations.spec.ts` test 2 (new token ≠ old) | PASS |
| **Reload rules:** People is invalidated after every successful invite or resend, including `unconfirmed`. `409 STALE_VERSION`/`INVITE_NOT_PENDING` close the confirmation with specific copy and reload. A lost response (timeout/network) reloads People and says the write may have committed (invite: form alert; resend: toast) before the CEO decides; other errors keep the confirmation open | `People.test.tsx` (both 409 codes, lost invite and resend responses with exactly one POST, 403); `invitations.spec.ts` test 2 (real `STALE_VERSION` after a resend behind the UI's back) and test 3 (real `INVITE_NOT_PENDING` after redemption) | PASS |
| **Redemption:** in a signed-out browser, the replaced first link is refused, the newest link sets the password, sign-in succeeds, reusing the link is refused, and the row is then active without the resend action | `invitations.spec.ts` test 3 | PASS |
| **Live Gmail:** email arrival at the saved address, then resend and redeem of the emailed link | Needs a valid App Password, a reachable application URL and an owner-authorized test mailbox (backend reports SMTP 535) | BLOCKED |
| **Incidental fix:** the calendar "today" pill used an undefined `text-on-accent` class, so its text had too little contrast (axe `color-contrast` failed in the 1440 px light and dark checks of `responsive-a11y.spec.ts` on 2026-12-10, when today's date was visible). Now `text-accent-ink` | `responsive-a11y.spec.ts` light/dark at 1440 px, full run | PASS |

## Contract 0.11.0: BE-MKT-03, marketing hierarchy, task changes and workspace analytics

| Item (api-handoff.md 0.11.0) | Evidence | Status |
|---|---|---|
| **Lookups:** `marketing_department_manager` first in the Marketing role list (invite form, role menu, Marketing tab badges read "Manager"; "Manager (Marketing)" wherever both departments appear, e.g. the account menu and audit); `web_development` → *Web Development*; marketing statuses Planned, In Progress, In Review, Blocked, On Hold, Completed, Cancelled with icon + text, blank kept blank, percentage independent | `People.test.tsx`, `MarketingPage.test.tsx` (status list), `people.spec.ts`/`analytics.spec.ts` (option lists) | PASS |
| **Brand controls:** brand manager picker and transfer from `identity.canOverseeMarketing` (department Manager, CEO; falls back to the CEO when a pre-0.11 API omits the flag); rename, *Add task* and brand actions from `brand.canManage` | `analytics.spec.ts` tests 2, 4 (Manager creates a brand for Manager A, transfers it to Manager B) | PASS |
| **Editing rows:** every field with `task.canManage`; status, progress, completion date, remarks and link with `canUpdateProgress`; only changed fields + `expectedVersion`; links HTTP(S) or `null` to clear; owner search sends `forTask=<row>` | `MarketingPage.test.tsx` (forTask query); `analytics.spec.ts` test 3 (contributor: In Review + remark + link) | PASS |
| **Creator rights and deletion:** *Delete* only with `canDelete`, hidden while there are unsaved edits; confirmation names the task code and title; `DELETE` with `{expectedVersion}` and CSRF, never retried; success closes the sheet and refreshes brands, rows and analytics; 409 shows the conflict and reloads the row; 404 shows "no longer available". After a transfer the former manager keeps full edit/delete of rows they created and the brand context, without brand controls | `MarketingPage.test.tsx` (exact DELETE body, stale delete); `analytics.spec.ts` test 4 (creator edit after transfer, stale delete → 409, confirmed retry, API 404 afterwards; contributor DELETE → 403); `marketing.spec.ts` transfer test updated to the 0.11.0 rule | PASS |
| **Analytics placement:** *Analytics* first in the sidebar of both workspaces (`/analytics` software, `/marketing/analytics` marketing; also in the marketing mobile bar); a marketing-only account opening `/analytics` lands on its own; the CEO switches with a workspace control on the page or the sidebar switcher. Cached per identity, workspace and cursor; refreshed on task SSE events, marketing writes (status, owners, delete, transfer) and window focus | `AnalyticsPage.test.tsx`; `analytics.spec.ts` tests 2, 6 | PASS |
| **Analytics data:** status doughnut from top-level `byStatus` with `total` and `unassigned` tiles (marketing `unspecified` = *No status*; an unknown status is shown with its raw value rather than dropped); work-by-person horizontal stacked bars from `items[]` with *More people* paging, totals taken from the newest page; personal heading for juniors, trainees and contributors; empty states; legend with counts and a data table for both charts | `AnalyticsPage.test.tsx` (cursor paging replaces totals, unknown status, empty, personal); `analytics.spec.ts` test 5 (shared task: overall −1, each owner −1 after deletion; a contributor's only task gone → empty personal chart) | PASS |
| **Chart colours:** status hues from the dataviz reference ramps in a fixed lifecycle order, validated with `validate_palette.js` on this app's light (`#ffffff`) and dark (`#1a1121`) surfaces (details in ui-handoff.md §4); 2px surface gaps between segments; text in text tokens | validator output recorded; axe sweep includes both analytics routes in both themes | PASS |
| Human review before release | — | NOT RUN |

## Contract 0.10.0: BE-PEOPLE-02, department-specific People management

| Item (api-handoff.md 0.10.0) | Evidence | Status |
|---|---|---|
| **Contract layer:** `AccountDomain`, `ROLES_BY_DOMAIN`, `SPECIALTIES_BY_DOMAIN` (matches the contract's `x-primary-specialties`), four marketing specialty labels (Creative Design, Video Editing, Content Marketing, Paid Media), `DOMAIN_LABEL`; exhaustive guards for domains and specialties. `accountDomain()` falls back to the role's domain when a pre-0.10 API sends none, so the screens never crash on the old shape (the 0.8.1 notification crash lesson) | typecheck; `People.test.tsx` legacy-shape test | PASS |
| **People directory:** Admin → People shows an **Organization** section (CEOs only) and a **Departments** panel with *Software Development* / *Marketing* tabs. Each list is `GET /users?domain=…&limit=25` under its own query key (`['admin','users',domain,25]`), so cursors are independent; the open tab is in the URL (`dept=`). Mutations invalidate every People list. Unfiltered `useUsers()` stays for project pickers and the audit log | `People.test.tsx`; `people.spec.ts` tests 2, 4 (each person only in their tab, CEO only in Organization, 26 extra accounts → independent second page, loaded pages kept across tab switches) | PASS |
| **Invite:** department first (prefilled from the open tab), then only its roles and optional specialties; changing the department clears role and specialty; role is required (no default). Sends the explicit `domain`. CEO invitations come only from the Organization section (*Invite CEO*: no role or specialty choice, `domain: organization`). `DOMAIN_ROLE_MISMATCH` → role field, `INVALID_SPECIALTY` → specialty field | `People.test.tsx` (exact request bodies, error placement); `people.spec.ts` test 1 (real draft switched from software to marketing before submitting) | PASS |
| **Edit:** row menus offer only the saved domain's other roles ("Change role in Marketing") and specialties; no role menu for CEOs; no specialty action where the domain has none, while an older CEO's recorded specialty stays visible. The department is read-only (specialty dialog, role confirmation "They stay in Marketing.", Settings → Profile *Department*). `DOMAIN_ROLE_LOCKED` has permanent-restriction copy; `STALE_VERSION` uses the existing reload flow | `people.spec.ts` test 3 (same-domain promotion, specialty set + clear, server refuses a cross-domain role change with 409 `DOMAIN_ROLE_LOCKED`) | PASS |
| **Settings:** *Department* row; the Specialty row shows for departments with specialties (now including Marketing) or when a CEO profile kept one | code review + typecheck | PASS |
| **Existing flows** adapted to the required role choice and paged lists (`features.spec.ts` invite, `staffing.spec.ts` pages until the new hire appears, `marketing.spec.ts` Admin checks moved to the Marketing tab) | full suite 52/52 | PASS |
| **Accessibility:** axe 0 violations on the invite dialog and the Marketing tab (browser) and on the People screen (component); responsive sweep covers `/admin` at all widths in both themes | `people.spec.ts`, `People.test.tsx`, `responsive-a11y.spec.ts` | PASS |
| Human review before release | — | NOT RUN |

## Contract 0.9.0: BE-MKT-01, marketing brand tracker and department access

| Item (api-handoff.md 0.9.0) | Evidence | Status |
|---|---|---|
| **Roles:** `marketing_manager` and `marketing_contributor` added to the exhaustive role list, `ROLE_LABEL` and `ROLE_TONE` (the 3 typecheck errors Codex reported). E2E fixtures know all eight roles; a pre-0.9.0 credentials file skips the marketing spec instead of failing | `npm run typecheck`; `tests/e2e/fixtures.ts`, `global-setup.ts` | PASS |
| **Department access:** `src/auth/access.ts` reads `canAccessSoftware` (missing = true, every pre-0.9 account), `canAccessMarketing`, `canManageMarketing`. Marketing-only accounts land on `/marketing`; every software route redirects there (`RequireDepartment`). Software accounts get a *Not available* state on `/marketing`. Dashboard, search (button, Ctrl+K), notifications and SSE run only with software access | `marketing.spec.ts` tests 2, 4, 5 (redirects, absent controls, 403 from `/projects` and `/marketing/brands` across departments) | PASS |
| **Workspace switcher (CEO):** Software / Marketing links (`aria-current`) in the sidebar and the mobile *More* sheet; each workspace has its own navigation and mobile bottom bar; Settings and Admin keep the workspace the person came from (remembered per user id, so switching accounts never inherits it) | `marketing.spec.ts` test 3 | PASS |
| **Tracker:** brands as sections ("Hope Club HC · Managed by …"), the PDF's 13 columns (Task ID pinned while scrolling) in a labelled, focusable scroll region; cards below the `@4xl` container width. Missing values render blank (never "—"), explicit **0%** is kept, owners are joined, links are opened only for plain http(s) URLs with `rel="noopener noreferrer"` | `MarketingPage.test.tsx`, `model.test.ts`; `marketing.spec.ts` tests 2, 4, 8 | PASS |
| **Row detail (`?task=`, deep-linkable):** planning fields for `canManage`, progress fields for `canUpdateProgress`, read-only otherwise; *Assigned by* read-only. Sends **only edited fields** + `expectedVersion` (a contributor never sends a planning field). Client checks mirror the server (progress 0–100 integer or blank, dates not before the assigned date, http(s) link). **90% + Completed with a blank completion date saves** | unit (exact PATCH body); `marketing.spec.ts` test 4 (request body keys asserted) | PASS |
| **Conflicts and lost access:** `STALE_VERSION` reloads the row and keeps the person's edits with an alert; the retry saves. 404/403 clears the detail ("This task is no longer available"), drops the task query and refreshes brands. `INVALID_LINK`, `INVALID_DATE_RANGE`, `INVALID_MARKETING_OWNER`, `INVALID_MARKETING_MANAGER`, duplicate code (`CONFLICT`) map to their fields; `REASSIGN_FIRST` on a row points at the owners | unit; `marketing.spec.ts` test 6 (real concurrent edit, removed-owner deep link) | PASS |
| **Brands:** *New brand* (`canManageMarketing`; code auto-uppercased to `^[A-Z][A-Z0-9]{0,9}$`, permanent; the CEO picks the manager from `people?purpose=manager`; Idempotency-Key per draft). *Edit brand* renames; the CEO also transfers. After transfer the former manager's deep link is cleared and the brand disappears; the new manager gets `canManage` | `marketing.spec.ts` tests 1, 7 | PASS |
| **Owners picker:** removable chips + searchable toggle list (`aria-pressed`) over `people?purpose=owner`, max 25, zero owners allowed (unassigned row) | `marketing.spec.ts` test 2 | PASS |
| **Sibling-row privacy / CEO oversight:** contributors see only rows they own (no unassigned or sibling rows; 403/404 from the API); the CEO sees every brand and row | `marketing.spec.ts` tests 3, 4, 6 | PASS |
| **Admin / Settings:** no specialty tag, *Set specialty* action or invite specialty field for marketing roles; Settings hides the Specialty row; `REASSIGN_FIRST` on a marketing account's role change or deactivation says to transfer brands and hand off open tracker work first | `marketing.spec.ts` test 1 (UI); role-change/deactivate copy by code review only | PASS (deactivate/role-change `REASSIGN_FIRST` in a browser: NOT RUN) |
| **Logout / account switching:** one browser signs out a contributor and signs in Manager B: only B's brands, with *New brand* | `marketing.spec.ts` test 6 | PASS |
| **Accessibility and layout:** axe WCAG 2.2 AA 0 violations on the tracker and the open row sheet, light **and** dark (asserted `data-theme`), 390 + 1440; no page-level overflow at 320/390/768/1024/1440/1920 | `marketing.spec.ts` test 8; component axe in `MarketingPage.test.tsx`; screenshots `apps/web/test-results/screenshots/marketing-*.png` | PASS |
| **Existing software workflow** unchanged | full suite: 40 software tests pass in the same run | PASS |
| Production load for the tracker, manual screen reader pass | — | NOT RUN |

## Contract 0.8.1: BE-NOTIF-01, notification attribution

| Item | Evidence | Status |
|---|---|---|
| **Actor name in the inbox:** `NotificationsMenu` renders `actorName` (plain React text, `font-medium`) before the event phrase: "Sam Rivera moved the task", then the task detail and time. A blank name falls back to "Someone". The handoff asks for the move event; every event phrase is a verb phrase, so all events are attributed for consistency (e.g. "ceo commented") | `src/layout/NotificationsMenu.test.tsx` (3 tests: order, markup rendered as text, read-on-open + navigation, fallback, axe) | PASS |
| **Accessibility fix found by the new test:** the notifications popover (`role=dialog`) had no accessible name (axe `aria-dialog-name`, a best-practice rule outside the WCAG tag set of the browser sweep). It is now labelled by its "Notifications" heading | component axe; E2E locates `getByRole('dialog', { name: 'Notifications' })` | PASS |
| **Browser acceptance (handoff scenario):** CEO staffs a Junior and a Senior; the task is assigned to the Junior; the **Senior** moves it along an allowed workflow edge (`POST /tasks/{t}/move`); the Junior's menu shows "<Senior's name> moved the task" followed by `KEY-n title`; opening it navigates to the task and the API then reports the notification read | `tests/e2e/features.spec.ts` › *a move notification names the mover…*; screenshot `apps/web/test-results/screenshots/notification-move-actor.png` | PASS |
| **Gates** | `npm run typecheck`, `npm run lint` (0 problems), `npm test` (**97/97**, 10 files), `npm run build`, `npm run bundle:report` (182.1 KB / 250 KB) | PASS |
| **Full E2E:** production build (`vite preview` :5175) against the real 0.8.1 API on a fresh isolated DB (:3101) | **40 passed / 0 failed** (4.6 min) on the second full run. The first full run had 1 failure in `workflow.spec.ts` › *CEO adds members and creates an assigned task in the UI* (5 serial tests skipped); it passed alone (7/7) and in the full rerun. The error text was not captured. It is recorded as an unexplained intermittent failure to watch | PASS (1 intermittent, not reproduced) |

## Brand update: mile&via logo and slogan (2026-12-09, no contract change)

| Item | Evidence | Status |
|---|---|---|
| **New wordmark:** regenerated from the owner's new `LOGO.png` (light 426×96, dark lettering in `--ink`). Product renamed to **mile&via** (owner decision); `APP_SLUG` `mileandvia` for file names; authenticator issuer URL-encoded | Visual check on light/dark canvases and the sign-in scene; `img` natural size 426×96, alt "mile&via" | PASS |
| **Slogan "Every Milestone Has a Path."**: sign-in and redeem taglines, expanded-sidebar caption, meta description | Screenshots: sign-in 1280/320 (no overflow), sidebar light/dark, redeem | PASS |
| **Gates** | `npm run typecheck`, `npm run lint` (0 problems), `npm test` (94/94), `npm run build`, `npm run bundle:report` (182.0 KB / 250 KB) | PASS |
| **Browser E2E:** production build (`vite preview` :5175) against the real 0.8.0 API on a fresh isolated DB (:3101) | `PM_E2E_BASE_URL=http://localhost:5175 PM_E2E_CREDENTIALS=… npx playwright test`: **39 passed** (3.5 min), including axe 0 violations, light and dark | PASS |
| E2E against the shared dev stack (:5173 → :3001) | The running API rejected the seeded CEO login (401: credentials changed since seeding), so the isolated stack above was used | NOT RUN |

## Contract 0.8.0: Team Lead, staffing and specialties

| Item (api-handoff.md 0.8.0) | Evidence | Status |
|---|---|---|
| **Team Lead role** between Manager and Senior in labels, badges, invite and role-change menus, E2E fixtures (`ROLES`, `ROLE_LABEL`; compile-time exhaustiveness guard in `src/api/contract.ts`) | typecheck; `staffing.spec.ts` (role menu offers Team Lead) | PASS |
| **Specialty separate from role:** invite accepts an optional specialty; Admin → People shows role and specialty as separate values and offers *Set/Change specialty…* (`changeSpecialty`, `expectedVersion`; set, change or clear; a stale version reloads the list); Settings → Profile shows your own specialty; rosters and pickers show it | `staffing.spec.ts` test 1 (invite with a specialty, change, clear, set again; the role is unchanged each time) | PASS |
| **Project setup:** About shows **Manager / Owner** and **Team Lead** separately; **Unassigned** when `teamLeadId` is null. **Assign Team Lead** / **Change** appears only with `canAssignLead` and uses `memberCandidates?purpose=lead`, then `editProject {expectedVersion, teamLeadId}`. **Remove Team Lead** sends `null`. The CEO may choose the lead in Create project (from `/users`); a manager assigns it after creating the project | `staffing.test.tsx` (purpose, body, clear); `staffing.spec.ts` test 3 | PASS |
| **Lead replacement:** confirmed first (the outgoing lead leaves the roster). `409 REASSIGN_FIRST` shows an inline explanation in the dialog. On success the project, roster, candidates and capacity are refetched | `staffing.spec.ts` test 6: blocked by open work, then succeeds after hand-off; the former lead gets *Not available* | PASS |
| **Staffing picker:** Add member is gated by `canAddMembers`; `memberCandidates?purpose=team`. Each candidate shows role, specialty and a count badge ("No other projects" / "1 other project" / "N other projects", text only, no links). The query key includes project, purpose and search | `staffing.test.tsx`; `staffing.spec.ts` tests 4–5 | PASS |
| **Shared assignments:** without `canShareStaff`, a person with a positive count shows **Manager approval required** and an explanation, with no Add action. With it, Add opens an inline confirmation that keeps both memberships. `409 STAFFING_APPROVAL_REQUIRED` refreshes the candidates and explains the change. `409 USE_LEAD_ASSIGNMENT` has its own copy | `staffing.test.tsx` (incl. the 409 refresh and focus handling); `staffing.spec.ts`: lead denied, manager adds, both rosters persist (verified through the API as Manager A and Manager B) | PASS |
| **Roster:** removal uses `canManage` and is omitted for the owner and the designated lead. The owner carries an *Owner* tag | `staffing.spec.ts` tests 3–4 (no Remove buttons for the lead; none for the owner or lead as manager) | PASS |
| **Day-to-day delivery:** milestone and label creation now use `canManageSprint` (as in the 0.8.0 contract), so the lead can create them. Reviewer options are limited to the server-eligible roles (CEO, Manager, Team Lead, Senior); Juniors were offered before and rejected by the server | code review + typecheck; full E2E suite (workflow review step) | PASS (lead-created milestone/label not exercised by E2E: NOT RUN) |
| **Access:** lead opens their project; denied (404 state) on another manager's project | `staffing.spec.ts` test 4 | PASS |
| **Accessibility:** axe (WCAG 2.2 AA) on the invite dialog, Assign Team Lead dialog and staffing picker in the browser, plus component axe on both dialogs. Focus moves into the shared confirmation, returns to Add on Cancel, and to search after adding | `staffing.spec.ts`, `staffing.test.tsx`; full responsive/axe sweep 0 violations | PASS |

## Contract 0.7.0: self-service password change

| Item | Evidence | Status |
|---|---|---|
| **Change password in Settings → Security** for every role (`changePassword`) | `src/features/settings/Security.tsx` (`ChangePasswordDialog`), `src/api/account.ts` (`useChangePassword`) | PASS |
| **Local checks:** current password required; new password 10–256 characters (shared `src/auth/password-policy.ts`, used by change and redeem), counted as code points like the server; confirmation must match; new must differ from current. Whitespace is preserved and passwords live only in component state. | `Security.test.tsx` (4 tests, including axe), `password-policy.test.ts` (2: boundaries 9/10/256/257, emoji = 1 character, spaces counted) | PASS |
| **Server errors:** `INVALID_CURRENT_PASSWORD` shows on the current-password field and the user stays signed in; `PASSWORD_UNCHANGED` and `INVALID_REQUEST` show on their fields; 401 goes to session recovery; 429/503 use the shared copy | unit + E2E | PASS |
| **Success:** identity, CSRF and the cache are cleared, then `/login?notice=password-changed` shows a confirmation (the URL never holds a password) | unit + E2E | PASS |
| **Real API, two browsers:** wrong current password, then success; the other browser's session is rejected; the old password fails; the new password (with leading and trailing spaces) signs in. Uses an invited throwaway account so the seeded logins stay valid. Both passwords are exactly 10 characters, so the server's new minimum is exercised through redeem and change. | `tests/e2e/auth.spec.ts`: **33/33** full suite on the production build against the 0.7.0 API (sha `3b114c73…`, fresh isolated DB), 2026-12-09 | PASS |
| **Quality gates:** typecheck, lint, unit tests (86/86), build, bundle (181.3 KB / 250 KB) | `apps/web` scripts | PASS |

## Release 1 modules (spec §01)

| Module | Integrated and verified against the real API | Status |
|---|---|---|
| Home / dashboard | Counts, queue, review queue, overdue, due in 7 days, activity feed, project progress, CEO overview (screenshots + axe) | PASS |
| Projects | Create/edit (status, dates, timezone, owner, CEO-chosen Team Lead), per-field 400 errors, Team Lead assign/replace/clear, staffing picker with shared assignments, milestones, archive | PASS |
| Tasks | Full detail (properties, description, subtasks, checklist, dependencies, attachments, threaded comments with mentions, history, time), review, watch, archive, 409 handling | PASS (E2E covers title conflict, transitions, review; other sections verified manually in the browser) |
| Work views | List (URL filters, bulk transition), board (workflow columns, pointer drag, keyboard move, workflow editor), calendar, timeline, My Work filters | PASS (`features.spec.ts`) |
| Planning | Sprints create/add/start/close with carry-over, burndown, milestones, capacity, Planning page | PASS (`features.spec.ts` sprint lifecycle) |
| Collaboration | Comments, mentions, notifications inbox, SSE live updates with polling fallback, watch | PASS (`features.spec.ts` notifications). SSE fallback not exercised by E2E: NOT RUN |
| Reporting | Metrics, throughput/workload charts, progress table, async CSV export | PASS (`features.spec.ts` export download) |
| Administration | People by department (Organization / Software Development / Marketing, independent paging), department-first invite with per-department specialties → redeem, same-department role change, specialty set/change/clear, deactivate, reset link, audit log, storage, backup job; server-synced preferences; MFA enrollment and login | PASS for invite/redeem/MFA (`features.spec.ts`) and specialty (`staffing.spec.ts`); role change, deactivate, backup verified by axe/render only: NOT RUN as E2E |

## Essential scenario and cross-cutting requirements

| Requirement (spec section) | Evidence | Status |
|---|---|---|
| Login, protected routes, `next` redirect, generic failure message (§05, §10) | `auth.spec.ts` | PASS |
| No credentials/tokens in browser storage; logout clears session and cache (§05, §12) | `auth.spec.ts`; ESLint storage rule; recovery codes held in memory only | PASS |
| MFA: enrollment, recovery codes shown once, `MFA_REQUIRED` login step, self-service reset (0.15.0) (§05) | `features.spec.ts` with a test-side TOTP for a freshly invited user (never a seeded role) | PASS |
| Invitation redeem; token removed from the URL; new password 10–256 characters (contract 0.7.0; `src/auth/password-policy.ts`) | `features.spec.ts`, `auth.spec.ts` (exactly 10 characters accepted by the real API), `password-policy.test.ts` | PASS |
| CEO → members → task → Junior to review → Senior approves → progress → archive (§01) | `workflow.spec.ts` | PASS |
| Stale edit 409 keeps user text (§06) | `workflow.spec.ts` | PASS |
| Trainee scoping: 404 state, no create control, search scoped (§05) | `workflow.spec.ts` | PASS |
| Drag-and-drop with keyboard and touch-capable alternative (§03) | `features.spec.ts`: pointer drag and keyboard move persist through `/move`, focus kept, Escape cancels. Touch uses the same pointer path; not tested on a touch device | PASS (pointer, keyboard) / NOT RUN (real touch) |
| Five-role release scenario incl. planning, reporting, notifications, access revocation (§14) | Steps covered across `workflow.spec.ts` and `features.spec.ts`; not yet one continuous scenario | NOT RUN (as a single scenario) |
| No page overflow at 320/390/768/1024/1440/1920 over 16 routes (§03) | `responsive-a11y.spec.ts` | PASS |
| axe WCAG 2.2 AA, light + dark, 390 + 1440, all routes + drawer + marketing tracker and sheet; login at 320 (§03) | `responsive-a11y.spec.ts`, `marketing.spec.ts`, 0 violations. Dark is asserted from 2026-12-09 (0.9.0 run); earlier "dark" runs rendered light (bug 12) | PASS |
| Token contrast (§02/§03) | `src/styles/tokens.test.ts` | PASS |
| Reduced motion; mobile nav; task sheet (§02/§03) | `responsive-a11y.spec.ts` | PASS |
| 429/503/offline UX in a browser (§12) | Client policy and unit tests only | NOT RUN (browser) |

## Bugs found and fixed during verification (this session)

1. The board's screen-reader-only text escaped a non-positioned scroll container and caused page-level horizontal overflow at every width. Fixed: every `overflow-x-auto` container is now `relative`.
2. The board drag grip failed axe `target-size`. It is now 26 × 32 px (the root font is 14px, so rem sizes are smaller than they look).
3. The audit and report table scroll regions were not keyboard-focusable (axe). Fixed with labelled focusable regions.
4. The notification badge "9+" was not in the button's accessible name (label in name). The badge now shows the same number as the label.
5. Task properties rendered twice in the task detail (hidden duplicate). Fixed with a single-instance grid.
6. The board effect returned a Map from a ref callback, which crashed the board ("destroy is not a function"). Fixed.
7. The timeline due window exceeded the server's 366-day cap (400). Clamped.
8. Confirming MFA crashed the app: the server revokes every session, and components re-rendered without an identity. Fixed: `useIdentity` keeps the last identity for the teardown render, and recovery codes move to a public `/mfa/recovery-codes` page (in memory only).
9. 202 responses were typed as `never` by the client. Fixed in the `Success` type.
11. (0.8.1) **Whole app showed "Something went wrong" after sign-in** against an API process started before 0.8.1. That API sent notifications without `actorName`, and `actorLabel` called `.trim()` on `undefined`. The notification list is built on every render, even with the popover closed, so the shell's error boundary took over on any page load with at least one notification. Fixed: `actorLabel` treats a missing, null or blank name as "Someone". Regression test in `NotificationsMenu.test.tsx`; confirmed in Chrome against the running dev server with old-shape notifications (no crash after sign-in or on opening the menu). The stale API still needs a restart to send names.
12. (0.9.0) **The E2E "dark theme" checks were rendering light.** After sign-in, `AppShell` applies the server's saved preference, and seeded accounts store `system`, which replaced the injected local "dark" preference; headless Chrome's `system` is light. So every earlier "axe … dark theme" PASS (in this file and `ui-handoff.md`) actually checked light. Fixed in the tests: the OS scheme is emulated and `html[data-theme]` is asserted, so a silent fallback fails. The first real dark run (software routes, drawer, tracker) has **0 violations**.
10. The pre-paint theme script was inline in `index.html`, which the production CSP (`infra/Caddyfile`, `script-src 'self'`) would block. Moved to `public/theme-init.js`. `dist` loaded under the exact CSP header gave 0 violations, with the theme applied before React.

## Open dependencies on the backend

Two low-severity requests are open (see [`handoff-requests.md`](./handoff-requests.md)): **HR-0014**, an invited account that has
not redeemed shows as "Deactivated"; **HR-0015**, brand transfer has no capability flag, so the UI shows it with `canManageUsers`
(the server still authorizes every transfer). Known API limits the UI works within:
- there is no GET for a running timer;
- labels and dependencies cannot be removed;
- saved workflow columns cannot be deleted.

These are recorded as risks in the plan and are not filed as requests.
