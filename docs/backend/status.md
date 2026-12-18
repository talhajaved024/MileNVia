# Backend status and resume checkpoint

Updated 2026-12-18. The backend lives in `apps/api`. Shared contract 0.22.1 is available in `packages/contracts/openapi.yaml` and `packages/contracts/generated/index.d.ts`. Claude owns the React application. Read Project_Management_SPEC.md fully before repository changes and observe Sections 00 and 15B.

## Reporter reopening · 2026-12-18

Contract 0.22.1, migration 019, working-tree diff against fd7744c. [Frontend handoff](claude-bug-workflow.md). POST /api/v1/bugs/projects/{project}/reports/{report}/reopen returns the submitter's own resolved or closed bug to In Progress. The same transaction clears any closure deadline, adds the reason as a shared comment and records the activity, notifications and audit entry. All other status changes stay restricted.

- PASS. npm run contracts:check, npm run typecheck, npm run typecheck --workspace @pm/web and changed backend file formatting. The frontend was being edited concurrently.
- PASS. npm test, 32/32 with CLI subprocesses enabled. SQLite HTTP tests exercised resolved, manually closed and automatically closed reports, stale retries, forbidden target overrides, another reporter and removed membership. 570 role decisions, 342 resource-scope denials and 78 CEO-only denials.
- PASS. Local npm run bench with BENCH_SECONDS=60, 50 manager sessions. 19,782 reads and 4,950 writes with p95 43.519 and 46.431 ms, one setup login throttle, no workload errors and clean integrity. Standard software workload only.
- PENDING. Claude's Reopen control and authorized browser evidence, target-host verification, human review and deployment.

## Bug assignment, workflow and comments · 2026-12-18

Contract 0.22.0 and migration 019, working-tree diff against fd7744c. [Claude handoff and HTTP evidence](claude-bug-workflow.md). Reporter assignment gives no software workspace permissions. Only the submitting reporter with active membership can read and contribute to the shared discussion through the Bugs endpoints. Earlier team comments become visible to that reporter. The owner should review their suitability before deployment.

- PASS. npm run contracts:check, npm run typecheck and npm run typecheck --workspace @pm/web. The web check covers existing consumers only.
- PASS. npm test outside the sandbox after Windows denied child process startup. All 32 tests passed, including the automatic job loop, controlled 24-hour boundary, manual close and reopen, assignment and membership changes, thread isolation, reply replay and populated upgrade with notification and outbox references. 564 role decisions, 336 resource-scope denials and 78 CEO-only denials.
- PASS. Local npm run bench with BENCH_SECONDS=60 on Windows, Node 26.13.0, SQLite 3.54.0, migration 019. The 50-session standard workload recorded 19,763 reads and 4,943 writes, p95 45.055/47.135 ms and p99 52.191/53.311 ms. One setup login throttle, zero workload errors and clean integrity. The run overlapped testing and began before final query refinements. It does not measure bug-specific load.
- NOT RUN. Full target-host benchmark, staging upgrade and authorized browser tests for the new workflow. Claude owns UI work and browser evidence. Human review and deployment remain pending.

## Themed control preparation · 2026-12-18

Owner selected Claude for frontend integration. [Instructions and acceptance checks](claude-themed-controls.md). The web dependency manifest and shared lockfile now pin react-aria-components 1.23.0 and @internationalized/date 3.12.4. Contract 0.21.1 and migration 018 supply weekday headings and report ranges. Working-tree changes only.

- PASS. npm ls resolved one date version. Smoke checks verified 16 component exports, leap-day arithmetic and date-time parsing. npm run contracts:check, backend npm run typecheck and npm test (31/31) passed with migration 018.
- PASS. Local 60-second npm run bench after dependency installation, before migration 018. With 50 manager sessions, 21,551 reads and 5,390 writes had p95 of 19.727 and 21.039 ms. Zero workload errors, one setup throttle and clean integrity. No separate benchmark of the calendar UI.
- FAIL. npm run typecheck --workspace @pm/web during the in-progress lookup migration. Stale imports include TASK_STATES and ROLES_BY_DOMAIN. Fix consumers and test providers without reintroducing hardcoded options.
- PENDING. node scripts/audit-web-controls.mjs counted 33 production Select usages, one native select implementation, 18 dates and one date-time input. Claude owns React changes, web build, bundle measurement and authorized browser evidence. Human review and deployment remain with the owner.

## BE-LOOKUPS-01 · 2026-12-18

