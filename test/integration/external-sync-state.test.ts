import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { loadSettings } from '../../src/worker/db/settings';
import { applyThreadAction } from '../../src/worker/services/threads';
import {
  createExternalAccount,
  ingestExternalMessage,
  reconcileRemoteFlags,
} from '../../src/worker/services/external-accounts';

const sampleEml = (msgId: string, subject: string) =>
  new TextEncoder().encode(
    `From: Alice <alice@example.com>\r\nTo: Me <me@qq.com>\r\nSubject: ${subject}\r\nMessage-ID: <${msgId}>\r\nDate: Tue, 15 Dec 2026 09:00:00 +0800\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nHello world\r\n`,
  );

describe('external two-way sync & anti-loop', () => {
  it('deduplicates, reconciles remote flags without looping, and enqueues local ops', async () => {
    await env.DB.batch([
      env.DB.prepare("INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES (1, 'u@cx-studio.cn', 'U', 'h', 'member', 1)"),
      env.DB.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('crypto.key_check', 'ok', 1)"),
    ]);
    // Ensure ENCRYPTION_KEY is available in test env
    (env as any).ENCRYPTION_KEY ??= '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

    const acc = await createExternalAccount(env, 1, {
      email: 'me@qq.com',
      displayName: 'My QQ',
      inProtocol: 'imap',
      inHost: 'imap.qq.com',
      inPort: 993,
      inSecurity: 'tls',
      inPassword: 'auth-code-123',
      smtpHost: 'smtp.qq.com',
      smtpPort: 465,
      smtpSecurity: 'tls',
      syncChannel: 'flys2',
    });

    const settings = await loadSettings(env.DB);
    const r1 = await ingestExternalMessage(env, settings, acc.id, {
      remoteFolder: 'INBOX',
      remoteUid: '101',
      rawMime: sampleEml('msg-101@example.com', 'Hello 101'),
      seen: false,
      flagged: false,
    });
    expect(r1.duplicate).toBe(false);
    expect(r1.messageId).toBeTruthy();

    // Re-ingesting same UID is a no-op
    const rDup = await ingestExternalMessage(env, settings, acc.id, {
      remoteFolder: 'INBOX',
      remoteUid: '101',
      rawMime: sampleEml('msg-101@example.com', 'Hello 101'),
      seen: false,
      flagged: false,
    });
    expect(rDup.duplicate).toBe(true);

    // Reconcile remote seen=true -> updates local DB WITHOUT enqueuing external_sync_ops
    const changed = await reconcileRemoteFlags(env, settings, acc.id, 'INBOX', [{ uid: '101', seen: true, flagged: true }]);
    expect(changed).toBe(2);
    const opsAfterRemote = await env.DB.prepare('SELECT COUNT(*) AS n FROM external_sync_ops').first<{ n: number }>();
    expect(opsAfterRemote?.n).toBe(0);

    // Local action -> enqueues external_sync_ops
    const msgRow = await env.DB.prepare('SELECT thread_id FROM messages WHERE id = ?').bind(r1.messageId).first<{ thread_id: number }>();
    await applyThreadAction(env, settings, [{ id: msgRow!.thread_id, mailboxId: acc.mailboxId }], 'unstar', {});
    const opsAfterLocal = await env.DB.prepare('SELECT op FROM external_sync_ops').all<{ op: string }>();
    expect(opsAfterLocal.results.map((x) => x.op)).toEqual(['unflag']);
  });
});
