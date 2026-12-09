# Integration status

| Gate | Result | Evidence |
|---|---|---|
| Self-service password change | Pass on local integration stack | All roles can change their own password. See the [0.7.0 implementation handoff](backend/api-handoff.md). |
| Team Lead and staffing, 0.8.0 | Backend PASS / frontend BLOCKED | Contract and generated types are available locally. Claude owns role display, specialty controls, staffing badges, lead selection and real-browser verification. The current UI typecheck flags the missing Team Lead label. See the [implementation handoff](backend/api-handoff.md). |
| CEO oversight and member picker | Pass on local preview | A manager created a project and searched Add member. The CEO was absent from the picker and opened the project directly in a separate browser session. |
| Backend workflows | Pass for exercised cases | Ten backend tests pass. Production CLI bootstrap, MFA, persisted projects after process restart, session revocation, key rotation and isolated backup recovery use a real database. |
| Frontend integration | Pass on development stack | Claude reports 33/33 real-API browser tests passed against 0.7.0, including password change and invite redemption at the 10-character minimum. |
| Production preview browser run | Pass in Claude’s environment | The production frontend build passed against an isolated API using Vite preview. The earlier Codex run encountered EPERM during Playwright worker startup. |
| Production deployment | Blocked | Compose configuration validates. Live Linux containers, trusted TLS through Caddy, off-host restore and target-host performance await a suitable host. |
| Git handoff | Blocked | The workspace restricts writes under .git and has no configured remote. The contract is available locally. |

Claude tracks the continuous end-to-end workflow, degraded responses, manual accessibility/device checks and field metrics in [frontend status](frontend/status.md). Backend findings and release gates are recorded in [release evidence](release-evidence.md).
