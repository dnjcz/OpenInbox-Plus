import { Hono } from 'hono';
import type { AppBindings } from '../types';
import { all, first } from '../db/db';
import { buildMcpSetupMarkdown, resolveMcpMailboxByToken } from '../services/mcp';
import { applyThreadAction, getThread, listThreads, searchThreads } from '../services/threads';
import { sendFromMailbox } from '../services/send';
import { loadSettings } from '../db/settings';
import { normalizeAddress } from '../mail/address';

export const mcp = new Hono<AppBindings>();

const MCP_PROTOCOL_VERSION = '2025-03-26';

const TOOLS = [
  {
    name: 'get_mailbox_info',
    description: '获取当前绑定的 OpenInbox MCP 邮箱地址、显示名称及未读邮件数。',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'list_emails',
    description: '列出当前邮箱指定文件夹中的邮件会话列表。',
    inputSchema: {
      type: 'object',
      properties: {
        view: {
          type: 'string',
          enum: ['inbox', 'sent', 'drafts', 'starred', 'archive', 'allmail', 'spam', 'trash'],
          default: 'inbox',
          description: '文件夹视图，默认 inbox',
        },
        cursor: { type: 'string', description: '分页游标（可选）' },
      },
    },
  },
  {
    name: 'search_emails',
    description: '按关键词或高级语法搜索当前邮箱中的邮件（如 from:xxx、is:unread）。',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '搜索关键词或查询语句' },
      },
      required: ['query'],
    },
  },
  {
    name: 'read_email',
    description: '读取指定会话 ID 的完整邮件往来正文与附件信息。',
    inputSchema: {
      type: 'object',
      properties: {
        threadId: { type: 'number', description: '会话 ID（从 list_emails 或 search_emails 获取）' },
      },
      required: ['threadId'],
    },
  },
  {
    name: 'send_email',
    description: '以当前 MCP 邮箱身份发送一封新邮件。',
    inputSchema: {
      type: 'object',
      properties: {
        to: { type: 'array', items: { type: 'string' }, description: '收件人邮箱地址列表' },
        cc: { type: 'array', items: { type: 'string' }, description: '抄送邮箱地址列表（可选）' },
        subject: { type: 'string', description: '邮件主题' },
        text: { type: 'string', description: '纯文本正文' },
        html: { type: 'string', description: 'HTML 正文（可选）' },
      },
      required: ['to', 'subject'],
    },
  },
  {
    name: 'reply_email',
    description: '回复指定邮件 ID（messageId）。',
    inputSchema: {
      type: 'object',
      properties: {
        messageId: { type: 'number', description: '要回复的邮件 ID（从 read_email 获取）' },
        text: { type: 'string', description: '回复正文' },
        html: { type: 'string', description: 'HTML 回复正文（可选）' },
      },
      required: ['messageId', 'text'],
    },
  },
  {
    name: 'manage_email',
    description: '管理会话状态：标记已读/未读、星标/取消星标、归档、移入垃圾箱。',
    inputSchema: {
      type: 'object',
      properties: {
        threadIds: { type: 'array', items: { type: 'number' }, description: '会话 ID 列表' },
        action: {
          type: 'string',
          enum: ['read', 'unread', 'star', 'unstar', 'archive', 'inbox', 'trash', 'spam'],
          description: '操作类型',
        },
      },
      required: ['threadIds', 'action'],
    },
  },
];

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, Mcp-Session-Id',
  };
}

mcp.options('*', (c) => c.body(null, 204, corsHeaders()));

// Dynamic setup guide (.md) for AI agents
mcp.get('/setup/:file', async (c) => {
  const file = c.req.param('file');
  const token = file.endsWith('.md') ? file.slice(0, -3) : file;
  const ctx = await resolveMcpMailboxByToken(c.env, token);
  if (!ctx) return c.text('Invalid or expired MCP token.', 404);
  const origin = new URL(c.req.url).origin;
  const md = buildMcpSetupMarkdown({
    origin,
    address: ctx.address,
    displayName: ctx.displayName,
    token,
  });
  return c.text(md, 200, {
    'Content-Type': 'text/markdown; charset=utf-8',
    'Cache-Control': 'no-store',
  });
});

function extractToken(c: { req: { header: (name: string) => string | undefined; param: (name: string) => string | undefined } }, pathToken?: string): string {
  if (pathToken) return pathToken;
  const auth = c.req.header('authorization') ?? '';
  if (auth.toLowerCase().startsWith('bearer ')) return auth.slice(7).trim();
  return '';
}

async function handleMcpRpc(c: any, pathToken?: string) {
  const token = extractToken(c, pathToken);
  const box = await resolveMcpMailboxByToken(c.env, token);
  if (!box) {
    return c.json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Unauthorized: invalid MCP token' } }, 401, corsHeaders());
  }

  let body: any;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400, corsHeaders());
  }

  const id = body.id ?? null;
  const method = body.method;
  const params = body.params ?? {};

  if (method === 'notifications/initialized') {
    return c.body(null, 202, corsHeaders());
  }

  if (method === 'ping') {
    return c.json({ jsonrpc: '2.0', id, result: {} }, 200, corsHeaders());
  }

  if (method === 'initialize') {
    return c.json(
      {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: params.protocolVersion || MCP_PROTOCOL_VERSION,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: `openinbox-${box.address}`, version: '1.0.0' },
        },
      },
      200,
      corsHeaders(),
    );
  }

  if (method === 'tools/list') {
    return c.json({ jsonrpc: '2.0', id, result: { tools: TOOLS } }, 200, corsHeaders());
  }

  if (method === 'tools/call') {
    const name = params.name;
    const args = params.arguments ?? {};
    try {
      const result = await callTool(c.env, box, name, args);
      return c.json(
        {
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] },
        },
        200,
        corsHeaders(),
      );
    } catch (err) {
      return c.json(
        {
          jsonrpc: '2.0',
          id,
          result: {
            isError: true,
            content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }],
          },
        },
        200,
        corsHeaders(),
      );
    }
  }

  return c.json({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } }, 200, corsHeaders());
}

