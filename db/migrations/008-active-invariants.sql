CREATE TRIGGER task_number_immutable BEFORE UPDATE OF number,project_id ON tasks
WHEN NEW.number<>OLD.number OR NEW.project_id<>OLD.project_id
BEGIN SELECT RAISE(ABORT,'Immutable project task number'); END;

CREATE TRIGGER protect_last_ceo BEFORE UPDATE OF active,role ON users
WHEN OLD.active=1 AND OLD.role='ceo' AND (NEW.active=0 OR NEW.role<>'ceo')
 AND NOT EXISTS(SELECT 1 FROM users WHERE id<>OLD.id AND role='ceo' AND active=1)
BEGIN SELECT RAISE(ABORT,'Final active CEO'); END;

CREATE TRIGGER project_owner_insert BEFORE INSERT ON projects
WHEN NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.owner_id AND active=1 AND role IN('manager','ceo'))
BEGIN SELECT RAISE(ABORT,'Invalid project owner'); END;
CREATE TRIGGER project_owner_update BEFORE UPDATE OF owner_id,archived ON projects
WHEN NEW.archived=0 AND NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.owner_id AND active=1 AND role IN('manager','ceo'))
BEGIN SELECT RAISE(ABORT,'Invalid project owner'); END;

CREATE TRIGGER prevent_invalid_open_task BEFORE UPDATE OF state,assignee_id,reviewer_id ON tasks
WHEN NEW.state NOT IN ('done','cancelled') AND NEW.archived_at IS NULL AND (
 (NEW.assignee_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM project_members m JOIN users u ON u.id=m.user_id WHERE m.project_id=NEW.project_id AND m.user_id=NEW.assignee_id AND m.removed_at IS NULL AND u.active=1))
 OR (NEW.reviewer_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM project_members m JOIN users u ON u.id=m.user_id WHERE m.project_id=NEW.project_id AND m.user_id=NEW.reviewer_id AND m.removed_at IS NULL AND u.active=1 AND u.role IN('ceo','manager','senior')))
)
BEGIN SELECT RAISE(ABORT,'Reassign before reopening'); END;

-- Allocate positions independently of immutable issue numbers after manual reordering.
DROP TRIGGER task_position;
CREATE TRIGGER task_position AFTER INSERT ON tasks BEGIN
 INSERT INTO task_positions(task_id,project_id,status_id,rank)
 SELECT NEW.id,NEW.project_id,s.id,
  coalesce((SELECT max(pos.rank) FROM task_positions pos WHERE pos.project_id=NEW.project_id AND pos.status_id=s.id),0)+1024
 FROM workflow_statuses s WHERE s.project_id=NEW.project_id AND s.category=NEW.state
 ORDER BY s.sort_order,s.id LIMIT 1;
END;

CREATE INDEX task_review_queue ON tasks(reviewer_id,state,id) WHERE archived_at IS NULL;
CREATE INDEX board_category ON workflow_statuses(project_id,category,sort_order,id);
