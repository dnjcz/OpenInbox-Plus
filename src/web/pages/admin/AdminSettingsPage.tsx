import { useEffect, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Ban, Key, Plus, Settings, X } from 'lucide-react';
import { del, get, patch, post } from '../../lib/api';
import { timeAgo } from '../../lib/format';
import { useAction, useInvalidate } from '../../lib/hooks';
import { Button, IconButton } from '../../components/ui/button';
import { Field, Input, Select } from '../../components/ui/form';
import { Alert, Card, CardHeader, PageHeader, PageSpinner, StatusPill } from '../../components/ui/misc';
import { ConfirmDialog } from '../../components/ui/overlay';

interface InstanceSettings {
  instanceName: string;
  maxInboundMb: number;
  trashRetentionDays: number;
  spamRetentionDays: number;
  spamPolicy: 'spam' | 'reject' | 'off';
  remoteImages: 'block' | 'allow';
  senderLogos: 'off' | 'on';
  appUrl: string | null;
  version: string;
  keyRotation: boolean;
}

export function AdminSettingsPage() {
  return (
    <div className="flex flex-col gap-5">
      <PageHeader title="系统设置" description="管理全局运行策略、邮件转发、发件人黑名单与密钥轮换。" />
      <GeneralSettings />
      <div className="grid items-start gap-3 lg:grid-cols-2">
        <ForwardingSettings />
        <BlockedSenders />
        <Suppressions />
        <Maintenance />
      </div>
    </div>
  );
}

// A number input with its unit inside the field: 30 days.
function WithUnit({ unit, children }: { unit: string; children: ReactNode }) {
  return (
    <div className="relative">
      {children}
      <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-[12.5px] text-faint">{unit}</span>
    </div>
  );
}

function GeneralSettings() {
  const q = useQuery({ queryKey: ['admin', 'settings'], queryFn: () => get<InstanceSettings>('/admin/settings') });
  const [s, setS] = useState<InstanceSettings | null>(null);
  const { run, busy } = useAction();
  const invalidate = useInvalidate();
  useEffect(() => {
    if (q.data) setS(q.data);
  }, [q.data]);
  if (!s) return <PageSpinner />;
  const set = <K extends keyof InstanceSettings>(k: K, v: InstanceSettings[K]) => setS({ ...s, [k]: v });
  return (
    <Card>
      <CardHeader icon={<Settings />} title="常规设置" />
      <div className="grid gap-x-6 gap-y-[18px] px-5 pt-[18px] pb-5 md:grid-cols-2">
        <Field label="实例名称" hint="显示在顶部导航栏和登录页面。">
          <Input value={s.instanceName} onChange={(e) => set('instanceName', e.target.value)} />
        </Field>
        <Field label="应用访问地址" hint="用于生成 Webhook 地址和外部链接，初始化时会自动设置。">
          <Input value={s.appUrl ?? ''} onChange={(e) => set('appUrl', e.target.value)} placeholder="https://mail.example.com" />
        </Field>
        <Field label="单封邮件最大体积" hint="邮件路由 (Email Routing) 最高支持 25 MB。超出限制的邮件将被拒收并通知发件人。">
          <Select value={s.maxInboundMb} onChange={(e) => set('maxInboundMb', Number(e.target.value))}>
            {[5, 10, 15, 20, 25].map((n) => (
              <option key={n} value={n}>
                {n} MB
              </option>
            ))}
          </Select>
        </Field>
        <Field label="SPF / DKIM / DMARC 校验失败处理" hint="当收到的邮件未能通过发件人身份认证时的处理策略。">
          <Select value={s.spamPolicy} onChange={(e) => set('spamPolicy', e.target.value as InstanceSettings['spamPolicy'])}>
            <option value="off">正常投递</option>
            <option value="spam">移入垃圾邮件</option>
            <option value="reject">直接拒收</option>
          </Select>
        </Field>
        <Field label="自动清空废纸篓" hint="废纸篓中的会话将在保留指定天数后永久删除。">
          <WithUnit unit="天">
            <Input type="number" min={1} value={s.trashRetentionDays} onChange={(e) => set('trashRetentionDays', Number(e.target.value))} className="pr-12" />
          </WithUnit>
        </Field>
        <Field label="自动清空垃圾邮件" hint="垃圾邮件将在保留指定天数后永久删除。">
          <WithUnit unit="天">
            <Input type="number" min={1} value={s.spamRetentionDays} onChange={(e) => set('spamRetentionDays', Number(e.target.value))} className="pr-12" />
          </WithUnit>
        </Field>
        <Field label="邮件中的远程图片" hint="外部远程图片可能会追踪你的打开行为。成员仍可在单封邮件中手动点击加载。">
          <Select value={s.remoteImages} onChange={(e) => set('remoteImages', e.target.value as InstanceSettings['remoteImages'])}>
            <option value="block">默认拦截，手动允许后加载</option>
            <option value="allow">始终自动加载</option>
          </Select>
        </Field>
        <Field
          label="发件人品牌徽标 (BIMI)"
          hint="当邮件通过 DMARC 校验且发件域名强制执行 DMARC 策略时，显示该域名发布的 BIMI 品牌徽标。徽标由服务端直接获取，不校验商标证书（VMC），请注意仿冒域名可能会发布相似图标。"
        >
          <Select value={s.senderLogos} onChange={(e) => set('senderLogos', e.target.value as InstanceSettings['senderLogos'])}>
            <option value="off">关闭：仅显示首字母头像</option>
            <option value="on">显示发件人徽标</option>
          </Select>
        </Field>
      </div>
      <div className="flex justify-end border-t border-border px-5 py-3">
        <Button
          variant="primary"
          size="sm"
          loading={busy === 'save'}
          onClick={() =>
            run(
              'save',
              async () => {
                const { version: _v, keyRotation: _k, appUrl, ...rest } = s;
                await patch('/admin/settings', { ...rest, ...(appUrl ? { appUrl } : {}) });
                await invalidate(['admin', 'settings'], ['session']);
              },
              '系统设置已保存',
            )
          }
        >
          保存更改
        </Button>
      </div>
    </Card>
  );
}

