-- Keep the existing task categories for reporting, sprint history and board positions.
INSERT INTO lookup_options(kind,code,label,position) VALUES
 ('boards','tasks','Tasks',1),('boards','bugs','Bugs',2),
 ('bugStates','backlog','Backlog',1),('bugStates','todo','To Do',2),
 ('bugStates','active','In Progress',3),('bugStates','review','Resolved',4),
 ('bugStates','done','Closed',5);

CREATE TABLE bug_transitions(
 source TEXT NOT NULL, destination TEXT NOT NULL,
 PRIMARY KEY(source,destination)
) STRICT;
INSERT INTO bug_transitions VALUES
 ('backlog','todo'),('todo','active'),('active','review'),
 ('review','active'),('review','done'),('done','active');

-- A system event has no user. Preserve the event IDs referenced by notifications and the outbox.
PRAGMA defer_foreign_keys=ON;
CREATE TEMP TABLE saved_events AS SELECT * FROM task_events;
DROP TABLE task_events;
CREATE TABLE task_events(
 id INTEGER PRIMARY KEY, task_id INTEGER NOT NULL REFERENCES tasks, actor_id INTEGER REFERENCES users,
 event_type TEXT NOT NULL, state TEXT NOT NULL, reason TEXT, occurred_at INTEGER NOT NULL,
 public_id TEXT, CHECK(actor_id IS NOT NULL OR event_type IN ('autoCloseBug','assignBugReporter'))
) STRICT;
INSERT INTO task_events SELECT * FROM saved_events;
DROP TABLE saved_events;
CREATE INDEX events_task ON task_events(task_id,id);
CREATE INDEX events_time ON task_events(task_id,occurred_at,id);
CREATE UNIQUE INDEX task_events_public ON task_events(public_id);
CREATE TRIGGER task_events_identity AFTER INSERT ON task_events BEGIN UPDATE task_events SET public_id=lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-a'||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6))) WHERE id=new.id; END;
CREATE TRIGGER event_outbox AFTER INSERT ON task_events BEGIN INSERT INTO outbox(event_id,created_at) VALUES(new.id,new.occurred_at); END;

ALTER TABLE tasks ADD COLUMN auto_close_at INTEGER;
CREATE INDEX bugs_due ON tasks(auto_close_at,id) WHERE auto_close_at IS NOT NULL AND archived_at IS NULL;
CREATE INDEX bugs_by_state ON tasks(project_id,state,id) WHERE type='bug' AND archived_at IS NULL;

-- Preserve prior review decisions. Do not start a timer for a legacy In Review task.
CREATE TEMP TABLE open_reports AS
 SELECT t.id, t.assignee_id IS NULL AND EXISTS(
   SELECT 1 FROM project_members m JOIN users u ON u.id=m.user_id
   WHERE m.project_id=t.project_id AND m.user_id=t.reporter_id AND m.removed_at IS NULL AND u.active=1
   AND u.id IS NOT t.reviewer_id) AS assign
 FROM tasks t JOIN bug_reports b ON b.task_id=t.id JOIN projects p ON p.id=t.project_id
 WHERE t.archived_at IS NULL AND p.archived=0 AND t.state NOT IN ('done','cancelled');
UPDATE tasks SET type='bug',review_required=CASE WHEN state='review' THEN review_required ELSE 0 END,version=version+1,updated_at=round(unixepoch('subsec')*1000)
 WHERE id IN(SELECT id FROM open_reports);
UPDATE tasks SET assignee_id=reporter_id WHERE id IN(SELECT id FROM open_reports WHERE assign);
INSERT INTO task_events(task_id,event_type,state,occurred_at)
 SELECT id,'assignBugReporter',state,updated_at FROM tasks WHERE id IN(SELECT id FROM open_reports WHERE assign);
INSERT INTO audit_logs(action,target,request_id,occurred_at)
 SELECT 'assignBugReporter',public_id,'migration-019',updated_at FROM tasks WHERE id IN(SELECT id FROM open_reports WHERE assign);
DROP TABLE open_reports;
