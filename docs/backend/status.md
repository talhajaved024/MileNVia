# Backend status and resume checkpoint

Updated 2026-12-10. The backend lives in `apps/api`. Shared contract 0.13.0 is available in `packages/contracts/openapi.yaml` and `packages/contracts/generated/index.d.ts`. Claude owns the React application. Read Project_Management_SPEC.md fully before repository changes and observe Sections 00 and 15B.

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

NOT RUN. The local Linux Docker daemon was unavailable. The Linux CI container rehearsal, VPS installation, DNS/TLS and authorized production browser checks await owner review and rollout. [Deployment runbook](hostinger.md)
