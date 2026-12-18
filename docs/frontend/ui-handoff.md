# UI handoff: screens, operations, states, tokens and evidence

Owner: Claude Code · Contract: `@pm/contracts` **0.21.1** (sha256 `9b6b9d1e…`) · Updated 2026-12-18 (themed pickers,
§1b; database-backed choices, §1a; Bug Reporter and the six-box two-factor challenge on 0.20.0; older sections keep the version they were
written for).
Status per requirement: [`status.md`](./status.md). Gaps: [`handoff-requests.md`](./handoff-requests.md). Code: `apps/web/src`.

## 1. Screen → operation map

All calls go through `src/api/client.ts`, typed from `paths`. Hooks live in `src/api/{queries,tasks-extra,planning,account,live}.ts`
and `src/auth/session.ts`; the marketing tracker's in `src/api/marketing.ts`. Writes send `expectedVersion` from the last server entity. Creates send one `Idempotency-Key` per draft.
No screen shows a `BlockedState` in 0.11.0.

| Route / screen | Operations | Capability gating |
|---|---|---|
| `/login` | `GET /auth/csrf`; `POST /auth/login` (+ `otp` after `401 MFA_REQUIRED`) | — |
| `/redeem?token=` (public) | `GET /auth/csrf`, `POST /auth/redeem` | Token removed from the URL on load |
| `/forgot-password` (public, 0.16.0) | `GET /auth/csrf`, `POST /auth/forgot-password` | Same "Check your email" confirmation for any address; 429 → wait message. Opened from **Forgot password?** on `/login`, which passes the typed email |
| `/mfa/recovery-codes` (public) | — (codes handed over in memory from enrollment) | Redirects to `/login` without codes |
| Session, shell | `GET /auth/me`, `POST /auth/logout`, `GET /events` (SSE), `GET /notifications`, `POST /notifications/{n}/read`, `GET /tasks/{t}` (titles) | Admin nav only with `canManageUsers`. SSE, notifications, search and Ctrl+K only with `canAccessSoftware` (missing = true). Workspace switcher only with both `canAccessSoftware` and `canAccessMarketing` (CEO) |
| Software routes (`/`, `/my-work`, `/projects/**`, `/tasks/:id`, `/planning`, `/reports`) | — (`RequireDepartment software`) | Without `canAccessSoftware`: redirect to `/marketing` |
| `/marketing` Brand tracker | `GET /marketing/brands` (25/page, LoadMore), `GET /marketing/brands/{b}/tasks` (50/page per brand), `POST /marketing/brands` (`Idempotency-Key`; department Manager and CEO add `managerId` from `GET /marketing/people?purpose=manager`), `PATCH /marketing/brands/{b}` (`expectedVersion`, `name`; `managerId` = transfer), `POST /marketing/brands/{b}/tasks` (`Idempotency-Key`; `ownerIds` from `GET /marketing/people?purpose=owner`) | `canAccessMarketing` (else *Not available*); *New brand* with `canManageMarketing`; *Add task* / *Edit brand* with `MarketingBrand.canManage`; manager picker and transfer with `Identity.canOverseeMarketing` (0.11.0) |
| Tracker row sheet `/marketing?task=` | `GET /marketing/tasks/{t}`, `PATCH /marketing/tasks/{t}` (`expectedVersion` + only edited fields; `ownerIds` replaces the list, max 25; owner search `GET /marketing/people?purpose=owner&forTask={t}`), `DELETE /marketing/tasks/{t}` (`{expectedVersion}`, after a confirmation naming code and title) | Planning fields with `MarketingTask.canManage`; progress, status, completion date, remarks, link with `canUpdateProgress`; *Delete* with `canDelete` |
| `/analytics`, `/marketing/analytics` | `GET /analytics/software`, `GET /marketing/analytics` (`limit=25`, `cursor`); first item of each workspace's sidebar | software / marketing access; the server scopes the counts by role |
| `/` Home | `GET /dashboard`, `GET /dashboard/company` (CEO), `GET /me/work` (queue, overdue, next 7 days), `GET /me/reviews`, `GET /me/activity`, `GET /projects`, `GET …/reports/progress` | — |
| `/my-work` | `GET /me/work` (`state`, `dueFrom`, `dueTo`, `sort`; URL-persisted), `GET /me/reviews`, `POST /tasks/{t}/transition` | `Task.canTransition`, `allowedStates` |
| `/projects` | `GET /projects`, `POST /projects` (CEO may include `teamLeadId`, chosen from `GET /users`) | `canCreateProject`, `canManageUsers` |
| Project hub / overview | `GET /projects/{p}`, `PATCH /projects/{p}` (edit dialog; never sends `teamLeadId`), `POST …/archive`, members (`GET`, `POST`, `…/remove`), `GET`/`POST …/milestones`, `GET /users` (owner picker, CEO) | `canManage` (edit, archive, remove; never for owner/lead), `canManageSprint` (milestones), `canManageUsers` |
| Overview → **Team Lead** (Assign / Change / Remove) | `GET …/member-candidates?purpose=lead`, `PATCH /projects/{p}` `{expectedVersion, teamLeadId}` (`null` clears). Replacement is confirmed first; `409 REASSIGN_FIRST` is shown inline | `canAssignLead` |
| Overview → **Add member** (staffing picker) | `GET …/member-candidates?purpose=team` (role, specialty, `activeProjectCount`), `POST …/members`. A positive count needs `canShareStaff` and an inline shared-assignment confirmation, otherwise "Manager approval required". `409 STAFFING_APPROVAL_REQUIRED` refetches candidates | `canAddMembers`, `canShareStaff` |
| `…/list` | `GET …/tasks` (`q`, `state`, `assigneeId`, `sprintId`, `dueFrom`, `dueTo`, `sort`), `POST …/tasks`, `POST …/tasks/bulk`, `POST /tasks/{t}/transition` | `canCreateTask` |
| `…/board` (`?board=tasks\|bugs`, 0.22.0) | `GET …/workflow`, `PATCH …/workflow`. **Tasks:** `GET …/tasks?board=tasks&columnId=&sort=rank` per workflow column, `POST /tasks/{t}/move` (`columnId`, `beforeId`, `reason`). **Bugs:** `GET …/tasks?board=bugs&state=&sort=rank` per `bugStates` entry (own cursor each); a status change without a position is `POST /tasks/{t}/transition` (`state`, `expectedVersion`, `reason` to return to In Progress from Resolved or Closed); placing a card before another or reordering in a lane is `POST /tasks/{t}/move` with that card's workflow `columnId` and `beforeId`. Destinations are `Task.allowedStates` that the bug vocabulary lists, for the menu, keyboard and pointer alike; Cancelled is never offered. The switch is built from the `boards` catalog; without `boards` or `bugStates` the page shows "did not load" with Try again and requests nothing | `canConfigureWorkflow` (Tasks view only), `Task.canTransition` |
| `…/calendar`, `…/timeline` | `GET …/tasks` with a bounded `dueFrom`/`dueTo` window (≤ 366 days) | — |
| `…/sprints`, `/planning` | `GET`/`POST …/sprints`, `…/start`, `…/close` (`carryTo`), `GET …/sprints/{s}/burndown`, `PATCH /tasks/{t}/plan` (`sprintId`), `GET …/capacity`, milestones | `canManageSprint`, `canPlanSprint` |
| `/reports` | `GET …/reports/metrics?from&to`, `GET …/reports/progress`, `POST …/exports` (202) → `GET /jobs/{j}` → `GET /jobs/{j}/result` | `canExport` |
| Task drawer `?task=` / `/tasks/:id` | `GET /tasks/{t}`, `PATCH /tasks/{t}` (title, type, description, start date, blocked reason, review required), `PATCH /tasks/{t}/plan`, `POST …/transition`, `POST …/review`, `POST …/archive`, `GET`/`POST`/`DELETE …/watch`, labels (`GET`/`POST …/labels`, project labels + create), checklist (list/add/check), subtasks (create + plan `parentId`), dependencies (list/add), attachments (multipart upload/byte download), comments (`parentId`, `mentionIds`), `GET …/history`, time (`timer/start`, `timer/stop`, `POST …/time`, list) | Per-field `canEdit`, `canAssign`, `canSetDates`, `canSetReviewRequired`, `canReview`, `canArchive`, `canComment`, `canTransition` |
| `/settings` | `GET`/`PATCH /me/preferences`, `GET /auth/mfa`, `POST /auth/mfa/enroll`, `POST /auth/mfa/reset` (`resetFactor`, 0.15.0: **Reset two-factor** once enrolled), `POST /auth/mfa/confirm`, `POST /auth/password` (`changePassword`, 0.7.0) | — |
| `/admin` → People (`?tab=users&dept=software\|marketing`) | `GET /users?domain=organization\|software\|marketing&limit=25` (one list and cursor each), `POST /users/invite` (`domain` + that domain's `role` and optional `specialty`; CEOs only from the Organization section), `POST /users/{u}/role` (same domain only), `PATCH /users/{u}/specialty` (the saved domain's specialties or `null`), `POST /users/{u}/resend-invite` (`{expectedVersion}`, 0.12.0), `POST /users/{u}/password-reset` (`{expectedVersion}`, reset email, 0.13.0), `POST /users/{u}/mfa-reset` (`{expectedVersion, password}`, 0.16.0) | `canManageUsers`; *Resend invitation…* only with `User.canResendInvite`; *Reset two-factor…* only with `User.mfaEnrolled`, never for a CEO or yourself |
| `/admin` (Audit, System) | `GET /users` (unfiltered, audit names), `PATCH /users/{u}/specialty` (`changeSpecialty`; set, change or clear), `…/deactivate`, `…/password-reset`, `GET /admin/audit`, `GET /admin/storage`, `POST /admin/backups` (202) → `GET /jobs/{j}` | `canManageUsers` (route redirects otherwise) |
| Command palette (Ctrl/Cmd+K) | `GET /projects?q=`, `GET /search` | — |
| `/bugs` (0.20.0) | `GET /bugs/projects?limit=100` (`bugProjects`, every page). With exactly one project it opens `/bugs/:projectId` directly; with none it says a manager or the CEO adds the reporter first | `Identity.canReportBugs`; anyone else sees "Not available" |
| `/bugs/:projectId` | `GET /bugs/projects/{p}/reports?limit=25` (`myBugReports`, own reports only, newest first): `KEY-n`, title, feature, submitted time, "Evidence attached", status chip in the bug vocabulary, "Assigned to `assigneeName`" (never inferred), comment count linking to the report's discussion, automatic closure time. Nothing links to internal tasks or files | Membership: 404/403 or a project missing from `bugProjects` shows "This project is no longer available" and drops its cached reports |
| `/bugs/:projectId/reports/:reportId` (0.22.x) | The report comes from the `myBugReports` list cache (pages are walked until it is found; there is no single-report read). `GET /bugs/projects/{p}/reports/{r}/comments?limit=25` (`bugComments`, oldest first, Load more, Refresh button, refetch on focus), `POST` the same URL (`commentOnBug`: `body`, optional `parentId`, `X-CSRF-Token`, a UUID `Idempotency-Key` kept for a resubmission of the same text), `POST …/reopen` (`reopenBug`: `expectedVersion` from the report and `reason`; no separate comment). Shows status in the bug vocabulary, the server's `assigneeName`, the automatic closure time and the thread with `authorName` and nested replies; a reply whose parent is not loaded is kept and marked. No status, assignment, close or mention control | `Identity.canReportBugs`; **Reopen bug** only with `BugReport.canReopen === true`; 404/403 shows "no longer available" |
| `/bugs/:projectId/new` | `POST /bugs/projects/{p}/reports` (`reportBug`): one `multipart/form-data` request with `feature`, `title`, `description` and at most one `file`, sent with `X-CSRF-Token` and a UUID `Idempotency-Key` that is reused only to resubmit an unchanged draft. The description is "Steps to reproduce / Expected result / Actual result" joined as labelled sections | Same as above. The form is locked while sending; success replaces the draft with the server's report and shows a banner on the list |
| Sign-in challenge (0.20.0 UX) | `POST /auth/login` with `otp`: six digits from the six-box field (sent automatically once), or a recovery code from the separate mode | — |
| `/__dev/ui` | Design-system gallery, **development builds only** | — |

