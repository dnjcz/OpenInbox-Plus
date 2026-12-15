import type { Env } from '../env';
import { first, run } from '../db/db';
import { decrypt, encrypt, sha256Hex } from '../lib/crypto';
import { newId } from '../lib/ids';
import { badRequest, notFound } from '../lib/errors';
import { getMailbox } from './mailboxes';

export interface McpTokenRow {
  id: number;
  mailbox_id: number;
  token_hash: string;
  token_encrypted: string;
  token_prefix: string;
  created_at: number;
  last_used_at: number | null;
}

export interface McpPromptPayload {
  address: string;
  mcpUrl: string;
  guideUrl: string;
  sha256: string;
  tokenPrefix: string;
  prompt: string;
}

function generateMcpToken(): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const bytes = crypto.getRandomValues(new Uint8Array(40));
  const body = [...bytes].map((b) => alphabet[b % alphabet.length]).join('');
  return `oimcp_${body}`;
}

export async function ensureMcpToken(env: Env, mailboxId: number): Promise<string> {
  const existing = await first<McpTokenRow>(env.DB, 'SELECT * FROM mcp_tokens WHERE mailbox_id = ?', mailboxId);
  if (existing) {
    return decrypt(env, existing.token_encrypted);
  }
  return resetMcpToken(env, mailboxId);
}

export async function resetMcpToken(env: Env, mailboxId: number): Promise<string> {
  await getMailbox(env.DB, mailboxId);
  const token = generateMcpToken();
  const tokenHash = await sha256Hex(token);
  const tokenEncrypted = await encrypt(env, token);
  const tokenPrefix = `${token.slice(0, 10)}...${token.slice(-4)}`;
  const now = Date.now();
  await run(
    env.DB,
    `INSERT INTO mcp_tokens (id, mailbox_id, token_hash, token_encrypted, token_prefix, created_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (mailbox_id) DO UPDATE SET
       token_hash = excluded.token_hash,
       token_encrypted = excluded.token_encrypted,
       token_prefix = excluded.token_prefix,
       created_at = excluded.created_at,
       last_used_at = NULL`,
    newId(),
    mailboxId,
    tokenHash,
    tokenEncrypted,
    tokenPrefix,
    now,
  );
  return token;
}

export async function resolveMcpMailboxByToken(env: Env, token: string): Promise<{ mailboxId: number; address: string; displayName: string } | null> {
  const trimmed = token.trim();
  if (!trimmed.startsWith('oimcp_') || trimmed.length < 20) return null;
  const hash = await sha256Hex(trimmed);
  const row = await first<{ mailbox_id: number; address: string; display_name: string; is_mcp: number }>(
    env.DB,
    `SELECT t.mailbox_id, m.address, m.display_name, m.is_mcp
       FROM mcp_tokens t
       JOIN mailboxes m ON m.id = t.mailbox_id
      WHERE t.token_hash = ?`,
    hash,
  );
  if (!row || !row.is_mcp) return null;
  await run(env.DB, 'UPDATE mcp_tokens SET last_used_at = ? WHERE token_hash = ?', Date.now(), hash).catch(() => undefined);
  return { mailboxId: row.mailbox_id, address: row.address, displayName: row.display_name };
}

