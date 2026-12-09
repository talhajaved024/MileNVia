-- Keep existing user IDs and relationships while extending the role constraint.
PRAGMA defer_foreign_keys=ON;
CREATE TEMP TABLE preserved_users AS SELECT * FROM users;
DROP TABLE users;
CREATE TABLE users (
 id INTEGER PRIMARY KEY, public_id TEXT NOT NULL UNIQUE, email TEXT NOT NULL UNIQUE CHECK(email=lower(trim(email))),
 name TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('ceo','manager','team_lead','senior','junior','trainee')),
 password_hash TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1 CHECK(active IN(0,1)), timezone TEXT NOT NULL DEFAULT 'UTC',
 version INTEGER NOT NULL DEFAULT 1, updated_at INTEGER NOT NULL,
 specialty TEXT CHECK(specialty IN ('frontend','backend','database_administration','ui_ux','full_stack'))
) STRICT;
INSERT INTO users(id,public_id,email,name,role,password_hash,active,timezone,version,updated_at)
SELECT id,public_id,email,name,role,password_hash,active,timezone,version,updated_at FROM preserved_users;
DROP TABLE preserved_users;
CREATE TRIGGER protect_last_ceo BEFORE UPDATE OF active,role ON users
WHEN OLD.active=1 AND OLD.role='ceo' AND (NEW.active=0 OR NEW.role<>'ceo')
 AND NOT EXISTS(SELECT 1 FROM users WHERE id<>OLD.id AND role='ceo' AND active=1)
BEGIN SELECT RAISE(ABORT,'Final active CEO'); END;

CREATE TRIGGER export_user_role AFTER UPDATE OF role,active ON users
WHEN OLD.role<>NEW.role OR OLD.active<>NEW.active BEGIN UPDATE project_visibility SET version=version+1 WHERE project_id IN(SELECT project_id FROM project_members WHERE user_id=NEW.id); END;
DROP TRIGGER prevent_invalid_open_task;
CREATE TRIGGER prevent_invalid_open_task BEFORE UPDATE OF state,assignee_id,reviewer_id ON tasks
WHEN NEW.state NOT IN ('done','cancelled') AND NEW.archived_at IS NULL AND (
 (NEW.assignee_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM project_members m JOIN users u ON u.id=m.user_id WHERE m.project_id=NEW.project_id AND m.user_id=NEW.assignee_id AND m.removed_at IS NULL AND u.active=1))
 OR (NEW.reviewer_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM project_members m JOIN users u ON u.id=m.user_id WHERE m.project_id=NEW.project_id AND m.user_id=NEW.reviewer_id AND m.removed_at IS NULL AND u.active=1 AND u.role IN('ceo','manager','team_lead','senior')))
)
BEGIN SELECT RAISE(ABORT,'Reassign before reopening'); END;


ALTER TABLE projects ADD COLUMN team_lead_id INTEGER REFERENCES users(id);
CREATE INDEX projects_team_lead ON projects(team_lead_id);
CREATE TRIGGER export_lead_changed AFTER UPDATE OF team_lead_id ON projects
WHEN OLD.team_lead_id IS NOT NEW.team_lead_id
BEGIN UPDATE project_visibility SET version=version+1 WHERE project_id=NEW.id; END;

CREATE TRIGGER project_lead_update BEFORE UPDATE OF team_lead_id ON projects
WHEN NEW.team_lead_id IS NOT NULL AND NOT EXISTS(
 SELECT 1 FROM users u JOIN project_members m ON m.user_id=u.id
 WHERE m.project_id=NEW.id AND m.removed_at IS NULL AND u.id=NEW.team_lead_id
 AND u.active=1 AND u.role='team_lead'
)
BEGIN SELECT RAISE(ABORT,'Invalid project lead'); END;
