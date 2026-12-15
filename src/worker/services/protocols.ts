import { all, first, run } from '../db/db';
import { newId } from '../lib/ids';
import { forbidden, notFound } from '../lib/errors';
import { hashPassword, verifyPassword } from '../lib/password';

export interface ProtocolPasswordRow {
  id: number;
  user_id: number;
  name: string;
  password_hash: string;
  password_prefix: string;
  created_at: number;
  updated_at: number;
  last_used_at: number | null;
  last_protocol: string | null;
}

export interface ProtocolPasswordItem {
  id: number;
  name: string;
  passwordPrefix: string;
  createdAt: number;
  updatedAt: number;
  lastUsedAt: number | null;
  lastProtocol: string | null;
}

export function generateProtocolPassword(): string {
  const alphabet = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const raw = [...bytes].map((b) => alphabet[b % alphabet.length]).join('');
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}-${raw.slice(12, 16)}`;
}

export function normalizeProtocolSecret(raw: string): string {
  return raw.replace(/[-\s]+/g, '').trim();
}

async function assertProtocolAllowed(db: D1Database, userId: number): Promise<void> {
  const row = await first<{ allow_protocols: number }>(db, 'SELECT allow_protocols FROM users WHERE id = ?', userId);
  if (!row?.allow_protocols) {
    throw forbidden('当前账号尚未开通 IMAP / SMTP / POP3 协议权限，请联系超级管理员开启。');
  }
}

export async function listProtocolPasswords(db: D1Database, userId: number): Promise<ProtocolPasswordItem[]> {
  const rows = await all<ProtocolPasswordRow>(
    db,
    'SELECT id, name, password_prefix, created_at, updated_at, last_used_at, last_protocol FROM protocol_passwords WHERE user_id = ? ORDER BY created_at DESC',
    userId,
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    passwordPrefix: r.password_prefix,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    lastUsedAt: r.last_used_at,
    lastProtocol: r.last_protocol,
  }));
}

export async function createProtocolPassword(
  db: D1Database,
  userId: number,
  name: string,
): Promise<{ item: ProtocolPasswordItem; password: string }> {
  await assertProtocolAllowed(db, userId);
  const password = generateProtocolPassword();
  const hash = await hashPassword(normalizeProtocolSecret(password));
  const prefix = `${password.slice(0, 4)}-••••-••••-••••`;
  const id = newId();
  const now = Date.now();
  await run(
    db,
    'INSERT INTO protocol_passwords (id, user_id, name, password_hash, password_prefix, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    id,
    userId,
    name.trim(),
    hash,
    prefix,
    now,
    now,
  );
  return {
    item: {
      id,
      name: name.trim(),
      passwordPrefix: prefix,
      createdAt: now,
      updatedAt: now,
      lastUsedAt: null,
      lastProtocol: null,
    },
    password,
  };
}

export async function resetProtocolPassword(
  db: D1Database,
  userId: number,
  id: number,
): Promise<{ item: ProtocolPasswordItem; password: string }> {
  await assertProtocolAllowed(db, userId);
  const existing = await first<ProtocolPasswordRow>(
    db,
    'SELECT * FROM protocol_passwords WHERE id = ? AND user_id = ?',
    id,
    userId,
  );
  if (!existing) throw notFound('未找到该授权密码。');
  const password = generateProtocolPassword();
  const hash = await hashPassword(normalizeProtocolSecret(password));
  const prefix = `${password.slice(0, 4)}-••••-••••-••••`;
  const now = Date.now();
  await run(
    db,
    'UPDATE protocol_passwords SET password_hash = ?, password_prefix = ?, updated_at = ?, last_used_at = NULL, last_protocol = NULL WHERE id = ? AND user_id = ?',
    hash,
    prefix,
    now,
    id,
    userId,
  );
  return {
    item: {
      id: existing.id,
      name: existing.name,
      passwordPrefix: prefix,
      createdAt: existing.created_at,
      updatedAt: now,
      lastUsedAt: null,
      lastProtocol: null,
    },
    password,
  };
}

export async function renameProtocolPassword(db: D1Database, userId: number, id: number, name: string): Promise<void> {
  await assertProtocolAllowed(db, userId);
  const r = await run(
    db,
    'UPDATE protocol_passwords SET name = ?, updated_at = ? WHERE id = ? AND user_id = ?',
    name.trim(),
    Date.now(),
    id,
    userId,
  );
  if (!r.meta.changes) throw notFound('未找到该授权密码。');
}

export async function deleteProtocolPassword(db: D1Database, userId: number, id: number): Promise<void> {
  const r = await run(db, 'DELETE FROM protocol_passwords WHERE id = ? AND user_id = ?', id, userId);
  if (!r.meta.changes) throw notFound('未找到该授权密码。');
}

export async function authenticateProtocolUser(
  db: D1Database,
  address: string,
  rawPassword: string,
  protocolName: 'imap' | 'pop3' | 'smtp',
): Promise<{ userId: number; mailboxId: number; address: string; displayName: string; canSend: boolean } | null> {
  const addrRow = await first<{ mailbox_id: number; address: string; display_name: string }>(
    db,
    `SELECT a.mailbox_id, a.address, m.display_name
       FROM addresses a
       JOIN mailboxes m ON m.id = a.mailbox_id
      WHERE a.address = ?`,
    address.trim().toLowerCase(),
  );
  if (!addrRow) return null;

  const candidates = await all<{
    pw_id: number;
    user_id: number;
    password_hash: string;
    can_send: number;
  }>(
    db,
    `SELECT pp.id AS pw_id, pp.user_id, pp.password_hash, mm.can_send
       FROM mailbox_members mm
       JOIN users u ON u.id = mm.user_id
       JOIN protocol_passwords pp ON pp.user_id = u.id
      WHERE mm.mailbox_id = ? AND u.status = 'active' AND u.allow_protocols = 1`,
    addrRow.mailbox_id,
  );

  const normalized = normalizeProtocolSecret(rawPassword);
  for (const c of candidates) {
    if (protocolName === 'smtp' && !c.can_send) continue;
    if (await verifyPassword(normalized, c.password_hash)) {
      await run(
        db,
        'UPDATE protocol_passwords SET last_used_at = ?, last_protocol = ? WHERE id = ?',
        Date.now(),
        protocolName.toUpperCase(),
        c.pw_id,
      ).catch(() => undefined);
      return {
        userId: c.user_id,
        mailboxId: addrRow.mailbox_id,
        address: addrRow.address,
        displayName: addrRow.display_name,
        canSend: !!c.can_send,
      };
    }
  }
  return null;
}