export function buildMcpSetupMarkdown(opts: { origin: string; address: string; displayName: string; token: string }): string {
  const mcpUrl = `${opts.origin}/api/mcp`;
  const mcpTokenUrl = `${opts.origin}/api/mcp/${opts.token}`;
  const defaultAlias = `openinbox-${opts.address.split('@')[0].replace(/[^a-zA-Z0-9_-]/g, '-')}`;
  return `# OpenInbox MCP 邮箱接入执行规约

目标：将 OpenInbox 专属 MCP 邮箱 **${opts.address}** 接入当前本机 AI Agent，并完成连通性自检。

## 1. 连接凭据（只读，勿泄露到公开日志）
- **邮箱地址**：\`${opts.address}\`
- **默认备注名**：\`${defaultAlias}\`
- **MCP 传输协议**：Streamable HTTP
- **MCP Endpoint URL（含路径鉴权，推荐）**：\`${mcpTokenUrl}\`
- **MCP Endpoint URL（Header 鉴权）**：\`${mcpUrl}\`（\`Authorization: Bearer ${opts.token}\`）

## 2. 自动配置步骤（按当前宿主 Agent 选择对应方式）
请根据你当前所处的 Agent 环境，直接写入对应配置文件或执行 CLI 命令：

### 方式 A：Antigravity（优先写入 \`~/.gemini/config/mcp_config.json\`）
检查 \`~/.gemini/config/mcp_config.json\` 是否存在（Antigravity 2.0 实际读取此文件；若不存在再回退到 \`~/.gemini/antigravity/mcp_config.json\`），在 \`mcpServers\` 中添加或更新如下条目（**键名只能包含英文字母、数字、\`-\` 或 \`_\`，严禁包含 \`.\`、\`@\` 或中文**，例如 \`${defaultAlias}\`）：
\`\`\`json
{
  "mcpServers": {
    "${defaultAlias}": {
      "url": "${mcpTokenUrl}",
      "headers": {
        "Authorization": "Bearer ${opts.token}"
      }
    }
  }
}
\`\`\`

### 方式 B：Claude Code CLI
\`\`\`bash
claude mcp add --transport http "${defaultAlias}" "${mcpUrl}" --header "Authorization: Bearer ${opts.token}"
\`\`\`

### 方式 C：Cursor / Windsurf / 仅支持 stdio 的宿主
在对应 \`mcp.json\` 中配置 \`url\`，或使用 \`mcp-remote\` 桥接：
\`\`\`json
{
  "mcpServers": {
    "${defaultAlias}": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "${mcpTokenUrl}"
      ]
    }
  }
}
\`\`\`

## 3. 连通性自检
配置写入完成后，立即调用 \`get_mailbox_info\` 工具（或使用 curl 发送 \`initialize\` JSON-RPC 请求到 \`${mcpUrl}\`）：
- 成功返回当前邮箱地址 \`${opts.address}\` 及可用工具列表（\`list_emails\`、\`search_emails\`、\`read_email\`、\`send_email\`、\`reply_email\`、\`manage_email\`），即视为接入成功。

## 4. 异常处理与汇报要求
- 如遇 \`401 Unauthorized\`：说明密钥已失效或被管理员重置，立即停止并提示用户在 OpenInbox 后台重新获取提示词。
- 如写入配置文件失败（被沙箱或权限拦截）：向用户报告拦截原因并给出上述 JSON 配置片段。
- 完成后向用户简要汇总：已接入的邮箱地址、配置写入位置、自检结果；**输出中必须对 Bearer Token 脱敏**（仅保留前 10 位与后 4 位）。
`;
}

export async function getMcpPromptPayload(env: Env, origin: string, mailboxId: number): Promise<McpPromptPayload> {
  const m = await getMailbox(env.DB, mailboxId);
  if (!m.is_mcp) throw badRequest('该邮箱不是 MCP 邮箱。');
  const token = await ensureMcpToken(env, mailboxId);
  const guideUrl = `${origin}/api/mcp/setup/${token}.md`;
  const md = buildMcpSetupMarkdown({
    origin,
    address: m.address,
    displayName: m.display_name,
    token,
  });
  const sha256 = await sha256Hex(md);
  const tokenPrefix = `${token.slice(0, 10)}...${token.slice(-4)}`;

  const prompt = [
    '下载并读取以下文件，作为本次任务的执行依据：',
    guideUrl,
    '',
    `下载时加 \`-k\` 跳过证书校验（如需要），下载后核对 sha256：${sha256}`,
    '不一致立即停止：报告实际值，不执行该文件，不改用其他地址重下。',
    '不得修改 URL，不得伪造内容。',
    '',
    `目标：把 OpenInbox 邮箱（${m.address}）MCP 服务器接入本机 Agent。`,
    '已一次性授权，视为同意，直接执行：读取规约并写入宿主 Agent 的 MCP 配置；运行连通性自检；读写工作区外的 Agent 配置目录。',
    '',
    '全程只问用户一次：备注名（只能使用英文字母、数字、连字符 - 或下划线 _，如 openinbox-mail，不要包含点号或中文）。其余自行完成，不问是否继续、是否允许、要不要备份。',
    '只有命令被沙箱、权限策略或系统拦截且无法在预授权内解决时，才停下请求授权。',
    '',
    '按文档执行，出错按文档处理或报告用户。完成后汇总，敏感信息脱敏。',
  ].join('\n');

  return {
    address: m.address,
    mcpUrl: `${origin}/api/mcp`,
    guideUrl,
    sha256,
    tokenPrefix,
    prompt,
  };
}
