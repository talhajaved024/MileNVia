CREATE TABLE auth_tokens(
 token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users, purpose TEXT NOT NULL CHECK(purpose IN('invite','reset')),
 expires_at INTEGER NOT NULL, consumed_at INTEGER
) STRICT;
CREATE INDEX auth_tokens_user ON auth_tokens(user_id);
CREATE TABLE mfa_credentials(user_id INTEGER PRIMARY KEY REFERENCES users, secret TEXT NOT NULL, last_step INTEGER NOT NULL DEFAULT -1) STRICT;
CREATE TABLE recovery_codes(user_id INTEGER NOT NULL REFERENCES users, digest TEXT NOT NULL UNIQUE, consumed_at INTEGER) STRICT;
CREATE TABLE user_preferences(user_id INTEGER PRIMARY KEY REFERENCES users, theme TEXT NOT NULL CHECK(theme IN('system','light','dark')), density TEXT NOT NULL CHECK(density IN('comfortable','compact')), version INTEGER NOT NULL) STRICT;
CREATE TABLE sprints(
 id INTEGER PRIMARY KEY, public_id TEXT NOT NULL UNIQUE, project_id INTEGER NOT NULL REFERENCES projects,
 name TEXT NOT NULL, goal TEXT NOT NULL, starts_on TEXT NOT NULL, ends_on TEXT NOT NULL CHECK(ends_on>=starts_on),
 state TEXT NOT NULL DEFAULT 'planned' CHECK(state IN('planned','active','closed')),version INTEGER NOT NULL DEFAULT 1,updated_at INTEGER NOT NULL, UNIQUE(project_id,id)
) STRICT;
CREATE UNIQUE INDEX one_active_sprint ON sprints(project_id) WHERE state='active';
CREATE TABLE milestones(
 id INTEGER PRIMARY KEY,public_id TEXT NOT NULL UNIQUE,project_id INTEGER NOT NULL REFERENCES projects,title TEXT NOT NULL,due_date TEXT NOT NULL,version INTEGER NOT NULL DEFAULT 1,updated_at INTEGER NOT NULL,UNIQUE(project_id,id)
) STRICT;
CREATE TABLE labels(id INTEGER PRIMARY KEY,public_id TEXT NOT NULL UNIQUE,project_id INTEGER NOT NULL REFERENCES projects,name TEXT NOT NULL,color TEXT NOT NULL,UNIQUE(project_id,name),UNIQUE(project_id,id)) STRICT;
CREATE TABLE task_plans(
 task_id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL, sprint_id INTEGER, milestone_id INTEGER,parent_id INTEGER,
 due_date TEXT,priority TEXT NOT NULL DEFAULT 'normal' CHECK(priority IN('low','normal','high','urgent')),estimate_minutes INTEGER NOT NULL DEFAULT 0 CHECK(estimate_minutes>=0),
 FOREIGN KEY(project_id,task_id) REFERENCES tasks(project_id,id),FOREIGN KEY(project_id,sprint_id) REFERENCES sprints(project_id,id),
 FOREIGN KEY(project_id,milestone_id) REFERENCES milestones(project_id,id),FOREIGN KEY(project_id,parent_id) REFERENCES tasks(project_id,id),CHECK(task_id<>parent_id)
) STRICT;
CREATE INDEX plans_sprint ON task_plans(sprint_id,task_id);
CREATE INDEX plans_parent ON task_plans(parent_id);
CREATE INDEX plans_due ON task_plans(project_id,due_date);
CREATE TABLE task_dependencies(
 project_id INTEGER NOT NULL,task_id INTEGER NOT NULL,depends_on_id INTEGER NOT NULL,PRIMARY KEY(task_id,depends_on_id),CHECK(task_id<>depends_on_id),
 FOREIGN KEY(project_id,task_id) REFERENCES tasks(project_id,id),FOREIGN KEY(project_id,depends_on_id) REFERENCES tasks(project_id,id)
) STRICT;
CREATE INDEX dep_reverse ON task_dependencies(depends_on_id,task_id);
CREATE TABLE task_labels(project_id INTEGER NOT NULL,task_id INTEGER NOT NULL,label_id INTEGER NOT NULL,PRIMARY KEY(task_id,label_id),
 FOREIGN KEY(project_id,task_id) REFERENCES tasks(project_id,id),FOREIGN KEY(project_id,label_id) REFERENCES labels(project_id,id)) STRICT;
