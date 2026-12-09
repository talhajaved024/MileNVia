-- Keep existing user IDs and relationships while extending the role constraint.
PRAGMA defer_foreign_keys=ON;
CREATE TEMP TABLE preserved_users AS SELECT * FROM users;
DROP TABLE users;
CREATE TABLE users (
 id INTEGER PRIMARY KEY, public_id TEXT NOT NULL UNIQUE, email TEXT NOT NULL UNIQUE CHECK(email=lower(trim(email))),
 name TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('ceo','manager','team_lead','senior','junior','trainee','marketing_manager','marketing_contributor')),
 password_hash TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1 CHECK(active IN(0,1)), timezone TEXT NOT NULL DEFAULT 'UTC',
 version INTEGER NOT NULL DEFAULT 1, updated_at INTEGER NOT NULL,
 specialty TEXT CHECK(specialty IN ('frontend','backend','database_administration','ui_ux','full_stack'))
) STRICT;
INSERT INTO users(id,public_id,email,name,role,password_hash,active,timezone,version,updated_at,specialty)
SELECT id,public_id,email,name,role,password_hash,active,timezone,version,updated_at,specialty FROM preserved_users;
DROP TABLE preserved_users;
CREATE TRIGGER protect_last_ceo BEFORE UPDATE OF active,role ON users
WHEN OLD.active=1 AND OLD.role='ceo' AND (NEW.active=0 OR NEW.role<>'ceo')
 AND NOT EXISTS(SELECT 1 FROM users WHERE id<>OLD.id AND role='ceo' AND active=1)
BEGIN SELECT RAISE(ABORT,'Final active CEO'); END;

CREATE TRIGGER export_user_role AFTER UPDATE OF role,active ON users
WHEN OLD.role<>NEW.role OR OLD.active<>NEW.active BEGIN UPDATE project_visibility SET version=version+1 WHERE project_id IN(SELECT project_id FROM project_members WHERE user_id=NEW.id); END;

CREATE TABLE marketing_brands (
 id INTEGER PRIMARY KEY, public_id TEXT NOT NULL UNIQUE,
 code TEXT NOT NULL UNIQUE, name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 200),
 manager_id INTEGER NOT NULL REFERENCES users, version INTEGER NOT NULL DEFAULT 1,
 next_number INTEGER NOT NULL DEFAULT 1
) STRICT;
CREATE INDEX marketing_brands_manager ON marketing_brands(manager_id,id);

CREATE TABLE marketing_tasks (
 id INTEGER PRIMARY KEY, public_id TEXT NOT NULL UNIQUE, brand_id INTEGER NOT NULL REFERENCES marketing_brands,
 number INTEGER NOT NULL CHECK(number>0), title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 200),
 description TEXT NOT NULL DEFAULT '', assigned_date TEXT, deadline TEXT,
 progress INTEGER CHECK(progress BETWEEN 0 AND 100),
 status TEXT CHECK(status IN('planned','in_progress','completed')),
 priority TEXT CHECK(priority IN('low','medium','high')),
 assigned_by INTEGER REFERENCES users, completion_date TEXT,
 remarks TEXT NOT NULL DEFAULT '', link TEXT,
 version INTEGER NOT NULL DEFAULT 1,
 UNIQUE(brand_id,number), CHECK(deadline IS NULL OR assigned_date IS NULL OR deadline>=assigned_date),
 CHECK(completion_date IS NULL OR assigned_date IS NULL OR completion_date>=assigned_date)
) STRICT;
CREATE INDEX marketing_tasks_brand ON marketing_tasks(brand_id,id);
CREATE TABLE marketing_task_owners (
 task_id INTEGER NOT NULL REFERENCES marketing_tasks, user_id INTEGER NOT NULL REFERENCES users,
 PRIMARY KEY(task_id,user_id)
) STRICT;
CREATE INDEX marketing_task_owners_user ON marketing_task_owners(user_id,task_id);
CREATE INDEX marketing_tasks_assigner ON marketing_tasks(assigned_by);
CREATE TRIGGER marketing_brand_manager_insert BEFORE INSERT ON marketing_brands
WHEN NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.manager_id AND active=1 AND role='marketing_manager')
BEGIN SELECT RAISE(ABORT,'Invalid marketing manager'); END;
CREATE TRIGGER marketing_brand_manager_update BEFORE UPDATE OF manager_id ON marketing_brands
WHEN NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.manager_id AND active=1 AND role='marketing_manager')
BEGIN SELECT RAISE(ABORT,'Invalid marketing manager'); END;
CREATE TRIGGER marketing_owner_insert BEFORE INSERT ON marketing_task_owners
WHEN NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.user_id AND active=1 AND role='marketing_contributor')
BEGIN SELECT RAISE(ABORT,'Invalid marketing contributor'); END;
