import { connect as cfConnect } from 'cloudflare:sockets';
import type { Env } from '../env';
import { all, first, run } from '../db/db';
import { loadSettings } from '../db/settings';
import { SmtpAdapter, type SmtpConfig } from '../providers/smtp';
import {
  decryptAccountPasswords,
  ingestExternalMessage,
  reconcileRemoteFlags,
  type ExternalAccountRow,
} from './external-accounts';

type ConnectFn = typeof cfConnect;

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const TIMEOUT_MS = 15_000;

export interface ExternalConnectionConfig {
  inProtocol: 'imap' | 'pop3';
  inHost: string;
  inPort: number;
  inSecurity: 'tls' | 'starttls' | 'none';
  in_security?: 'tls' | 'starttls' | 'none';
  inUsername: string;
  inPassword: string;
  smtpHost: string;
  smtpPort: number;
  smtpSecurity: 'tls' | 'starttls' | 'none';
  smtpUsername: string;
  smtpPassword: string;
}

class SocketReader {
  private buf = new Uint8Array(0);
  private reader: ReadableStreamDefaultReader<Uint8Array>;
  private writer: WritableStreamDefaultWriter<Uint8Array>;

  constructor(private socket: Socket) {
    this.reader = socket.readable.getReader();
    this.writer = socket.writable.getWriter();
  }

  release(): void {
    this.reader.releaseLock();
    this.writer.releaseLock();
  }

  async writeLine(line: string): Promise<void> {
    await this.writer.write(encoder.encode(line + '\r\n'));
  }

  private async fill(): Promise<boolean> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Socket timed out')), TIMEOUT_MS);
    });
    const { value, done } = await Promise.race([this.reader.read(), timeout]).finally(() => clearTimeout(timer));
    if (done || !value) return false;
    const merged = new Uint8Array(this.buf.length + value.length);
    merged.set(this.buf, 0);
    merged.set(value, this.buf.length);
    this.buf = merged;
    return true;
  }

  async readLine(): Promise<string> {
    for (;;) {
      const idx = this.buf.indexOf(10); // '\n'
      if (idx >= 0) {
        const slice = this.buf.slice(0, idx);
        this.buf = this.buf.slice(idx + 1);
        return decoder.decode(slice).replace(/\r$/, '');
      }
      if (!(await this.fill())) throw new Error('Connection closed');
    }
  }

  async readBytes(n: number): Promise<Uint8Array> {
    while (this.buf.length < n) {
      if (!(await this.fill())) throw new Error('Connection closed while reading literal');
    }
    const out = this.buf.slice(0, n);
    this.buf = this.buf.slice(n);
    return out;
  }
}

