import type { Env } from '../env';
import type { AppSettings } from '../db/settings';
import { all, first, placeholders, run } from '../db/db';
import { newId } from '../lib/ids';
import { badRequest, conflict, notFound } from '../lib/errors';
import { decrypt, encrypt } from '../lib/crypto';
import { normalizeAddress } from '../mail/address';
import { scan } from '../mail/scan';
import { htmlToText, makeSnippet } from '../mail/html';
import { normalizeSubject } from '../mail/threading';
import { fitBody } from './bodies';
import { ingest, mergeParticipants, readParsed } from './inbound';
import { bumpState, deleteMailbox, ensureExternalDomain, memberStatement } from './mailboxes';
import { deleteBlobs, type ThreadAction } from './threads';
import { detectMailPreset } from '../../shared/external-presets';

export interface ExternalAccountRow {
  id: number;
  user_id: number;
  mailbox_id: number;
  email: string;
  display_name: string;
  in_protocol: 'imap' | 'pop3';
  in_host: string;
  in_port: number;
  in_security: 'tls' | 'starttls' | 'none';
  in_username: string;
  in_password_enc: string;
  smtp_host: string;
  smtp_port: number;
  smtp_security: 'tls' | 'starttls' | 'none';
  smtp_username: string;
  smtp_password_enc: string;
  sync_channel: 'auto' | 'flys2' | 'worker';
  active_channel: 'flys2' | 'worker';
  sync_enabled: number;
  initial_limit: number;
  uid_validity: number | null;
  last_uid: number;
  sent_uid_validity: number | null;
  sent_last_uid: number;
  sync_status: 'idle' | 'syncing' | 'ok' | 'error';
  last_sync_at: number | null;
  last_error: string | null;
  flys2_heartbeat_at: number | null;
  created_at: number;
  updated_at: number;
}

export interface ExternalAccountSummary {
  id: number;
  mailboxId: number;
  email: string;
  displayName: string;
  inProtocol: 'imap' | 'pop3';
  inHost: string;
  inPort: number;
  inSecurity: 'tls' | 'starttls' | 'none';
  inUsername: string;
  smtpHost: string;
  smtpPort: number;
  smtpSecurity: 'tls' | 'starttls' | 'none';
  smtpUsername: string;
  syncChannel: 'auto' | 'flys2' | 'worker';
  activeChannel: 'flys2' | 'worker';
  syncEnabled: boolean;
  syncStatus: 'idle' | 'syncing' | 'ok' | 'error';
  lastSyncAt: number | null;
  lastError: string | null;
  createdAt: number;
}

function toSummary(r: ExternalAccountRow): ExternalAccountSummary {
  return {
    id: r.id,
    mailboxId: r.mailbox_id,
    email: r.email,
    displayName: r.display_name,
    inProtocol: r.in_protocol,
    inHost: r.in_host,
    inPort: r.in_port,
    inSecurity: r.in_security,
    inUsername: r.in_username,
    smtpHost: r.smtp_host,
    smtpPort: r.smtp_port,
    smtpSecurity: r.smtp_security,
    smtpUsername: r.smtp_username,
    syncChannel: r.sync_channel,
    activeChannel: r.active_channel,
    syncEnabled: !!r.sync_enabled,
    syncStatus: r.sync_status,
    lastSyncAt: r.last_sync_at,
    lastError: r.last_error,
    createdAt: r.created_at,
  };
}

export function resolveInitialActiveChannel(email: string, syncChannel: 'auto' | 'flys2' | 'worker'): 'flys2' | 'worker' {
  if (syncChannel === 'flys2' || syncChannel === 'worker') return syncChannel;
  const preset = detectMailPreset(email);
  return preset?.preferredChannel ?? 'flys2';
}

export async function listExternalAccounts(db: D1Database, userId: number): Promise<ExternalAccountSummary[]> {
  const rows = await all<ExternalAccountRow>(db, 'SELECT * FROM external_accounts WHERE user_id = ? ORDER BY created_at DESC', userId);
  return rows.map(toSummary);
}