## 1a. Vocabulary inventory: screen → catalog group or scoped endpoint (0.21.x)

Rule (owner, 2026-12-18; CLAUDE.md "Database-driven data"): every list, label, order, limit, file type and eligibility
choice comes from `GET /lookups` (loaded once per identity by `useLookups`, provided by `LookupsGate`, read with
`useCatalog()`) or from the scoped endpoint for the records. Only icons, tones, colours and hint text may be keyed by
code, and they never generate choices. An unknown code shows its raw value; a saved value the catalog dropped stays
visible as a disabled "(no longer available)" option (`catalogChoices`, §1b) and is never submitted again.

| Screen / control | Catalog groups | Records from |
|---|---|---|
| App shell | whole catalog (gate: loading status; alert with Retry and Sign out; no fallback) | `/lookups` |
| Status, priority, type badges; board columns; calendar and timeline chips | `taskStates`, `taskPriorities`, `taskTypes` | tasks, workflow |
| Task properties (type, priority, assignee, reviewer, labels) | `taskTypes`, `taskPriorities`, roles `canBeAssignee`/`canBeReviewer`, `labelColors` (no preselected colour) | project members, project labels |
| Create task | `taskTypes` (none preselected; omitted unless chosen), roles `canBeAssignee`/`canBeReviewer` | project members |
| State menu, bulk move | `taskStates` order and labels | `Task.allowedStates` (bulk: the states every selected task allows) |
| Task filters (list, board, calendar) | `taskStates`, `taskSorts`, `sprintStates` label, roles `canBeAssignee` | members, sprints |
| Workflow editor | `taskStates` (a new column has no category until chosen) | workflow |
| My Work | `myWorkStates` (filter and grouping order), `myWorkSorts` | `/me/work`, `/me/reviews` |
| Project create/edit, overview | `projectStatuses` (create: "Not set", omitted), `timezones` (a saved legacy zone kept), role labels | `/users` (owner picker, HR-0018), `member-candidates?purpose=lead` (Team Lead, overview) |
| Sprints | `sprintStates` labels and order | sprints |
| Calendar headings | `weekdays` (by ISO code of each column's date) | — |
| Reports range shortcuts | `reportRanges` (code = inclusive day count) | metrics |
| Analytics | `taskStates` / `marketingStatuses` order and labels (series colours keyed by code) | analytics rows (personal wording from rows, HR-0018) |
| Marketing tracker, sheet, new task | `marketingStatuses`, `marketingPriorities`, `limits.marketingOwners` | brands, `/marketing/people` |
| Notifications | `marketingStatuses` labels | notifications |
| People (sections, tabs, invite, role change, specialty) | `domains` (`isDepartment`), `roles` (`shortLabel`, `acceptsSpecialty`, `canBeAssignee`), `specialties` | `/users?domain=` |
| Add member | roles `canBeAssignee` (no workload ⇒ plain add) | `member-candidates` |
| Settings | `domains`, `specialties`, `themes`, `densities` (hints keyed by code), `timezones` | `/me/preferences` |
| Bug report form | `bugEvidenceTypes`, `limits.bugFeature/bugTitle/bugDescription/bugFileMinBytes/bugFileMaxBytes` | bug projects, reports |
| Project board switch and bug lanes (0.22.0) | `boards` (switch, order, labels), `bugStates` (lanes, order, labels) | `Task.allowedStates`, `Task.board`, workflow columns (Tasks view) |
| Status of a bug anywhere (chips, state menu, bulk bar, history, schedule, sprint list, reporter pages) | `bugStates` when `Task.board` is `bugs` (or on reporter pages), otherwise `taskStates` | `Task.board`, `BugReport.state` |
| Assignee name (board card, task list, task detail, reporter pages) | — | `Task.assigneeName` / `BugReport.assigneeName`, falling back to the member roster |
| Task attachments | `taskAttachmentTypes`, `limits.taskFileMaxBytes` | attachments |

Navigation names ("Software", "Marketing", "Bugs" workspaces) are app areas gated by `Identity` capabilities, not
catalog vocabulary. The development gallery (`/__dev/ui`) makes no API calls and shows a note instead of catalog badges.

## 1b. Pickers and selection controls (React Aria, 2026-12-18)

Built on `react-aria-components` 1.23.0 and `@internationalized/date` 3.12.4 (installed by Codex,
`docs/backend/claude-themed-controls.md`). There are no native `<select>`, `<datalist>` or date/time inputs left:
`node scripts/audit-web-controls.mjs --check` exits 0. The two file inputs (bug evidence, task attachments) stay native
behind their "Choose file…" buttons. All options are data from the catalog or from scoped endpoints (§1a); the
components never invent, reorder or preselect a choice.

| Component (`src/design-system/`) | Use | Behaviour |
|---|---|---|
| `ChoiceField` (`choice.tsx`) | short and medium lists: statuses, priorities, types, roles, departments, specialties, sprints, milestones, sorts, carry-over | button + listbox; the label, value, placeholder, hint and error are wired by React Aria; `''` is a real "Any / Not set / Unassigned" option distinct from nothing chosen (`withNone`); `size="sm"` + `hideLabel` for toolbars |
| `ComboField` (`combo.tsx`) | long or growing lists: time zones, project owners, assignees and reviewers, marketing managers, project switchers | type to filter (accent- and case-insensitive); only listed ids can be chosen, abandoned text restores the chosen label; distinct loading (disabled, "Loading…"), failed (alert + Retry) and no-match states |
| `catalogChoices`, `withNone` (`catalog-choices.ts`) | catalog group → options | server order and labels; a saved code the catalog dropped is listed first, disabled, "(no longer available)" |
| `DateField`, `DateRangeField`, `DateTimeField` (`date-field.tsx`) | create/edit dialogs, filters, report range, manual time | segment entry plus a Monday-first calendar popover with named Previous/Next and today marked; values are `YYYY-MM-DD` (no time-zone shift); Clear when optional; `min`/`max` cross-limits; a range is applied only when both ends are chosen (both URL values change together); manual time is wall time in the profile zone, labelled with it, and a time skipped by a clock change is refused |
| `CommitDateField` | task property dates (save on change) | typing and browsing never save; one save on a calendar pick, Enter, Clear or leaving the field with a new date, after validation; Escape restores the saved date |
| `Checkbox`, `SwatchRadioGroup` (`checkbox.tsx`) | bulk selection (with indeterminate "select all"), workflow transitions, checklist, review required, recovery-codes confirmation; label colours | drawn box with check/minus icons over the real input; swatches are radios named by the colour's catalog label |

**Inside modals.** `DialogContent`, `ConfirmDialog` and `Sheet` render a click-through, full-viewport layer inside their
content and provide it as the popover container (`overlay-container.tsx`). Popovers therefore stay inside Radix's focus
trap and outside-press boundary, and React Aria keeps them on screen (a popover rendered directly in the offset drawer
was clamped wrongly and ran off the right edge; found by `controls.spec.ts`). Dialogs are centred with `inset-0 m-auto`
instead of a translate transform, which would re-anchor that layer. The modal's Escape is held back while a picker
popover is open or a date field has an unsaved draft: the first Escape closes the list or discards the draft, the next
closes the modal. Focus returns to the picker's trigger when the popover closes (Radix would otherwise leave it on the
dialog container). The required asterisk sits outside the `<Label>` element, so a field's name stays "Timezone", not
"Timezone *", while React Aria hides the rest of the form behind an open list.

