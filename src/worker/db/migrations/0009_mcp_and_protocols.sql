ALTER TABLE mailboxes ADD COLUMN is_mcp INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN allow_protocols INTEGER NOT NULL DEFAULT 0;
UPDATE users SET allow_protocols = 1 WHERE role = 'owner';

CREATE TABLE mcp_tokens (
  id INTEGER PRIMARY KEY,
  mailbox_id INTEGER NOT NULL UNIQUE REFERENCES mailboxes (id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  token_encrypted TEXT NOT NULL,
  token_prefix TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER
);

CREATE TABLE protocol_passwords (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  password_prefix TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_used_at INTEGER,
  last_protocol TEXT
);
CREATE INDEX protocol_passwords_user ON protocol_passwords (user_id);

CREATE TABLE protocol_uids (
  mailbox_id INTEGER NOT NULL REFERENCES mailboxes (id) ON DELETE CASCADE,
  uid INTEGER NOT NULL,
  message_id INTEGER NOT NULL UNIQUE REFERENCES messages (id) ON DELETE CASCADE,
  PRIMARY KEY (mailbox_id, uid)
);
CREATE INDEX protocol_uids_msg ON protocol_uids (message_id);