CREATE INDEX label_reverse ON task_labels(label_id,task_id);
CREATE TABLE checklist_items(id INTEGER PRIMARY KEY,public_id TEXT NOT NULL UNIQUE,task_id INTEGER NOT NULL REFERENCES tasks,text TEXT NOT NULL,checked INTEGER NOT NULL DEFAULT 0 CHECK(checked IN(0,1)),version INTEGER NOT NULL DEFAULT 1,updated_at INTEGER NOT NULL) STRICT;
CREATE INDEX checklist_task ON checklist_items(task_id,id);
CREATE TABLE time_entries(id INTEGER PRIMARY KEY,public_id TEXT NOT NULL UNIQUE,task_id INTEGER NOT NULL REFERENCES tasks,user_id INTEGER NOT NULL REFERENCES users,started_at INTEGER NOT NULL,ended_at INTEGER NOT NULL CHECK(ended_at>started_at),duration_minutes INTEGER NOT NULL CHECK(duration_minutes>=0)) STRICT;
CREATE INDEX time_user ON time_entries(user_id,started_at);
CREATE INDEX time_task ON time_entries(task_id,id);
CREATE TRIGGER prevent_time_overlap BEFORE INSERT ON time_entries WHEN EXISTS(SELECT 1 FROM time_entries WHERE user_id=NEW.user_id AND started_at<NEW.ended_at AND ended_at>NEW.started_at) BEGIN SELECT RAISE(ABORT,'Overlapping time'); END;
CREATE TABLE task_watchers(task_id INTEGER NOT NULL REFERENCES tasks,user_id INTEGER NOT NULL REFERENCES users,PRIMARY KEY(task_id,user_id)) STRICT;
CREATE INDEX watched ON task_watchers(user_id,task_id);
CREATE TABLE sprint_task_snapshots(project_id INTEGER NOT NULL,sprint_id INTEGER NOT NULL,task_id INTEGER NOT NULL,estimate_minutes INTEGER NOT NULL,baseline_state TEXT NOT NULL,final_state TEXT,captured_at INTEGER NOT NULL,PRIMARY KEY(sprint_id,task_id),FOREIGN KEY(project_id,sprint_id) REFERENCES sprints(project_id,id),FOREIGN KEY(project_id,task_id) REFERENCES tasks(project_id,id)) STRICT;
CREATE TABLE sprint_events(id INTEGER PRIMARY KEY,sprint_id INTEGER NOT NULL REFERENCES sprints,actor_id INTEGER NOT NULL REFERENCES users,state TEXT NOT NULL,created_at INTEGER NOT NULL) STRICT;
ALTER TABLE tasks ADD COLUMN archived_at INTEGER;
ALTER TABLE projects ADD COLUMN timezone TEXT NOT NULL DEFAULT 'UTC';
CREATE VIRTUAL TABLE task_search USING fts5(title,content='tasks',content_rowid='id');
CREATE TRIGGER search_insert AFTER INSERT ON tasks BEGIN INSERT INTO task_search(rowid,title) VALUES(new.id,new.title); END;
CREATE TRIGGER search_update AFTER UPDATE OF title ON tasks BEGIN INSERT INTO task_search(task_search,rowid,title) VALUES('delete',old.id,old.title); INSERT INTO task_search(rowid,title) VALUES(new.id,new.title); END;
INSERT INTO task_search(task_search) VALUES('rebuild');