**Changes in behaviour.** Closing a sprint now defaults to "Return to the backlog" rather than silently preselecting the
next sprint. Saved time zones that the catalog no longer lists, in Settings and project edit, are shown disabled
rather than offered again.

**Tests.** `src/design-system/pickers.test.tsx` covers the listbox order, selected and disabled options, "Any" versus
nothing, keyboard use with focus return, use inside a dialog (axe), combobox filtering and restore, loading and Retry,
leap-day and clear round trips, a Monday-first calendar pick, and the committing date field (no save while typing, one
save on Enter, Escape restore, validation, draft Escape inside a modal). Component tests drive the pickers through
`src/test/pickers.ts`, and browser specs through `tests/e2e/pickers.ts` (`choose`, `pickerOptions`,
`expectPickerValue`, `setDate`, `tick`). Neither helper uses React Aria's hidden native `<select>`.

## 2. UI state matrix

| State | Implementation |
|---|---|
| Loading | `Skeleton`/`ListSkeleton` with `role=status` and labels. Buttons show `loading`. Lists keep previous data while filters change (`keepPreviousData`). |
| Empty | `EmptyState` with a next action the user's capabilities allow. Filtered-empty states offer "Clear filters". |
| Error | `ErrorState` via `describeError`: class copy plus **code-specific copy for the whole catalog (0.6.0 codes plus 0.7.0 `INVALID_CURRENT_PASSWORD` and `PASSWORD_UNCHANGED`)** (e.g. `TIMER_ACTIVE`, `REVIEW_REQUIRED`, `DEPENDENCY_CYCLE`, `COLUMN_MISMATCH`, `EXPORT_EXPIRED`). Writes are never auto-retried. |
| 400 | `fieldErrors()` maps `"/a/0/b: keyword"` details to inline field messages (project, task, sprint, invite forms); root errors go to a form alert. |
| 401 | The global listener clears the cache and redirects to `/login?next=`. `useIdentity` keeps the last identity for the teardown render. `MFA_REQUIRED` triggers the code step. |
| 403 / 404 | "Not available" state with no data leakage. |
| 409 | `STALE_VERSION`: "Changed by someone else". User text is kept and the entity refetched. Workflow and account conflicts use catalog copy. Staffing (0.8.0): `STAFFING_APPROVAL_REQUIRED` explains that someone was staffed elsewhere in the meantime and refetches candidates; `USE_LEAD_ASSIGNMENT` points to the Team Lead control; `REASSIGN_FIRST` on lead replacement is shown inline in the dialog. |
| Optimistic writes | Transition, board move (per-column caches, insertion at `beforeId`), checklist check, watch and notification read update immediately, roll back from snapshots and reconcile with the committed entity. |
| Analytics (0.11.0) | Loading skeletons; error with retry; *No tasks to chart yet* when `total` is 0; *No assigned work* when every task is unassigned; *More people* pages the bars while the overview keeps the newest totals; personal wording ("Your work") for juniors, trainees and contributors. A 403/404 uses the normal access states. |
| Tracker delete (0.11.0) | Hidden without `canDelete` and while edits are unsaved; confirmation; 409 → "Changed by someone else", row reloaded, sheet stays open; 404 → "no longer available"; success → toast, sheet closes, brands/rows/analytics refresh. |
| People by department (0.10.0) | Organization (CEOs) is a separate section; Software Development and Marketing are tabs, each its own paged list (25) with its own cursor; the open tab is in the URL. The department is shown read-only and never offered as an edit. A pre-0.10 producer without `domain` falls back to the role's domain. Errors: `DOMAIN_ROLE_MISMATCH` at the invite role, `INVALID_SPECIALTY` at the specialty, `DOMAIN_ROLE_LOCKED` as a permanent restriction. |
| Invitation delivery (0.12.0) | `accepted`: invite dialog closes, success toast naming the address, no link. `unconfirmed`: *Email delivery not confirmed* dialog explaining the person was registered, with the copyable link. `manual`: the one-time link dialog. Pending invitees show *Invitation pending* (not *Deactivated*) and offer only *Resend invitation…*, which confirms that the previous link stops working. `STALE_VERSION`/`INVITE_NOT_PENDING` close the confirmation and reload People; a lost response reloads People and warns that the write may have committed. Never retried automatically. |
| Password reset email (0.13.0) | *Send password reset email…* confirms that an earlier reset link stops working. `accepted`: toast "Gmail accepted the password reset email for &lt;name&gt;.", never the link. `unconfirmed`: *Email delivery not confirmed* dialog ("The password reset was created…") with the link. `manual`: *Password reset link for &lt;name&gt;*. A 429 disables invite, resend and reset for `Retry-After` seconds. |
| One live session (0.13.0) | Another login of the same account ends this tab: sign-in shows "You were signed out because your account was signed in somewhere else." (role=alert), which persists across refresh until the next explicit sign-in. Account menu *Sign in again…* opens the form in a signed-in tab with "You are signed in as … Stay signed in". Checks: event stream (software), focus/visibility, cross-tab broadcast, 30 s visible-tab poll otherwise. |
| Department access (0.9.0) | A marketing-only account never sees software navigation, search, notifications or the dashboard, and no software request is made for it (no SSE). Opening a software URL redirects to `/marketing`; a software account opening `/marketing` gets *Not available*. |
| Tracker values (0.9.0) | `null` renders as an empty cell (never "—" or "N/A"); `0` progress shows "0%"; status and priority chips have icon + text; Completed may sit at any progress with a blank completion date. Links render only for plain http(s) URLs, `target=_blank rel="noopener noreferrer"`, with "(opens in a new tab)". |
| Tracker conflicts (0.9.0) | `STALE_VERSION`: the row is refetched, the person's edits stay on top with an alert, and saving again sends the diff against the new version. 404/403 on a row: "This task is no longer available" (transfer, reassignment, removed owner), the task query is dropped and brands are refetched. 0.9.0 field codes map to fields; `REASSIGN_FIRST` on a row points at the owners, on an account says to hand off brands and open tracker work. |
| Notifications (0.8.1) | Each inbox item reads "**<actorName>** <event phrase>", then `KEY-n title`, then the relative time. The name is plain React text; a blank name shows "Someone". The popover dialog is labelled by its "Notifications" heading. Opening an item marks it read (optimistic) and navigates to the task. |
| Live updates | One SSE stream: `resync` → refetch active queries; `task.changed` → coalesced (600 ms) invalidation of that task's views. On close: backoff 2 s → 60 s, "Polling" indicator and a 60 s bounded refetch of notifications. |
| Unsaved edits | A single `useBlocker` + `beforeunload` guard, fed by title, description and comment drafts, and by the tracker row sheet (closing it with edits asks first). |
| Async jobs | CSV export and backup poll `/jobs/{id}` with backoff (1 s → 5 s) until done or failed. Download errors map `EXPORT_EXPIRED`. |
| Bug report submission (0.20.0) | Client checks match the server: trimmed single-line feature (≤120) and title (≤200) and a description of ≤4,000 code points without control characters. Evidence must be a real PNG or JPEG (signature checked) or strict UTF-8 text, 1–4,999,999 bytes, and is renamed to `screenshot.png`, `screenshot.jpg` or `snippet.txt` so local file names never leave the browser. Server errors: `INVALID_FILE` (400/413) and `STORAGE_LIMIT` show at the attachment; `INVALID_MULTIPART` and `KEY_REUSED` (a new key, then submit again) show in the form alert; 429 disables Submit for `Retry-After` seconds; a lost answer or 5xx keeps the draft and says resubmitting unchanged is safe (same key, server replay). Leaving a started draft asks "Discard this bug report?". |
| Two-factor challenge (0.20.0 UX) | One real `<input inputmode=numeric autocomplete=one-time-code>` drawn as six boxes; letters or a seventh digit are refused whole, never clipped. Six ASCII digits submit once from the input event; a synchronous guard covers Enter and Verify too. `INVALID_FACTOR` empties the field, refocuses it and shows the error, with no retry. A lost answer says sign-in was not confirmed and waits for the person. 429 disables Verify for `Retry-After` seconds. An expired pre-session token returns to the password step with the password cleared. Switching to or from recovery-code mode clears both codes. |
| Two-factor hint removed (2026-12-18) | The line under the six boxes ("Signs in as soon as all 6 digits are in…") is gone with nothing in its place. The input has no `aria-describedby` until a validation error exists, then it points at the error only. Auto-submit, Verify, errors and recovery codes are unchanged. |
| Bug board (0.22.0) | Tasks/Bugs switch (`aria-pressed` buttons from the `boards` catalog; the choice is `?board=` and survives reload). Bug lanes are the `bugStates` entries with their labels; each pages on its own. Lanes a card may not enter dim while it is dragged and are skipped by the arrow keys. A status change to In Progress from Resolved or Closed opens "Reopen bug" and sends nothing until a reason is given. Optimistic move with rollback; any failed move restores the snapshot and refetches every lane of the project, so both columns show the server's order after a conflict. A card shows the assignee's name next to the avatar and "Closes automatically <date, time>" in the profile time zone while `autoCloseAt` is set. Missing `boards`/`bugStates`: alert with Try again (refetches `/lookups`), no lanes, no requests. |
| Assignee and closure display (0.22.0) | Board card, task list (also the narrow layout), task detail and the reporter's pages show `assigneeName` from the server; the roster is only a fallback, so a reporter who is not in the assignee choices is still named. The task detail's assignee picker lists the current assignee even when they are not an eligible choice. Task detail shows a status line "Resolved. Closes automatically on … unless it is closed or reopened first." |
| System history (0.22.0) | `actorId: null` renders the actor as "System". `autoCloseBug` reads "closed the bug automatically, 24 hours after it was resolved" with the Closed chip; `assignBugReporter` reads "assigned the bug to its reporter". An unknown event type shows its raw code. |
| Shared discussion, team side (0.22.0) | On a bug filed by a Bug Reporter the Discussion tab starts with a note: "Shared with the reporter. <name> filed this bug and can read this whole discussion, including earlier comments, and reply to it." (rule and its limit: HR-0019 item 1). Comment authors use `authorName` when the server sends it. |
| Shared discussion, reporter side (0.22.x) | "Shared with the project team working on this bug. They read everything written here and reply here." Loading skeleton; error with retry; "No comments yet"; Load more; Refresh; refetch on window focus. Replies nest two levels deep and then stay flat; "(you)" marks own comments. A failed or unconfirmed post keeps the text and says resubmitting unchanged is safe; 429 shows the wait; 400 asks to shorten. Leaving with an unposted comment asks first. |
| Reopen bug (0.22.1) | Button only with `canReopen`. Dialog "Reopen KEY-n": required "What still fails?" with the hint that the reason is posted to the discussion. Success: toast, status back to In Progress, thread and list refreshed. 409: the reason stays, the report is refetched, the current status is shown, and the button is disabled if the server no longer allows reopening. 404/403: "no longer available". Unconfirmed: the reason stays and the person is asked to check the status first (there is no idempotency key on this operation). |

