Codex must read Project_Management_SPEC.md completely. Sections 00 and 15B govern backend work. Claude owns apps/web, tests/e2e, docs/frontend and CLAUDE.md. Codex owns apps/api, db, contracts, scripts, infra, backend docs and shared integration configuration. Only Codex updates the shared lockfile. The human owner controls merges and deployment.

Publish contract changes and generated types before frontend integration. Run npm run contracts:check, npm run typecheck, npm test and npm run bench. Record actual results and pending gates in docs/backend/status.md. Require authorized browser integration evidence and human review before release.

The owner handles Git writes, including staging, commits, branches, merging and pushing. Leave changes uncommitted. Publish contracts and generated types as working-tree diffs for handoff.

All application data, lookup lists, dropdown choices, labels, ordering and eligibility rules must come from SQLite through authenticated backend APIs. Use GET /api/v1/lookups for shared choices and permission-scoped resource endpoints for actual records or workflow transitions. No production frontend data arrays, copied enum lists, mock records or hardcoded fallback choices. Include the data source and real API evidence in every frontend handoff.