const row = 'flex items-center gap-2.5 border-b border-border px-5 py-2.5 text-[13px]';

function ForwardingSettings() {
  const q = useQuery({
    queryKey: ['admin', 'forwarding'],
    queryFn: () => get<{ address: string; verified: boolean }[]>('/admin/forwarding'),
    // The owner clicks the verification link in their own mail, then comes back to this tab.
    refetchOnWindowFocus: (query) => !!query.state.data?.some((d) => !d.verified),
  });
  const [email, setEmail] = useState('');
  const { run, busy } = useAction();
  return (
    <Card>
      <CardHeader title="转发目标地址" description="验证通过后，成员可在各自邮箱的“邮件设置”中选择将邮件自动转发至这些地址。" />
      {q.data?.map((d) => (
        <div key={d.address} className={row}>
          <span className="min-w-0 flex-1 truncate">{d.address}</span>
          <StatusPill tone={d.verified ? 'success' : 'warning'}>{d.verified ? '已验证' : '待验证'}</StatusPill>
          <IconButton label="移除" onClick={() => run('rm', () => del(`/admin/forwarding/${encodeURIComponent(d.address)}`).then(() => q.refetch()))} icon={<X />} className="h-7 w-7 [&>svg]:h-3.5 [&>svg]:w-3.5" />
        </div>
      ))}
      <form
        className="flex gap-2 px-5 py-3.5"
        onSubmit={(e) => {
          e.preventDefault();
          run(
            'add',
            () =>
              post('/admin/forwarding', { email }).then(() => {
                setEmail('');
                q.refetch();
              }),
            '验证邮件已发送',
          );
        }}
      >
        <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="me@gmail.com" required aria-label="转发邮箱地址" />
        <Button type="submit" icon={<Plus className="h-3.5 w-3.5" />} loading={busy === 'add'} className="h-9">
          添加
        </Button>
      </form>
      <p className="px-5 pb-4 text-xs text-faint text-pretty">Cloudflare 会向每个地址发送一封确认验证邮件。邮件转发完全免费，且不消耗你的发信配额。</p>
    </Card>
  );
}

function BlockedSenders() {
  const q = useQuery({ queryKey: ['admin', 'blocked'], queryFn: () => get<{ id: number; pattern: string; address: string | null; created_at: number }[]>('/admin/blocked') });
  const [pattern, setPattern] = useState('');
  const { run } = useAction();
  return (
    <Card>
      <CardHeader title="发件人黑名单" description="来自这些邮箱地址或 @域名 的邮件将被直接拒收。" />
      <form
        className="flex gap-2 border-b border-border px-5 py-3.5"
        onSubmit={(e) => {
          e.preventDefault();
          run('add', () =>
            post('/admin/blocked', { pattern }).then(() => {
              setPattern('');
              q.refetch();
            }),
          );
        }}
      >
        <Input value={pattern} onChange={(e) => setPattern(e.target.value)} placeholder="spammer@example.com 或 @example.com" required aria-label="要拉黑的邮箱地址或域名" />
        <Button type="submit" className="h-9">
          拉黑
        </Button>
      </form>
      {q.data?.length === 0 && <div className="px-5 py-5 text-center text-[13px] text-muted">当前没有被拉黑的发件人。</div>}
      {q.data?.map((b) => (
        <div key={b.id} className={row}>
          <Ban className="h-3.5 w-3.5 shrink-0 text-faint" />
          <span className="min-w-0 flex-1 truncate">
            <span className="font-mono text-[12.5px]">{b.pattern}</span> <span className="text-xs text-faint">{b.address ? `仅针对 ${b.address}` : '适用于所有邮箱'}</span>
          </span>
          <button type="button" className="text-[12.5px] text-muted hover:text-fg" onClick={() => run('rm', () => del(`/admin/blocked/${b.id}`).then(() => q.refetch()))}>
            移除
          </button>
        </div>
      ))}
    </Card>
  );
}

