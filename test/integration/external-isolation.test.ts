import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { listMailboxesAdmin } from '../../src/worker/services/mailboxes';
import { overview } from '../../src/worker/services/overview';
import { loadSettings } from '../../src/worker/db/settings';

describe('external mailbox admin isolation', () => {
  it('excludes domains.id=0 and is_external=1 mailboxes from admin lists and overview', async () => {
    await env.DB.batch([
      env.DB.prepare("INSERT OR IGNORE INTO domains (id, name, zone_id, status, created_at) VALUES (0, 'external.invalid', 'external', 'disabled', 0)"),
      env.DB.prepare("INSERT INTO domains (id, name, zone_id, status, created_at) VALUES (1, 'example.com', 'z1', 'active', 1)"),
      env.DB.prepare("INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES (1, 'u@example.com', 'U', 'hash', 'member', 1)"),
      env.DB.prepare("INSERT INTO mailboxes (id, domain_id, address, display_name, kind, is_external, created_at) VALUES (10, 0, 'ext@qq.com', 'Ext', 'personal', 1, 1)"),
      env.DB.prepare("INSERT INTO mailboxes (id, domain_id, address, display_name, kind, is_external, created_at) VALUES (11, 1, 'pub@example.com', 'Pub', 'personal', 0, 1)"),
    ]);

    const adminBoxes = await listMailboxesAdmin(env.DB);
    expect(adminBoxes.map((b) => b.address)).toEqual(['pub@example.com']);

    const ov = await overview(env, await loadSettings(env.DB));
    expect(ov.domains.map((d) => d.name)).toEqual(['example.com']);
    expect(ov.counts.domains).toBe(1);
    expect(ov.counts.mailboxes).toBe(1);
  });
});