function imapQuote(s: string): string {
  return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

export class EdgeImapClient {
  private io: SocketReader;
  private socket: Socket;
  private seq = 1;

  private constructor(socket: Socket) {
    this.socket = socket;
    this.io = new SocketReader(socket);
  }

  static async connect(
    host: string,
    port: number,
    security: 'tls' | 'starttls' | 'none',
    connect: ConnectFn = cfConnect,
  ): Promise<EdgeImapClient> {
    const socket = connect({ hostname: host, port }, { secureTransport: security === 'tls' ? 'on' : security === 'starttls' ? 'starttls' : 'off', allowHalfOpen: false });
    const client = new EdgeImapClient(socket);
    const greeting = await client.io.readLine();
    if (!greeting.startsWith('* OK')) throw new Error(`IMAP greeting failed: ${greeting}`);
    if (security === 'starttls') {
      await client.cmd('STARTTLS');
      client.io.release();
      client.socket = client.socket.startTls();
      client.io = new SocketReader(client.socket);
    }
    return client;
  }

  async cmd(command: string): Promise<{ untagged: string[]; okLine: string }> {
    const tag = `A${this.seq++}`;
    await this.io.writeLine(`${tag} ${command}`);
    const untagged: string[] = [];
    for (;;) {
      const line = await this.io.readLine();
      if (line.startsWith(`${tag} `)) {
        if (!line.startsWith(`${tag} OK`)) throw new Error(`IMAP ${command.split(' ')[0]} failed: ${line}`);
        return { untagged, okLine: line };
      }
      untagged.push(line);
    }
  }

  async login(username: string, password: string): Promise<void> {
    await this.cmd(`LOGIN ${imapQuote(username)} ${imapQuote(password)}`);
    // Required by 163/126/Yeah Mail to avoid "Unsafe Login"
    await this.cmd('ID ("name" "OpenInbox" "version" "1.0.0" "vendor" "OpenInbox")').catch(() => undefined);
  }

  async select(folder: string): Promise<{ uidValidity: number | null }> {
    const { untagged } = await this.cmd(`SELECT ${imapQuote(folder)}`);
    let uidValidity: number | null = null;
    for (const l of untagged) {
      const m = /\[UIDVALIDITY (\d+)\]/i.exec(l);
      if (m) uidValidity = Number(m[1]);
    }
    return { uidValidity };
  }

  async searchUids(criteria = 'ALL'): Promise<number[]> {
    const { untagged } = await this.cmd(`UID SEARCH ${criteria}`);
    const out: number[] = [];
    for (const l of untagged) {
      if (l.toUpperCase().startsWith('* SEARCH')) {
        for (const tok of l.slice(8).trim().split(/\s+/)) {
          const n = Number(tok);
          if (Number.isFinite(n) && n > 0) out.push(n);
        }
      }
    }
    return out;
  }

  async fetchFlags(range: string): Promise<{ uid: string; seen: boolean; flagged: boolean }[]> {
    const { untagged } = await this.cmd(`UID FETCH ${range} (UID FLAGS)`);
    const out: { uid: string; seen: boolean; flagged: boolean }[] = [];
    for (const l of untagged) {
      const uidM = /UID (\d+)/i.exec(l);
      if (!uidM) continue;
      const flagsM = /FLAGS \(([^)]*)\)/i.exec(l);
      const flags = (flagsM?.[1] ?? '').toUpperCase();
      out.push({
        uid: uidM[1],
        seen: flags.includes('\\SEEN'),
        flagged: flags.includes('\\FLAGGED'),
      });
    }
    return out;
  }

  async fetchRaw(uid: number): Promise<{ raw: Uint8Array; seen: boolean; flagged: boolean } | null> {
    const tag = `A${this.seq++}`;
    await this.io.writeLine(`${tag} UID FETCH ${uid} (FLAGS BODY.PEEK[])`);
    let raw: Uint8Array | null = null;
    let seen = false;
    let flagged = false;
    for (;;) {
      const line = await this.io.readLine();
      if (line.startsWith(`${tag} `)) {
        if (!line.startsWith(`${tag} OK`)) throw new Error(`IMAP FETCH failed: ${line}`);
        return raw ? { raw, seen, flagged } : null;
      }
      const flagsM = /FLAGS \(([^)]*)\)/i.exec(line);
      if (flagsM) {
        const f = flagsM[1].toUpperCase();
        seen = f.includes('\\SEEN');
        flagged = f.includes('\\FLAGGED');
      }
      const litM = /\{(\d+)\}$/.exec(line);
      if (litM) {
        const size = Number(litM[1]);
        raw = await this.io.readBytes(size);
        await this.io.readLine(); // trailing ')'
      }
    }
  }

  async close(): Promise<void> {
    await this.cmd('LOGOUT').catch(() => undefined);
    await this.socket.close().catch(() => undefined);
  }
}

export async function testExternalConnection(
  cfg: ExternalConnectionConfig,
  connect: ConnectFn = cfConnect,
): Promise<{ ok: true } | { ok: false; stage: 'incoming' | 'smtp'; error: string }> {
  try {
    if (cfg.inProtocol === 'imap') {
      const imap = await EdgeImapClient.connect(cfg.inHost, cfg.inPort, cfg.inSecurity, connect);
      try {
        await imap.login(cfg.inUsername, cfg.inPassword);
        await imap.select('INBOX');
      } finally {
        await imap.close();
      }
    } else {
      const socket = connect({ hostname: cfg.inHost, port: cfg.inPort }, { secureTransport: cfg.inSecurity === 'tls' ? 'on' : 'starttls', allowHalfOpen: false });
      const io = new SocketReader(socket);
      try {
        const g = await io.readLine();
        if (!g.startsWith('+OK')) throw new Error(`POP3 greeting failed: ${g}`);
        await io.writeLine(`USER ${cfg.inUsername}`);
        const ur = await io.readLine();
        if (!ur.startsWith('+OK')) throw new Error(ur);
        await io.writeLine(`PASS ${cfg.inPassword}`);
        const pr = await io.readLine();
        if (!pr.startsWith('+OK')) throw new Error(pr);
        await io.writeLine('QUIT');
      } finally {
        await socket.close().catch(() => undefined);
      }
    }
  } catch (e) {
    return { ok: false, stage: 'incoming', error: e instanceof Error ? e.message : String(e) };
  }

  try {
    const smtpCfg: SmtpConfig = {
      host: cfg.smtpHost,
      port: cfg.smtpPort,
      security: cfg.smtpSecurity,
      username: cfg.smtpUsername,
      password: cfg.smtpPassword,
    };
    await new SmtpAdapter(smtpCfg, connect).validate();
  } catch (e) {
    return { ok: false, stage: 'smtp', error: e instanceof Error ? e.message : String(e) };
  }

  return { ok: true };
}