function Suppressions() {
  const q = useQuery({ queryKey: ['admin', 'suppressions'], queryFn: () => get<{ address: string; reason: string; detail: string | null; created_at: number }[]>('/admin/suppressions') });
  const { run } = useAction();
  return (
    <Card>
      <CardHeader title="抑制发信列表" description="曾发生退信或将你的邮件标记为垃圾邮件的收件地址。系统会自动跳过向这些地址发信，以保护你的发信信誉。" />
      {q.data?.length === 0 && <div className="px-5 py-[22px] text-center text-[13px] text-muted">暂无记录。投递状态 Webhook 会自动将异常收件地址添加至此。</div>}
      {q.data?.map((s) => (
        <div key={s.address} className={row}>
          <div className="min-w-0 flex-1">
            <div className="truncate">{s.address}</div>
            <div className="truncate text-xs text-muted">
              {s.reason} · {timeAgo(s.created_at)} {s.detail ? `· ${s.detail}` : ''}
            </div>
          </div>
          <button type="button" className="text-[12.5px] text-muted hover:text-fg" onClick={() => run('rm', () => del(`/admin/suppressions/${encodeURIComponent(s.address)}`).then(() => q.refetch()))}>
            移除
          </button>
        </div>
      ))}
    </Card>
  );
}

function Maintenance() {
  const settings = useQuery({ queryKey: ['admin', 'settings'], queryFn: () => get<InstanceSettings>('/admin/settings') });
  const [confirm, setConfirm] = useState(false);
  const { run, busy } = useAction();
  const code = (t: string) => <code className="rounded bg-surface-2 px-1 font-mono text-[12px] text-fg">{t}</code>;
  const steps: ReactNode[] = [
    <>
      在 Worker 的设置中，将当前密钥新增为机密变量 {code('ENCRYPTION_KEY_PREVIOUS')}，然后将 {code('ENCRYPTION_KEY')} 更新为一个新的随机值。
    </>,
    '返回此页面，使用新密钥重新加密所有凭据。',
    <>确认无误后，删除 {code('ENCRYPTION_KEY_PREVIOUS')}。</>,
  ];
  return (
    <Card>
      <CardHeader title="密钥轮换" description="已保存的各类凭据（发信服务商密钥、Cloudflare API 令牌、R2 密钥、两步验证密钥）均使用 ENCRYPTION_KEY 加密存储。" />
      <div className="flex flex-col gap-2.5 px-5 py-3.5 text-[13px]">
        {steps.map((t, i) => (
          <div key={i} className="flex gap-2.5">
            <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-surface-2 text-[11px] font-semibold text-muted">{i + 1}</span>
            <span className="leading-normal text-muted text-pretty">{t}</span>
          </div>
        ))}
        {settings.data?.keyRotation && <Alert tone="warning">检测到已设置 ENCRYPTION_KEY_PREVIOUS：密钥轮换正在进行中。</Alert>}
        <div className="mt-1 flex items-center justify-between gap-3">
          <Button size="sm" onClick={() => setConfirm(true)} icon={<Key className="h-3.5 w-3.5" />}>
            立即重新加密
          </Button>
          <span className="text-xs text-faint">OpenInbox {settings.data?.version}</span>
        </div>
      </div>
      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        icon={<Key />}
        title="确定使用当前密钥重新加密吗？"
        confirmLabel="重新加密"
        loading={!!busy}
        onConfirm={() => run('re', () => post('/admin/reencrypt').then(() => setConfirm(false)), '凭据已重新加密')}
      >
        系统将使用新旧任一可用密钥解密已存储的所有凭据，并使用当前的 ENCRYPTION_KEY 重新加密保存。邮件内容不受影响。
      </ConfirmDialog>
    </Card>
  );
}
