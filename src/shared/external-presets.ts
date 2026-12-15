export interface MailPreset {
  provider: string;
  label: string;
  authHint: string;
  preferredChannel: 'flys2' | 'worker';
  imap: { host: string; port: number; security: 'tls' | 'starttls' };
  pop3?: { host: string; port: number; security: 'tls' | 'starttls' };
  smtp: { host: string; port: number; security: 'tls' | 'starttls' };
}

const PRESETS: Record<string, MailPreset> = {
  'qq.com': {
    provider: 'qq',
    label: 'QQ 邮箱',
    authHint: '请在 QQ 邮箱网页版「设置 → 账号 → POP3/IMAP/SMTP/Exchange/CardDAV/CalDAV服务」中开启 IMAP/SMTP，并填写生成的 16 位授权码（非 QQ 登录密码）。',
    preferredChannel: 'flys2',
    imap: { host: 'imap.qq.com', port: 993, security: 'tls' },
    pop3: { host: 'pop.qq.com', port: 995, security: 'tls' },
    smtp: { host: 'smtp.qq.com', port: 465, security: 'tls' },
  },
  '163.com': {
    provider: '163',
    label: '网易 163 邮箱',
    authHint: '请在 163 邮箱网页版「设置 → POP3/SMTP/IMAP」中开启 IMAP/SMTP 服务，并填写客户端授权密码。',
    preferredChannel: 'flys2',
    imap: { host: 'imap.163.com', port: 993, security: 'tls' },
    pop3: { host: 'pop.163.com', port: 995, security: 'tls' },
    smtp: { host: 'smtp.163.com', port: 465, security: 'tls' },
  },
  '126.com': {
    provider: '126',
    label: '网易 126 邮箱',
    authHint: '请在 126 邮箱网页版「设置 → POP3/SMTP/IMAP」中开启 IMAP/SMTP 服务，并填写客户端授权密码。',
    preferredChannel: 'flys2',
    imap: { host: 'imap.126.com', port: 993, security: 'tls' },
    pop3: { host: 'pop.126.com', port: 995, security: 'tls' },
    smtp: { host: 'smtp.126.com', port: 465, security: 'tls' },
  },
  'yeah.net': {
    provider: 'yeah',
    label: '网易 Yeah 邮箱',
    authHint: '请在 Yeah.net 邮箱「设置 → POP3/SMTP/IMAP」中开启 IMAP/SMTP 服务，并填写客户端授权密码。',
    preferredChannel: 'flys2',
    imap: { host: 'imap.yeah.net', port: 993, security: 'tls' },
    pop3: { host: 'pop.yeah.net', port: 995, security: 'tls' },
    smtp: { host: 'smtp.yeah.net', port: 465, security: 'tls' },
  },
  'gmail.com': {
    provider: 'gmail',
    label: 'Gmail',
    authHint: '请在 Google 账号开启两步验证后，前往「安全性 → 应用专用密码」生成 16 位应用专用密码填写。',
    preferredChannel: 'worker',
    imap: { host: 'imap.gmail.com', port: 993, security: 'tls' },
    pop3: { host: 'pop.gmail.com', port: 995, security: 'tls' },
    smtp: { host: 'smtp.gmail.com', port: 465, security: 'tls' },
  },
  'outlook.com': {
    provider: 'outlook',
    label: 'Outlook / Hotmail',
    authHint: '若已开启两步验证，请在 Microsoft 账号安全设置中生成应用密码；部分个人账号需在 Outlook 网页版开启 POP/IMAP 访问。',
    preferredChannel: 'worker',
    imap: { host: 'outlook.office365.com', port: 993, security: 'tls' },
    pop3: { host: 'outlook.office365.com', port: 995, security: 'tls' },
    smtp: { host: 'smtp.office365.com', port: 587, security: 'starttls' },
  },
  'icloud.com': {
    provider: 'icloud',
    label: 'iCloud 邮箱',
    authHint: '请在 Apple ID 账户管理「登录与安全性 → App 专用密码」中生成专用密码填写。',
    preferredChannel: 'worker',
    imap: { host: 'imap.mail.me.com', port: 993, security: 'tls' },
    smtp: { host: 'smtp.mail.me.com', port: 587, security: 'starttls' },
  },
  'aliyun.com': {
    provider: 'aliyun',
    label: '阿里邮箱',
    authHint: '请在阿里邮箱「设置 → 账户与安全」中开启三方客户端安全密码并填写。',
    preferredChannel: 'flys2',
    imap: { host: 'imap.aliyun.com', port: 993, security: 'tls' },
    pop3: { host: 'pop3.aliyun.com', port: 995, security: 'tls' },
    smtp: { host: 'smtp.aliyun.com', port: 465, security: 'tls' },
  },
};

const ALIASES: Record<string, string> = {
  'vip.qq.com': 'qq.com',
  'foxmail.com': 'qq.com',
  'googlemail.com': 'gmail.com',
  'hotmail.com': 'outlook.com',
  'live.com': 'outlook.com',
  'me.com': 'icloud.com',
};

export function detectMailPreset(email: string): MailPreset | null {
  const at = email.trim().toLowerCase().lastIndexOf('@');
  if (at < 0) return null;
  const domain = email.trim().toLowerCase().slice(at + 1);
  const key = ALIASES[domain] ?? domain;
  return PRESETS[key] ?? null;
}