async function callTool(
  env: any,
  box: { mailboxId: number; address: string; displayName: string },
  name: string,
  args: Record<string, any>,
) {
  switch (name) {
    case 'get_mailbox_info': {
      const row = await first<{ n: number }>(
        env.DB,
        "SELECT COUNT(*) AS n FROM threads WHERE mailbox_id = ? AND folder = 'inbox' AND unread_count > 0",
        box.mailboxId,
      );
      const aliases = await all<{ address: string }>(
        env.DB,
        'SELECT address FROM addresses WHERE mailbox_id = ? AND is_primary = 0',
        box.mailboxId,
      );
      return {
        mailboxId: box.mailboxId,
        address: box.address,
        displayName: box.displayName,
        unreadInbox: row?.n ?? 0,
        aliases: aliases.map((a) => a.address),
      };
    }
    case 'list_emails': {
      const view = (typeof args.view === 'string' ? args.view : 'inbox') as 'inbox';
      return listThreads(env.DB, {
        mailboxIds: [box.mailboxId],
        view,
        cursor: typeof args.cursor === 'string' ? args.cursor : undefined,
      });
    }
    case 'search_emails': {
      const query = String(args.query ?? '').trim();
      if (!query) throw new Error('query 不能为空');
      return searchThreads(env.DB, [box.mailboxId], query);
    }
    case 'read_email': {
      const threadId = Number(args.threadId);
      if (!Number.isFinite(threadId)) throw new Error('threadId 无效');
      const ownerCheck = await first<{ id: number }>(
        env.DB,
        'SELECT id FROM threads WHERE id = ? AND mailbox_id = ?',
        threadId,
        box.mailboxId,
      );
      if (!ownerCheck) throw new Error('未找到该会话或无权访问');
      return getThread(env.DB, threadId);
    }
    case 'send_email': {
      const toList = Array.isArray(args.to) ? args.to.map((a: string) => ({ name: '', address: normalizeAddress(String(a)) })) : [];
      const ccList = Array.isArray(args.cc) ? args.cc.map((a: string) => ({ name: '', address: normalizeAddress(String(a)) })) : [];
      return sendFromMailbox(env, {
        mailboxId: box.mailboxId,
        to: toList,
        cc: ccList,
        subject: String(args.subject ?? '(无主题)'),
        text: typeof args.text === 'string' ? args.text : undefined,
        html: typeof args.html === 'string' ? args.html : undefined,
      });
    }
    case 'reply_email': {
      const messageId = Number(args.messageId);
      if (!Number.isFinite(messageId)) throw new Error('messageId 无效');
      const orig = await first<{ from_addr: string; from_name: string; subject: string; mailbox_id: number }>(
        env.DB,
        'SELECT from_addr, from_name, subject, mailbox_id FROM messages WHERE id = ?',
        messageId,
      );
      if (!orig || orig.mailbox_id !== box.mailboxId) throw new Error('未找到要回复的邮件');
      const subject = orig.subject.toLowerCase().startsWith('re:') ? orig.subject : `Re: ${orig.subject}`;
      return sendFromMailbox(env, {
        mailboxId: box.mailboxId,
        to: [{ name: orig.from_name || '', address: orig.from_addr }],
        subject,
        text: String(args.text ?? ''),
        html: typeof args.html === 'string' ? args.html : undefined,
        replyToMessageId: messageId,
      });
    }
    case 'manage_email': {
      const ids = Array.isArray(args.threadIds) ? args.threadIds.map(Number).filter(Number.isFinite) : [];
      if (!ids.length) throw new Error('threadIds 不能为空');
      const rows = await all<{ id: number; mailbox_id: number }>(
        env.DB,
        `SELECT id, mailbox_id FROM threads WHERE mailbox_id = ? AND id IN (${ids.map(() => '?').join(',')})`,
        box.mailboxId,
        ...ids,
      );
      const targets = rows.map((r) => ({ id: r.id, mailboxId: r.mailbox_id }));
      if (!targets.length) throw new Error('未找到匹配的会话');
      const settings = await loadSettings(env.DB);
      await applyThreadAction(env, settings, targets, args.action, {});
      return { ok: true, count: targets.length };
    }
    default:
      throw new Error(`未知工具: ${name}`);
  }
}

mcp.post('/', (c) => handleMcpRpc(c));
mcp.post('/:token', (c) => handleMcpRpc(c, c.req.param('token')));
mcp.get('/', (c) => c.json({ ok: true, service: 'openinbox-mcp', protocolVersion: MCP_PROTOCOL_VERSION }, 200, corsHeaders()));