export async function getExternalAccountForUser(db: D1Database, userId: number, id: number): Promise<ExternalAccountRow> {
  const row = await first<ExternalAccountRow>(db, 'SELECT * FROM external_accounts WHERE id = ? AND user_id = ?', id, userId);
  if (!row) throw notFound('未找到该第三方邮箱。');
  return row;
}

export async function createExternalAccount(
  env: Env,
  userId: number,
  input: {
    email: string;
    displayName: string;
    inProtocol: 'imap' | 'pop3';
    inHost: string;
    inPort: number;
    inSecurity: 'tls' | 'starttls' | 'none';
    inUsername?: string;
    inPassword: string;
    smtpHost: string;
    smtpPort: number;
    smtpSecurity: 'tls' | 'starttls' | 'none';
    smtpUsername?: string;
    smtpPassword?: string;
    syncChannel: 'auto' | 'flys2' | 'worker';
  },
): Promise<ExternalAccountSummary> {
  const email = normalizeAddress(input.email);
  if (!email) throw badRequest('邮箱地址格式无效。');
  const existingAddr = await first<{ id: number }>(env.DB, 'SELECT id FROM addresses WHERE address = ?', email);
  if (existingAddr) throw conflict(`${email} 已被当前系统托管，请勿重复添加。`);

  const mailboxId = newId();
  const accountId = newId();
  const now = Date.now();
  const displayName = input.displayName.trim() || email.split('@')[0];
  const inUsername = input.inUsername?.trim() || email;
  const smtpUsername = input.smtpUsername?.trim() || inUsername;
  const inPasswordEnc = await encrypt(env, input.inPassword);
  const smtpPasswordEnc = await encrypt(env, input.smtpPassword || input.inPassword);
  const activeChannel = resolveInitialActiveChannel(email, input.syncChannel);

  await env.DB.batch([
    ensureExternalDomain(env.DB),
    env.DB
      .prepare('INSERT INTO mailboxes (id, domain_id, address, display_name, kind, is_mcp, is_external, created_at) VALUES (?, 0, ?, ?, ?, 0, 1, ?)')
      .bind(mailboxId, email, displayName, 'personal', now),
    env.DB
      .prepare('INSERT INTO addresses (id, address, domain_id, mailbox_id, is_primary, display_name, created_at) VALUES (?, ?, 0, ?, 1, ?, ?)')
      .bind(newId(), email, mailboxId, displayName, now),
    memberStatement(env.DB, mailboxId, userId, true),
    env.DB
      .prepare(
        `INSERT INTO external_accounts (
           id, user_id, mailbox_id, email, display_name,
           in_protocol, in_host, in_port, in_security, in_username, in_password_enc,
           smtp_host, smtp_port, smtp_security, smtp_username, smtp_password_enc,
           sync_channel, active_channel, sync_enabled, initial_limit, sync_status, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 100, 'idle', ?, ?)`,
      )
      .bind(
        accountId,
        userId,
        mailboxId,
        email,
        displayName,
        input.inProtocol,
        input.inHost.trim(),
        input.inPort,
        input.inSecurity,
        inUsername,
        inPasswordEnc,
        input.smtpHost.trim(),
        input.smtpPort,
        input.smtpSecurity,
        smtpUsername,
        smtpPasswordEnc,
        input.syncChannel,
        activeChannel,
        now,
        now,
      ),
  ]);

  const created = await getExternalAccountForUser(env.DB, userId, accountId);
  return toSummary(created);
}

