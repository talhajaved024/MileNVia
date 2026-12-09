# Frontend implementation plan (Claude Code)

Owner: Claude Code · Spec: `Project_Management_SPEC.md` v2.0 · Contract consumed: `@pm/contracts` **0.8.0** (sha256 `a39b697a…`, 87 operations)
(sha256 `80d63a58…`, 85 operations; generated types in `packages/contracts/generated/index.d.ts`, read 2026-12-08).
Status of each item lives in [`status.md`](./status.md); this document is the plan.

## Guiding constraints

- Vertical slices per spec §14: a slice is done only when it works against the **real API** in a browser.
- Contract first: every call is typed from the generated `paths`; gaps go to [`handoff-requests.md`](./handoff-requests.md).
- No simulated behavior: an unbuilt or unsupported feature shows a `BlockedState` naming the slice or the contract gap.
  As of 0.7.0 no `BlockedState` remains in the product (only in the dev gallery).
- Budgets: initial JS ≤ 250 KB gzip, lazy routes, p75 LCP ≤ 2.5 s / INP ≤ 200 ms / CLS ≤ 0.1 (field metrics
  unverified until measured), view switch feedback < 100 ms.
- No new dependencies unless an installed package cannot do it. The board uses native pointer events, and the charts
  use hand-written SVG.

## Architecture summary

| Concern | Choice (see `adr/0001-frontend-stack.md`) |
|---|---|
| App | React 19, TypeScript 6 strict (+`noUncheckedIndexedAccess`), Vite 8, React Router 8 data router, lazy route modules |
| Server state | TanStack Query 5: scoped query keys, infinite queries over opaque cursors, `AbortSignal` cancellation, optimistic writes with snapshot rollback, SSE-driven invalidation with polling fallback |
| API | `src/api/client.ts` typed adapter over generated `paths` (JSON, multipart upload, byte download; 200/201/202 success typing); CSRF + Idempotency-Key per draft; normalized `ApiError` with the error-code catalog (0.6.0, plus the 0.7.0 password codes) |
| UI | Tailwind CSS 4 + CSS-variable tokens (light/dark, comfortable/compact), Radix primitives (Dialog, AlertDialog, Popover, Menu, Tabs, RadioGroup, Tooltip), Lucide icons, self-hosted Inter, container queries |
| Charts | `src/design-system/charts.tsx`: dependency-free SVG line, column and bar charts, built with the dataviz method (one axis, thin marks, keyboard/hover tooltip, data-table view) |
| Board DnD | Native pointer events with pointer capture on a 26 px grip, hit-testing by `data-column-id` / `data-card-id`, a keyboard pick-up/move/drop mode, and a "Move to" menu |
| Tests | Vitest + Testing Library + axe-core (unit/component), Playwright + @axe-core/playwright against the real API |

Source layout: `src/app` (providers, router, preferences), `src/api` (adapter, DTO aliases, keys, hooks: `queries`,
`tasks-extra`, `planning`, `account`, `live`), `src/auth` (login, redeem, recovery codes), `src/layout`,
`src/design-system`, `src/features/<module>`, `src/dev` (dev-only gallery).

## Slices

Legend: ✅ done and verified against the real API · 🟡 partial · ⏳ not started

### Phase 0–1: Baseline and foundation ✅
- **FE-P0-DOCS:** baseline documents.
- **FE-S1-TOKENS:** design tokens.
- **FE-S1-DS:** design-system components.
- **FE-S1-SHELL:** application shell.
- **FE-S1-AUTH:** sign-in and session.
- **FE-S1-CLIENT:** typed API client.

### Phase 2: Projects and tasks ✅
- **FE-S2-PROJECTS ✅**
  - List, create and edit through one form: name, description, status, dates, timezone, owner (CEO).
  - Per-field 400 mapping from `details`.
  - Overview: About panel, progress, milestones, members.
  - Archive.
  - Project capabilities gate the actions: `canCreateTask`, `canConfigureWorkflow`, `canPlanSprint`, `canManageSprint`, `canExport`.
- **FE-S2-LIST ✅**
  - URL-persisted server filters: `q`, state, assignee, sprint, due range, sort.
  - Columns: type, priority, assignee, due/overdue (in the project timezone), blocked.
  - Multi-select atomic bulk transition, prompting for a reason where the move needs one.
  - Mobile card list.
- **FE-S2-BOARD ✅**
  - Columns come from `/workflow`, and each column pages independently (`columnId`, rank order).
  - Pointer/touch drag, keyboard move, and a "Move to" menu, all calling `/move` with `beforeId`.
  - Drop targets limited to workflow edges ∩ `allowedStates`.
  - Optimistic update with rollback; focus is restored after a keyboard move.
  - Workflow editor (`configureFlow`): rename, reorder, add columns, transition matrix.
