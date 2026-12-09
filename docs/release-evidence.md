# Release evidence

Production release remains blocked on environment checks and owner acceptance. Contract 0.8.0 and its generated types are available in the shared repository. The focused CEO oversight browser check covered 0.7.1. Team Lead and specialty UI acceptance is pending with Claude. See [backend status](backend/status.md) and [integration status](integration-status.md).

## Contract 0.7.0 update

All ten backend tests passed after adding self-service password changes. The role matrix now covers 405 decisions. Backend lint, backend and frontend typechecks, and generated contract drift checks passed. Claude reports 33/33 browser tests passed against the real 0.7.0 API and the production frontend build on 2026-12-09. The tests exercised invite redemption and password change with exactly 10 characters, subsequent sign-in and second-browser revocation. The benchmark figures below belong to contract 0.6.0.

## Contract 0.6.0 verification on the development host

- Nine backend tests passed. The domain policy matrix checked 400 role/operation decisions. HTTP tests separately recorded 208 authenticated nonmember denials and 36 CEO-only denials.
- Production-mode native subprocesses exercised CEO bootstrap, mandatory MFA, session-cookie attributes, restart persistence, session revocation, offline key rotation and login against an isolated operator restore.
- The production CLI rejects upgrades while the API holds the installation lease. After shutdown it creates the pre-upgrade backup and migrates under one lease.
- SQLite upgrade, foreign-key and integrity checks passed. A separate small-fixture restore through authorized attachment retrieval took 173 ms. A corrupted attachment blocked release of the restored database filename.
- Contract generation drift, backend lint/typecheck, frontend build/lint/typecheck and 80 frontend unit/component tests passed. Claude recorded 32 passing browser tests on the real 0.6.0 development stack. The local production-preview harness encountered EPERM when starting Playwright workers.
- A prior 900-second workload on contract 0.6.0 completed 290,580 reads and 72,647 writes. The read/write p95 was 66.047/69.183 ms and p99 was 82.303/85.311 ms. No workload errors occurred. Integrity passed. This run predates migrations 008 and 009. [Report](backend/benchmark-0.6.0.json)
- A nine-migration 60-second confirmation met the local latency targets with 20,040 reads and 5,009 writes, p95 53.567/55.423 ms and zero workload errors. [Report](backend/benchmark-verification.json)

## Final-schema workload

The 900-second run completed 318,595 reads and 79,650 writes (398,245 requests). Read/write p95 was 25.759/28.719 ms and p99 was 55.007/57.727 ms. One setup login was throttled, the measured workload had zero errors, and SQLite integrity passed. Both local p95 measurements met the specified budgets of 200 ms for reads and 350 ms for writes. [Full-duration report](backend/benchmark-final.json)

The 300-second mixed-role run completed 107,240 reads and 26,802 writes with 50 sessions across all five roles. Read/write p95 was 22.111/25.535 ms and p99 was 31.423/33.663 ms. One login was throttled during setup, the measured workload had zero errors, and database integrity passed. The query plans show indexed board, assignment and comment access and FTS index use for search. [Mixed-role report](backend/benchmark-mixed-roles.json)

Both runs used 100 accounts, 100 projects, 100,000 tasks and 300,000 comments. They overlapped on the same development machine. The sustained workload alternated project task lists and personal work reads with versioned task updates (80% reads, 20% writes and 100 ms client think time). Login, upload, dashboard and report latency samples were collected separately during preparation.

## Outstanding gates

The local Windows machine has 16 logical CPUs and 31 GiB RAM. The specified 4 vCPU/8 GiB Linux deployment still needs load and off-host recovery drills. Local checksums detect corruption. Independent backup authenticity, storage encryption and retention require operator evidence.

The Compose configuration validates. The Linux CI rehearsal builds both images, checks the SPA and API through trusted localhost TLS, then checks project persistence after restart. The Docker daemon was unavailable here. Production DNS/TLS and target RPO/RTO are unverified. The registry advisory request was refused. The [production API inventory](backend/api-sbom.json) is available for a connected scan. Git publication requires a writable checkout and configured remote. Owner approval of production policies and deployment remains pending.
