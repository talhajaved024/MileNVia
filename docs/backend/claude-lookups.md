# Claude frontend handoff · Remove hardcoded application data

The owner requires every production data list, dropdown, label, ordering rule and eligibility choice to come from the database and backend. Apply this to all existing features and new work, including Bugs. Leave all Git writes to the owner. Use the uncommitted 0.21.0 OpenAPI and generated types with API migration 017. Stay in frontend-owned files.

## Load once per identity

Use the authenticated typed adapter to GET /api/v1/lookups after sign-in. Use components["schemas"]["Lookups"] and a shared TanStack Query hook keyed by identity. Cancel and clear on logout, replacement or identity change. Refresh on focus or explicit retry. Keep sign-out available during errors. Disable affected inputs during loading, show an accessible error with Retry on failure and preserve valid drafts. Never silently select the first option, submit an obsolete value, or substitute hardcoded data. Use server order and labels. Images, icon components and colors for rendering may be keyed by code. Never generate choices by enumerating those maps or TypeScript types.

## Replace existing sources

| Area | API data to consume |
| --- | --- |
| api/contract.ts, design-system/badge.tsx, People and staffing | domains with isDepartment, roles with domain, label, shortLabel, acceptsSpecialty, canBeReviewer and canBeAssignee, specialties with domain. Remove replicated role and specialty arrays and display maps. Use the signed-in identity and server capabilities for access. |
| Project forms, filters, task badges, dialogs, task properties, reports, planning | projectStatuses, taskTypes, taskStates, taskPriorities, taskSorts, sprintStates and labelColors. Use the actual project workflow, allowed transitions and scope-filtered member candidates for each action. |
| My Work and analytics | myWorkStates, myWorkSorts and the relevant workspace states. Charts use backend values and labels. |
| Marketing tracker and forms | marketingStatuses, marketingPriorities and limits.marketingOwners. Use the authorized people and brand endpoints for records. |
| Settings and project time zones | themes, densities and timezones. Remove the browser-generated timezone list and fallback. Preserve a current saved timezone from the response even if a legacy alias. |
| Bugs and ordinary attachments | bugEvidenceTypes and taskAttachmentTypes provide MIME codes and extensions. Use limits.bugFeature, bugTitle, bugDescription, bugFileMinBytes, bugFileMaxBytes and taskFileMaxBytes. Keep server validation authoritative. |

Keep actual projects, users, brands, labels, members, assignees, sprints, milestones and other records on their scoped, paginated endpoints. The shared catalog contains vocabulary only. Use server capabilities and eligibility flags together. Report missing data to Codex through docs/frontend/handoff-requests.md before adding a control. Static examples are limited to isolated tests. Do not import the fixture into the production client.

## Verification

Audit remaining arrays, object keys, select options, comboboxes, filters and fallback expressions throughout apps/web/src. Add tests for reordered and renamed values, removed options and failed lookup requests. Verify on an isolated real API that a database label/order change appears after refresh without rebuilding the web app, and that blocked requests never populate fallback lists. Check a CEO, software manager, marketing user and reporter. Record the screen-to-endpoint inventory, typecheck, lint, component, build and authorized browser evidence in frontend docs. No Git writes or deployment.
