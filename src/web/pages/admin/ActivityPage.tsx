import type { ReactNode } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Activity, AtSign, Forward, Globe, HardDrive, Inbox, Key, KeyRound, LogIn, Plug, Rocket, Settings, ShieldCheck, Trash2, UserPlus, UserRound } from 'lucide-react';
import { get } from '../../lib/api';
import { fullDate, timeAgo } from '../../lib/format';
import { cn } from '../../lib/utils';
import { Button } from '../../components/ui/button';
import { Avatar, Card, EmptyState, PageHeader, PageSpinner } from '../../components/ui/misc';

interface AuditEntry {
  id: number;
  action: string;
  target: string | null;
  details: Record<string, unknown> | null;
  ip: string | null;
  at: number;
  by: string | null;
}

const LABELS: Record<string, string> = {
  'setup.claimed': '认领并初始化了此实例',
  'auth.login': '登录了系统',
  'auth.owner_recovered': '恢复了所有者账号',
  'account.password_changed': '修改了登录密码',
  'account.2fa_enabled': '开启了两步验证',
  'account.2fa_disabled': '关闭了两步验证',
  'account.sessions_revoked': '退出了其他登录会话',
  'account.protocol_password_created': '创建了协议密码',
  'account.protocol_password_deleted': '删除了协议密码',
  'account.protocol_password_rotated': '重置了协议密码',
  'account.protocol_password_renamed': '重命名了协议密码',
  'user.created': '添加了成员',
  'user.updated': '更新了成员信息',
  'user.deleted': '删除了成员',
  'user.password_reset': '重置了密码',
  'user.2fa_reset': '重置了两步验证',
  'mailbox.created': '创建了邮箱',
  'mailbox.deleted': '删除了邮箱',
  'mailbox.members_changed': '变更了邮箱成员',
  'alias.created': '添加了别名',
  'domain.added': '添加了域名',
  'domain.removed': '移除了域名',
  'domain.app_domain': '绑定了应用自定义域名',
  'provider.connected': '连接了发信服务商',
  'provider.removed': '移除了发信服务商',
  'cloudflare.token_replaced': '更换了 Cloudflare API 令牌',
  'storage.r2_enabled': '启用了附件存储 (R2)',
  'storage.mode': '更改了存储模式',
  'settings.updated': '更新了系统设置',
  'crypto.reencrypted': '使用新密钥重新加密了存储的凭据',
  'forwarding.added': '添加了转发地址',
};

export function actionLabel(action: string): string {
  return LABELS[action] ?? action;
}

// "Maya Chen added a user": the label reads as a sentence after the name.
export function actionPhrase(action: string): string {
  const l = actionLabel(action);
  return LABELS[action] ? l[0].toLowerCase() + l.slice(1) : l;
}

const ICONS: Record<string, ReactNode> = {
  setup: <Rocket />,
  auth: <LogIn />,
  account: <ShieldCheck />,
  user: <UserRound />,
  mailbox: <Inbox />,
  alias: <AtSign />,
  domain: <Globe />,
  provider: <Plug />,
  cloudflare: <KeyRound />,
  storage: <HardDrive />,
  settings: <Settings />,
  crypto: <Key />,
  forwarding: <Forward />,
};

// Green for additions, red for removals, indigo for sign-in and security, grey for changes.
function actionTile(action: string): { icon: ReactNode; cls: string } {
  const [area] = action.split('.');
  if (/deleted|removed|disabled/.test(action)) return { icon: <Trash2 />, cls: 'bg-danger-soft text-danger' };
  if (/created|added|connected|enabled|claimed/.test(action)) return { icon: action === 'user.created' ? <UserPlus /> : (ICONS[area] ?? <Activity />), cls: 'bg-success-soft text-success' };
  if (area === 'auth' || area === 'account' || /2fa|password/.test(action)) return { icon: ICONS[area] ?? <ShieldCheck />, cls: 'bg-primary-soft text-primary-text' };
  return { icon: ICONS[area] ?? <Activity />, cls: 'bg-surface-2 text-muted' };
}

