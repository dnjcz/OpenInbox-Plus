import { Hono } from 'hono';
import type { AppBindings } from '../types';
import { all, first, placeholders, run } from '../db/db';
import { intParam } from '../lib/validate';
import { badRequest, notFound, unauthorized } from '../lib/errors';
import { authenticateProtocolUser } from '../services/protocols';
import { bumpState } from '../services/mailboxes';
import { applyThreadAction } from '../services/threads';
import { loadSettings } from '../db/settings';
import { storeFor } from '../storage';
import { buildMime } from '../mail/mime';
import { parseJson } from '../lib/json';
import { scan } from '../mail/scan';
import { sendFromMailbox } from '../services/send';
import { normalizeAddress } from '../mail/address';
import {
  decryptAccountPasswords,
  ingestExternalMessage,
  reconcileRemoteFlags,
  type ExternalAccountRow,
} from '../services/external-accounts';

export const protocol = new Hono<AppBindings>();

function timingSafeEqualStr(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

protocol.use('*', async (c, next) => {
  const secret = c.env.PROTOCOL_GATEWAY_SECRET;
  const provided = c.req.header('x-gateway-secret') ?? '';
  if (!secret || !provided || !timingSafeEqualStr(secret, provided)) {
    throw unauthorized('Invalid gateway secret.');
  }
  return next();
});

protocol.post('/auth', async (c) => {
  const body = await c.req.json<{ address?: string; password?: string; protocol?: string }>();
  const address = String(body.address ?? '').trim();
  const password = String(body.password ?? '');
  const proto = String(body.protocol ?? 'imap').toLowerCase();
  if (!address || !password || !['imap', 'pop3', 'smtp'].includes(proto)) {
    throw badRequest('Invalid auth payload.');
  }
  const res = await authenticateProtocolUser(c.env.DB, address, password, proto as 'imap' | 'pop3' | 'smtp');
  if (!res) throw unauthorized('Invalid credentials or protocol access not allowed.');
  return c.json({ ok: true, ...res });
});

async function ensureMailboxUids(db: D1Database, mailboxId: number): Promise<void> {
  const missing = await all<{ id: number }>(
    db,
    `SELECT m.id FROM messages m
      LEFT JOIN protocol_uids pu ON pu.message_id = m.id
     WHERE m.mailbox_id = ? AND pu.message_id IS NULL
     ORDER BY m.id ASC
     LIMIT 200`,
    mailboxId,
  );
  if (!missing.length) return;
  const maxRow = await first<{ max_uid: number | null }>(db, 'SELECT MAX(uid) AS max_uid FROM protocol_uids WHERE mailbox_id = ?', mailboxId);
  let nextUid = (maxRow?.max_uid ?? 0) + 1;
  const stmts = missing.map((m) =>
    db.prepare('INSERT OR IGNORE INTO protocol_uids (mailbox_id, uid, message_id) VALUES (?, ?, ?)').bind(mailboxId, nextUid++, m.id),
  );
  await db.batch(stmts);
}

function folderWhere(folder: string): string {
  switch (folder.toLowerCase()) {
    case 'inbox':
      return "t.folder = 'inbox' AND m.status != 'draft'";
    case 'sent':
      return "m.direction = 'out' AND m.status != 'draft' AND t.folder != 'trash'";
    case 'drafts':
      return "m.status = 'draft' AND t.folder != 'trash'";
    case 'archive':
      return "t.folder = 'archive' AND m.status != 'draft'";
    case 'junk':
    case 'spam':
      return "t.folder = 'spam'";
    case 'trash':
      return "t.folder = 'trash'";
    default:
      return "t.folder = 'inbox' AND m.status != 'draft'";
  }
}

protocol.get('/mailboxes/:mailboxId/folders', async (c) => {
  const mailboxId = intParam(c, 'mailboxId');
  await ensureMailboxUids(c.env.DB, mailboxId);
  const maxRow = await first<{ max_uid: number | null }>(c.env.DB, 'SELECT MAX(uid) AS max_uid FROM protocol_uids WHERE mailbox_id = ?', mailboxId);
  const uidNext = (maxRow?.max_uid ?? 0) + 1;

  const folders = ['INBOX', 'Sent', 'Drafts', 'Archive', 'Junk', 'Trash'];
  const out = [];
  for (const name of folders) {
    const row = await first<{ total: number; unseen: number }>(
      c.env.DB,
      `SELECT COUNT(*) AS total, SUM(CASE WHEN m.is_read = 0 THEN 1 ELSE 0 END) AS unseen
         FROM messages m
         JOIN threads t ON t.id = m.thread_id
        WHERE m.mailbox_id = ? AND ${folderWhere(name)}`,
      mailboxId,
    );
    out.push({
      name,
      total: row?.total ?? 0,
      unseen: row?.unseen ?? 0,
      uidValidity: 1,
      uidNext,
    });
  }
  return c.json({ folders: out });
});

protocol.get('/mailboxes/:mailboxId/messages', async (c) => {
  const mailboxId = intParam(c, 'mailboxId');
  const folder = c.req.query('folder') ?? 'INBOX';
  await ensureMailboxUids(c.env.DB, mailboxId);
  const rows = await all<{
    uid: number;
    id: number;
    thread_id: number;
    size: number;
    sent_at: number;
    is_read: number;
    starred: number;
    status: string;
    subject: string;
    from_addr: string;
    from_name: string;
    to_addrs: string;
    cc_addrs: string;
    message_id: string | null;
  }>(
    c.env.DB,
    `SELECT pu.uid, m.id, m.thread_id, m.size, m.sent_at, m.is_read, t.starred, m.status,
            m.subject, m.from_addr, m.from_name, m.to_addrs, m.cc_addrs, m.message_id
       FROM messages m
       JOIN threads t ON t.id = m.thread_id
       JOIN protocol_uids pu ON pu.message_id = m.id
      WHERE m.mailbox_id = ? AND ${folderWhere(folder)}
      ORDER BY pu.uid ASC
      LIMIT 500`,
    mailboxId,
  );
  return c.json({
    messages: rows.map((r) => ({
      uid: r.uid,
      id: r.id,
      threadId: r.thread_id,
      size: r.size || 1024,
      sentAt: r.sent_at,
      isRead: !!r.is_read,
      starred: !!r.starred,
      isDraft: r.status === 'draft',
      subject: r.subject,
      fromAddr: r.from_addr,
      fromName: r.from_name,
      toAddrs: parseJson(r.to_addrs, []),
      ccAddrs: parseJson(r.cc_addrs, []),
      rfcMessageId: r.message_id,
    })),
  });
});

protocol.get('/mailboxes/:mailboxId/messages/:uid/raw', async (c) => {
  const mailboxId = intParam(c, 'mailboxId');
  const uid = intParam(c, 'uid');
  const row = await first<{
    id: number;
    raw_key: string | null;
    raw_store: 'd1' | 'r2' | null;
    subject: string;
    from_addr: string;
    from_name: string;
    to_addrs: string;
    cc_addrs: string;
    message_id: string | null;
    in_reply_to: string | null;
    refs: string | null;
    sent_at: number;
  }>(
    c.env.DB,
    `SELECT m.id, m.raw_key, m.raw_store, m.subject, m.from_addr, m.from_name, m.to_addrs, m.cc_addrs,
            m.message_id, m.in_reply_to, m.refs, m.sent_at
       FROM protocol_uids pu
       JOIN messages m ON m.id = pu.message_id
      WHERE pu.mailbox_id = ? AND pu.uid = ?`,
    mailboxId,
    uid,
  );
  if (!row) throw notFound('Message not found.');

  if (row.raw_key && row.raw_store) {
    const store = await storeFor(c.env, await loadSettings(c.env.DB), row.raw_store);
    const bytes = await store?.get(row.raw_key);
    if (bytes) {
      return new Response(bytes, { headers: { 'Content-Type': 'message/rfc822' } });
    }
  }

  const bodyRow = await first<{ text: string; html: string | null }>(c.env.DB, 'SELECT text, html FROM message_bodies WHERE message_id = ?', row.id);
  const raw = buildMime({
    from: { name: row.from_name, address: row.from_addr },
    to: parseJson(row.to_addrs, []),
    cc: parseJson(row.cc_addrs, []),
    subject: row.subject,
    text: bodyRow?.text ?? '',
    html: bodyRow?.html ?? null,
    messageId: row.message_id ?? `${row.id}@openinbox.invalid`,
    inReplyTo: row.in_reply_to,
    references: (row.refs ?? '').split(' ').filter(Boolean),
    date: new Date(row.sent_at),
  });
  return c.text(raw, 200, { 'Content-Type': 'message/rfc822; charset=utf-8' });
});

protocol.post('/mailboxes/:mailboxId/flags', async (c) => {
  const mailboxId = intParam(c, 'mailboxId');
  const body = await c.req.json<{ uids?: number[]; seen?: boolean; flagged?: boolean; expunge?: boolean }>();
  const uids = Array.isArray(body.uids) ? body.uids.map(Number).filter(Number.isFinite) : [];
  if (!uids.length) return c.json({ ok: true });

  const rows = await all<{ message_id: number; thread_id: number }>(
    c.env.DB,
    `SELECT pu.message_id, m.thread_id
       FROM protocol_uids pu
       JOIN messages m ON m.id = pu.message_id
      WHERE pu.mailbox_id = ? AND pu.uid IN (${placeholders(uids.length)})`,
    mailboxId,
    ...uids,
  );
  if (!rows.length) return c.json({ ok: true });

  const msgIds = rows.map((r) => r.message_id);
  const threadIds = [...new Set(rows.map((r) => r.thread_id))];
  const stmts: D1PreparedStatement[] = [];

  if (typeof body.seen === 'boolean') {
    stmts.push(
      c.env.DB.prepare(`UPDATE messages SET is_read = ? WHERE id IN (${placeholders(msgIds.length)})`).bind(body.seen ? 1 : 0, ...msgIds),
    );
    for (const tid of threadIds) {
      stmts.push(
        c.env.DB
          .prepare("UPDATE threads SET unread_count = (SELECT COUNT(*) FROM messages WHERE thread_id = ? AND is_read = 0 AND direction = 'in') WHERE id = ?")
          .bind(tid, tid),
      );
    }
  }

  if (typeof body.flagged === 'boolean') {
    stmts.push(
      c.env.DB.prepare(`UPDATE threads SET starred = ? WHERE id IN (${placeholders(threadIds.length)})`).bind(body.flagged ? 1 : 0, ...threadIds),
    );
  }

  if (stmts.length) {
    stmts.push(bumpState(c.env.DB, mailboxId));
    await c.env.DB.batch(stmts);
  }

  if (body.expunge) {
    const settings = await loadSettings(c.env.DB);
    await applyThreadAction(c.env, settings, threadIds.map((id) => ({ id, mailboxId })), 'trash', {});
  }

  return c.json({ ok: true });
});

protocol.post('/mailboxes/:mailboxId/move', async (c) => {
  const mailboxId = intParam(c, 'mailboxId');
  const body = await c.req.json<{ uids?: number[]; folder?: string }>();
  const uids = Array.isArray(body.uids) ? body.uids.map(Number).filter(Number.isFinite) : [];
  if (!uids.length) return c.json({ ok: true });

  const folderMap: Record<string, 'inbox' | 'archive' | 'spam' | 'trash'> = {
    inbox: 'inbox',
    archive: 'archive',
    junk: 'spam',
    spam: 'spam',
    trash: 'trash',
  };
  const action = folderMap[String(body.folder ?? '').toLowerCase()];
  if (!action) return c.json({ ok: true });

  const rows = await all<{ thread_id: number }>(
    c.env.DB,
    `SELECT DISTINCT m.thread_id FROM protocol_uids pu JOIN messages m ON m.id = pu.message_id
      WHERE pu.mailbox_id = ? AND pu.uid IN (${placeholders(uids.length)})`,
    mailboxId,
    ...uids,
  );
  if (!rows.length) return c.json({ ok: true });
  const settings = await loadSettings(c.env.DB);
  await applyThreadAction(c.env, settings, rows.map((r) => ({ id: r.thread_id, mailboxId })), action, {});
  return c.json({ ok: true });
});

protocol.post('/mailboxes/:mailboxId/send', async (c) => {
  const mailboxId = intParam(c, 'mailboxId');
  const body = await c.req.json<{ from?: string; to?: string[]; rawMimeBase64?: string; userId?: number }>();
  if (!body.rawMimeBase64) throw badRequest('Missing rawMimeBase64');
  const binStr = atob(body.rawMimeBase64);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);

  const parsed = scan(bytes);
  const rcpts = (body.to ?? []).map((a) => ({ name: '', address: normalizeAddress(a) })).filter((a) => a.address);
  const subject = parsed.headers.subject || '(无主题)';
  const res = await sendFromMailbox(c.env, {
    mailboxId,
    from: body.from,
    to: rcpts,
    subject,
    text: parsed.text ?? undefined,
    html: parsed.html ?? undefined,
    sentBy: body.userId ?? null,
  });
  return c.json({ ok: true, ...res });
});

