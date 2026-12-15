// Values shared by the Worker and the web app.

export const APP_NAME = 'OpenInbox';

// The upstream repository, used for the in-app "update available" notice. Forks and Deploy
// button copies keep pointing here so they hear about new releases.
export const UPSTREAM_REPO = 'sums001/OpenInbox';

// Cloudflare free-plan limits the dashboard measures against. Daily limits reset at 00:00 UTC.
export const FREE_LIMITS = {
  workerRequestsPerDay: 100_000,
  d1RowsReadPerDay: 5_000_000,
  d1RowsWrittenPerDay: 100_000,
  d1DatabaseBytes: 500 * 1000 * 1000,
  d1AccountBytes: 5 * 1000 * 1000 * 1000,
  r2StorageBytes: 10 * 1000 * 1000 * 1000,
  r2ClassAPerMonth: 1_000_000,
  r2ClassBPerMonth: 10_000_000,
  emailRoutingMessageBytes: 25 * 1024 * 1024,
} as const;

// The raw .eml is kept in D1 (text-only mode) only up to this size: 950,000 latin1 bytes is at
// most 1.9 MB as UTF-8, under D1's 2 MB value limit.
export const RAW_D1_MAX_BYTES = 950_000;

export const DEFAULT_SETTINGS = {
  maxInboundMb: 25,
  trashRetentionDays: 30,
  spamRetentionDays: 30,
  spamPolicy: 'spam' as SpamPolicy,
  remoteImages: 'block' as RemoteImagesPolicy,
  senderLogos: 'off' as SenderLogosPolicy,
};

export type SpamPolicy = 'spam' | 'reject' | 'off';
export type RemoteImagesPolicy = 'block' | 'allow';
// Senders' BIMI logos next to their mail, for the whole instance.
export type SenderLogosPolicy = 'off' | 'on';

export const PROVIDER_TYPES = ['resend', 'brevo', 'mailjet', 'cloudflare', 'smtp'] as const;
export type ProviderType = (typeof PROVIDER_TYPES)[number];

// Free-tier sending caps, used as defaults when a provider is connected. Users can change them.
export const PROVIDER_INFO: Record<ProviderType, {
  label: string;
  website: string;
  dailyLimit: number | null;
  monthlyLimit: number | null;
  freeTier: string;
  hasDomainApi: boolean;
  hasWebhookApi: boolean;
}> = {
  resend: {
    label: 'Resend',
    website: 'https://resend.com',
    dailyLimit: 100,
    monthlyLimit: 3000,
    freeTier: '每月 3,000 封，每日 100 封',
    hasDomainApi: true,
    hasWebhookApi: true,
  },
  brevo: {
    label: 'Brevo',
    website: 'https://www.brevo.com',
    dailyLimit: 300,
    monthlyLimit: null,
    freeTier: '每日 300 封',
    hasDomainApi: true,
    hasWebhookApi: true,
  },
  mailjet: {
    label: 'Mailjet',
    website: 'https://www.mailjet.com',
    dailyLimit: 200,
    monthlyLimit: 6000,
    freeTier: '每月 6,000 封，每日 200 封',
    hasDomainApi: true,
    hasWebhookApi: true,
  },
  cloudflare: {
    label: 'Cloudflare',
    website: 'https://developers.cloudflare.com/email-service/',
    dailyLimit: null,
    monthlyLimit: 3000,
    freeTier: 'Workers 付费版每月 3,000 封',
    hasDomainApi: false,
    hasWebhookApi: false,
  },
  smtp: {
    label: 'SMTP',
    website: '',
    dailyLimit: null,
    monthlyLimit: null,
    freeTier: '取决于你的服务商',
    hasDomainApi: false,
    hasWebhookApi: false,
  },
};

export const FOLDERS = ['inbox', 'sent', 'drafts', 'starred', 'snoozed', 'archive', 'allmail', 'spam', 'trash'] as const;
export type Folder = (typeof FOLDERS)[number];
// Folders a thread can physically be in. The others are views.
export const THREAD_FOLDERS = ['inbox', 'archive', 'spam', 'trash'] as const;
export type ThreadFolder = (typeof THREAD_FOLDERS)[number];