Working-tree handoff for 0.21.0 per owner instructions. Migration 017 adds shared SQLite choices. [Claude's checklist](claude-lookups.md) identifies the existing production lists that must move to GET /api/v1/lookups and scoped APIs.

- PASS. npm run contracts:check, npm run typecheck, npm run typecheck --workspace @pm/web and npm test (31/31). The lookup HTTP test covers sign-in, cross-role shared vocabulary, response conformance, DB label and order changes, and invalidation of a removed specialty during invitations.
- PASS. Local npm run bench with BENCH_SECONDS=60 and 50 manager sessions. 21,819 reads and 5,461 writes with p95 of 17.551 and 19.247 ms. One setup login throttled, zero workload errors, clean integrity. This is the standard software benchmark.
- PENDING. Claude must replace existing static choices and demonstrate database changes and failure states in authorized browser runs. Full target-host performance, release checks and human approval remain outstanding.

## BE-BUG-01 and sign-in handoff · 2026-12-18

Local branch backend/bug-reporter, contract 0.20.0 at fd9b73e, migration 016. [Claude handoff](claude-bugs-and-totp.md) covers the Bugs-only experience and six-digit TOTP auto-submit. No frontend edits or production changes.

- PASS. npm run contracts:check, npm run typecheck and npm test (30/30 with CLI subprocesses enabled). Covered invitation, membership, restricted APIs, two reporters, removal, attachment size boundaries, malformed images, retries, protected downloads and populated upgrade. The scope test now distinguishes forbidden workspaces from inaccessible memberships. The password test reuses its bystander session to stay inside the unchanged login limit.
- PASS. Local npm run bench with BENCH_SECONDS=60 and 50 manager sessions, no workload errors, integrity OK, one throttled setup login retried. Write p95 19.647 ms. This exercises the standard software workload. Reporter load and the full 15-minute target-host run remain unmeasured.
- PASS. Prettier on changed backend files. FAIL. npm run lint reports existing formatting in invite-mail.mjs, operator.mjs, worker.mjs and the forgot-password, invite-mail, mfa-reset and production test files.
- FAIL. npm run typecheck --workspace @pm/web reports missing bug_reporter in the exhaustive role list and both badge maps. Claude owns these changes and both UI workflows.
- NOT RUN. Staging migration through the deployment tooling, proxy limits on the host, web build and authorized browser checks for this branch. Integration and release remain blocked on frontend work, passing gates and human review.

## Baseline review on 2026-12-18 at `f8742b9`

- PASS. `npm run contracts:check` and backend `npm run typecheck` on Node 26.13.0. All 28 tests passed with `npm test` outside the sandbox after two CLI tests encountered `spawn EPERM` inside it.
- PASS. Local `npm run bench` with `BENCH_SECONDS=60` and 50 software manager sessions. 21,416 reads and 5,351 writes with p95 of 19.503 ms and 21.423 ms respectively. One setup login was throttled and retried. Zero workload errors and clean database integrity.
- NOT RUN in this review. Full 15-minute target-host benchmark and browser integration. Release requires authorized browser evidence and human review.

## People directory presence (contract 0.19.0)

The signed-in CEO has a highlighted row in Organization. Software Development and Marketing rows show presence for active accounts. The API tracks recent contact in memory, looks up the current session, and omits presence for CEOs. Verified logout, expiration after two minutes, and return to online after a new authenticated request. Passive directory refreshes preserve the viewer's idle timeout.

- PASS. `npm run contracts:check`, both typechecks and lint commands, production web build, 28 backend tests and 183 frontend tests. The focused session test passed with an additional controlled-clock expiration and reconnection check.
- PASS. Local 60-second `npm run bench` verification with 50 sessions: 19,890 reads, 4,974 writes, p95 44.735/46.047 ms, zero workload errors, integrity OK and one setup login throttled.
- PASS. All 66 production-preview browser tests, including the CEO self marker, department Online/Offline labels and People accessibility checks.
- Pending owner review and deployment. No schema migration is needed.

## CEO invitation sign-in and account reactivation (2026-12-11, contract 0.18.0)

Production sign-in previously rejected a correct password for an unenrolled CEO. The invitation flow supplies no authenticator, making first sign-in impossible. Under the owner's updated policy, enrolled accounts always prove their factor, and unenrolled accounts of any role may sign in with their password. CEOs can replace or turn off their own authenticator with current password and factor proof. Existing redeemed invitations work without another link. The last-active-CEO safeguard remains enforced.

The CEO-only Activate action in People restores an established user's existing role, password and MFA. A cancelled, never-redeemed invitation returns to pending so an administrator can send a fresh link. Reactivation checks the user version and records an audit event. No migration is needed.

- PASS. Contract drift, API and web typecheck, API and web lint, production web build, 28 API tests and 183 web unit/component tests. Production-mode sign-in and the invite/redeem, deactivate, stale-version, activate and fresh sign-in cases were exercised. Revoked sessions and old invite links remained invalid. The initial sandboxed suite could not spawn two CLI processes; the authorized rerun passed.
- PASS. All 66 Playwright tests on the production web build and isolated API, including the new CEO invitation, two-factor controls, deactivation and reactivation workflow. Earlier runs exposed timing and ambiguous selectors in browser tests; the final suite passed without retries.
- PASS. Local 60-second benchmark, 50 sessions, 19,660 reads and 4,915 writes. Read/write p95 was 51.391/55.359 ms, with zero workload errors, integrity OK and one setup login throttled.
- Pending release gates include owner review and deployment. Verification used isolated accounts and local delivery fixtures.

## Self-service two-factor disable (2026-12-11, contract 0.17.0)

Resumed from Claude's draft contract. Local contract commit `01991f9`. Settings offers authenticator replacement and, for enrolled non-CEO accounts, a separate action to turn off two-factor. The API requires the password and current-factor proof, records an audit entry, removes the enrolled and pending credentials, preserves the caller's session, and requests a security notice when email is configured.

- PASS. Contract drift check, backend and web typecheck, backend and web lint, and production web build.
- PASS. `npm test` (28), frontend Vitest (183), and `npm run test:browser` against the local production web build and isolated SQLite API (65). The browser covered turning off two-factor, reload with the same session, re-enrollment and the separate CEO reset workflow.
- PASS. Local 60-second verification with `BENCH_SECONDS=60 npm run bench`, 50 sessions, 19,997 reads and 4,999 writes, p95 46.623/50.239 ms, zero workload errors, integrity OK. One setup login was throttled.
- Pending release gates include human review and the full target-host workload. Mail notification routing was tested with an injected sender. Live mailbox delivery was not exercised.

## INC-01 / First automatic deployment stopped the API (2026-12-11, Claude Code)

- What happened: the first timer-driven deployment (`cd45ecd`) stopped the API, then the offline `upgrade` failed with
  `EACCES` on `/srv/apps/api/operator.mjs`, leaving `https://pm.brandmatrix.net/api/*` at 502 until a manual retry. No
  data changed: the failure came before the snapshot and migrations.
- Cause: `update.sh` sets `umask 077` (for its private status files) and ran `git checkout` under it, so every file
  changed by the release was written `0600 root`. Docker `COPY` keeps modes, and the API runs as `node`. The first
  install worked because its clone was made by hand under the default umask. The local Windows rehearsal and the CI
  checkout (umask 022) could not show it.
- Recovery: `chmod -R a+rX /opt/milenvia/repo`, then `milenvia-update --retry`.
- Fix (defence in depth): `infra/api.Dockerfile` makes `/srv/apps`, `/srv/db` and `/srv/packages` readable whatever the
  build host's modes; `update.sh` checks out under `umask 022`; CI's VPS-layout job now builds from an owner-only
  checkout (`chmod -R go-rwx`) and checks `/version.json` is served `no-cache`.
- PASS. A build context packed with `0600 root` files reproduces `EACCES` with the previous Dockerfile and is readable
  as `node` with the new one (Docker 29.1.3). After this release is live, reinstall the host copy of `update.sh`
  (runbook step 8 note).

## Production deployment (2026-12-11, Claude Code)

- LIVE at `https://pm.brandmatrix.net` on the shared Hostinger VPS, first revision `637d457`, following
  [hostinger.md](hostinger.md) step by step: Let's Encrypt certificate, host Nginx → Caddy edge on `127.0.0.1:8082`,
  fresh database with the production CEO enrolled in two-factor, Gmail delivery configured in the server `.env`.
  Checked from outside: `/api/v1/health/ready` `{"ok":true}`, HTTP redirects to HTTPS, CSP/HSTS/Permissions-Policy
  headers present, Whatix still 200.
- CI on GitHub passed all three jobs for `637d457` and `promote` created `production`. The update and backup timers
  (runbook step 8) were enabled on 2026-12-11; the first automatic deployment hit INC-01 above.

## BE-AUTH-08 / Forgot password and CEO two-factor reset (2026-12-11, Claude Code; contract 0.16.0)

- `POST /auth/forgot-password` (`forgotPassword`, public, pre-sign-in CSRF like login). If the email belongs to an
  **active** account, the server issues a one-hour single-use reset token (replacing earlier unused reset links) and
  emails `/redeem?token=…` with its own wording ("ignore this email if you did not ask"). Invitees and deactivated
  people get nothing. The answer is always `200 {ok: true}`, and the email is sent without awaiting SMTP, so neither
  the answer nor its timing reveals whether an account exists. Limits: 10 requests per address per 15 minutes (`429`),
  at most 3 emails per account per hour (further requests answer normally and send nothing). Without Gmail
  configured nothing is sent. Two-factor still applies after the new password is set.
- `POST /users/{user}/mfa-reset` (`resetUserFactor`, CEO only) with `{expectedVersion, password}`: the CEO's own
  password is checked (Argon2 slot, 5 per minute). Removes the person's authenticator, recovery codes and pending
  setup, ends their sessions, increments the version, writes the audit log and emails them a notice. Refused with
  `409 CEO_FACTOR` for any CEO account, including the caller (production CEOs need a factor to sign in; they reset in
  Settings or the operator runs `enroll-mfa`), `409 NOT_ENROLLED`, `INACTIVE`, `STALE_VERSION`.
- `User.mfaEnrolled` (always sent) tells People whether to offer the action.
- PASS. `npm test` 28/28 with the new `forgot-password.test.mjs` (CSRF required, unknown address answered alike
  without email, newest link only, redeem then sign in with the new password, 3-per-hour cap, invitees and deactivated
  accounts ignored, per-address 429; CEO reset: non-CEO and wrong password 403, stale version, CEO_FACTOR, factor and
  sessions removed, notice emailed, the person signs in with the password alone and can enroll again).
  `role-matrix.test.mjs` covers `resetUserFactor`; `invite-mail.test.mjs` the two new email texts. `typecheck`,
  `lint`, `contracts:check` PASS. Playwright 64/64 (`npm run test:browser`, 2026-12-11): CEO reset in People, password-only
  sign-in afterwards, Forgot password from the sign-in page.

## BE-AUTH-07 / Self-service two-factor reset (2026-12-11, Claude Code; contract 0.15.0)

- `POST /auth/mfa/reset` (`resetFactor`) lets an enrolled user replace their authenticator: password plus proof of the
  current factor, either a current code or an unused recovery code (consumed). It returns a new pending key. The old
  authenticator and recovery codes keep working until `POST /auth/mfa/confirm` succeeds with a code from the new key;
  confirmation then replaces the factor, deletes the old recovery codes, issues eight new ones and ends every session.
- A wrong code is `403 INVALID_FACTOR` (not 401, which would end the browser session); a wrong password `403 FORBIDDEN`;
  no factor `409 NOT_ENROLLED`. Besides the 5-per-minute password limit, 3 wrong codes per session per 15 minutes
  give `429 LIMIT`. Two-factor can be replaced but never switched off through the API.
- Lost phone and all recovery codes: the operator runs `operator.mjs enroll-mfa <email>`, which now replaces an
  existing factor (any account, including the production CEO), or the new `operator.mjs reset-mfa <email>`, which
  removes the factor so the person signs in with the password and sets it up again (refused for the production CEO).
  See [operations](operations.md).
- Settings → Security shows **Reset two-factor** once enrolled (Set up before). The low-recovery-code hint no longer
  points to an administrator reset that did not exist.
- PASS. `npm test` 25/25 with the new `mfa-reset.test.mjs` (wrong password, wrong code, recovery-code proof, old key
  valid until confirmation, restart replaces the pending key, old key and codes rejected afterwards, wrong-code
  limit) and `role-matrix.test.mjs` covering `resetFactor` for every role. `production.test.mjs` covers `enroll-mfa`
  replacing a factor and `reset-mfa` refusing the production CEO. `typecheck`, `lint`, `contracts:check` PASS. Playwright 64/64 (`npm run test:browser`) including the browser reset journey.

## BE-MKT-04 / Marketing notifications and live updates (2026-12-11, Claude Code; contract 0.14.0, migration 015)

- Marketing has its own event log and inbox (`marketing_events`, `marketing_notifications`), separate from software task notifications. Triggers refuse a marketing notification for a software account, and a software notification for a marketing account. The CEO (organization) may receive both.
- Each brand or task change writes one event inside the write transaction. Event types: `task_created`, `task_assigned` (owners changed), `status_changed` (with the new status), `task_updated`, `task_deleted`, `brand_assigned` (the brand is handed to a manager). Recipients are the task owners, creator, assigner and brand manager, never the actor and only active accounts. Owners who were just removed are told too.
- New operations: `GET /marketing/notifications` (`marketingNotifications`) and `POST /marketing/notifications/{id}/read` (`marketingReadNotification`); software accounts get 403. Items follow current visibility. Deletion and reassignment notices stay visible to their recipients, with `taskId: null` once the task cannot be opened.
- `GET /events` serves each department its own changes: `task.changed` for software, `marketing.changed {brandId, taskId}` for marketing tasks and brands the caller can see or was notified about, and both for the CEO. Marketing accounts no longer receive 403. The Last-Event-ID carries both cursors (`software-marketing`); software-only cursors keep the old form.
- PASS. `npm test` 24/24, including the new `marketing-notifications.test.mjs`: recipients, actor exclusion, per-recipient read, department isolation (API and database trigger), live `marketing.changed` on the owner stream and none on a software stream, and a removed owner's notice without a link. `marketing.test.mjs` now expects the stream for marketing accounts and 403 on `/marketing/notifications` for software roles. Migration 015 applies to a copy of the long-lived development database and passes the schema check.

## BE-AUTH-06 / A wrong second factor is reported as such (2026-12-11, Claude Code)

- Login with the right password and a wrong or reused code or recovery code now answers `401 INVALID_FACTOR`, not `UNAUTHENTICATED`. It is only reachable after the password is verified, so it reveals nothing that `MFA_REQUIRED` does not. It still counts as a failed sign-in for throttling. The sign-in page shows "That code was not accepted" on the code field instead of "The email or password is incorrect" (`session-flow.test.tsx`).

## BE-SEC-01 / Whole-app security hardening (2026-12-11, Claude Code; Codex unavailable)

A read-only review of all layers found no critical or high issues: no SQL injection, IDOR, cross-department leak, XSS or committed secret, and `npm audit` reports 0 vulnerabilities. These medium and low findings were fixed:

- **Self-approval (Medium).** `planTask` refuses to change the assignee while a task is in review (`409 TASK_IN_REVIEW`). Previously a lead or senior could hand their own reviewed task to a junior, or name themselves reviewer, then approve it. `createTask` lets only the CEO or a manager set `reviewRequired`, which matches `editTask`.
- **Uploads.** Uploading needs task-work rights (`canEdit`), not only visibility. Each person may use at most 256 MiB of the 1 GiB store. 30 uploads per minute per session.
- **Login throttling (Medium).** Only failed sign-ins (wrong password or factor) count against an account: 5 per address and 30 in all per 15 minutes, cleared on success. The per-address limit stays at 40 per minute. IPv6 clients are keyed by /64. When the limiter is full, it evicts the oldest bucket instead of refusing everyone. Argon2 requests wait up to 2 s for one of the 4 slots instead of failing at once.
- **Cookies.** Production uses `__Host-pm_session` and `__Host-pm_pre`, so no other `*.brandmatrix.net` site can plant them. Local HTTP keeps `pm_session` and `pm_pre`.
- **Account links (contract 0.13.1).** `InvitationDelivery.token` is optional. It is omitted when Gmail accepted the email, so a CEO never holds a usable reset or invite token for someone else. The UI shows the link only for `unconfirmed` and `manual`.
- **Jobs and disk.** CSV exports have 10 shared queue slots, and each person may hold at most 20 unexpired results. Backups have their own lane: one at a time, at most one every 10 minutes. A failed snapshot folder is removed. Only the newest 5 API-made backups are kept; nightly and pre-update backups are untouched.
- **Restore.** A backup must contain exactly the tables, indexes, triggers and views its migrations create (`schemaMatchesMigrations`), so a planted trigger is rejected even when the checksum matches. `PRAGMA secure_delete=FAST` is on.
- **Live updates.** At most 8 streams per account, within the global 64.
- **Edge and CI.** The Caddy container is read-only, `cap_drop: ALL` plus `NET_BIND_SERVICE`, with `no-new-privileges`. Verified with Docker: it starts, serves and sends the headers. New headers: Permissions-Policy, Cross-Origin-Opener-Policy and Cross-Origin-Resource-Policy. Source maps are stripped from the image. CI actions are pinned to commit SHAs (v4.4.0).
- **Frontend.** `safeNext` rejects control characters and backslashes and checks the resolved origin (`/\t/evil.example` was an open-redirect edge case).
- PASS. `npm test` 23/23 (new `security.test.mjs`: self-approval, review waiver, upload rights, failure-only throttling, backup lane, planted-trigger restore; all 3 fail on the previous code). `npm run typecheck`, `npm run lint`, `npm run contracts:check`. Web: `typecheck`, `lint`, `test` 164/164, `build`, `bundle:report` 186.4 KB of 250 KB. The schema check passes on the long-lived development database.
- PASS. Playwright 64/64 (`npm run test:browser`, 2026-12-11, with BE-MKT-04). PASS: the hardened edge serves production on the VPS (2026-12-11).
- Accepted or open. `style-src 'unsafe-inline'` stays in the CSP. Other processes on the shared VPS can reach loopback port 8082 with a forged `X-Forwarded-For`. Backups are unencrypted and on the same host until off-host copies exist. Base images are pinned by tag, not digest: pin the digests now running on the VPS. Protect `main` and `production` on GitHub (free for a public repository). There is no attachment-delete operation yet.

## BE-AUTH-05 / MFA enrollment time window (fixed 2026-12-11 by Claude Code; Codex unavailable)

- Defect: `confirmFactor` accepted only the code for the exact current 30-second step, while login accepts the previous, current and next step. A real user who typed a code near the end of its period, or whose phone clock was a few seconds off, got `403 INVALID_FACTOR` with the correct key. Each miss also used one of the 5 confirmation attempts, so after 5 misses even correct codes failed until setup was restarted. The E2E suite passed only because it computes the code at the moment it submits.
- Fix: `apps/api/domain.mjs` enrollment uses the same ±1 step window as login and stores the matched step as `last_step` (replay protection unchanged). No contract change.
- PASS. `npm test` (20/20), `npm run typecheck` and Prettier. `features.test.mjs` now confirms with the previous period's code and rejects one 3 steps old. Against the old code it fails with `INVALID_FACTOR`.
- PASS (2026-12-11). The owner enrolled a phone authenticator for the production CEO and signed in with it.

## BE-AUTH-04 / Password reset delivery and one active session per account

- PASS. Contract 0.13.0 and generated types are published locally at `e176b2b`. `npm run contracts:check`, `npm run typecheck`, `npm run typecheck --workspace @pm/web` and `npm run lint` passed.
- PASS. The 20-test API/SQLite suite covers simultaneous logins, password and MFA failures, cookie-sharing tabs, replacement notices on open SSE, stale logout, account isolation, idle timeout, populated migration and reset email delivery to the saved address through a test transport. Replacement lookup, login cleanup and expiry cleanup use indexed searches under `EXPLAIN QUERY PLAN`.
- PASS. Local `npm run bench` with migration 014 and 50 sessions. The 900-second mixed-role run completed 214,974 reads and 53,749 writes, with read/write p95 of 159.743/162.815 ms. The final 60-second manager run completed 19,539 reads and 4,885 writes, with p95 of 53.791/54.879 ms. Both runs overlapped on the Windows development host, reported zero workload errors, passed SQLite integrity and saw one setup login throttle each.
- NOT RUN. Actual reset delivery to an authorized test inbox, Claude's browser integration, migration on the target installation and human release review. Browser work includes same-profile tab binding, sign-out notices and reset delivery feedback. [Claude handoff](api-handoff.md)

## BE-INV-01 / Gmail invitations

- PASS. `npm run contracts:check`, `npm run typecheck`, `npm run typecheck --workspace @pm/web` and `npm run lint`. Contract 0.12.0 and generated types are published locally at `6fee527`.
- PASS. `npm test` passed 18/18. HTTP and SQLite tests cover the saved recipient, unconfirmed SMTP acceptance, explicit resend, stale versions and one-time redemption. The transport test checks TLS configuration and the message envelope with a test double. The role matrix passed 504 decisions across 84 authenticated operations.
- PASS. `npm run bench` completed the default 900-second local workload with 50 manager sessions, 308,395 reads and 77,098 writes. Read/write p95 was 51.647/55.775 ms, with zero workload errors, one setup login throttle and clean integrity. This benchmark measures API and SQLite load.
- PASS. `docker compose config --quiet` validated the production configuration with disposable settings.
- PASS. Gmail accepted the configured local sender credentials over TLS during authentication-only verification.
- NOT RUN. Live mail receipt and link redemption still require an authorized test recipient and an application URL reachable from their device.
- NOT RUN. Claude's authorized browser integration for delivery feedback and resend, deployment verification and human release review. [Claude handoff](api-handoff.md)

## BE-MKT-03 · Marketing hierarchy, task changes and workspace analytics

- PASS — Contract generation, `npm run contracts:check`, backend `npm run typecheck` and `npm run lint`.
- PASS — `npm test`, 14/14. Coverage includes scoped analytics in both departments, distinct shared-task totals, owner status/remarks/link edits, creator rights after transfer, stale and forbidden deletes, and foreign-key integrity across an upgrade with existing assignments and incomplete creation history.
- PASS — Local 60-second `npm run bench` with 50 software manager sessions. 20,251 reads and 5,063 writes, p95 39.583/42.815 ms, zero workload errors, one setup login throttle and clean integrity. This benchmark exercises the existing software workload.
- FAIL — Frontend typecheck against 0.11.0 flags unmapped role, specialty and status values and outdated task fixtures. Claude owns those changes, sidebar placement, chart rendering and browser tests. [Implementation and acceptance handoff](api-handoff.md)
- NOT RUN — Authorized browser acceptance for these changes, production analytics load and human release review.

## BE-PEOPLE-02 · Department-specific People management

- PASS — Contract generation, `npm run contracts:check`, backend `npm run typecheck`, `npm run lint` and `npm test` (13/13). The HTTP regression covers filtered pagination, CEO separation, domain/role mismatches, both directions of cross-domain role change, and same-domain promotion and specialty edits. Direct SQLite updates across domains also failed as expected.
- PASS — An isolated populated migration 011 database upgraded to 012 with existing CEO and software specialties, marketing ownership and a user session intact. Foreign-key check returned zero violations.
- PASS — `npm run bench` with `BENCH_SECONDS=60`, local Windows host and 50 sessions. 19,990 reads and 4,996 writes, p95 39.135/43.839 ms, zero workload errors, one setup login throttle and clean integrity.
- FAIL — `npm run typecheck --workspace @pm/web` reports three frontend integration errors covering the exhaustive specialty list, specialty labels and a test identity missing its domain. Claude owns the UI and fixture updates. [People implementation handoff](api-handoff.md)
- NOT RUN — Authorized browser verification of the new tabs and invitation flow, full reference-host benchmark and human release review.

## BE-MKT-01 · Marketing brand tracker and department access

- PASS — Contract generation, `npm run contracts:check`, `npm run typecheck` and `npm run lint`.
- PASS — `npm test`, 12/12. Tests include a populated software database upgrade, real SQLite, account invitation, multiple owners, independent status and progress, failed-write rollback, version conflicts, brand transfers and department access.
- PASS — Local `npm run bench` with `BENCH_SECONDS=60` on the Windows development host. The existing software workload ran 19,917 reads and 4,985 writes across 50 sessions. P95 read/write latency was 40.255/44.383 ms with zero workload errors, one setup login throttle and clean integrity.
- FAIL — `npm run typecheck --workspace @pm/web` reports three exhaustive-role errors in the role list and badge maps. Claude owns those changes. [Frontend implementation handoff](api-handoff.md)
- NOT RUN — Marketing browser acceptance, marketing-specific production load, full reference-host benchmark and human release review. Contract and generated types are available locally.

## BE-NOTIF-01 · Task move notification attribution

- PASS — `npm run contracts:check`, `npm run typecheck` and `npm run typecheck --workspace @pm/web`.
- PASS — `npm test`, 10/10. A Senior moved a task assigned to a Junior and the recipient's HTTP inbox returned the Senior's display name on that move.
- PASS — `npm run bench` with `BENCH_SECONDS=60` on the Windows development host. Across 50 manager sessions, 20,522 reads and 5,128 writes had p95 latencies of 37.247 ms and 40.287 ms respectively. Zero workload errors, one setup login throttle and clean integrity.
- NOT RUN — Claude's notification menu change and two-user browser acceptance. Human review and the full reference-host benchmark remain release gates. See the [frontend implementation handoff](api-handoff.md).

## Team Lead and staffing, contract 0.8.0

- PASS — Contract regeneration, `npm run contracts:check`, `npm run typecheck` and backend lint.
- PASS — `npm run bench` with BENCH_SECONDS=60 and BENCH_ROLE_MIX=mixed on the Windows development host. Fifty sessions across six roles completed 20,625 reads and 5,155 writes over 100,000 tasks. Read/write p95 was 25.263/25.791 ms, with zero workload errors, one setup login throttle and clean database integrity.
- PASS — `npm test` runs against real SQLite and HTTP, including a populated upgrade and recovery. The six-role matrix covers 492 decisions across 82 authenticated operations. HTTP checks exercise 260 project-scope and 50 organization-admin denials.
- FAIL — `npm run typecheck --workspace @pm/web` reports the missing `team_lead` label in `src/design-system/badge.tsx`. Claude owns the UI changes and the browser scenarios listed in the [API handoff](api-handoff.md).
- NOT RUN — Browser acceptance of the new staffing UI and the reference Linux host release rehearsal. Human release review remains pending.

The owner's six-role request amends the five-role baseline in sections 00/05/15B of the human-owned specification. The updated proposed role matrix is documented in [the API handoff](api-handoff.md) and [policy](security.md).

## CEO oversight and member selection, contract 0.7.1

- PASS — `npm run contracts`, `npm run contracts:check`, `npm run typecheck`, frontend workspace typecheck, and backend lint.
- PASS — `npm test` passed all 10 tests. On a manager-created project with the manager as its sole member, the CEO read the project. Both CEO and manager candidate queries returned the eligible developers and trainee, and searching for the CEO returned an empty page.
- PASS — One focused Playwright test against the production frontend preview and an isolated real API. The manager created a project and saw the Junior in Add member. The CEO was absent from the initial list and name search. A separate CEO browser session opened the project directly.
- PASS — `npm run bench` with BENCH_ROLE_MIX=mixed and BENCH_SECONDS=60 on the Windows development host exercised 50 sessions, 18,938 reads and 4,734 writes. Read/write p95 was 70.079/73.663 ms. One setup login was throttled. The workload recorded zero errors and SQLite integrity passed.
- NOT RUN for 0.7.1 — full browser suite and 15-minute target-host benchmark. Linux deployment, recovery and human release review remain pending.

| Gate | Result |
|---|---|
| Contract, build and dependencies | Contract drift, backend lint and core TypeScript checks passed. Release-input verification checked 415 locked dependencies. Production dependency inventory is in api-sbom.json. Online advisories were unreachable. |
| Tests | Ten backend tests passed, including real HTTP, SQLite and CLI processes. The role matrix exercised all 81 authenticated operations for five roles. HTTP checks separately verified 208 nonmember and 36 CEO-only denials. |
| Integrity | A populated upgrade retained project data, history and search. Migration checksum drift, stale writes, invalid references and conflicting transactions are exercised. The recovery drill verified an authenticated download after restore in 173 ms on a small local fixture. |
| Production process | Native bootstrap, CEO MFA, restart persistence, revoke-sessions, offline rotation and isolated operator restore passed. Compose merge validates. Docker daemon unavailable. |
| Frontend handoff | Claude reports 33/33 browser tests passed using the production frontend build and real 0.7.0 API on an isolated database, including invite redemption and password change at exactly 10 characters. |
| Publication | Shared artifacts are available locally. The managed .git directory prevents commits. No remote is configured. |

## Password change handoff

Contract 0.7.0 adds authenticated self-service password changes for all five roles. The minimum for new passwords is now 10 characters across change, invite/reset redemption and operator bootstrap. HTTP tests for each role reject 9 characters and accept 10. The frontend handoff and contract hash reflect this revision. The HTTP regression test confirms that successful changes revoke both active sessions, invalidate the previous password and allow a fresh login. The domain matrix passed 405 decisions. Backend lint, backend and frontend typechecks and generated contract drift checks passed. Claude verified the Settings form and second-browser session revocation against 0.7.0. The recorded load tests cover 0.6.0. See the [frontend implementation handoff](api-handoff.md).

## Findings and fixes

- Snapshot verification sets WAL mode on the isolated copy. Restore now publishes restored.sqlite only after database, attachment and manifest verification succeed. A corrupted attachment regression test checks the final path stays absent.
- The populated-schema upgrade test caught an ambiguous backfill column. The migration now retains historical board and search state.
- Pinned platform-specific build dependencies support Linux x64 glibc. Installation planning passed. The real container build remains a CI gate.
- Project capabilities, detailed validation errors, disposable role accounts and configurable preview Origin resolved the frontend handoff requests.
- Export snapshots use a separate reader. Project access changes invalidate downloads. A SQLite lease serializes installation maintenance with the API. Authorization, business writes and audit records commit in one transaction.
- The pre-upgrade snapshot and migration now share the same installation lease. The CLI test confirms a running API blocks upgrade before the backup directory is created, then verifies the offline path succeeds.
- Offline session-secret rotation preserves enrolled MFA, revokes sessions and rolls back when decrypting enrolled factors fails.

## Resume checkpoint

The previous long benchmark finished with 363,227 requests, p95 read/write 66.047/69.183 ms, clean integrity and zero workload errors. It started before migrations 008 and 009. The nine-migration 60-second confirmation also passed. The final-schema five-role run completed successfully with 134,042 requests in 300 seconds, read/write p95 22.111/25.535 ms, clean integrity and zero workload errors. The separate final-schema 900-second run exited successfully after 398,245 requests. Read/write p95 was 25.759/28.719 ms with zero workload errors and clean integrity. Both runs used 50 sessions, overlapped on the Windows development host and recorded one setup login throttle each. Raw results are in [benchmark-final.json](benchmark-final.json) and [benchmark-mixed-roles.json](benchmark-mixed-roles.json).

Remaining external gates include a writable Git checkout and remote, online advisory data, production-browser and Linux Compose execution, the 4 vCPU/8 GiB reference deployment, authenticated off-host backups, target RPO/RTO, and owner acceptance of business/access and retention policies. See [integration status](../integration-status.md) and [release evidence](../release-evidence.md).
## Hostinger shared VPS configuration

PASS. The merged Compose configuration publishes only 127.0.0.1:8082 and sets the HTTPS production origin. Bash syntax, contracts:check, typecheck and all 20 backend tests passed. The 60-second npm run bench completed 21,682 reads and 5,420 writes with zero workload errors and clean integrity.

Superseded 2026-12-11: CI runs the Linux Compose rehearsal on every push, and the VPS installation, DNS/TLS and the owner's production sign-in passed (see "Production deployment" above). [Deployment runbook](hostinger.md)