// FLYS-2 external mail sync bridge ---------------------------------------------------------------

protocol.get('/external/tasks', async (c) => {
  const now = Date.now();
  await run(c.env.DB, "UPDATE external_accounts SET flys2_heartbeat_at = ? WHERE sync_enabled = 1 AND active_channel = 'flys2'", now);
  const rows = await all<ExternalAccountRow>(
    c.env.DB,
    "SELECT * FROM external_accounts WHERE sync_enabled = 1 AND active_channel = 'flys2' ORDER BY id ASC",
  );
  const accounts = await Promise.all(
    rows.map(async (r) => {
      const pw = await decryptAccountPasswords(c.env, r);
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
        inPassword: pw.inPassword,
        smtpHost: r.smtp_host,
        smtpPort: r.smtp_port,
        smtpSecurity: r.smtp_security,
        smtpUsername: r.smtp_username,
        smtpPassword: pw.smtpPassword,
        initialLimit: r.initial_limit,
        uidValidity: r.uid_validity,
        lastUid: r.last_uid,
        sentUidValidity: r.sent_uid_validity,
        sentLastUid: r.sent_last_uid,
      };
    }),
  );

  const ops = await all<{ id: number; account_id: number; remote_folder: string; remote_uid: string; op: string }>(
    c.env.DB,
    'SELECT id, account_id, remote_folder, remote_uid, op FROM external_sync_ops ORDER BY id ASC LIMIT 50',
  );
  const sendQueue = await all<{ message_id: number; account_id: number; raw_mime: string }>(
    c.env.DB,
    'SELECT message_id, account_id, raw_mime FROM external_send_queue ORDER BY created_at ASC LIMIT 20',
  );
  return c.json({ accounts, ops, sendQueue });
});

