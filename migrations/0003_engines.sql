-- Engines: branch permissions, audit history, idempotent retries, attendance corrections.
-- Additive only, so it is safe to apply to a live database.

-- Permission engine: each person's home branch, and which branches a manager runs.
ALTER TABLE users ADD COLUMN site_id INTEGER REFERENCES sites(id) ON DELETE SET NULL;
CREATE TABLE site_managers (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  site_id INTEGER NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, site_id)
);
CREATE INDEX idx_users_site ON users(site_id);

-- Audit history engine: who changed what, the values before and after, and why.
CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL DEFAULT (unixepoch()),
  actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  actor_name TEXT,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id INTEGER,
  summary TEXT NOT NULL,
  before_json TEXT,
  after_json TEXT,
  reason TEXT
);
CREATE INDEX idx_audit_at ON audit_log(at DESC);
CREATE INDEX idx_audit_entity ON audit_log(entity, entity_id, at DESC);

-- Retry engine: the stored answer for each Idempotency-Key, so a repeated request gets the same result.
CREATE TABLE idempotency_keys (
  user_id INTEGER NOT NULL,
  key TEXT NOT NULL,
  method TEXT NOT NULL,
  path TEXT NOT NULL,
  status INTEGER,
  body TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (user_id, key)
);
CREATE INDEX idx_idempotency_created ON idempotency_keys(created_at);

-- Rules engine: corrected records are marked, and open shifts are found quickly.
ALTER TABLE attendance ADD COLUMN corrected_at INTEGER;
CREATE INDEX idx_attendance_open ON attendance(user_id, checked_out_at, checked_in_at);
