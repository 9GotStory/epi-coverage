-- Users, Sessions and the Audit Log (docs/schema.md §1, §6, §8).

-- `role` and `status` have no CHECK: a stored value outside the Roles and Approval Statuses grants
-- nothing and is shown as invalid (docs/features.md §1), so such a row must stay readable.
CREATE TABLE users (
  id TEXT PRIMARY KEY NOT NULL,
  google_id TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL,
  name TEXT NOT NULL,
  hoscode TEXT NOT NULL,
  role TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_login TEXT
) STRICT;

-- The browser holds the Session id; only its SHA-256 is stored (ADR-0017).
CREATE TABLE sessions (
  id_hash TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users (id),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
) STRICT;

CREATE INDEX sessions_expires_at ON sessions (expires_at);

-- `user_id` has no foreign key: an event may come from the system itself and must outlive its User.
CREATE TABLE audit_logs (
  log_id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  email TEXT NOT NULL,
  action TEXT NOT NULL,
  details TEXT NOT NULL,
  timestamp TEXT NOT NULL,
  ip_address TEXT,
  user_agent TEXT
) STRICT;