### Roles, specialties and staffing (0.8.0)

| Element | Presentation |
|---|---|
| Role badge | `RoleBadge`: CEO/Manager accent; **Team Lead** info tone; others neutral. Text always present. |
| Specialty | `SpecialtyTag`: a muted label with a wrench icon and a visually hidden "Specialty:" prefix. It is a separate value from the role, never merged into the role badge, and is omitted when `null` (Settings shows "No specialty"). |
| Other assignments | A text badge: "No other projects" (neutral), "1 other project" / "N other projects" (warning tone). A visually hidden "Assignments:" prefix. No link to or name of the other projects. |
| Manager approval | A lock icon and "Manager approval required" in place of Add, linked by `aria-describedby` to one explanation under the list. |
| Shared assignment | An inline group under the row: an explanation, then Cancel / **Confirm shared assignment** (focus moves to Confirm; Cancel returns focus to Add; after adding, focus returns to search). |
| Project people | About: **Manager / Owner** and **Team Lead** (or *Unassigned*) as separate fields. Roster: *Owner* tag; the lead is identified by the Team Lead role badge. |
| Bug Reporter (0.20.0) | Role badge "Bug Reporter" (warning tone). Inviting one hides and clears the specialty. Their People row has no specialty action. A role change into or out of the role warns that project memberships must be removed first (`REMOVE_MEMBERSHIP_FIRST`). In Add member they show "Reports bugs only · never assigned work" and are added without a shared-assignment step (the server offers them to the CEO and managers only). They never appear in assignee, reviewer, assignee-filter or mention lists. |

