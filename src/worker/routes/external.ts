import { Hono } from 'hono';
import type { AppBindings } from '../types';
import { body, intParam } from '../lib/validate';
import { currentUser } from '../auth/middleware';
import { externalAccountSchema, externalAccountUpdateSchema } from '../../shared/schemas';
import { loadSettings } from '../db/settings';
import {
  createExternalAccount,
  getExternalAccountForUser,
  listExternalAccounts,
  removeExternalAccount,
  resolveInitialActiveChannel,
  updateExternalAccount,
} from '../services/external-accounts';
import { syncExternalAccountOnWorker, testExternalConnection } from '../services/external-imap-pop';
import { run } from '../db/db';

export const external = new Hono<AppBindings>();

external.get('/', async (c) => {
  const user = currentUser(c);
  return c.json({ accounts: await listExternalAccounts(c.env.DB, user.id) });
});

external.post('/test', async (c) => {
  const input = await body(c, externalAccountSchema);
  const inUsername = input.inUsername?.trim() || input.email;
  const smtpUsername = input.smtpUsername?.trim() || inUsername;
  const smtpPassword = input.smtpPassword || input.inPassword;
  const recommendedChannel = resolveInitialActiveChannel(input.email, input.syncChannel);
  const res = await testExternalConnection({
    inProtocol: input.inProtocol,
    inHost: input.inHost,
    inPort: input.inPort,
    inSecurity: input.inSecurity,
    inUsername,
    inPassword: input.inPassword,
    smtpHost: input.smtpHost,
    smtpPort: input.smtpPort,
    smtpSecurity: input.smtpSecurity,
    smtpUsername,
    smtpPassword,
  });
  return c.json({ ...res, recommendedChannel });
});

external.post('/', async (c) => {
  const user = currentUser(c);
  const input = await body(c, externalAccountSchema);
  const account = await createExternalAccount(c.env, user.id, input);
  if (account.activeChannel === 'worker') {
    c.executionCtx.waitUntil(syncExternalAccountOnWorker(c.env, account.id, 8).catch(() => undefined));
  }
  return c.json({ account });
});

external.patch('/:id', async (c) => {
  const user = currentUser(c);
  const id = intParam(c, 'id');
  const patch = await body(c, externalAccountUpdateSchema);
  const account = await updateExternalAccount(c.env, user.id, id, patch);
  return c.json({ account });
});

external.post('/:id/sync', async (c) => {
  const user = currentUser(c);
  const id = intParam(c, 'id');
  const row = await getExternalAccountForUser(c.env.DB, user.id, id);
  if (row.active_channel === 'worker' || !row.flys2_heartbeat_at || Date.now() - row.flys2_heartbeat_at > 90_000) {
    const res = await syncExternalAccountOnWorker(c.env, id, 8);
    return c.json({ ok: true, mode: 'worker', pulled: res.pulled });
  }
  await run(c.env.DB, "UPDATE external_accounts SET sync_status = 'syncing', updated_at = ? WHERE id = ?", Date.now(), id);
  return c.json({ ok: true, mode: 'queued_flys2' });
});

external.delete('/:id', async (c) => {
  const user = currentUser(c);
  const id = intParam(c, 'id');
  const deleteMail = c.req.query('deleteMail') === '1';
  await removeExternalAccount(c.env, await loadSettings(c.env.DB), user.id, id, deleteMail);
  return c.json({ ok: true });
});