export async function updateExternalAccount(
  env: Env,
  userId: number,
  id: number,
  patch: {
    displayName?: string;
    inProtocol?: 'imap' | 'pop3';
    inHost?: string;
    inPort?: number;
    inSecurity?: 'tls' | 'starttls' | 'none';
    inUsername?: string;
    inPassword?: string;
    smtpHost?: string;
    smtpPort?: number;
    smtpSecurity?: 'tls' | 'starttls' | 'none';
    smtpUsername?: string;
    smtpPassword?: string;
    syncChannel?: 'auto' | 'flys2' | 'worker';
    syncEnabled?: boolean;
  },
): Promise<ExternalAccountSummary> {
  const cur = await getExternalAccountForUser(env.DB, userId, id);
  const now = Date.now();
  const displayName = patch.displayName?.trim() ?? cur.display_name;
  const inPasswordEnc = patch.inPassword ? await encrypt(env, patch.inPassword) : cur.in_password_enc;
  const smtpPasswordEnc = patch.smtpPassword ? await encrypt(env, patch.smtpPassword) : cur.smtp_password_enc;
  const syncChannel = patch.syncChannel ?? cur.sync_channel;
  const activeChannel = patch.syncChannel ? resolveInitialActiveChannel(cur.email, patch.syncChannel) : cur.active_channel;

  await env.DB.batch([
    env.DB
      .prepare(
        `UPDATE external_accounts SET
           display_name = ?, in_protocol = ?, in_host = ?, in_port = ?, in_security = ?, in_username = ?, in_password_enc = ?,
           smtp_host = ?, smtp_port = ?, smtp_security = ?, smtp_username = ?, smtp_password_enc = ?,
           sync_channel = ?, active_channel = ?, sync_enabled = ?, updated_at = ?
         WHERE id = ? AND user_id = ?`,
      )
      .bind(
        displayName,
        patch.inProtocol ?? cur.in_protocol,
        patch.inHost?.trim() ?? cur.in_host,
        patch.inPort ?? cur.in_port,
        patch.inSecurity ?? cur.in_security,
        patch.inUsername?.trim() ?? cur.in_username,
        inPasswordEnc,
        patch.smtpHost?.trim() ?? cur.smtp_host,
        patch.smtpPort ?? cur.smtp_port,
        patch.smtpSecurity ?? cur.smtp_security,
        patch.smtpUsername?.trim() ?? cur.smtp_username,
        smtpPasswordEnc,
        syncChannel,
        activeChannel,
        patch.syncEnabled === undefined ? cur.sync_enabled : patch.syncEnabled ? 1 : 0,
        now,
        id,
        userId,
      ),
    env.DB.prepare('UPDATE mailboxes SET display_name = ? WHERE id = ?').bind(displayName, cur.mailbox_id),
    bumpState(env.DB, cur.mailbox_id),
  ]);

  return toSummary(await getExternalAccountForUser(env.DB, userId, id));
}

export async function removeExternalAccount(
  env: Env,
  settings: AppSettings,
  userId: number,
  id: number,
  deleteMail: boolean,
): Promise<void> {
  const cur = await getExternalAccountForUser(env.DB, userId, id);
  if (deleteMail) {
    const raws = await deleteMailbox(env.DB, cur.mailbox_id);
    await deleteBlobs(env, settings, [
      ...raws.d1.map((k) => ({ raw_key: k, raw_store: 'd1' as const })),
      ...raws.r2.map((k) => ({ raw_key: k, raw_store: 'r2' as const })),
    ]);
    return;
  }
  await env.DB.batch([
    env.DB.prepare('DELETE FROM external_accounts WHERE id = ? AND user_id = ?').bind(id, userId),
    env.DB.prepare('UPDATE mailbox_members SET can_send = 0 WHERE mailbox_id = ? AND user_id = ?').bind(cur.mailbox_id, userId),
    bumpState(env.DB, cur.mailbox_id),
  ]);
}

export async function decryptAccountPasswords(
  env: Env,
  row: ExternalAccountRow,
): Promise<{ inPassword: string; smtpPassword: string }> {
  const [inPassword, smtpPassword] = await Promise.all([
    decrypt(env, row.in_password_enc),
    decrypt(env, row.smtp_password_enc),
  ]);
  return { inPassword, smtpPassword };
}

