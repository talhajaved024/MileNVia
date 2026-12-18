-- Preserve account IDs and historical specialties, including existing CEO profiles.
PRAGMA defer_foreign_keys=ON;
CREATE TEMP TABLE preserved_users AS SELECT * FROM users;
DROP TABLE users;
CREATE TABLE users (
 id INTEGER PRIMARY KEY, public_id TEXT NOT NULL UNIQUE, email TEXT NOT NULL UNIQUE CHECK(email=lower(trim(email))),
 name TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('ceo','manager','team_lead','senior','junior','trainee','bug_reporter','marketing_department_manager','marketing_manager','marketing_contributor')),
 password_hash TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1 CHECK(active IN(0,1)), timezone TEXT NOT NULL DEFAULT 'UTC',
 version INTEGER NOT NULL DEFAULT 1, updated_at INTEGER NOT NULL,
 domain TEXT GENERATED ALWAYS AS (
   CASE WHEN role='ceo' THEN 'organization'
        WHEN role IN ('marketing_department_manager','marketing_manager','marketing_contributor') THEN 'marketing'
        ELSE 'software' END
 ) VIRTUAL,
 specialty TEXT CHECK(specialty IS NULL OR
   (role <> 'bug_reporter' AND domain IN ('software','organization') AND specialty IN ('frontend','backend','database_administration','ui_ux','full_stack')) OR
   (domain='marketing' AND specialty IN ('creative_design','video_editing','content_marketing','paid_media','web_development')))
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

CREATE INDEX users_domain_id ON users(domain,id);
CREATE TRIGGER users_domain_immutable BEFORE UPDATE OF role ON users
WHEN OLD.domain <> NEW.domain
BEGIN SELECT RAISE(ABORT,'Account domain is fixed'); END;


ALTER TABLE attachments RENAME TO old_attachments;
CREATE TABLE attachments(
 id INTEGER PRIMARY KEY, public_id TEXT NOT NULL UNIQUE,
 task_id INTEGER NOT NULL REFERENCES tasks, uploaded_by INTEGER NOT NULL REFERENCES users,
 object_key TEXT NOT NULL UNIQUE, original_name TEXT NOT NULL,
 size_bytes INTEGER NOT NULL CHECK(size_bytes BETWEEN 1 AND 4999999),
 sha256 TEXT NOT NULL, created_at INTEGER NOT NULL,
 content_type TEXT NOT NULL DEFAULT 'text/plain' CHECK(content_type IN ('text/plain','image/png','image/jpeg'))
) STRICT;
INSERT INTO attachments(id,public_id,task_id,uploaded_by,object_key,original_name,size_bytes,sha256,created_at)
 SELECT id,public_id,task_id,uploaded_by,object_key,original_name,size_bytes,sha256,created_at FROM old_attachments;
DROP TABLE old_attachments;
CREATE INDEX attachments_task ON attachments(task_id,id);
CREATE INDEX attachments_uploader ON attachments(uploaded_by);

-- The original submission stays separate from editable team notes.
CREATE TABLE bug_reports(
 task_id INTEGER PRIMARY KEY REFERENCES tasks,
 feature TEXT NOT NULL CHECK(length(trim(feature)) BETWEEN 1 AND 120),
 title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 200),
 created_at INTEGER NOT NULL, attachment_id INTEGER UNIQUE REFERENCES attachments
) STRICT;
CREATE INDEX tasks_reporter_project ON tasks(reporter_id,project_id,id) WHERE archived_at IS NULL;