protocol.post('/external/accounts/:id/ingest', async (c) => {
  const accountId = intParam(c, 'id');
  const body = await c.req.json<{
    unreachableFromFlys2?: boolean;
    error?: string;
    uidValidity?: number | null;
    lastUid?: number;
    sentUidValidity?: number | null;
    sentLastUid?: number;
    messages?: { remoteFolder: string; remoteUid: string; rawMimeBase64: string; seen: boolean; flagged: boolean; isSentFolder?: boolean }[];
  }>();

  if (body.unreachableFromFlys2) {
    await run(
      c.env.DB,
      "UPDATE external_accounts SET active_channel = 'worker', sync_status = 'idle', last_error = ?, updated_at = ? WHERE id = ?",
      body.error ?? null,
      Date.now(),
      accountId,
    );
    return c.json({ ok: true, switchedTo: 'worker' });
  }

  const settings = await loadSettings(c.env.DB);
  let pulled = 0;
  for (const m of body.messages ?? []) {
    const binStr = atob(m.rawMimeBase64);
    const bytes = new Uint8Array(binStr.length);
    for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);
    const res = await ingestExternalMessage(c.env, settings, accountId, {
      remoteFolder: m.remoteFolder,
      remoteUid: m.remoteUid,
      rawMime: bytes,
      seen: m.seen,
      flagged: m.flagged,
      isSentFolder: m.isSentFolder,
    });
    if (!res.duplicate) pulled++;
  }

  await run(
    c.env.DB,
    `UPDATE external_accounts SET
       uid_validity = COALESCE(?, uid_validity),
       last_uid = COALESCE(?, last_uid),
       sent_uid_validity = COALESCE(?, sent_uid_validity),
       sent_last_uid = COALESCE(?, sent_last_uid),
       sync_status = ?,
       last_sync_at = ?,
       last_error = ?,
       updated_at = ?
     WHERE id = ?`,
    body.uidValidity ?? null,
    body.lastUid ?? null,
    body.sentUidValidity ?? null,
    body.sentLastUid ?? null,
    body.error ? 'error' : 'ok',
    Date.now(),
    body.error ?? null,
    Date.now(),
    accountId,
  );
  return c.json({ ok: true, pulled });
});

