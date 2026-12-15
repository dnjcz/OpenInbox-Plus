// The Hono API. Static assets (the web app) are served by Cloudflare before the Worker runs;
// wrangler.jsonc sends only /api/* here (run_worker_first).
import { Hono } from 'hono';
import type { AppBindings } from './types';
import type { Env } from './env';
import { errorMessage, HttpError } from './lib/errors';
import { ensureMigrated } from './db/migrate';
import { EncryptionKeyError } from './lib/crypto';
import { CfError } from './cloudflare/client';
import { ProviderError } from './providers/types';
import { logError } from './lib/log';
import { isSetupComplete, loadSettings } from './db/settings';
import { loadSession } from './auth/session';
import { csrfProtection, requireAdmin, requireUser } from './auth/middleware';
import { setup } from './routes/setup';
import { auth } from './routes/auth';
import { account } from './routes/account';
import { mail } from './routes/mail';
import { compose } from './routes/compose';
import { admin } from './routes/admin';
import { webhooks } from './routes/webhooks';
import { bimi } from './routes/bimi';
import { mcp } from './routes/mcp';
import { protocol } from './routes/protocol';
import { external } from './routes/external';

export const app = new Hono<AppBindings>().basePath('/api');

app.onError((err, c) => {
  if (err instanceof HttpError) {
    if (err.status === 429 && (err.details as { retryAfter?: number })?.retryAfter) {
      c.header('Retry-After', String((err.details as { retryAfter: number }).retryAfter));
    }
    return c.json({ error: { code: err.code, message: err.message, details: err.details } }, err.status as 400);
  }
  if (err instanceof CfError) {
    return c.json({ error: { code: err.isAuth ? 'cloudflare_permission' : 'cloudflare_error', message: `Cloudflare: ${err.message}` } }, 502);
  }
  if (err instanceof ProviderError) return c.json({ error: { code: 'provider_error', message: err.message } }, 502);
  if (err instanceof EncryptionKeyError) return c.json({ error: { code: 'encryption_key', message: err.message } }, 500);
  logError('api.unhandled', err, { path: c.req.path });
  return c.json({ error: { code: 'internal', message: 'Something went wrong. Check the Worker logs for details.' } }, 500);
});

app.notFound((c) => c.json({ error: { code: 'not_found', message: 'No such API route.' } }, 404));

// Security headers for every API response.
app.use('*', async (c, next) => {
  await next();
  // Drain request bodies a handler didn't read, so the HTTP connection can be reused.
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD' && c.req.raw.body && !c.req.raw.bodyUsed) {
    await c.req.raw.arrayBuffer().catch(() => undefined);
  }
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'no-referrer');
  c.header('X-Frame-Options', 'DENY');
  if (!c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'no-store');
});

app.get('/health', (c) => c.json({ ok: true, version: __APP_VERSION__ }));

async function migrated(env: Env): Promise<void> {
  if (!env.DB) throw new HttpError(500, 'no_database', 'This Worker has no D1 database bound as DB. Redeploy it from its repository so Cloudflare creates one.');
  try {
    await ensureMigrated(env.DB);
  } catch (e) {
    logError('db.migrate_failed', e);
    throw new HttpError(500, 'migration_failed', errorMessage(e));
  }
}

app.use('*', csrfProtection);

// Session and the setup gate: until the owner claims the instance, only setup and session
// endpoints answer.
app.use('*', async (c, next) => {
  await migrated(c.env);
  c.set('settings', await loadSettings(c.env.DB));
  const path = c.req.path;
  if (
    path.startsWith('/api/webhooks/') ||
    path.startsWith('/api/bimi/') ||
    path === '/api/mcp' ||
    path.startsWith('/api/mcp/') ||
    path.startsWith('/api/protocol/') ||
    path.startsWith('/api/desktop/')
  ) {
    return next();
  }
  const s = await loadSession(c);
  c.set('user', s?.user ?? null);
  c.set('session', s?.session ?? null);
  if (!path.startsWith('/api/setup/') && path !== '/api/auth/session' && !(await isSetupComplete(c.env.DB))) {
    throw new HttpError(409, 'setup_required', 'Finish setup first.');
  }
  return next();
});

app.route('/setup', setup);
app.route('/auth', auth);
app.route('/webhooks', webhooks);
app.route('/bimi', bimi);
app.route('/mcp', mcp);
app.route('/protocol', protocol);

// A forced password change still allows changing the password (and reading the session).
app.use('/account/*', async (c, next) => {
  if (c.req.path === '/api/account/password' && c.get('user') && !c.get('session')?.mfaPending) return next();
  return requireUser(c, next);
});
app.route('/account', account);

app.use('/admin/*', requireUser, requireAdmin);
app.route('/admin', admin);

app.get('/desktop/version', (c) =>
  c.json({
    version: '1.2.0',
    releaseDate: '2026-12-16',
    fileName: 'openinbox-Plus-Windows-Setup-V1.2.0.exe',
    downloadUrl: '/downloads/openinbox-Plus-Windows-Setup-V1.2.0.exe',
    changelog: [
      '新增 Windows 原生系统通知（支持 Windows 通知中心）与免打扰模式',
      '新增启动时版本检查与更新提示弹窗',
      '修复开机自启动网络未就绪导致白屏问题（自动重试连接）',
      '托盘右键菜单新增「重新加载网页」「重新启动」「免打扰」开关',
    ],
  }),
);

app.use('*', requireUser);
app.route('/external-accounts', external);
app.route('/', mail);
app.route('/', compose);
