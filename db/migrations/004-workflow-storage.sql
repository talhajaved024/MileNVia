CREATE TABLE default_columns(name TEXT PRIMARY KEY,category TEXT NOT NULL,sort_order INTEGER NOT NULL) STRICT;
INSERT INTO default_columns VALUES('Backlog','backlog',0),('To Do','todo',1),('In Progress','active',2),('In Review','review',3),('Done','done',4),('Cancelled','cancelled',5);
CREATE TABLE workflow_statuses(id INTEGER PRIMARY KEY,project_id INTEGER NOT NULL REFERENCES projects,public_id TEXT UNIQUE NOT NULL,name TEXT NOT NULL,category TEXT NOT NULL CHECK(category IN('backlog','todo','active','review','done','cancelled')),sort_order INTEGER NOT NULL CHECK(sort_order>=0),UNIQUE(project_id,name),UNIQUE(project_id,id)) STRICT;
CREATE TABLE workflow_transitions(project_id INTEGER NOT NULL,from_id INTEGER NOT NULL,to_id INTEGER NOT NULL,PRIMARY KEY(project_id,from_id,to_id),FOREIGN KEY(project_id,from_id) REFERENCES workflow_statuses(project_id,id),FOREIGN KEY(project_id,to_id) REFERENCES workflow_statuses(project_id,id)) STRICT;
INSERT INTO workflow_statuses(project_id,public_id,name,category,sort_order) SELECT p.id,lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-a'||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6))),default_columns.name,category,sort_order FROM default_columns CROSS JOIN projects p;
INSERT INTO workflow_transitions SELECT a.project_id,a.id,b.id FROM workflow_statuses a JOIN workflow_statuses b ON b.project_id=a.project_id WHERE (a.category||'/'||b.category IN('backlog/todo','todo/active','active/review','review/active','review/done','done/active','cancelled/backlog') OR (b.category='cancelled' AND a.category NOT IN('done','cancelled')));
CREATE TRIGGER project_workflow AFTER INSERT ON projects BEGIN
 INSERT INTO workflow_statuses(project_id,public_id,name,category,sort_order) SELECT new.id,lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-a'||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6))),name,category,sort_order FROM default_columns;
 INSERT INTO workflow_transitions SELECT a.project_id,a.id,b.id FROM workflow_statuses a JOIN workflow_statuses b ON b.project_id=a.project_id WHERE (a.category||'/'||b.category IN('backlog/todo','todo/active','active/review','review/active','review/done','done/active','cancelled/backlog') OR (b.category='cancelled' AND a.category NOT IN('done','cancelled'))) AND a.project_id=new.id;
END;
CREATE TABLE task_positions(task_id INTEGER PRIMARY KEY,project_id INTEGER NOT NULL,status_id INTEGER NOT NULL,rank INTEGER NOT NULL CHECK(rank>=0),FOREIGN KEY(project_id,task_id) REFERENCES tasks(project_id,id),FOREIGN KEY(project_id,status_id) REFERENCES workflow_statuses(project_id,id)) STRICT;
CREATE INDEX positions_board ON task_positions(project_id,status_id,rank,task_id);
INSERT INTO task_positions SELECT t.id,t.project_id,s.id,t.number*1024 FROM tasks t JOIN workflow_statuses s ON s.project_id=t.project_id AND s.category=t.state;
CREATE TRIGGER task_position AFTER INSERT ON tasks BEGIN
 INSERT INTO task_positions SELECT new.id,new.project_id,s.id,new.number*1024 FROM workflow_statuses s WHERE s.project_id=new.project_id AND s.category=new.state ORDER BY s.sort_order,s.id LIMIT 1;
END;
CREATE TABLE attachments(id INTEGER PRIMARY KEY,public_id TEXT NOT NULL UNIQUE,task_id INTEGER NOT NULL REFERENCES tasks,uploaded_by INTEGER NOT NULL REFERENCES users,object_key TEXT NOT NULL UNIQUE,original_name TEXT NOT NULL,size_bytes INTEGER NOT NULL CHECK(size_bytes BETWEEN 1 AND 1048576),sha256 TEXT NOT NULL,created_at INTEGER NOT NULL) STRICT;
CREATE INDEX attachments_task ON attachments(task_id,id);
CREATE TABLE jobs(id INTEGER PRIMARY KEY,public_id TEXT NOT NULL UNIQUE,requester_id INTEGER NOT NULL REFERENCES users,project_id INTEGER REFERENCES projects,type TEXT NOT NULL CHECK(type IN('backup','csv')),state TEXT NOT NULL DEFAULT 'queued' CHECK(state IN('queued','running','done','failed')),attempts INTEGER NOT NULL DEFAULT 0,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,expires_at INTEGER NOT NULL) STRICT;
CREATE INDEX jobs_queue ON jobs(state,id);
CREATE INDEX jobs_actor ON jobs(requester_id,id);
CREATE TABLE outbox(id INTEGER PRIMARY KEY,event_id INTEGER NOT NULL UNIQUE REFERENCES task_events,created_at INTEGER NOT NULL) STRICT;
CREATE TRIGGER event_outbox AFTER INSERT ON task_events BEGIN INSERT INTO outbox(event_id,created_at) VALUES(new.id,new.occurred_at); END;
