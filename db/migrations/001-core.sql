CREATE TABLE users (
 id INTEGER PRIMARY KEY, public_id TEXT NOT NULL UNIQUE, email TEXT NOT NULL UNIQUE CHECK(email=lower(trim(email))),
 name TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('ceo','manager','senior','junior','trainee')),
 password_hash TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1 CHECK(active IN(0,1)), timezone TEXT NOT NULL DEFAULT 'UTC',
 version INTEGER NOT NULL DEFAULT 1, updated_at INTEGER NOT NULL
) STRICT;
CREATE TABLE sessions (
 token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users, idle_until INTEGER NOT NULL, absolute_until INTEGER NOT NULL
) STRICT;
CREATE INDEX sessions_user ON sessions(user_id);
CREATE INDEX sessions_expire ON sessions(idle_until);
CREATE TABLE projects (
 id INTEGER PRIMARY KEY, public_id TEXT NOT NULL UNIQUE, key TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
 owner_id INTEGER NOT NULL REFERENCES users, archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN(0,1)),
 next_number INTEGER NOT NULL DEFAULT 1, version INTEGER NOT NULL DEFAULT 1, updated_at INTEGER NOT NULL
) STRICT;
CREATE TABLE project_members(
 project_id INTEGER NOT NULL REFERENCES projects, user_id INTEGER NOT NULL REFERENCES users,
 removed_at INTEGER, PRIMARY KEY(project_id,user_id)
) STRICT;
CREATE INDEX members_active ON project_members(user_id,project_id) WHERE removed_at IS NULL;
CREATE TABLE tasks(
 id INTEGER PRIMARY KEY, public_id TEXT NOT NULL UNIQUE, project_id INTEGER NOT NULL REFERENCES projects,
 number INTEGER NOT NULL CHECK(number>0), title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 200),
 state TEXT NOT NULL DEFAULT 'backlog' CHECK(state IN ('backlog','todo','active','review','done','cancelled')),
 reporter_id INTEGER NOT NULL REFERENCES users, assignee_id INTEGER, reviewer_id INTEGER,
 version INTEGER NOT NULL DEFAULT 1, updated_at INTEGER NOT NULL,
 UNIQUE(project_id,number), UNIQUE(project_id,id),
 FOREIGN KEY(project_id,assignee_id) REFERENCES project_members(project_id,user_id),
 FOREIGN KEY(project_id,reviewer_id) REFERENCES project_members(project_id,user_id),
 CHECK(assignee_id IS NULL OR reviewer_id IS NULL OR assignee_id<>reviewer_id)
) STRICT;
CREATE INDEX tasks_project ON tasks(project_id,id);
CREATE INDEX tasks_assignee ON tasks(assignee_id,id);
CREATE INDEX tasks_reporter ON tasks(reporter_id,id);
CREATE INDEX tasks_review ON tasks(project_id,reviewer_id);
CREATE TABLE comments(
 id INTEGER PRIMARY KEY, public_id TEXT NOT NULL UNIQUE, task_id INTEGER NOT NULL REFERENCES tasks,
 author_id INTEGER NOT NULL REFERENCES users, parent_id INTEGER, body TEXT NOT NULL CHECK(length(trim(body)) BETWEEN 1 AND 4000),
 created_at INTEGER NOT NULL, UNIQUE(task_id,id), FOREIGN KEY(task_id,parent_id) REFERENCES comments(task_id,id)
) STRICT;
CREATE TABLE audit_logs(
 id INTEGER PRIMARY KEY, actor_id INTEGER REFERENCES users, action TEXT NOT NULL, target TEXT NOT NULL,
 request_id TEXT NOT NULL, occurred_at INTEGER NOT NULL
) STRICT;
CREATE INDEX audit_actor ON audit_logs(actor_id,occurred_at);
CREATE TABLE task_events(
 id INTEGER PRIMARY KEY, task_id INTEGER NOT NULL REFERENCES tasks, actor_id INTEGER NOT NULL REFERENCES users,
 event_type TEXT NOT NULL, state TEXT NOT NULL, reason TEXT, occurred_at INTEGER NOT NULL
) STRICT;
CREATE INDEX events_task ON task_events(task_id,id);
CREATE TABLE notifications(
 id INTEGER PRIMARY KEY, recipient_id INTEGER NOT NULL REFERENCES users, event_id INTEGER NOT NULL REFERENCES task_events,
 read_at INTEGER, UNIQUE(recipient_id,event_id)
) STRICT;
CREATE TABLE idempotency_keys(
 actor_id INTEGER NOT NULL REFERENCES users, operation TEXT NOT NULL, key TEXT NOT NULL, digest TEXT NOT NULL,
 target TEXT NOT NULL, expires_at INTEGER NOT NULL, PRIMARY KEY(actor_id,operation,key)
) STRICT;