## 3. Design tokens

CSS variables live in `src/styles/index.css`, mapped to Tailwind with `@theme inline`. Themes use `[data-theme]` and are applied before first paint.
The root font is `87.5%`. The token set is unchanged from 0.5.0; see the contrast table below. Charts use `--accent` (the highlighted series),
`--muted` (reference series, axes), `--border` (hairline grid) and `--surface` (marker rings), so dark mode uses its own validated values.
Timeline bars use soft fills with ink text (`accent-soft`/`accent-soft-ink`, `danger-soft`/`danger`, `success-soft`/`ink`).
Status in the calendar, timeline and lists is never conveyed by colour alone: icons, text and "(overdue)" labels accompany it.
`tailwind-merge` is extended with the `control`, `row` and `cell` spacing tokens so size overrides replace them.

**Brand (mile&via).** The owner renamed the product from *milenvia* to **mile&via** on 2026-12-09 and supplied a new `LOGO.png`. All assets are generated from the owner-supplied `LOGO.png` and `ICON.png` in the repository root, which are left unchanged.
- **Generated files:** trimmed, downscaled, transparent PNGs in `src/assets/brand/`, produced in Chrome's canvas through Playwright (no new dependency):
  - **Wordmark:** `mileandvia-logo.png`, 426×96. About 12.5k stray low-alpha specks in the source were removed by keeping only pixels within 3 px of solid content.
  - **Dark-theme wordmark:** `mileandvia-logo-dark.png`. Only the lettering band is recoloured, to the dark `--ink` token `#f2ecf6`; the mark and the orange dot are untouched.
  - **Mark:** `mileandvia-icon.png`, 96×96, unchanged from `ICON.png`.
