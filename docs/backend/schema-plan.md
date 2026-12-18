# Database and migration plan

The public API uses UUIDs. Integer keys keep joins local and compact. Project-qualified relations prevent cross-project membership, parent, sprint, label and dependency references. Membership retains history through removed_at. Scoped conditional writes run inside BEGIN IMMEDIATE with event, notification and audit effects. Nested service calls participate in the existing transaction.

| Migration | Responsibility |
|---|---|
| 001 | Identity, hashed sessions, project counters and memberships, tasks, threaded comments, audit, events and idempotency |
| 002 | Planning, scoped dependencies, time history, preferences, FTS5 and collaboration |
| 003 | Opaque history and notification identifiers, including populated installations |
| 004 | Backfill default workflow columns, transitions and board positions. Introduce attachments, jobs and outbox. |
| 005 | Original export invalidation generation |
| 006 | Project/task details, active timers, assignment and reporting indexes |
| 007 | Expiring MFA enrollment and cleanup indexes |
| 008 | Immutable task numbers, owner and last-CEO constraints, active assignment checks when reopening and board rank allocation |
| 009 | Per-project export visibility generation. Existing CSV results require regeneration. |
| 010 | Extend the user role constraint, preserve user IDs and referencing records, add nullable primary specialty and indexed project lead, and invalidate outstanding export snapshots on lead replacement. |
| 011 | Add marketing roles, brands, tracker rows and shared task ownership. |
| 012 | Derive an indexed account domain from the role, prevent role updates across domains and constrain primary specialties by department. Preserve existing IDs, specialties and references. |
| 013 | Add the marketing department Manager and Web Development specialty. Extend task statuses, retain deleted rows and recover creator IDs from recorded creation events. Preserve existing brand tasks and ownership links. |

Migration 019 adds bug board vocabulary, transitions and an indexed task closure deadline. It preserves event IDs while permitting a null actor for system events. Eligible open reports with no assignee receive their submitter. Earlier In Review work retains its manual review gate and has no retroactive deadline.

The migration runner checks SHA-256 over LF-normalized SQL, validates the recorded prefix and applies pending SQL atomically. An independent SQLite installation lease prevents simultaneous API writers and migrations. Online snapshot uses a separate connection. Immutable upload objects are copied by reference from the snapshot manifest. The upgrade test starts with a populated 001 database, backs it up, migrates both original and restored copies, verifies search and board backfills, and detects an altered migration checksum.

Run npm test for the rehearsal and npm run bench for measured plans. Background maintenance prunes expired sessions, invitation/reset tokens, pending MFA enrollments and idempotency keys in bounded batches. Expired CSV results are unlinked before their job record is removed. Old unreferenced upload files receive a 24-hour grace period. Historical audit, task records and operator backup retention remain owner controlled.