export async function syncExternalAccountOnWorker(
  env: Env,
  accountId: number,
  maxMessages = 8,
  connect: ConnectFn = cfConnect,
): Promise<{ pulled: number; opsApplied: number }> {
  const account = await first<ExternalAccountRow>(env.DB, 'SELECT * FROM external_accounts WHERE id = ? AND sync_enabled = 1', accountId);
  if (!account) return { pulled: 0, opsApplied: 0 };

  const settings = await loadSettings(env.DB);
  const { inPassword } = await decryptAccountPasswords(env, account);
  let pulled = 0;
  let opsApplied = 0;

  try {
    await run(env.DB, "UPDATE external_accounts SET sync_status = 'syncing', updated_at = ? WHERE id = ?", Date.now(), accountId);
    if (account.in_protocol === 'imap') {
      const imap = await EdgeImapClient.connect(account.in_host, account.in_port, account.in_security, connect);
      try {
        await imap.login(account.in_username, inPassword);

        // 1. Replay pending local -> remote ops
        const ops = await all<{ id: number; remote_folder: string; remote_uid: string; op: string }>(
          env.DB,
          'SELECT id, remote_folder, remote_uid, op FROM external_sync_ops WHERE account_id = ? ORDER BY id ASC LIMIT 20',
          accountId,
        );
        for (const o of ops) {
          try {
            await imap.select(o.remote_folder);
            if (o.op === 'seen') await imap.cmd(`UID STORE ${o.remote_uid} +FLAGS.SILENT (\\Seen)`);
            else if (o.op === 'unseen') await imap.cmd(`UID STORE ${o.remote_uid} -FLAGS.SILENT (\\Seen)`);
            else if (o.op === 'flag') await imap.cmd(`UID STORE ${o.remote_uid} +FLAGS.SILENT (\\Flagged)`);
            else if (o.op === 'unflag') await imap.cmd(`UID STORE ${o.remote_uid} -FLAGS.SILENT (\\Flagged)`);
            else if (o.op === 'delete' || o.op === 'trash') {
              await imap.cmd(`UID STORE ${o.remote_uid} +FLAGS.SILENT (\\Deleted)`);
              await imap.cmd('EXPUNGE').catch(() => undefined);
            }
            await run(env.DB, 'DELETE FROM external_sync_ops WHERE id = ?', o.id);
            opsApplied++;
          } catch {
            await run(env.DB, 'UPDATE external_sync_ops SET attempts = attempts + 1 WHERE id = ?', o.id);
          }
        }

        // 2. Sync INBOX new messages (capped to maxMessages for 10ms CPU budget)
        const { uidValidity } = await imap.select('INBOX');
        let lastUid = account.last_uid;
        if (uidValidity && account.uid_validity && uidValidity !== account.uid_validity) {
          lastUid = 0;
        }
        const criteria = lastUid > 0 ? `${lastUid + 1}:*` : 'ALL';
        const uids = (await imap.searchUids(criteria)).filter((u) => u > lastUid);
        const batchUids = lastUid === 0 ? uids.slice(-Math.min(account.initial_limit, maxMessages)) : uids.slice(0, maxMessages);

        for (const uid of batchUids) {
          const msg = await imap.fetchRaw(uid);
          if (msg) {
            await ingestExternalMessage(env, settings, accountId, {
              remoteFolder: 'INBOX',
              remoteUid: String(uid),
              rawMime: msg.raw,
              seen: msg.seen,
              flagged: msg.flagged,
            });
            pulled++;
          }
          if (uid > lastUid) lastUid = uid;
        }

        // 3. Reconcile recent flags
        if (lastUid > 0) {
          const minUid = Math.max(1, lastUid - 99);
          const flags = await imap.fetchFlags(`${minUid}:${lastUid}`);
          await reconcileRemoteFlags(env, settings, accountId, 'INBOX', flags, { minUid, maxUid: lastUid });
        }

        await run(
          env.DB,
          "UPDATE external_accounts SET uid_validity = ?, last_uid = ?, sync_status = 'ok', last_sync_at = ?, last_error = NULL, updated_at = ? WHERE id = ?",
          uidValidity ?? account.uid_validity,
          lastUid,
          Date.now(),
          Date.now(),
          accountId,
        );
      } finally {
        await imap.close();
      }
    }
    return { pulled, opsApplied };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await run(
      env.DB,
      "UPDATE external_accounts SET sync_status = 'error', last_error = ?, updated_at = ? WHERE id = ?",
      msg.slice(0, 500),
      Date.now(),
      accountId,
    );
    return { pulled, opsApplied };
  }
}

export async function syncDueExternalAccountsOnCron(env: Env): Promise<void> {
  const staleCutoff = Date.now() - 180_000;
  const accounts = await all<{ id: number }>(
    env.DB,
    "SELECT id FROM external_accounts WHERE sync_enabled = 1 AND (active_channel = 'worker' OR flys2_heartbeat_at IS NULL OR flys2_heartbeat_at < ?) ORDER BY COALESCE(last_sync_at, 0) ASC LIMIT 3",
    staleCutoff,
  );
  for (const a of accounts) {
    await syncExternalAccountOnWorker(env, a.id, 8);
  }
}
