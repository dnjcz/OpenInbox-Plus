PRAGMA defer_foreign_keys = ON;

CREATE TABLE _ext_acc_backup AS SELECT * FROM external_accounts;
DROP TABLE external_accounts;

CREATE TABLE external_accounts (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  mailbox_id INTEGER NOT NULL UNIQUE REFERENCES mailboxes (id) ON DELETE CASCADE,
  email TEXT NOT NULL COLLATE NOCASE,
  display_name TEXT NOT NULL DEFAULT '',
  in_protocol TEXT NOT NULL CHECK (in_protocol IN ('imap', 'pop3')),
  in_host TEXT NOT NULL,
  in_port INTEGER NOT NULL,
  in_security TEXT NOT NULL CHECK (in_security IN ('tls', 'starttls', 'none')),
  in_username TEXT NOT NULL,
  in_password_enc TEXT NOT NULL,
  smtp_host TEXT NOT NULL,
  smtp_port INTEGER NOT NULL,
  smtp_security TEXT NOT NULL CHECK (smtp_security IN ('tls', 'starttls', 'none')),
  smtp_username TEXT NOT NULL,
  smtp_password_enc TEXT NOT NULL,
  sync_channel TEXT NOT NULL DEFAULT 'auto' CHECK (sync_channel IN ('auto', 'flys2', 'worker')),
  active_channel TEXT NOT NULL DEFAULT 'flys2' CHECK (active_channel IN ('flys2', 'worker')),
  sync_enabled INTEGER NOT NULL DEFAULT 1,
  initial_limit INTEGER NOT NULL DEFAULT 100,
  uid_validity INTEGER,
  last_uid INTEGER NOT NULL DEFAULT 0,
  sent_uid_validity INTEGER,
  sent_last_uid INTEGER NOT NULL DEFAULT 0,
  sync_status TEXT NOT NULL DEFAULT 'idle' CHECK (sync_status IN ('idle', 'syncing', 'ok', 'error')),
  last_sync_at INTEGER,
  last_error TEXT,
  flys2_heartbeat_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (user_id, email)
);
CREATE INDEX external_accounts_user ON external_accounts (user_id);

INSERT INTO external_accounts SELECT * FROM _ext_acc_backup;
DROP TABLE _ext_acc_backup;
