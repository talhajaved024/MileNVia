CREATE TABLE pending_mfa(user_id INTEGER PRIMARY KEY REFERENCES users,secret TEXT NOT NULL,expires_at INTEGER NOT NULL,attempts INTEGER NOT NULL DEFAULT 0) STRICT;
CREATE INDEX outbox_created ON outbox(created_at);
CREATE INDEX job_expiry ON jobs(expires_at);
CREATE INDEX idem_expiry ON idempotency_keys(expires_at);
CREATE INDEX tokens_expiry ON auth_tokens(expires_at);
