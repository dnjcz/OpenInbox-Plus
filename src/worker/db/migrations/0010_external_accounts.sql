INSERT OR IGNORE INTO domains (id, name, zone_id, status, created_at)
VALUES (0, 'external.invalid', 'external', 'disabled', 0);

ALTER TABLE mailboxes ADD COLUMN is_external INTEGER NOT NULL DEFAULT 0;

CREATE TABLE external_accounts (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  mailbox_id INTEGER NOT NULL UNIQUE REFERENCES mailboxes (id) ON DELETE CASCADE,
  email TEXT NOT NULL COLLATE NOCASE,
  display_name TEXT NOT NULL DEFAULT '',
  in_protocol TEXT NOT NULL CHECK (in_protocol IN ('imap', 'pop3')),
  in_host TEXT NOT NULL,
  in_port INTEGER NOT NULL,
  in_security TEXT NOT NULL CHECK (in_security IN ('tls', 'starttls')),
  in_username TEXT NOT NULL,
  in_password_enc TEXT NOT NULL,
  smtp_host TEXT NOT NULL,
  smtp_port INTEGER NOT NULL,
  smtp_security TEXT NOT NULL CHECK (smtp_security IN ('tls', 'starttls')),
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

CREATE TABLE external_message_map (
  account_id INTEGER NOT NULL REFERENCES external_accounts (id) ON DELETE CASCADE,
  remote_folder TEXT NOT NULL,
  remote_uid TEXT NOT NULL,
  message_id INTEGER NOT NULL UNIQUE REFERENCES messages (id) ON DELETE CASCADE,
  remote_seen INTEGER NOT NULL DEFAULT 0,
  remote_flagged INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (account_id, remote_folder, remote_uid)
);
CREATE INDEX external_message_map_msg ON external_message_map (message_id);

CREATE TABLE external_sync_ops (
  id INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES external_accounts (id) ON DELETE CASCADE,
  remote_folder TEXT NOT NULL,
  remote_uid TEXT NOT NULL,
  op TEXT NOT NULL CHECK (op IN ('seen', 'unseen', 'flag', 'unflag', 'trash', 'delete')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX external_sync_ops_account ON external_sync_ops (account_id, id ASC);

CREATE TABLE external_send_queue (
  message_id INTEGER PRIMARY KEY REFERENCES messages (id) ON DELETE CASCADE,
  account_id INTEGER NOT NULL REFERENCES external_accounts (id) ON DELETE CASCADE,
  raw_mime TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