protocol.post('/external/accounts/:id/reconcile', async (c) => {
  const accountId = intParam(c, 'id');
  const body = await c.req.json<{
    remoteFolder?: string;
    windowUids?: { uid: string; seen: boolean; flagged: boolean }[];
    minUid?: number;
    maxUid?: number;
    completedOpIds?: number[];
  }>();
  if (Array.isArray(body.completedOpIds) && body.completedOpIds.length) {
    await run(
      c.env.DB,
      `DELETE FROM external_sync_ops WHERE account_id = ? AND id IN (${placeholders(body.completedOpIds.length)})`,
      accountId,
      ...body.completedOpIds,
    );
  }
  let changed = 0;
  if (body.remoteFolder && Array.isArray(body.windowUids)) {
    const settings = await loadSettings(c.env.DB);
    changed = await reconcileRemoteFlags(
      c.env,
      settings,
      accountId,
      body.remoteFolder,
      body.windowUids,
      body.minUid !== undefined && body.maxUid !== undefined ? { minUid: body.minUid, maxUid: body.maxUid } : undefined,
    );
  }
  return c.json({ ok: true, changed });
});

protocol.post('/external/send/:messageId/result', async (c) => {
  const messageId = intParam(c, 'messageId');
  const body = await c.req.json<{ ok: boolean; error?: string }>();
  const now = Date.now();
  const msg = await first<{ thread_id: number; mailbox_id: number }>(c.env.DB, 'SELECT thread_id, mailbox_id FROM messages WHERE id = ?', messageId);
  if (msg) {
    if (body.ok) {
      await c.env.DB.batch([
        c.env.DB.prepare("UPDATE messages SET status = 'sent', sent_at = ? WHERE id = ?").bind(now, messageId),
        c.env.DB.prepare('UPDATE threads SET draft_count = MAX(draft_count - 1, 0), message_count = message_count + 1, last_message_at = MAX(last_message_at, ?), last_sent_at = ?, updated_at = ? WHERE id = ?').bind(now, now, now, msg.thread_id),
        bumpState(c.env.DB, msg.mailbox_id),
        c.env.DB.prepare('DELETE FROM external_send_queue WHERE message_id = ?').bind(messageId),
      ]);
    } else {
      await c.env.DB.batch([
        c.env.DB.prepare("UPDATE messages SET status = 'failed', error = ? WHERE id = ?").bind((body.error ?? 'Send failed').slice(0, 1000), messageId),
        bumpState(c.env.DB, msg.mailbox_id),
        c.env.DB.prepare('DELETE FROM external_send_queue WHERE message_id = ?').bind(messageId),
      ]);
    }
  }
  return c.json({ ok: true });
});
