CREATE TABLE replaced_sessions (
  token_hash TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
) STRICT;
CREATE INDEX replaced_sessions_expiry ON replaced_sessions(expires_at);

DELETE FROM sessions
WHERE min(idle_until, absolute_until) <= unixepoch('now', 'subsec') * 1000;

-- Each login has a fixed twelve-hour absolute lifetime. The insertion order
-- breaks ties for logins committed within the same millisecond.
INSERT INTO replaced_sessions(token_hash, expires_at)
SELECT token_hash, absolute_until FROM (
  SELECT token_hash, absolute_until,
    row_number() OVER (PARTITION BY user_id ORDER BY absolute_until DESC, rowid DESC) AS position
  FROM sessions
) WHERE position > 1;
DELETE FROM sessions WHERE token_hash IN (SELECT token_hash FROM replaced_sessions);
DROP INDEX sessions_user;
CREATE UNIQUE INDEX sessions_user ON sessions(user_id);