- **FE-S2-TASKDETAIL ✅**
  - Shared by the drawer and the full page.
  - Header: title edit (409-safe), watch, copy link, archive.
  - Review banner: approve, or request changes with a reason.
  - Properties: status, type, priority, assignee, reviewer, dates, estimate, sprint, milestone, labels, review-required, blocked reason, parent. Each is gated by a per-field capability.
  - Sections: description, subtasks, checklist, dependencies, attachments (.txt ≤ 1 MiB upload/download), threaded comments with @mentions, history, time (timer + manual log).
  - Unsaved-changes guard.
- **FE-S2-CALENDAR ✅**
  - Month grid by due date over a bounded `dueFrom`/`dueTo` window; agenda list in narrow containers.
- **FE-S2-TIMELINE ✅**
  - Six-week start → due bars with a today marker.
  - The window query respects the server's 366-day range cap.

### Phase 3: Planning and collaboration ✅
- **FE-S3-HOME ✅**
  - Counts, queues, review queue (`/me/reviews`), activity feed (`/me/activity`), CEO overview.
  - My Work: URL filters (state, due range) and sort.
- **FE-S3-SEARCH ✅**
  - Server-side search, debounced and cancelled, scoped to what the user can see.
- **FE-S3-NOTIFY ✅**
  - Inbox popover: unread badge (label-in-name), optimistic read, task titles via the task API.
  - SSE `/events` mounted once in the shell: `resync` refetches active queries; `task.changed` coalesces invalidations; backoff, with a live/polling indicator and bounded polling fallback.
- **FE-S3-SPRINTS ✅**
  - Project Sprints tab and cross-project Planning page.
  - Create/start/close, with carry-over to a planned sprint or the backlog.
  - Add/remove tasks, burndown (remaining vs ideal), milestones, capacity.
- **FE-S3-REPORTS ✅**
  - Metrics for a from/to range (≤ 1 year): completed, overdue, time, mean cycle.
  - Throughput columns (daily, or weekly beyond 62 days), workload bars, completion by project.
  - CSV export job: 202 → poll `/jobs/{id}` → download; handles `EXPORT_EXPIRED`.
- **FE-S3-PREFS ✅**
  - Theme, density and timezone synced through `/me/preferences` with `expectedVersion`.
  - The account copy is adopted on sign-in; a local cache exists only for pre-paint.
- **FE-S3-ADMIN ✅** (shown only with `canManageUsers`)
  - Invite with a one-time link.
  - Role change, deactivate, reset link.
  - Audit log, storage usage, backup job.
- **FE-S3-MFA ✅**
  - Login `MFA_REQUIRED` → code or recovery-code step.
  - Enrollment: password → key (and `otpauth://` link) → confirm.
  - Recovery codes on a public page, because confirming revokes all sessions; the codes are kept in memory only.
- **FE-S3-REDEEM ✅**
  - Public `/redeem`: the token is removed from the address bar on load; password must be 10–256 characters (code points; contract 0.7.0, `src/auth/password-policy.ts`).

- **FE-S3-STAFFING ✅** (contract 0.8.0)
  - Sixth role, Team Lead. Primary specialty, shown separately from the role: set at invite, then set, changed or cleared in Admin; also shown in Settings, rosters and pickers.
  - Project Team Lead: assign, replace (confirmed first, `REASSIGN_FIRST`) and clear through `purpose=lead` + `editProject`. The CEO can choose the lead when creating a project.
  - Staffing picker: `canAddMembers`, specialty and other-project counts, manager approval vs. a confirmed shared assignment (`canShareStaff`), `STAFFING_APPROVAL_REQUIRED`.
  - Delivery gates: milestones and labels use `canManageSprint`; reviewer options follow server eligibility (lead included).

### Phase 4: Hardening ⏳
- Screen-reader passes (NVDA/VoiceOver).
- 200% zoom audit.
- Render profiling of large boards/lists, with virtualization if needed.
- Lighthouse lab metrics on a throttled mobile profile.
- Offline/slow-network and 429/503 retry UX exercised in a browser.
- Five-role release scenario as a single E2E.

### Phase 5: Release ⏳
- Production build served through Codex's reverse proxy.
- Smoke E2E on a clean install.
- Screenshot set and UX guide.

## Risks and dependencies

| Risk | Mitigation |
|---|---|
| Contract evolves quickly (0.1.0 → 0.7.0) | Types regenerate into the build, so `tsc -b` fails on drift. The sync check runs at session start (CLAUDE.md). |
| No GET for a running timer | The UI tracks a timer it started in this tab and reconciles through `TIMER_ACTIVE`/`NO_TIMER` codes. A timer started elsewhere shows up when Start returns `TIMER_ACTIVE`. |
| No endpoints to remove labels or dependencies, or to delete workflow columns | The UI does not offer these actions; the editor says that saved columns cannot be removed. |
| Large boards | Per-column cursors (25 per page) are in place. Virtualization will be considered after profiling (Phase 4). |