function dayLabel(ms: number): string {
  const d = new Date(ms);
  const today = new Date();
  const yesterday = new Date(today.getTime() - 86_400_000);
  if (d.toDateString() === today.toDateString()) return '今天';
  if (d.toDateString() === yesterday.toDateString()) return '昨天';
  return d.toLocaleDateString('zh-CN', { weekday: 'long', month: 'short', day: 'numeric', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
}

export function ActivityRow({ entry: r, ip = true, relative }: { entry: Pick<AuditEntry, 'action' | 'target' | 'at' | 'by'> & { ip?: string | null }; ip?: boolean; relative?: boolean }) {
  const tile = actionTile(r.action);
  return (
    <div className={cn('grid min-h-[50px] items-center gap-3 border-b border-border px-5 py-2 text-[13px] last:border-b-0', ip ? 'grid-cols-[28px_26px_minmax(0,1fr)_auto] md:grid-cols-[28px_26px_minmax(0,1fr)_130px_70px]' : 'grid-cols-[28px_26px_minmax(0,1fr)_auto]')}>
      <Avatar name={r.by ?? '系统'} address={r.by ?? 'system'} size={28} />
      <span className={cn('grid h-[26px] w-[26px] place-items-center rounded-[7px] [&>svg]:h-[13px] [&>svg]:w-[13px]', tile.cls)}>{tile.icon}</span>
      <span className="min-w-0 truncate">
        <b className="font-semibold">{r.by ?? '系统'}</b> <span className="text-muted">{actionPhrase(r.action)}</span> {r.target && <span className="font-medium">{r.target}</span>}
      </span>
      {ip && <span className="hidden truncate font-mono text-[11.5px] text-faint md:block">{r.ip}</span>}
      <span className="text-right text-xs text-faint tabular-nums" title={fullDate(r.at)}>
        {relative ? timeAgo(r.at) : new Date(r.at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })}
      </span>
    </div>
  );
}

export function ActivityPage() {
  const q = useInfiniteQuery({
    queryKey: ['admin', 'audit'],
    queryFn: ({ pageParam }) => get<AuditEntry[]>(`/admin/audit${pageParam ? `?before=${pageParam}` : ''}`),
    initialPageParam: 0,
    getNextPageParam: (last) => (last.length === 100 ? last[last.length - 1].at : undefined),
  });
  const rows = q.data?.pages.flat() ?? [];
  const days: { day: string; items: AuditEntry[] }[] = [];
  for (const r of rows) {
    const day = dayLabel(r.at);
    if (days[days.length - 1]?.day === day) days[days.length - 1].items.push(r);
    else days.push({ day, items: [r] });
  }
  return (
    <div>
      <PageHeader title="操作日志" description="记录系统登录，以及对成员、邮箱、域名、凭据和系统设置的各项变更。" />
      {q.isLoading ? (
        <PageSpinner />
      ) : !rows.length ? (
        <Card>
          <EmptyState icon={<Activity />} title="暂无操作日志">
            登录记录及对成员、邮箱、域名和系统设置的变更将显示在这里。
          </EmptyState>
        </Card>
      ) : (
        <div className="flex flex-col gap-5">
          {days.map((d) => (
            <div key={d.day} className="flex flex-col gap-2">
              <div className="pl-0.5 text-xs font-medium text-faint">{d.day}</div>
              <Card className="overflow-hidden">
                {d.items.map((r) => (
                  <ActivityRow key={r.id} entry={r} />
                ))}
              </Card>
            </div>
          ))}
        </div>
      )}
      {q.hasNextPage && (
        <div className="mt-4 flex justify-center">
          <Button onClick={() => q.fetchNextPage()} loading={q.isFetchingNextPage}>
            加载更多
          </Button>
        </div>
      )}
    </div>
  );
}
