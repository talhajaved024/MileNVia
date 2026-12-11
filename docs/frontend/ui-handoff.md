# UI handoff: screens, operations, states, tokens and evidence

Owner: Claude Code · Contract: `@pm/contracts` **0.11.0** (sha256 `b3d5f3fa…`) · Updated 2026-12-09.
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
| `…/board` | `GET …/workflow`, `PATCH …/workflow`, `GET …/tasks?columnId=&sort=rank` per column, `POST /tasks/{t}/move` (`columnId`, `beforeId`, `reason`) | `canConfigureWorkflow`, `Task.canTransition` |
| `…/calendar`, `…/timeline` | `GET …/tasks` with a bounded `dueFrom`/`dueTo` window (≤ 366 days) | — |
| `…/sprints`, `/planning` | `GET`/`POST …/sprints`, `…/start`, `…/close` (`carryTo`), `GET …/sprints/{s}/burndown`, `PATCH /tasks/{t}/plan` (`sprintId`), `GET …/capacity`, milestones | `canManageSprint`, `canPlanSprint` |
| `/reports` | `GET …/reports/metrics?from&to`, `GET …/reports/progress`, `POST …/exports` (202) → `GET /jobs/{j}` → `GET /jobs/{j}/result` | `canExport` |
| Task drawer `?task=` / `/tasks/:id` | `GET /tasks/{t}`, `PATCH /tasks/{t}` (title, type, description, start date, blocked reason, review required), `PATCH /tasks/{t}/plan`, `POST …/transition`, `POST …/review`, `POST …/archive`, `GET`/`POST`/`DELETE …/watch`, labels (`GET`/`POST …/labels`, project labels + create), checklist (list/add/check), subtasks (create + plan `parentId`), dependencies (list/add), attachments (multipart upload/byte download), comments (`parentId`, `mentionIds`), `GET …/history`, time (`timer/start`, `timer/stop`, `POST …/time`, list) | Per-field `canEdit`, `canAssign`, `canSetDates`, `canSetReviewRequired`, `canReview`, `canArchive`, `canComment`, `canTransition` |
| `/settings` | `GET`/`PATCH /me/preferences`, `GET /auth/mfa`, `POST /auth/mfa/enroll`, `POST /auth/mfa/reset` (`resetFactor`, 0.15.0: **Reset two-factor** once enrolled), `POST /auth/mfa/confirm`, `POST /auth/password` (`changePassword`, 0.7.0) | — |
| `/admin` → People (`?tab=users&dept=software\|marketing`) | `GET /users?domain=organization\|software\|marketing&limit=25` (one list and cursor each), `POST /users/invite` (`domain` + that domain's `role` and optional `specialty`; CEOs only from the Organization section), `POST /users/{u}/role` (same domain only), `PATCH /users/{u}/specialty` (the saved domain's specialties or `null`), `POST /users/{u}/resend-invite` (`{expectedVersion}`, 0.12.0), `POST /users/{u}/password-reset` (`{expectedVersion}`, reset email, 0.13.0), `POST /users/{u}/mfa-reset` (`{expectedVersion, password}`, 0.16.0) | `canManageUsers`; *Resend invitation…* only with `User.canResendInvite`; *Reset two-factor…* only with `User.mfaEnrolled`, never for a CEO or yourself |
| `/admin` (Audit, System) | `GET /users` (unfiltered, audit names), `PATCH /users/{u}/specialty` (`changeSpecialty`; set, change or clear), `…/deactivate`, `…/password-reset`, `GET /admin/audit`, `GET /admin/storage`, `POST /admin/backups` (202) → `GET /jobs/{j}` | `canManageUsers` (route redirects otherwise) |
| Command palette (Ctrl/Cmd+K) | `GET /projects?q=`, `GET /search` | — |
| `/__dev/ui` | Design-system gallery, **development builds only** | — |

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

### Roles, specialties and staffing (0.8.0)

| Element | Presentation |
|---|---|
| Role badge | `RoleBadge`: CEO/Manager accent; **Team Lead** info tone; others neutral. Text always present. |
| Specialty | `SpecialtyTag`: a muted label with a wrench icon and a visually hidden "Specialty:" prefix. It is a separate value from the role, never merged into the role badge, and is omitted when `null` (Settings shows "No specialty"). |
| Other assignments | A text badge: "No other projects" (neutral), "1 other project" / "N other projects" (warning tone). A visually hidden "Assignments:" prefix. No link to or name of the other projects. |
| Manager approval | A lock icon and "Manager approval required" in place of Add, linked by `aria-describedby` to one explanation under the list. |
| Shared assignment | An inline group under the row: an explanation, then Cancel / **Confirm shared assignment** (focus moves to Confirm; Cancel returns focus to Add; after adding, focus returns to search). |
| Project people | About: **Manager / Owner** and **Team Lead** (or *Unassigned*) as separate fields. Roster: *Owner* tag; the lead is identified by the Team Lead role badge. |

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

Screenshots are written to `apps/web/test-results/screenshots/` (untracked).

## 6. Performance evidence

The initial JS gzip and lazy-chunk sizes are in `status.md` (budget 250 KB). Every route module is lazy; the largest lazy chunk is the task detail.

**Request bounds:**
- Board columns page independently (25 per page).
- Calendar and timeline fetch one bounded window, up to 10 pages of 100.
- Notification and activity task titles are fetched only for the visible items.
- SSE invalidations are coalesced.

**Not yet measured:** LCP/INP/CLS on a throttled mobile profile (Phase 4).