- **Public icons:** `public/favicon.png` (64×64) and `public/apple-touch-icon.png` (180×180 on white), unchanged because the mark did not change.
- **Names:** `src/layout/Logo.tsx` exports these constants:
  - `APP_NAME` = `mile&via`: alt text, home-link label, tab title, `<noscript>` and the authenticator issuer. The issuer is now URL-encoded, because a raw `&` would end the query parameter.
  - `APP_SLUG` = `mileandvia`: download file names (`mileandvia-recovery-codes.txt`).
  - `APP_SLOGAN`: see *Slogan* below.
- **Where it appears:** the wordmark is used on the sign-in, redeem and recovery pages and in the expanded sidebar; the mark alone in the collapsed rail and the mobile header.
- **Slogan "Every Milestone Has a Path."** (`APP_SLOGAN`):
  - **Sign-in:** a tagline under the logo, above the glass card (`.auth-slogan`). It is near-white at 90% on the plum scene, at least 6:1 against the brightest halo (#8a2470).
  - **Redeem (invitation) page:** under the logo, in `text-muted`.
  - **Expanded sidebar:** a small `text-muted` caption above the ridge/flag `BrandMotif`. It is omitted from the collapsed rail and from mobile.
  - **`index.html`:** the meta description.
  - **Recovery-codes page:** not shown, so the page stays on its security task.
  - **Rendering:** real text, never an image.
- **Sign-in background:** no raster image (the owner rejected the supplied artwork). `src/auth/AuthBackdrop.tsx` draws a brand scene from the mark in CSS and inline SVG; the card is centred.
  - **Base:** deep plum (the wordmark's ink).
  - **Glows:** three slowly drifting light fields in the mark's gradient (coral/amber, magenta, violet), blended with `screen` so orange never mixes to brown.
  - **Beam:** a faint light beam onto the logo.
  - **Ridges:** two-summit ridges echoing the "M", with the mark's ribbon gradient and a summit flag. The ridge layer keeps the drawing's 4:1 ratio, so summits are never cropped; narrow screens crop the sides.
  - **Grain:** a fine SVG grain dithers the gradients (no banding).
  - **Accessibility and motion:** the scene is `aria-hidden`. Drift stops under reduced motion, and the scene is hidden under `forced-colors`.
  - **Verification:** axe found 0 violations and there was no overflow at 1920, 1440 (dark), 1024, 768, 390 and 320.
- **Sign-in glass card:** `src/auth/glass.css` + `useGlassTilt()` in `src/auth/glass.tsx`.
  - **Frosted glass:** a light plum underlay `rgb(20 6 32 / .3)` under a milky white frost (0.2 → 0.12), with a 28 px blur and saturate(170%), a bright rim and layered depth shadows. A brand-colour halo behind the card (`.auth-backdrop__halo`) gives the frost colour to diffuse.
  - **Local tokens:** the card overrides the design tokens locally, so the standard `Field`/`Input` render on glass in either theme.
  - **Fields:** recessed (inset shadow, removed on focus so the focus ring shows); autofill keeps light text on the glass.
  - **Button:** the submit button is a raised, pressable brand gradient (#c2410c → #be185d → #a21caf). White text is at least 5.1:1 on every stop.
  - **Tilt:** mouse only, at most 3°/4°, plus a sheen, and only while the pointer is over the card. At rest the card is flat (crisp text). Touch and reduced motion stay flat.
  - **Fallbacks:** near-opaque without backdrop-filter, opaque under `prefers-reduced-transparency`, and real borders under `forced-colors`.
  - **Contrast:** axe cannot measure text over the blurred scene, so the worst case was computed against a backdrop brighter than the halo puts behind the card (#8a2470): ink 7.3:1, muted 6.1:1, error 5.9:1, field borders 4.5:1.
  - **Verification:** axe reported 0 violations and there was no overflow at 1440 (light and dark), 390 and 320. `auth.spec.ts` passes.
- **Name changes:** the authenticator issuer uses `APP_NAME` (URL-encoded); the recovery-code file name uses `APP_SLUG`.
- **Brand verification (2026-12-09):** 39/39 E2E passed on the production build against a freshly seeded, isolated real API. This includes axe with 0 violations on every route in light and dark, and no overflow from 320 to 1920. Screenshots were checked for sign-in (1280 and 320), the sidebar (light and dark) and redeem.
- **Open decision:** the UI accent colour is still the original indigo and has not been re-themed to the brand gradient. That needs a decision from the owner.

### Brand layer for the signed-in app (mile&via)

**Neutrals.** These carry the wordmark's plum:
- **Light:** lavender-white canvas `#f8f6fa`, plum ink `#1f1329`.
- **Dark:** deep plum canvas `#120b17`, surface `#1a1121`.

**Accent.** The mark's magenta-plum: `#a3166e` in light, orchid `#f39bcb` in dark. It drives focus, links, primary buttons, chart marks and selection.

**Gradient.** The mark's full gradient appears only in small signature details, never behind text:
- a 2 px hairline along the top of the app;
- a 3 px bar on the active sidebar item (a top bar on mobile);
- a faint ridge/ribbon/flag motif at the foot of the expanded sidebar (`BrandMotif`).

**Background and controls.**
- **Ambient light:** three very faint glows (`.app-ambient`, fixed, about 4–10% alpha).
- **Primary buttons:** a faint top sheen and an accent-tinted lift shadow.
- **Exempt:** decorative layers are `aria-hidden` and hidden under `forced-colors`.

**Not changed:** status colours stay semantic (success, warning, danger, info) and are never brand-tinted.

### Contrast (computed from tokens; guarded by `src/styles/tokens.test.ts`)

| Foreground / background | Light | Dark | Requirement |
|---|---|---|---|
| `ink` on `canvas` / `surface` | 16.52 / 17.75 | 16.67 / 15.80 | 4.5 |
| `muted` on `canvas` / `surface` / `surface-2` | 6.54 / 7.03 / 6.24 | 8.63 / 8.18 / 7.65 | 4.5 |
| `accent-ink` on `accent` | 7.25 | 9.35 | 4.5 |
| `accent` on `surface` / `canvas` / `accent-soft` | 7.25 / 6.75 / 6.40 | 9.04 / 9.54 / 7.77 | 4.5 |
| `accent-soft-ink` on `accent-soft` | 8.94 | 10.79 | 4.5 |
| `control-border` on `surface` / `surface-2` / `canvas` | 4.12 / 3.66 / 3.83 | 3.83 / 3.58 / 4.04 | 3 (WCAG 1.4.11) |

Muted text keeps more than 1.5 points of headroom above 4.5:1, so the ambient glows cannot push canvas text below AA.
Verification: `responsive-a11y.spec.ts` ran axe on all 16 routes plus the drawer in light and dark (0 violations) as part of 32/32 E2E on the production build.

**Spec deviations (to be ratified by the human owner):**
1. Light `muted` is `#5B677B`, not `#64748B`. The spec value measures 4.31:1 on `surface-2`.
2. A `control-border` token is used for form-control boundaries.

## 4. Accessibility evidence

- **axe (WCAG 2.0/2.1/2.2 A+AA)** on real pages against the real API, in light **and** dark at 390 and 1440px (dark is asserted from the 0.9.0 run; earlier "dark" runs rendered light because the server's `system` preference replaced the injected one: `status.md` bug 12):
  - Home, My Work, Projects, project Overview, List, Board, Calendar, Timeline, Sprints, Planning, Reports, Settings, Admin (People, Audit);
  - plus the open task drawer, the marketing tracker and its row sheet, and Login at 320px.
  - Before this run, the diagnostic pass also covered the workflow dialog and 320px.
- **Fixed in this slice:**
  - The board grip was below the 24 × 24 target size. It is now 26 × 32 px.
  - The audit/report table scroll regions were not focusable. They now have `tabIndex=0`, a `region` role and a label.
  - The notification badge text was missing from the button name. The badge now shows the same number the label announces (label in name).
- **Board keyboard model:**
  - Focus the grip, press Space to pick up, use arrows to choose a column and position, then Space/Enter to drop or Escape/Tab to cancel.
  - Every step is announced through the live region, and focus returns to the moved card's grip.
  - The "Move to" menu is an equivalent alternative. Columns the card cannot enter are dimmed and skipped.
- **Charts:**
  - The SVG line chart is focusable; ←/→ move a crosshair and a `role=status` tooltip.
  - Each column chart bar is a focusable labelled target.
  - Every chart has a "Show data table" view. A legend appears only for two or more series; one-series charts are named by their title.
  - Analytics (0.11.0): the doughnut is one `role=img` whose name lists the total and every status count; its legend shows each count as text, and hovering a segment or legend entry swaps the centre readout. Each stacked bar row carries its breakdown as screen-reader text ("2 In Progress, 1 Done"); segments have hover tooltips.
  - Status series colours (`--series-*` in `styles/index.css`), fixed lifecycle order. Software: Backlog neutral, To Do blue, In Progress orange, In Review violet, Done green, Cancelled magenta. Marketing: Planned blue, In Progress orange, In Review aqua, Blocked red, On Hold violet, Completed green, Cancelled magenta, No status neutral. `validate_palette.js` results: software passes every check in both modes (light worst adjacent CVD ΔE 18.1, dark 10.1); marketing passes in light (CVD 10.2) and in dark sits at CVD 7.8 for Blocked/In Review, the legal floor band, covered by the 2px gaps, the legend with counts and the table. Light orange, aqua and magenta are below 3:1 on white, so counts are always visible as text. The two workspaces colour In Review differently because aqua next to green (software review → done) fails the dark-mode check.
- **Forms:** labels, hints and errors are wired through `Field`. The OTP field uses `autocomplete="one-time-code"`; passwords use `new-password` / `current-password`.
- **Bugs workspace and two-factor challenge (2026-12-18):** axe (incl. contrast) passes on `/bugs/:id`, `/bugs/:id/new` and Settings as a reporter in light and dark at 390 and 1440px. It also passes on the CEO invite dialog with Bug Reporter chosen, the Bugs home and form during the reporter run, and the two-factor challenge in both themes. The six boxes are `aria-hidden` mirrors of the labelled input, so screen readers, autofill and paste use one native field. In forced colours each box keeps a border and the focused field an outline. The caret blink stops with reduced motion. The evidence drop area is a focusable labelled group whose paste turns text into `snippet.txt`; the hidden file input is reached through its "Choose file…" button.
- **Not yet run:** manual NVDA/VoiceOver passes, 200%/400% zoom review, Windows High Contrast (Phase 4).

## 5. Responsive evidence

Playwright runs a fresh context per width (320/390/768/1024/1440/1920) over 18 routes, including every new view and both analytics views. It asserts no page-level
horizontal overflow and the navigation pattern for each width.

**Scroll containment:** every horizontal scroll region (board, timeline, workflow matrix, tables, project tabs) is
`position: relative`. Absolutely positioned screen-reader text inside them therefore cannot widen the page. This was a real bug,
found by the overflow test on the board.

**Narrow layouts:**
- The calendar becomes an agenda list below the `@3xl` container width.
- The task detail moves properties after the description (one instance; a sticky sidebar on wide containers).
- Lists become cards; the marketing tracker becomes cards below the `@4xl` container width, and its wide table keeps the Task ID column pinned while scrolling.

Bugs workspace (0.20.0): the seeded reporter's `/bugs`, `/bugs/:id`, `/bugs/:id/new` and Settings run at all six widths with no page-level overflow and no bottom bar (the only workspace page is Bugs; Settings stays in the account menu). The two-factor challenge fits 320px (also 200% zoom of 640px) with each box at least 32px wide. Page headers now cap their action area at the header width (`min-w-0 max-w-full`), so a long project name in a picker no longer widens the page. Planning overflowed by 8px at 320px before this fix.

Screenshots are written to `apps/web/test-results/screenshots/` (untracked).

## 6. Performance evidence

The initial JS gzip and lazy-chunk sizes are in `status.md` (budget 250 KB). Every route module is lazy; the largest lazy chunk is the task detail.

**Request bounds:**
- Board columns page independently (25 per page).
- Calendar and timeline fetch one bounded window, up to 10 pages of 100.
- Notification and activity task titles are fetched only for the visible items.
- SSE invalidations are coalesced.

**Not yet measured:** LCP/INP/CLS on a throttled mobile profile (Phase 4).
