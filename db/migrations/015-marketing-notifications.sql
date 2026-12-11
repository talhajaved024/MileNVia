-- Marketing notifications: the marketing department's own event log and inbox, separate from software task events.
CREATE TABLE marketing_events (
 id INTEGER PRIMARY KEY, public_id TEXT NOT NULL UNIQUE,
 brand_id INTEGER NOT NULL REFERENCES marketing_brands, task_id INTEGER REFERENCES marketing_tasks,
 actor_id INTEGER NOT NULL REFERENCES users,
 event_type TEXT NOT NULL CHECK(event_type IN ('task_created','task_assigned','status_changed','task_updated','task_deleted','brand_assigned')),
 status TEXT CHECK(status IS NULL OR status IN('planned','in_progress','in_review','blocked','on_hold','completed','cancelled')),
 occurred_at INTEGER NOT NULL,
 CHECK((event_type='brand_assigned') = (task_id IS NULL))
) STRICT;
CREATE INDEX marketing_events_task ON marketing_events(task_id,id);
CREATE INDEX marketing_events_brand ON marketing_events(brand_id,id);

CREATE TABLE marketing_notifications (
 id INTEGER PRIMARY KEY, public_id TEXT NOT NULL UNIQUE,
 recipient_id INTEGER NOT NULL REFERENCES users, event_id INTEGER NOT NULL REFERENCES marketing_events,
 read_at INTEGER, UNIQUE(recipient_id,event_id)
) STRICT;
CREATE INDEX marketing_notified_recent ON marketing_notifications(recipient_id,id DESC);
CREATE INDEX marketing_notified_unread ON marketing_notifications(recipient_id,id) WHERE read_at IS NULL;

-- Each department keeps its own inbox. The database refuses a notification addressed across departments.
CREATE TRIGGER marketing_notification_department BEFORE INSERT ON marketing_notifications
WHEN NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.recipient_id AND domain IN ('marketing','organization'))
BEGIN SELECT RAISE(ABORT,'Marketing notification for a software account'); END;
CREATE TRIGGER software_notification_department BEFORE INSERT ON notifications
WHEN NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.recipient_id AND domain IN ('software','organization'))
BEGIN SELECT RAISE(ABORT,'Software notification for a marketing account'); END;