export const LABEL_COLORS = ['slate', 'red', 'orange', 'amber', 'green', 'teal', 'blue', 'indigo', 'violet', 'pink'] as const;
export type LabelColor = (typeof LABEL_COLORS)[number];

export const ROLES = ['owner', 'admin', 'member'] as const;
export type Role = (typeof ROLES)[number];

// Cloudflare API token permissions OpenInbox needs. `id` is the permission group ID (from the
// List permission groups API), which the pre-filled token link uses: the dashboard has no short key
// for the Email Routing permissions and silently drops unknown ones. `optional` ones unlock extras.
export const TOKEN_PERMISSIONS = [
  { key: 'zone', id: 'c8fed203ed3043cba015a93ad1616f1f', type: 'read', scope: '区域', name: '区域', access: '读取', why: '列出你的域名', optional: false },
  { key: 'dns', id: '4755a26eedb94da69e1066d98aa820be', type: 'edit', scope: '区域', name: 'DNS', access: '编辑', why: '写入 MX、SPF、DKIM 和 DMARC 记录', optional: false },
  { key: 'zone_settings', id: '3030687196b94b638145a3953da2b699', type: 'edit', scope: '区域', name: '区域设置', access: '编辑', why: '开启电子邮件路由', optional: false },
  { key: 'email_routing_rules', id: '79b3ec0d10ce4148a8f8bdc0cc5f97f2', type: 'edit', scope: '区域', name: '电子邮件路由规则', access: '编辑', why: '将邮件路由至 OpenInbox', optional: false },
  { key: 'workers_routes', id: '28f4b596e7d643029c524985477ae49a', type: 'edit', scope: '区域', name: 'Workers 路由', access: '编辑', why: '通过 mail.你的域名 访问应用', optional: true },
  { key: 'analytics', id: '9c88f9c5bce24ce7af9a958ba9c504db', type: 'read', scope: '区域', name: '分析', access: '读取', why: '显示电子邮件路由投递日志', optional: true },
  { key: 'workers_scripts', id: 'e086da7e2179491d91ee5f35b3ca210a', type: 'edit', scope: '账户', name: 'Workers 脚本', access: '编辑', why: '查找当前 Worker 及其数据库', optional: false },
  { key: 'email_routing_addresses', id: 'e4589eb09e63436686cd64252a3aebeb', type: 'edit', scope: '账户', name: '电子邮件路由地址', access: '编辑', why: '验证邮件转发目标地址', optional: true },
  { key: 'email_sending', id: '5df633d6b41c42bcaf5b4a62b9d14b64', type: 'edit', scope: '账户', name: '电子邮件发送', access: '编辑', why: '直接通过 Cloudflare 发送邮件，无需第三方服务商', optional: true },
  { key: 'account_analytics', id: 'b89a480218d04ceb98b4fe57ca29dc1f', type: 'read', scope: '账户', name: '账户分析', access: '读取', why: '在仪表盘显示免费额度用量', optional: true },
  { key: 'account_settings', id: 'c1fde68c7bcc44588cbb6ddbc16d6480', type: 'read', scope: '账户', name: '账户设置', access: '读取', why: '显示你的账户名称（推荐）', optional: true },
  { key: 'workers_r2', id: 'bf7481a1826f439697cb59a20b22293e', type: 'edit', scope: '账户', name: 'Workers R2 存储', access: '编辑', why: '创建附件存储桶（可选功能）', optional: true },
] as const;

// The dashboard's create-token form, pre-filled. Only account-owned token links accept permission
// group IDs (user token links take short keys only), so this makes an account token; ":account"
// lets the dashboard pick the account. Account tokens also keep working if the person leaves it.
export const ACCOUNT_TOKENS_URL = 'https://dash.cloudflare.com/?to=/:account/api-tokens';

export function tokenTemplateUrl(): string {
  const keys = TOKEN_PERMISSIONS.map(({ id, type }) => ({ key: id, type }));
  const params = new URLSearchParams({ permissionGroupKeys: JSON.stringify(keys), name: 'OpenInbox' });
  return `${ACCOUNT_TOKENS_URL}&${params}`;
}