export async function ingestExternalMessage(
  env: Env,
  settings: AppSettings,
  accountId: number,
  item: {
    remoteFolder: string;
    remoteUid: string;
    rawMime: Uint8Array;
    seen: boolean;
    flagged: boolean;
    isSentFolder?: boolean;
  },
): Promise<{ messageId: number | null; duplicate: boolean }> {
  const account = await first<ExternalAccountRow>(env.DB, 'SELECT * FROM external_accounts WHERE id = ?', accountId);
  if (!account) throw notFound('External account not found.');

  const mapped = await first<{ message_id: number }>(
    env.DB,
    'SELECT message_id FROM external_message_map WHERE account_id = ? AND remote_folder = ? AND remote_uid = ?',
    accountId,
    item.remoteFolder,
    item.remoteUid,
  );
  if (mapped) return { messageId: mapped.message_id, duplicate: true };

  // Check if same RFC Message-ID already exists in this mailbox (e.g. sent from OpenInbox web/desktop)
  let parsedRfcId: string | null = null;
  let scanned: ReturnType<typeof scan> | null = null;
  try {
    scanned = scan(item.rawMime);
    parsedRfcId = readParsed(scanned, account.email).messageId;
  } catch {
    scanned = null;
  }

  if (parsedRfcId) {
    const existingMsg = await first<{ id: number }>(
      env.DB,
      'SELECT id FROM messages WHERE mailbox_id = ? AND message_id = ? LIMIT 1',
      account.mailbox_id,
      parsedRfcId,
    );
    if (existingMsg) {
      await run(
        env.DB,
        'INSERT OR IGNORE INTO external_message_map (account_id, remote_folder, remote_uid, message_id, remote_seen, remote_flagged) VALUES (?, ?, ?, ?, ?, ?)',
        accountId,
        item.remoteFolder,
        item.remoteUid,
        existingMsg.id,
        item.seen ? 1 : 0,
        item.flagged ? 1 : 0,
      );
      return { messageId: existingMsg.id, duplicate: true };
    }
  }

  if (item.isSentFolder && scanned) {
    const p = readParsed(scanned, account.email);
    const msgId = newId();
    const threadId = newId();
    const now = Date.now();
    const text = p.text || (p.html ? htmlToText(p.html) : '');
    const body = fitBody({
      subject: p.subject,
      fromText: `${p.from.name} ${p.from.address}`,
      toText: [...p.to, ...p.cc].map((a) => `${a.name} ${a.address}`).join(', '),
      text,
      html: p.html,
      headers: [],
    });
    const participants = [p.from, ...p.to].slice(0, 8);
    await env.DB.batch([
      env.DB
        .prepare(
          `INSERT INTO threads (id, mailbox_id, folder, subject, subject_norm, snippet, participants, message_count, unread_count, starred, last_message_at, last_sent_at, updated_at)
           VALUES (?, ?, 'archive', ?, ?, ?, ?, 1, 0, ?, ?, ?, ?)`,
        )
        .bind(
          threadId,
          account.mailbox_id,
          p.subject,
          normalizeSubject(p.subject),
          makeSnippet(text),
          JSON.stringify(participants),
          item.flagged ? 1 : 0,
          p.date,
          p.date,
          now,
        ),
      env.DB
        .prepare(
          `INSERT INTO messages (id, thread_id, mailbox_id, direction, status, message_id, in_reply_to, refs, from_addr, from_name, to_addrs, cc_addrs, subject, snippet, sent_at, is_read, size, created_at)
           VALUES (?, ?, ?, 'out', 'sent', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        )
        .bind(
          msgId,
          threadId,
          account.mailbox_id,
          p.messageId,
          p.inReplyTo,
          p.references.join(' '),
          p.from.address || account.email,
          p.from.name || account.display_name,
          JSON.stringify(p.to),
          JSON.stringify(p.cc),
          p.subject,
          makeSnippet(text),
          p.date,
          item.rawMime.byteLength,
          now,
        ),
      env.DB
        .prepare('INSERT INTO message_bodies (message_id, subject, from_text, to_text, text, html) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(msgId, body.subject, body.fromText, body.toText, body.text, body.html),
      env.DB
        .prepare(
          'INSERT OR IGNORE INTO external_message_map (account_id, remote_folder, remote_uid, message_id, remote_seen, remote_flagged) VALUES (?, ?, ?, ?, 1, ?)',
        )
        .bind(accountId, item.remoteFolder, item.remoteUid, msgId, item.flagged ? 1 : 0),
      bumpState(env.DB, account.mailbox_id),
    ]);
    return { messageId: msgId, duplicate: false };
  }

  const res = await ingest(
    { env, settings },
    item.rawMime,
    {
      rcpt: account.email,
      envelopeFrom: account.email,
      recipient: { mailboxId: account.mailbox_id, address: account.email, via: 'exact' },
      markRead: item.seen,
    },
  );

  if (res.messageId) {
    const stmts: D1PreparedStatement[] = [
      env.DB
        .prepare(
          'INSERT OR IGNORE INTO external_message_map (account_id, remote_folder, remote_uid, message_id, remote_seen, remote_flagged) VALUES (?, ?, ?, ?, ?, ?)',
        )
        .bind(accountId, item.remoteFolder, item.remoteUid, res.messageId, item.seen ? 1 : 0, item.flagged ? 1 : 0),
    ];
    if (item.flagged && res.threadId) {
      stmts.push(env.DB.prepare('UPDATE threads SET starred = 1 WHERE id = ?').bind(res.threadId));
    }
    await env.DB.batch(stmts);
    return { messageId: res.messageId, duplicate: false };
  }

  return { messageId: null, duplicate: res.status === 'duplicate' };
}

export async function reconcileRemoteFlags(
  env: Env,
  _settings: AppSettings,
  accountId: number,
  remoteFolder: string,
  windowUids: { uid: string; seen: boolean; flagged: boolean }[],
  checkMissingInRange?: { minUid: number; maxUid: number },
): Promise<number> {
  const account = await first<{ mailbox_id: number }>(env.DB, 'SELECT mailbox_id FROM external_accounts WHERE id = ?', accountId);
  if (!account) return 0;

  const existing = await all<{ remote_uid: string; message_id: number; thread_id: number; remote_seen: number; remote_flagged: number }>(
    env.DB,
    `SELECT em.remote_uid, em.message_id, m.thread_id, em.remote_seen, em.remote_flagged
       FROM external_message_map em
       JOIN messages m ON m.id = em.message_id
      WHERE em.account_id = ? AND em.remote_folder = ?`,
    accountId,
    remoteFolder,
  );
  if (!existing.length) return 0;

  const remoteMap = new Map(windowUids.map((w) => [w.uid, w]));
  const pendingOps = await all<{ remote_uid: string }>(
    env.DB,
    'SELECT remote_uid FROM external_sync_ops WHERE account_id = ? AND remote_folder = ?',
    accountId,
    remoteFolder,
  );
  const pendingSet = new Set(pendingOps.map((p) => p.remote_uid));

  const stmts: D1PreparedStatement[] = [];
  const touchedThreads = new Set<number>();
  let changes = 0;
  const now = Date.now();

  for (const row of existing) {
    if (pendingSet.has(row.remote_uid)) continue;
    const remote = remoteMap.get(row.remote_uid);
    if (!remote) {
      const uidNum = Number(row.remote_uid);
      if (checkMissingInRange && Number.isFinite(uidNum) && uidNum >= checkMissingInRange.minUid && uidNum <= checkMissingInRange.maxUid) {
        stmts.push(
          env.DB.prepare("UPDATE threads SET folder = 'trash', updated_at = ? WHERE id = ?").bind(now, row.thread_id),
          env.DB
            .prepare('DELETE FROM external_message_map WHERE account_id = ? AND remote_folder = ? AND remote_uid = ?')
            .bind(accountId, remoteFolder, row.remote_uid),
        );
        changes++;
      }
      continue;
    }

    const nextSeen = remote.seen ? 1 : 0;
    const nextFlagged = remote.flagged ? 1 : 0;
    if (nextSeen !== row.remote_seen) {
      stmts.push(
        env.DB.prepare('UPDATE messages SET is_read = ? WHERE id = ?').bind(nextSeen, row.message_id),
        env.DB
          .prepare('UPDATE external_message_map SET remote_seen = ? WHERE account_id = ? AND remote_folder = ? AND remote_uid = ?')
          .bind(nextSeen, accountId, remoteFolder, row.remote_uid),
      );
      touchedThreads.add(row.thread_id);
      changes++;
    }
    if (nextFlagged !== row.remote_flagged) {
      stmts.push(
        env.DB.prepare('UPDATE threads SET starred = ?, updated_at = ? WHERE id = ?').bind(nextFlagged, now, row.thread_id),
        env.DB
          .prepare('UPDATE external_message_map SET remote_flagged = ? WHERE account_id = ? AND remote_folder = ? AND remote_uid = ?')
          .bind(nextFlagged, accountId, remoteFolder, row.remote_uid),
      );
      changes++;
    }
  }

  for (const tid of touchedThreads) {
    stmts.push(
      env.DB
        .prepare(
          "UPDATE threads SET unread_count = (SELECT COUNT(*) FROM messages WHERE thread_id = ? AND is_read = 0 AND direction = 'in'), updated_at = ? WHERE id = ?",
        )
        .bind(tid, now, tid),
    );
  }

  if (stmts.length) {
    stmts.push(bumpState(env.DB, account.mailbox_id));
    await env.DB.batch(stmts);
  }
  return changes;
}

export async function enqueueExternalOpsForThreads(
  db: D1Database,
  threadIds: number[],
  action: ThreadAction,
): Promise<D1PreparedStatement[]> {
  if (!threadIds.length) return [];
  const opMap: Partial<Record<ThreadAction, 'seen' | 'unseen' | 'flag' | 'unflag' | 'trash' | 'delete'>> = {
    read: 'seen',
    unread: 'unseen',
    star: 'flag',
    unstar: 'unflag',
    trash: 'trash',
    delete: 'delete',
  };
  const op = opMap[action];
  if (!op) return [];

  const rows = await all<{ account_id: number; remote_folder: string; remote_uid: string }>(
    db,
    `SELECT em.account_id, em.remote_folder, em.remote_uid
       FROM external_message_map em
       JOIN messages m ON m.id = em.message_id
       JOIN external_accounts ea ON ea.id = em.account_id
      WHERE m.thread_id IN (${placeholders(threadIds.length)})
        AND ea.sync_enabled = 1
        AND ea.in_protocol = 'imap'`,
    ...threadIds,
  );
  if (!rows.length) return [];

  const now = Date.now();
  const stmts: D1PreparedStatement[] = [];
  for (const r of rows) {
    stmts.push(
      db
        .prepare('INSERT INTO external_sync_ops (account_id, remote_folder, remote_uid, op, created_at) VALUES (?, ?, ?, ?, ?)')
        .bind(r.account_id, r.remote_folder, r.remote_uid, op, now),
    );
    if (op === 'seen' || op === 'unseen') {
      stmts.push(
        db
          .prepare('UPDATE external_message_map SET remote_seen = ? WHERE account_id = ? AND remote_folder = ? AND remote_uid = ?')
          .bind(op === 'seen' ? 1 : 0, r.account_id, r.remote_folder, r.remote_uid),
      );
    } else if (op === 'flag' || op === 'unflag') {
      stmts.push(
        db
          .prepare('UPDATE external_message_map SET remote_flagged = ? WHERE account_id = ? AND remote_folder = ? AND remote_uid = ?')
          .bind(op === 'flag' ? 1 : 0, r.account_id, r.remote_folder, r.remote_uid),
      );
    }
  }
  return stmts;
}
