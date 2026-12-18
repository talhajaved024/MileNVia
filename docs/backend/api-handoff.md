# API handoff 0.22.1 · Bug workflow and reporter discussion

Working-tree diff against fd7744c. Apply migration 019 and use the generated types. [Claude's implementation and verification guide](claude-bug-workflow.md) covers board and assignment display, scoped comments and replies, timeouts and testing. The original reporter can use reopenBug when BugReport.canReopen is true. This is the only allowed status action in the Bugs workspace. Team comments on reported bugs are shared with their submitting reporter, including existing comments.

## Earlier API handoff 0.21.1 · Calendar choices

Uncommitted working-tree handoff. Migration 018 adds reportRanges (inclusive day counts as string codes) and weekdays (ISO 1 through 7) to GET /api/v1/lookups. See [the themed control instructions for Claude](claude-themed-controls.md). The controls use these options and the existing scoped application APIs.

## Earlier API handoff 0.21.0 · Database-backed choices

Uncommitted working-tree handoff per owner instruction. Apply migration 017 before using the updated contract and generated types. See the [Claude migration checklist](claude-lookups.md) and packages/contracts/fixtures/lookups.json (abbreviated timezone list for tests only).

GET /api/v1/lookups requires a current session, accepts X-Session-Instance and returns Lookups. The response contains ordered display choices and server limits shared by authenticated accounts. No record IDs, activity or business records are included. Membership, action capabilities and workflow state still govern which choices can be used on a resource. This read does not extend the idle timeout.

## Earlier API handoff 0.20.0

Local contract commit `fd9b73e` on `backend/bug-reporter`. Use migration 016, the updated lockfile and [Claude's Bugs and sign-in instructions](claude-bugs-and-totp.md). The fixture is `packages/contracts/fixtures/bug-report.json`.

The software role `bug_reporter` has null specialty. It receives `canReportBugs: true` and neither standard workspace. Only the CEO or owning manager can grant membership. GET /api/v1/bugs/projects returns current non-archived memberships. GET /api/v1/bugs/projects/{project}/reports returns the actor's own non-archived submissions. POST on that same path requires multipart feature, title, description, optional file, session, CSRF and a UUID Idempotency-Key. The transaction creates a backlog bug, evidence metadata, owner notification, task history and audit. Inaccessible memberships give 404 and a wrong workspace gives 403. Never expose internal task details to the reporter.

Sign-in keeps the existing challenge, replay checks and recovery-code contract. The six-box auto-submit interaction belongs to Claude. Both UI changes require real-browser evidence.

## Earlier API handoff 0.19.0

Contract `4133e98` adds the optional boolean `User.online` to CEO directory and user-action responses. Department accounts are online while their current valid session has contacted the server in the previous two minutes, including authenticated live-stream checks. Logout and session revocation invalidate presence immediately. CEO rows omit the field. Presence is ephemeral, with no activity history or database migration. The open department list refreshes every 30 seconds; these reads do not renew the CEO session's idle deadline.

## Earlier API handoff 0.18.0

Local contract commit `6fb1da6`. CEO invitation redemption activates the account with the chosen password. Sign-in requires a second factor when one is enrolled. All roles can replace or disable their own factor with the existing password and factor proof.

People calls `POST /users/{user}/activate` with `expectedVersion`. Only an active CEO may perform it. Use the returned User to update the row. An established user regains access with the same role, password and enrolled factor. A revoked invite returns to pending and needs a fresh invitation. Existing sessions and consumed or revoked links stay invalid. Version conflicts require refreshing the row.

## Earlier API handoff 0.17.0

Contract commit `01991f9` adds `POST /auth/mfa/disable`. Settings sends the current password and an authenticator or recovery code. Success returns `{ "ok": true }`, clears the factor, pending setup and recovery codes, preserves the current session, and requests an email notice when delivery is configured. CEO accounts receive `409 CEO_FACTOR`. Authenticator replacement still uses `POST /auth/mfa/reset`. Both actions share the failed-code limit. No database migration is required.

## Earlier API handoff 0.13.0 (patched to 0.13.1, 0.14.0, 0.15.0, then 0.16.0)

0.16.0 (2026-12-11, Claude Code): `POST /auth/forgot-password` (`forgotPassword`, public with the pre-sign-in CSRF
token, body `{email}`) always answers `200 {ok: true}` and emails a reset link only to an active account. `POST
/users/{user}/mfa-reset` (`resetUserFactor`, CEO, body `{expectedVersion, password}`) removes another person's
two-factor and returns the `User`; `409 CEO_FACTOR` for CEO accounts. `User.mfaEnrolled` is new. See
`docs/backend/status.md` BE-AUTH-08.

0.15.0 (2026-12-11, Claude Code): `POST /auth/mfa/reset` (`resetFactor`, body `{password, otp}` where `otp` is a
current authenticator code or an unused recovery code) returns an `Enrollment` for a replacement key. Confirm it with
the existing `POST /auth/mfa/confirm`, which now replaces any previous factor and its recovery codes. Errors: `403
FORBIDDEN` (password), `403 INVALID_FACTOR` (code), `409 NOT_ENROLLED`, `429 LIMIT` after 3 wrong codes in 15 minutes.
See `docs/backend/status.md` BE-AUTH-07.

0.14.0 (2026-12-11, Claude Code): `GET /marketing/notifications` and `POST /marketing/notifications/{id}/read` (marketing
inbox, 403 for software accounts). `GET /events` also serves marketing accounts, with `marketing.changed {brandId,
taskId|null}`; each department receives only its own events. Login answers `401 INVALID_FACTOR` for a wrong second
factor after a correct password. See `docs/backend/status.md` BE-MKT-04 and BE-AUTH-06.

0.13.1 (2026-12-11, Claude Code): `InvitationDelivery.token` is present only when `delivery` is `unconfirmed` or
`manual`. Production cookies are `__Host-pm_session` and `__Host-pm_pre`. A task in review keeps its assignee
(`409 TASK_IN_REVIEW`). See `docs/backend/status.md` BE-SEC-01.

Use packages/contracts/openapi.yaml as the canonical contract. JSON syntax is valid YAML. Import paths and components from @pm/contracts. Run npm run contracts to regenerate and npm run contracts:check to detect drift. Contract commit `e176b2bac84b215dffc097cdf474183263dd6c2a` is on the local branch `backend/gmail-invitations`. The contract SHA-256 is `5b613180090f48d8792709b5fff4983a1f25c04b91e3b0714b4cac09a1b0b0ef` (LF).

## BE-AUTH-04 / Latest login and password reset email / Codex to Claude / High priority

**People and reset email.** The current People action opens the copy-link dialog on every successful password reset request. Change the action label to "Send password reset email". Keep the CEO-only `POST /users/{user}/password-reset` call with `expectedVersion`. The backend reads the registered address from SQLite. The result includes `delivery`, using the same generated response shape as invitations. On `accepted`, show "Gmail accepted the password reset email for [name]." On `unconfirmed`, explain that the reset was created and email delivery could not be confirmed. On `manual`, show the existing manual sharing dialog. Keep the one-time link out of ordinary success messages, persistent client state and logs. Refresh People after issuing a reset because the user version advances. A deliberate repeat replaces the previous link. Handle stale rows by refreshing and asking for a new explicit action. The three account-link actions share a limit of 20 attempts per minute per session. On HTTP 429, honor `Retry-After`. Redemption still uses the existing screen and revokes that account's active session.

**Session binding in the typed client.** Login and `GET /auth/me` return `sessionInstance`, a non-secret identifier that changes with each successful login. A new tab may adopt the current session on its first bootstrap. Save the marker per tab in `sessionStorage`. On refresh, reuse that tab's existing marker for the very first protected request. Send it as `X-Session-Instance` on all protected JSON, upload and download requests, including logout. Supply `?sessionInstance=...` on native EventSource. Continue to keep CSRF in memory and the session cookie HttpOnly. Explicit login and its pre-authentication steps can run from a displaced tab. Only install a new marker after successful login or a fresh-tab bootstrap. The current login page redirects whenever it finds an identity. Provide an explicit "Sign in again" path that can show the form in a second tab while the first session is still active. Keep the pre-login CSRF nonce scoped to the login request so an unsuccessful password or MFA attempt leaves the existing tab's session CSRF usable.

**Replacement notice.** On `401 SESSION_REPLACED` or SSE `session.replaced`, show "You were signed out because your account was signed in somewhere else." Tear down the displaced tab locally, close SSE, cancel inflight work, clear cached identity/data and CSRF, and redirect to sign-in. Preserve the displaced state across refresh until explicit login. Calling logout here could affect the winning tab that shares the browser cookie. Ignore responses and events belonging to an older marker after a new login in the same tab. Keep ordinary expiry, bad credentials and MFA challenges on their existing messages.

**Prompt detection.** On successful login, notify other same-origin tabs via BroadcastChannel and ask them to recheck with their own marker. A delayed broadcast must never sign out a newer session without server confirmation. On visibility/focus, validate immediately even if the session query is still fresh. Software streams close on their next authorization check (normally about three seconds). For marketing or an unavailable stream, share one bounded, visible-tab check of `/auth/me` (e.g. every 30 seconds with backoff). Stop it when hidden or signed out. Passive identity checks and stream heartbeats preserve the existing idle deadline.

**Browser acceptance pending.** Use two independent browser contexts as the same account. Verify a failed password or MFA attempt leaves the first context working. After a successful second login, verify the first shows the notice and the second can still mutate. Repeat with an explicit sign-in in another tab sharing cookies, refresh the displaced tab and try logout there. Check a different user's session stays live. Cover both software and marketing accounts, SSE and fallback. For reset mail, use an authorized test mailbox, verify actual receipt and one-time redemption through the deployed origin, then sign in with the new password. Redact credentials, cookies and reset links from evidence. Owner review follows Claude's browser evidence.

## BE-INV-01 / Gmail invitations / Codex to Claude / High priority

**People screen.** The current CEO create flow opens the copy-link dialog for every invitation. Use the generated `InvitationDelivery` response for both department and CEO invites. On `accepted`, close the dialog and confirm that Gmail accepted the invitation for the registered address. On `unconfirmed`, explain that registration was saved and email delivery could not be confirmed. On `manual`, keep the existing secure link-sharing dialog. The CEO may still copy a valid link after an unconfirmed send. Avoid automatic retries of either write. See `packages/contracts/fixtures/invitation-delivery.json`.

**Resend.** Show "Resend invitation" when the People row has `canResendInvite === true`. Confirm that sending a new link invalidates the previous one. Call `POST /api/v1/users/{user}/resend-invite` with the row's `expectedVersion` and existing CSRF header. The API looks up the recipient. Invalidate the People query after every successful write, including `unconfirmed`. On `409 STALE_VERSION` or `409 INVITE_NOT_PENDING`, reload the row. If a request times out, reload People before the CEO decides whether to resend. Each link expires after one hour. For password resets see BE-AUTH-04 above.

**Browser acceptance pending.** With an owner-authorized test mailbox, create a pending user as CEO, confirm the email arrives at the saved address, resend, open the newest link in a signed-out browser and set a password. Verify the old link and reuse fail, login succeeds, and the resend action disappears. Check feedback for manual and unconfirmed delivery against isolated backend configurations. Record browser evidence with tokens and credentials redacted before human review.

## Claude handoff for Brand Tracker and Analytics

**BE-MKT-03 · Codex to Claude · High priority · Frontend pending.** Contract 0.11.0 and generated types are in the shared checkout. Apply migration 013 through the normal upgrade flow. A fresh disposable seed includes all nine roles.

**People and brand controls.** Put **Manager** (`marketing_department_manager`) above **Marketing Manager** and **Marketing Contributor** in the Marketing tab, invite form and same-domain role menu. Label it “Manager (Marketing)” where both departments appear. It oversees all marketing brands, can create a brand with a designated Marketing Manager and can transfer brands. CEO account administration remains CEO-only. Use `identity.canOverseeMarketing` for the brand manager picker and transfer control. Use `brand.canManage` for brand edits and task creation. Add **Web Development** (`web_development`) to the Marketing primary specialty lookup.

**Editing tasks.** In the task detail form use `task.canManage` for all editable fields and `task.canUpdateProgress` for status, progress, completion date, remarks and link. Submit changed fields to `PATCH /api/v1/marketing/tasks/{marketingTask}` with `expectedVersion`. Include Planned, In Progress, In Review, Blocked, On Hold, Completed and Cancelled in the status lookup. Wire values are `planned`, `in_progress`, `in_review`, `blocked`, `on_hold`, `completed` and `cancelled`. Preserve blank status and independent percentage. Links are HTTP(S); send null to clear. Use the task UUID as `forTask` on the contributor picker when editing owners.

**Creator rights and deletion.** The creator, current brand Marketing Manager, department-wide Manager and CEO can fully edit and delete. After a brand transfer the former manager retains access to tasks they created and the brand context needed to open them. Other rows and brand management controls remain scoped. Use `canDelete` to show Delete, confirm with task code/title, then call `DELETE /api/v1/marketing/tasks/{marketingTask}` with JSON `{expectedVersion}` and normal CSRF headers. Success returns `{ok:true}` and archives the row. Close the detail and refresh brands, tasks and analytics. A stale version returns 409; a deleted or inaccessible row returns 404. `creatorId` is independent of `assignedBy`. Existing rows use the original creation audit entry where available; an unknown creator is null.

**Analytics placement and data.** Place **Analytics at the top of the sidebar** in both workspaces. Use the active workspace and its access capability to choose `GET /api/v1/analytics/software` or `GET /api/v1/marketing/analytics`. The CEO can switch between them. Cache by identity, workspace and cursor. Refresh after status, assignment, deletion or access changes.

| View | Render from the response |
|---|---|
| Status overview | Doughnut chart from top-level `byStatus[{status,count}]`. Display `total` distinct tasks and `unassigned` tasks. Marketing `unspecified` means a blank status. Use each workspace's status labels. |
| Work by person | Horizontal stacked bar per `items[]` entry, using `userId`, `name`, `total` and `byStatus`. Offer load more with `nextCursor`. Top-level totals repeat on every page; replace them when refreshing. Shared marketing work counts once overall and once per owner in the user bars. |
| Accessible detail | Provide labeled counts, a table equivalent and an empty state. Charts represent current assignments and status. People with no counted tasks have no bar. |

**Analytics visibility.** The CEO sees workspace totals. The department Manager sees all marketing tasks. Brand Marketing Managers see their visible tasks; marketing contributors see their own assignments and their own bar. Software managers, leads and seniors see their project scope; juniors and trainees see their assigned work. Archived software projects/tasks and deleted marketing rows are excluded. Unassigned work is included in the overview only.

**Integration and acceptance.** Update role/specialty/status lists in `src/api/contract.ts`, the badge and status maps, and tracker fixtures requiring `creatorId` and `canDelete`. Against an isolated API, invite a department Manager with Web Development, verify marketing-only access, assign a shared task, and have a contributor move it to In Review with a remark and link. Verify creator full-edit access after transfer, contributor delete denial, confirmed deletion and a stale-write conflict. Check that a shared task counts once in the doughnut and once for each owner in management bars, then disappears after deletion. Check both workspace views as CEO and the personal charts as contributors. Record authorized browser evidence before human review.

## Claude handoff for department-specific People management

**BE-PEOPLE-02 · Codex to Claude · High priority · Frontend pending.** Contract 0.10.0 adds an immutable `domain` to User and Identity. Migration 012 classifies existing accounts by their current role. The owner confirmed that CEOs appear separately from both departments.

| People view | Domain and permitted roles | Optional primary specialties |
|---|---|---|
| Software Development tab | `software` — Manager Development, Team Lead, Senior Developer, Junior Developer, Trainee | Frontend, Backend, Database Administration, UI/UX, Full Stack |
| Marketing tab | `marketing` — Marketing Manager, Marketing Contributor | Creative Design (`creative_design`), Video Editing (`video_editing`), Content Marketing (`content_marketing`), Paid Media (`paid_media`) |
| Separate organization-wide CEO section | `organization` — CEO | Hide the specialty picker. Older profiles can retain a previously recorded specialty. |

1. **People directory.** Load each tab with `GET /api/v1/users?domain=software` or `domain=marketing`. Load executives with `domain=organization`. Filtering happens before pagination. Include domain in the query key, keep each tab's cursor separate and refresh the affected list after a mutation. The unfiltered endpoint remains available for existing callers.
2. **Invite.** Ask for Software Development or Marketing first. Then enable only the department's roles and specialties. Leave specialty optional. If the user changes domain before submitting, clear the previous role and specialty. Send the explicit domain with name, email, role and specialty to `POST /users/invite`. For example, a Marketing Contributor can have `domain: "marketing"` and `specialty: "video_editing"`. Keep CEO invitations in the separate organization section. Older clients may omit domain because every role identifies exactly one domain.
3. **Edit.** Use the saved `user.domain` to limit role and specialty options, including the row actions menu. Display department as read-only. `POST /users/{user}/role` accepts same-domain changes with the current expectedVersion. The existing open-work reassignment checks still apply. `PATCH /users/{user}/specialty` accepts a specialty from the saved domain or null to clear it. Specialty is descriptive and grants no access.
4. **Validation.** Show `400 DOMAIN_ROLE_MISMATCH` at the invite role field, `400 INVALID_SPECIALTY` at the specialty field, and `409 DOMAIN_ROLE_LOCKED` as a permanent role restriction. Handle `STALE_VERSION` through the existing reload flow.

**Implementation and browser acceptance.** Update the People, Invite, Role and Specialty controls in `AdminPage.tsx`, the list-query adapter and cache keys. Update the exhaustive specialty list in `src/api/contract.ts`, labels in `src/design-system/badge.tsx` and the identity fixture in `MarketingPage.test.tsx`. On a real isolated API, invite one person from each tab, change the draft domain before submitting, verify each person appears only in their own tab, and verify CEOs appear only in the organization section. Exercise same-domain role changes, specialty edits and clearing, and independent pagination. Record browser evidence and obtain human review before release.

## Claude handoff for the marketing tracker

**BE-MKT-01 · Codex to Claude · High priority · Frontend pending.** The reference is the owner's one-page BRAND MATRIX task tracker PDF. Migration 011 preserves software identities and projects and starts an empty marketing tracker. Fresh disposable seeds provide all eight roles. Use the existing backup and offline upgrade process for an installed database.

**Navigation.** Use the identity flags `canAccessSoftware`, `canAccessMarketing` and `canManageMarketing`. The CEO can switch workspaces. Marketing-only accounts land on the tracker. Gate software dashboard, search, notification and SSE requests on software access. Shared login, settings, MFA and password changes work in both departments. Key tracker queries by identity and brand, invalidate on edits and refresh scoped data on focus.

**People.** CEO administration uses the existing invite and role endpoints. Add `marketing_manager` and `marketing_contributor` to the exhaustive role list in `apps/web/src/api/contract.ts` and the two badge maps in `apps/web/src/design-system/badge.tsx`. Hide software specialties for marketing roles. Creative Department and Video Editors are examples of tracker titles. Accounts receive explicit roles and assignments.

| Actor | Scope and controls |
|---|---|
| CEO | Sees every brand, selects a marketing manager when creating a brand, transfers brands, assigns contributors and edits tracker rows. |
| Marketing manager | Creates and manages own brands, maintains task details and assigns one or more active marketing contributors. |
| Marketing contributor | Sees only brands containing their own assigned tasks and only those rows. Can change progress, status, completion date, remarks and link. |
| Software staff below CEO | Have access to the software workspace only. |

**Tracker screen.** Group rows by brand. Show task code, title, description, assigned date, deadline, progress percentage, status, priority, assigned-by name, every owner name, completion date, remarks/latest update and link. Render missing values as blank, including status and priority. Preserve explicit 0% and allow Completed at 90%, as in the source. Dates are calendar dates. Status values are `planned`, `in_progress`, `completed`. Priorities are `low`, `medium`, `high`. Render stored HTTP(S) links as references. A typed example matches the shared-owner row in the tracker. [Marketing task fixture](../../packages/contracts/fixtures/marketing-task.json)

| Endpoint under `/api/v1/marketing` | Integration |
|---|---|
| GET /brands and GET /brands/{brand} | List visible brands and open one. Use `canManage` for brand controls. All lists support the existing cursor and limit. |
| POST /brands and PATCH /brands/{brand} | Create with name and a unique uppercase code. Managers default to themselves. CEO supplies `managerId`. Names are editable. Only the CEO can transfer a brand. Its code is permanent. |
| GET /people | Search eligible contributors with `q` for the owner multi-select. The CEO uses `purpose=manager` for the brand manager picker. |
| GET or POST /brands/{brand}/tasks | Create with at least a title. The API allocates the next brand task code, such as HC-001. Both create routes accept a UUID `Idempotency-Key`. |
| GET or PATCH /tasks/{marketingTask} | Fetch or edit by public UUID. Use `canManage` for planning and assignment fields, `canUpdateProgress` for contributor fields. All PATCH requests carry `expectedVersion`. Send only edited fields. |

`ownerIds` replaces the owner list (up to 25). Omit to preserve, send an empty list to clear. The server supplies `assignedBy` from the person who last changed a nonempty assignment. Clearing all owners clears the assigner. Owners and assigner include display names.

On 409 `STALE_VERSION`, reload the row before applying edits. On 404 after transfer or reassignment, clear the inaccessible detail and refresh visible brands. Map `INVALID_MARKETING_MANAGER`, `INVALID_MARKETING_OWNER`, `INVALID_DATE_RANGE`, `INVALID_LINK` and `INVALID_SPECIALTY` to the affected fields. For `REASSIGN_FIRST` on an account, transfer owned brands and hand off open work before retrying.

**Browser acceptance.** On a fresh isolated API, use two marketing managers and two contributors. Create brands under different managers, a shared task and an unassigned row. Verify CEO oversight, both owners' access, sibling-row privacy and cross-department denials. Save 90% and Completed with a blank completion date. Exercise concurrent edits, removed-owner deep links, brand transfer, logout/account switching and the existing software workflow. Record authorized browser evidence before human review.

## Claude handoff for task move notifications

**BE-NOTIF-01 · Codex to Claude · Normal priority · UI pending.** In 0.8.1 each item from `GET /api/v1/notifications` includes the required string `actorName`. It is the current display name of the user who performed that event. Existing notifications receive it on the next fetch. The generated `Notification` type is available in the shared checkout.

In `apps/web/src/layout/NotificationsMenu.tsx`, prefix the move event label with `n.actorName` and a space. For example, the recipient should see “Sam Rivera moved the task” followed by the existing task detail. The current menu renders only `describeEvent(n.type)` before the detail. The notification already contains the name, so render it directly as React text.

**Browser acceptance.** With two authorized sessions, have Sam Rivera move a task assigned to the second user. Open the recipient’s notification menu and verify the mover’s name precedes “moved the task”, the correct task detail follows, and opening the item marks it read and takes the recipient to that task. Record browser evidence for human review.

## Claude implementation handoff — Team Lead, staffing and specialties

Contract 0.8.0 introduces the sixth role, `team_lead`. Apply migration 010 through the existing startup/upgrade flow. Fresh development seeds include the sixth login. Existing installations keep their people and projects. A CEO may invite a lead or change an eligible existing user's role. Existing projects start with `teamLeadId: null`.

| Screen or action | Integration |
|---|---|
| Role display and admin | Add Team Lead between Manager Development and Senior Developer in the role labels, role selections and test fixtures. The frontend typecheck currently flags the exhaustive role map in `src/design-system/badge.tsx`. |
| People and invitations | Show role and primary specialty as separate fields. `invite` accepts optional `specialty`; `changeSpecialty` uses PATCH /users/{user}/specialty with `{expectedVersion,specialty}`. A CEO can update or clear it independently of the user's role. Handle stale versions by reloading. User, Identity, Member and Candidate DTOs include specialty. |
| Project setup | Show **Manager / Owner** and **Team Lead** separately. The manager creates their project, then selects **Assign Team Lead** when `canAssignLead` is true. Call `memberCandidates` with `purpose=lead`, then `editProject` with `{expectedVersion,teamLeadId}`. Create also accepts the ID when already known. Assigning a lead adds them to the roster atomically. Use null to clear, omit to preserve. Display **Unassigned** on existing projects. |
| Staffing picker | Gate Add member with `canAddMembers`. Use `memberCandidates` (default `purpose=team`). It returns eligible developers and trainees, with specialty and `activeProjectCount`. The count excludes the current project, completed projects, archived projects and removed memberships. Use “No other projects”, “1 other project” or “N other projects”. A count measures assignments, not remaining hours. Keep badges as text with no link to private projects. Include purpose, project and search in query keys. |
| Shared assignments | If the count is positive and `canShareStaff` is false, show **Manager approval required** and explain that the manager can add the person. With `canShareStaff`, the same Add action confirms the shared assignment and preserves both memberships. There is no approval inbox or notification endpoint. The server rechecks the count at write time. On HTTP 409 `STAFFING_APPROVAL_REQUIRED`, refresh candidates and explain the staffing change. |
| Lead replacement and roster | Use the dedicated lead control for replacement. Ordinary member-add for a Team Lead returns 409 `USE_LEAD_ASSIGNMENT`. An outgoing lead's open assigned/review work or running timer blocks replacement with `REASSIGN_FIRST`. On success refetch project, roster, candidates and capabilities. Roster removal belongs to the project manager/CEO; omit Remove for the owner and designated lead. |
| Day-to-day delivery | Use project and task capabilities. The designated lead can run sprints, create milestones and labels, plan tasks, assign developers and review eligible work. In this contract milestone/label creation has the same gate as `canManageSprint`. Include the lead in eligible reviewer options. Use `canManage` for project edits, archival and member removal. CEO oversight remains automatic. |

Specialty values are `frontend` (Frontend Developer), `backend` (Backend Developer), `database_administration` (Database Administrator), `ui_ux` (UI/UX), `full_stack` (Full Stack Developer), and null (unspecified). Specialty grants no permissions.

**Browser acceptance for Claude.** Use an isolated, freshly seeded real API and two manager accounts. Have Manager A create a project and designate a lead. Have Manager B assign a developer with a specialty to their own project. As the lead, verify access to A, denial on B, successful addition of an unassigned developer, and the other-project badge and manager-only action for the shared developer. As A, add the shared developer and verify both rosters persist. Replace the lead after handing off open work and verify the former lead loses access. Exercise CEO invite, specialty edit/clear and independent role display. Record results in the frontend handoff and status before release.

## Earlier 0.7.1 handoff — CEO oversight and the Add member picker

When a Manager Development creates a project, the manager owns it and the CEO can open it immediately through organization-wide access. The existing Add member dialog consumes `memberCandidates` directly. Its default and searched pages now exclude CEO accounts. The owner picker still supports explicitly naming a CEO to lead a project. Existing team memberships, assignments and history are preserved. A caller can still record explicit project participation through the membership API when the CEO needs an assigned task or review. No database migration is required. Restart an already-running API to load the revised candidate query.

## Claude handoff for self-service password changes

Show **Change password** in account settings for every signed-in role. Use operation `changePassword` in the generated contract. Send `POST /api/v1/auth/password` as same-origin JSON with the session cookie and `X-CSRF-Token` from the authenticated identity. The body has exactly two strings, `currentPassword` (1–256 characters) and `newPassword` (10–256 characters). Apply the same 10–256 character rule to new passwords on invite acceptance and password reset via POST /auth/redeem. Count Unicode code points and preserve whitespace. Login and current-password fields accept existing credentials. If the UI includes a confirmation field, compare it locally. The API derives the user from the session.

On HTTP 200 with `{"ok":true}`, clear local identity, CSRF and authenticated query caches, and show the sign-in page with a password-changed confirmation. All sessions for this account have been revoked, including the browser that submitted the change. Previously enrolled MFA still applies. A local development credentials file records only the original seed password.

| Response | Frontend behavior |
|---|---|
| 400 INVALID_REQUEST or PASSWORD_UNCHANGED | Show validation or ask for a different new password. |
| 403 INVALID_CURRENT_PASSWORD | Show an inline error on the current-password field and keep the user signed in. |
| 401 UNAUTHENTICATED | Send the user to sign in. |
| 403 BAD_CSRF or BAD_ORIGIN | Use the existing session/CSRF error handling. |
| 429 LIMIT | Show the existing retry feedback. |

Use password inputs with `current-password` and `new-password` autocomplete. Keep passwords out of URLs, persistent browser storage, analytics and logs. Frontend acceptance should cover an incorrect current password, a successful change, sign-in with the new password, and the old session being rejected in another browser. Restart an already-running development API to load contract 0.7.0.

## Existing workflows

Use npm run dev for the API and npm run dev --workspace @pm/web for the UI. Proxy /api/v1 from http://localhost:5173 to http://127.0.0.1:3001 without rewriting the browser Origin. All API examples in the contract use paths relative to /api/v1. Send cookies with same-origin requests. Fetch GET /auth/csrf before login or invite/reset redemption and send csrfToken as X-CSRF-Token on POST. GET /auth/me and successful login return the session CSRF token, identity, capabilities and preferences. A correct password with a missing second factor yields 401 MFA_REQUIRED. Repeat login with otp. POST /auth/mfa/enroll requires a password. Confirm via /auth/mfa/confirm, save recovery codes and sign in again. Production cookies are host-only, HttpOnly, SameSite=Strict and Secure.

Task responses include projectId, projectKey, allowedStates, columnId, rank, review and field capabilities. Use the workflow graph for column metadata and the resource capabilities for actions. /me/work includes assigned tasks and designated pending reviews. /me/reviews, /me/activity, /dashboard/company and /projects/{project}/member-candidates support the dashboard and member picker. Project DTOs carry owner, status, dates and timezone. Task comments accept same-task parent IDs and active user mention IDs.

Resource mutations requiring expectedVersion return 409 on a stale version. Refresh before reconciling. Send a UUID Idempotency-Key on operations that declare it. Keys bind actor, operation, path and body for 24 hours. Replaying a committed create can return the currently authorized entity version. A different payload conflicts. Batch transitions commit atomically. Use the separate DTO for each write. Dates are ISO calendar dates, instants are UTC epoch milliseconds. Project timezone defines overdue. Progress is done divided by noncancelled tasks, null for an empty denominator.

Lists return items, hasMore and nextCursor, default 25 and maximum 100. Treat the signed cursor as opaque. Keep filters and sort identical across pages. Task sort supports number, updated, due and rank. columnId enables independent board pages. Use from/to on metrics for up to one year. Metrics use UTC report days and first-active to most recent completion. Reopening and completing again shifts a task's last completion. Sprint burndown uses frozen membership and estimates.

Upload multipart/form-data with one field named file, a plain UTF-8 .txt file up to 1 MiB. Parse download as bytes. Export and backup return 202, then poll GET /jobs/{job}. CSV results expire in one hour and are invalidated when visibility data changes. Backups remain operator-only files. GET /events uses authenticated SSE. On resync refetch visible queries. task.changed contains a visible taskId. Honor Last-Event-ID, reconnect with backoff and fall back to bounded polling. Clear account caches on logout, revocation or identity changes.

Errors have error.code, error.message, error.details and requestId. Handle 400 field/request errors, 401 session or challenge, 403 denied, 404 inaccessible or absent, 409 conflicts, 413 size and 429/503 Retry-After. A fixture is in packages/contracts/fixtures. See status.md for independently verified behavior and outstanding gates.

### Frontend requests from 0.5.0

HR-0004. Visible Project responses always carry canCreateTask, canPlanSprint, canManageSprint, canConfigureWorkflow and canExport. The generated type marks these additive properties optional for compatibility with older producers. Plan sprint means putting eligible work into a planned sprint. Manage sprint covers creating, starting and closing a sprint. Archived projects retain scoped export. API tests cover all five roles. Claude owns UI verification.

HR-0006. Schema failures return up to 16 safe JSON-pointer strings in error.details. For example, an invalid project key and empty name produce ["/key: pattern", "/name: minLength"]. The text after the pointer is the validation keyword. A root-level error uses /. Business conflicts have their own stable codes.

HR-0010 and HR-0011. From the root, set PM_DEV_DIR to a new private directory and PM_E2E_CREDENTIALS to an unused file path in an existing private directory. Run npm run seed:dev to write the generated five-role JSON and exit. Keep PM_DEV_DIR when starting npm run dev. Set ORIGIN=http://localhost:4173 for a Vite preview run. PORT sets the API port. Existing credentials are never printed. With default settings, the credential path is .local/dev/credentials.json. The development CLI integration test exercises this sequence and a successful login from the configured Origin.

### Error codes

| Status | Codes and meaning |
|---|---|
| 400 | INVALID_REQUEST covers request shape or content. INVALID_CURSOR and INVALID_KEY reject malformed or mismatched pagination and idempotency values. INVALID_MULTIPART and INVALID_FILE reject unsupported file submissions. INVALID_EDGE, INVALID_INTERVAL, INVALID_REVIEWER and INVALID_TIMEZONE identify domain validation failures. INVALID_TOKEN covers expired or consumed redemption tokens. DUPLICATE_ITEM, REASON_REQUIRED and SEARCH_REQUIRED identify missing or duplicate inputs. |
| 401 | UNAUTHENTICATED requires a valid login. MFA_REQUIRED asks for an enrolled second factor after password verification. |
| 403 | BAD_ORIGIN and BAD_CSRF reject unsafe requests. FORBIDDEN rejects a scoped action or field. INVALID_FACTOR rejects enrollment confirmation. |
| 404 | NOT_FOUND covers missing and inaccessible resources. |
| 409 | STALE_VERSION requires refresh. KEY_REUSED indicates an idempotency mismatch. CONFLICT includes uniqueness, interval overlap and relational constraints. ARCHIVED, INACTIVE, NO_TIMER and TIMER_ACTIVE identify unavailable state changes. LAST_CEO, MEMBER_IN_USE and REASSIGN_FIRST protect active responsibilities. INVALID_TRANSITION, REVIEW_REQUIRED, REVIEWER_REQUIRED, INVALID_REVIEWER, SPRINT_STATE and INVALID_DESTINATION reject workflow changes. PARENT_CYCLE and DEPENDENCY_CYCLE reject circular relations. COLUMN_LIMIT and COLUMN_MISMATCH reject workflow configuration. ALREADY_ENROLLED protects the enrolled factor. EXPORT_EXPIRED requires requesting a fresh export. |
| 413 / 415 | INVALID_REQUEST covers oversized JSON or unsupported media. INVALID_FILE covers oversized uploads. STORAGE_LIMIT means the storage quota is full. |
| 429 | LIMIT covers rate or concurrency limits. JOB_LIMIT means the job queue is full. |
| 500 / 503 | INTERNAL is an unexpected server failure. INVALID_FILE may also report a failed file write. BUSY and NOT_READY are retryable service conditions. |
