DROP TRIGGER visibility_users_INSERT;
DROP TRIGGER visibility_users_UPDATE;
DROP TRIGGER visibility_users_DELETE;
DROP TRIGGER visibility_project_members_INSERT;
DROP TRIGGER visibility_project_members_UPDATE;
DROP TRIGGER visibility_project_members_DELETE;
DROP TRIGGER visibility_projects_INSERT;
DROP TRIGGER visibility_projects_UPDATE;
DROP TRIGGER visibility_projects_DELETE;
DROP TRIGGER visibility_tasks_INSERT;
DROP TRIGGER visibility_tasks_UPDATE;
DROP TRIGGER visibility_tasks_DELETE;
DROP TABLE visibility_version;
CREATE TABLE project_visibility(project_id INTEGER PRIMARY KEY REFERENCES projects,version INTEGER NOT NULL) STRICT;
INSERT INTO project_visibility SELECT id,1 FROM projects;
UPDATE jobs SET visibility_version=-1 WHERE type='csv';
CREATE TRIGGER export_project_new AFTER INSERT ON projects BEGIN INSERT INTO project_visibility VALUES(NEW.id,1); END;
CREATE TRIGGER export_project_policy AFTER UPDATE OF owner_id,archived ON projects
WHEN OLD.owner_id<>NEW.owner_id OR OLD.archived<>NEW.archived
BEGIN UPDATE project_visibility SET version=version+1 WHERE project_id=NEW.id; END;
CREATE TRIGGER export_member_removed AFTER UPDATE OF removed_at ON project_members
WHEN NEW.removed_at IS NOT OLD.removed_at BEGIN UPDATE project_visibility SET version=version+1 WHERE project_id=NEW.project_id; END;
CREATE TRIGGER export_member_deleted AFTER DELETE ON project_members BEGIN UPDATE project_visibility SET version=version+1 WHERE project_id=OLD.project_id; END;
CREATE TRIGGER export_user_role AFTER UPDATE OF role,active ON users
WHEN OLD.role<>NEW.role OR OLD.active<>NEW.active BEGIN UPDATE project_visibility SET version=version+1 WHERE project_id IN(SELECT project_id FROM project_members WHERE user_id=NEW.id); END;
CREATE TRIGGER export_task_visibility AFTER UPDATE OF assignee_id,archived_at ON tasks
WHEN OLD.assignee_id IS NOT NEW.assignee_id OR OLD.archived_at IS NOT NEW.archived_at
BEGIN UPDATE project_visibility SET version=version+1 WHERE project_id=NEW.project_id; END;
CREATE TRIGGER export_task_deleted AFTER DELETE ON tasks BEGIN UPDATE project_visibility SET version=version+1 WHERE project_id=OLD.project_id; END;
