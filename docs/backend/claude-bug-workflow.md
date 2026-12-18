# Bug assignment, board and follow-up

Contract 0.22.1, migration 019, uncommitted diff against fd7744c. Claude owns apps/web, tests/e2e and the frontend evidence. **Reporters can submit bugs, comment, reply and reopen their own unresolved fixes. Reopen is their only status action.**

## Reopen a bug (owner update, 0.22.1)

Show **Reopen bug** only when the scoped BugReport response has `canReopen === true`. Ask what still fails, and explain that the reason appears in the shared discussion. POST `/api/v1/bugs/projects/{project}/reports/{report}/reopen` (operation `reopenBug`) with `expectedVersion` from the report and a nonblank `reason` up to 500 characters. Send the usual CSRF and session headers. Do not submit a separate comment or a destination state.

The API checks the active membership, original submitter and SQLite bug_transitions. A resolved or closed report, including an automatically closed one, returns to In Progress with the same assignee. The updated BugReport has a new version, canReopen false and autoCloseAt null. Refresh the report and discussion. Show a conflict and refetch on 409, including a closure while the form was open. Keep the draft available for review. A 404 means the report is no longer accessible. A later resolution starts a fresh 24 hours.

## Sign-in copy removal

In `apps/web/src/auth/LoginPage.tsx`, remove the hint “Signs in as soon as all 6 digits are in. A code works once and changes every 30 seconds.” Leave the space empty without replacement copy. Remove the unused `otpHintId` and set `describedBy={fieldErrors.otp ? otpErrorId : undefined}` on `OtpInput` so validation errors remain accessible.

Keep six-digit auto-submit, Verify, error handling and recovery codes unchanged. Run `npm test --workspace @pm/web -- src/auth/LoginPage.test.tsx` and confirm the hint is absent on the two-factor sign-in screen. This is a copy change only. The existing `POST /api/v1/auth/login` challenge and SQLite-backed factor verification stay unchanged.

## Assignment and tracking

- POST /api/v1/bugs/projects/{project}/reports assigns the authenticated submitter automatically. Show the signed-in name as the initial assignee, then use the committed response. The form accepts no assignee or status overrides.
- GET /api/v1/bugs/projects/{project}/reports returns only the submitter's reports. Use assigneeName, commentCount, state and autoCloseAt. Show changes after reassignment. Never infer that the reporter is still the assignee. Render the current name on the task list, card and detail view too. Task.assigneeId remains the stable reference. An assignee outside the loaded roster can still have an assigneeName.
- Keep ordinary assignment choices scoped to the project and catalog eligibility. A reporter is a special initial assignment on their own report only. An authorized planner can hand work to a developer via PATCH /tasks/{task}/plan with expectedVersion. Reassign open work before removing a reporter. Existing eligible open unassigned reports are backfilled. Manually assigned work is preserved.

## Board

- Load boards and bugStates from authenticated GET /api/v1/lookups (SQLite lookup_options). Use server labels and ordering. Do not copy these values into UI arrays. Task.board selects the vocabulary in combined lists and details. When required catalog data is missing, offer retry.
- In ProjectBoard, separate the two views using the boards catalog. Include board in the URL, query keys and optimistic updates. Keep the ordinary project workflow for board=tasks. GET /api/v1/projects/{project}/tasks with no board parameter remains the combined list. Historical cancelled items stay on the ordinary board.
- For each bug column request GET /api/v1/projects/{project}/tasks?board=bugs&state={code}&sort=rank with independent cursors. Group by state. The API reuses the existing categories for reporting and positions. The returned bugStates labels are Backlog, To Do, In Progress, Resolved and Closed. In bug views review means Resolved and done means Closed.
- Render only Task.allowedStates as destinations, including for keyboard actions. Use POST /tasks/{task}/transition with state and expectedVersion. For drag ordering use POST /tasks/{task}/move with the matching project workflow columnId and optional beforeId. Refresh both columns after a conflict. A return to In Progress from Resolved or Closed needs a reason. Never offer cancellation on the bug board. Ordinary tasks retain their configured transitions.
- The service starts a 24-hour timer on resolution. Show autoCloseAt in local time when present. Manual closure or reopening clears it. Comments and reordering leave it intact. The next resolution starts a new timer. A legacy In Review item without a deadline still requires manual review. History allows actorId=null for the system. Handle autoCloseBug and assignBugReporter without attributing them to a person.

## Shared discussion

- GET /api/v1/bugs/projects/{project}/reports/{report}/comments uses the submitted report id. Render paginated comments with authorName, createdAt, body and parentId. Provide a composer and a Reply action. Preserve a reply link even if its parent is on a different page.
- POST to the same URL with JSON body text in the body field and optional parentId. Use the session, CSRF header and a UUID Idempotency-Key per submission. Retain that key on a retry of the same text. Refresh the thread and count. No mentions, assignment, general status picker or close controls in the Bugs workspace. Show a refresh action and refetch on focus. The reporter does not have access to the team SSE stream.
- The underlying SQLite comments are shared with GET and POST /tasks/{task}/comments. **Tell team members that the submitting reporter can read the whole discussion, including earlier comments.** Do not present this thread as private notes. Internal task descriptions, file downloads and other reporters' reports remain unavailable through the reporter routes.

## Evidence and pending checks

The Fastify HTTP tests in apps/api/test/bugs.test.mjs use a fresh SQLite database and real authentication. They verify the committed reporter assignment and board query, team comment and reporter reply, duplicate retry, change of assignee, two-reporter isolation, removal, forbidden status changes, scheduled closure and reporter reopening from Resolved, manually Closed and automatically Closed. The upgrade test checks existing assignments, notifications and outbox references.

Claude should run the web gates and authorized browser integration against the migrated API without Gmail credentials. Verify names, pagination, reply nesting, cross-report denial, manual and scheduled closure, reopening, drag and keyboard moves, refresh after reassignment, and absence of reporter mutation controls except submit/comment/reply and the server-authorized Reopen action. Capture real responses and browser evidence in the frontend handoff. Do not change a live database or send test mail.
