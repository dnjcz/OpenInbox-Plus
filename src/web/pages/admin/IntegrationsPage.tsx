import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CircleCheck, CircleX, Cloud, Ellipsis, ExternalLink, HardDrive, KeyRound, Lock, Pencil, Plug, RefreshCw, Star, Trash2, TriangleAlert, Webhook } from 'lucide-react';
import { del, get, patch, post, errorText } from '../../lib/api';
import { num, timeAgo } from '../../lib/format';
import { useAction, useInvalidate } from '../../lib/hooks';
import { cn } from '../../lib/utils';
import { PROVIDER_INFO, tokenTemplateUrl, type ProviderType } from '../../../shared/constants';
import type { PermissionCheck, ProviderInfo } from '../../lib/types';
import { Button, IconButton } from '../../components/ui/button';
import { Field, Input, PasswordInput, SegmentedControl, Select } from '../../components/ui/form';
import { Alert, Badge, Card, CardHeader, Meter, PageHeader, PageSpinner, StatusDot, StatusPill } from '../../components/ui/misc';
import { ConfirmDialog, Dialog, Menu, MenuItem, MenuSeparator } from '../../components/ui/overlay';
import { PermissionList } from '../setup/SetupPage';

export function IntegrationsPage() {
  useEffect(() => {
    if (location.hash) setTimeout(() => document.querySelector(location.hash)?.scrollIntoView({ behavior: 'smooth' }), 300);
  }, []);
  return (
    <div className="flex flex-col gap-5">
      <PageHeader title="集成服务" description="管理发信服务、Cloudflare 连接以及可选的附件存储。" />
      <ProvidersSection />
      <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <CloudflareSection />
        <StorageSection />
      </div>
    </div>
  );
}

const PROVIDER_ACCENT: Record<ProviderType, string> = { resend: '#111111', brevo: '#0b996e', mailjet: '#fea500', cloudflare: '#f6821f', smtp: '#6366f1' };

function ProviderMark({ type, size = 38 }: { type: ProviderType; size?: number }) {
  const letter = { resend: 'R', brevo: 'B', mailjet: 'M', cloudflare: 'C', smtp: '@' }[type];
  return (
    <div className="flex shrink-0 items-center justify-center rounded-[9px] font-bold text-white" style={{ width: size, height: size, background: PROVIDER_ACCENT[type], fontSize: size * 0.42 }}>
      {letter}
    </div>
  );
}

function ProvidersSection() {
  const providers = useQuery({ queryKey: ['admin', 'providers'], queryFn: () => get<ProviderInfo[]>('/admin/providers') });
  const [connect, setConnect] = useState<ProviderType | null>(null);
  const invalidate = useInvalidate();
  const refresh = () => invalidate(['admin', 'providers'], ['admin', 'overview'], ['admin', 'domains']);
  return (
    <section className="flex flex-col gap-3">
      <div className="mt-1 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
        <h2 className="text-sm font-semibold">发信服务</h2>
        <p className="text-[12.5px] text-muted text-pretty">Cloudflare 负责接收邮件，发信服务负责发送邮件。当某个服务达到额度上限或发送失败时，将按优先级顺序自动切换。</p>
      </div>
      {providers.isLoading ? <PageSpinner /> : providers.data?.map((p) => <ProviderCard key={p.id} provider={p} onChanged={refresh} />)}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {(Object.keys(PROVIDER_INFO) as ProviderType[]).map((t) => {
          const connected = providers.data?.some((p) => p.type === t);
          return (
            <button key={t} type="button" onClick={() => setConnect(t)} className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-4 text-left shadow-card transition-colors hover:border-border-strong">
              <div className="flex w-full items-center gap-3">
                <ProviderMark type={t} />
                <div className="min-w-0 flex-1 leading-snug">
                  <div className="text-sm font-semibold">{PROVIDER_INFO[t].label}</div>
                  <div className="text-xs text-muted">{PROVIDER_INFO[t].freeTier}</div>
                </div>
              </div>
              <div className="mt-auto flex w-full items-center justify-between gap-2">
                <StatusPill tone={connected ? 'success' : 'neutral'}>{connected ? '已连接' : '未连接'}</StatusPill>
                <span className="flex h-7 items-center gap-1.5 rounded-[7px] border border-border px-2.5 text-[12.5px] font-medium whitespace-nowrap shadow-card">
                  <Plug className="h-3.5 w-3.5" />
                  {connected ? '继续添加' : '连接'}
                </span>
              </div>
            </button>
          );
        })}
      </div>
      {connect && (
        <ConnectDialog
          type={connect}
          onClose={() => setConnect(null)}
          onConnected={() => {
            setConnect(null);
            refresh();
          }}
        />
      )}
    </section>
  );
}

function Usage({ label, used, limit }: { label: string; used: number; limit: number | null }) {
  return (
    <>
      <div className="flex text-[12.5px]">
        <span className="flex-1 text-muted">{label}</span>
        <span className="tabular-nums">
          <b className="font-semibold">{num(used)}</b>
          <span className="text-faint"> / {limit !== null ? num(limit) : '不限'}</span>
        </span>
      </div>
      {limit !== null && <Meter value={used} max={limit} />}
    </>
  );
}

function ProviderCard({ provider: p, onChanged }: { provider: ProviderInfo; onChanged: () => void }) {
  const { run, busy } = useAction();
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [expanded, setExpanded] = useState<number | null>(null);
  const domains = useQuery({ queryKey: ['admin', 'domains'], queryFn: () => get<{ id: number; name: string }[]>('/admin/domains') });
  const unconfigured = (domains.data ?? []).filter((d) => !p.domains.some((x) => x.domainId === d.id));
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-4 px-5 py-4">
        <ProviderMark type={p.type} />
        <div className="min-w-48 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold">{p.name}</span>
            <StatusPill tone={p.status === 'connected' ? 'success' : p.status === 'error' ? 'danger' : 'neutral'}>{p.status === 'connected' ? '已连接' : p.status === 'error' ? '异常' : '未检测'}</StatusPill>
            {p.isDefault && (
              <Badge tone="primary">
                <Star /> 默认
              </Badge>
            )}
          </div>
          <div className="mt-0.5 text-xs text-muted">
            优先级顺序 {p.priority}
            {Object.entries(p.config)
              .filter(([k]) => k !== 'password' && k !== 'apiSecret')
              .map(([k, v]) => ` · ${k}: ${v}`)
              .join('')}
            {p.checkedAt ? ` · 检测于 ${timeAgo(p.checkedAt)}` : ''}
          </div>
          {p.lastError && <div className="mt-1 text-xs text-danger">{p.lastError}</div>}
        </div>
        <div className="flex w-full flex-col gap-1.5 sm:w-56">
          <Usage label="今日" used={p.usedToday} limit={p.dailyLimit} />
          {p.monthlyLimit !== null && (
            <div className="mt-1 flex flex-col gap-1.5">
              <Usage label="本月" used={p.usedMonth} limit={p.monthlyLimit} />
            </div>
          )}
        </div>
        <Menu className="w-[260px]" trigger={({ onClick }) => <IconButton label="发信服务操作" onClick={onClick} icon={<Ellipsis />} />}>
          <MenuItem
            icon={<RefreshCw />}
            onClick={() =>
              run(
                'test',
                async () => {
                  const r = await post<{ ok: boolean; message: string }>(`/admin/providers/${p.id}/test`);
                  onChanged();
                  if (!r.ok) throw new Error(r.message);
                },
                '连接正常',
              )
            }
          >
            测试连接
          </MenuItem>
          {!p.isDefault && (
            <MenuItem icon={<Star />} onClick={() => run('default', () => patch(`/admin/providers/${p.id}`, { isDefault: true }).then(onChanged), '默认发信服务已更新')}>
              设为默认
            </MenuItem>
          )}
          <MenuItem icon={<Pencil />} onClick={() => setEditing(true)}>
            编辑限额与凭据
          </MenuItem>
          {PROVIDER_INFO[p.type].hasWebhookApi && (
            <MenuItem
              icon={<Webhook />}
              onClick={() =>
                run(
                  'webhook',
                  async () => {
                    const r = await post<{ ok: boolean }>(`/admin/providers/${p.id}/webhook`);
                    onChanged();
                    if (!r.ok) throw new Error('服务商未接受该 Webhook，请前往其控制台手动注册。');
                  },
                  '投递状态 Webhook 已注册',
                )
              }
            >
              {p.webhook ? '重新注册投递状态 Webhook' : '注册投递状态 Webhook'}
            </MenuItem>
          )}
          <MenuSeparator />
          <MenuItem icon={<Trash2 />} danger onClick={() => setRemoving(true)}>
            移除
          </MenuItem>
        </Menu>
      </div>
      {PROVIDER_INFO[p.type].hasDomainApi && (p.domains.length > 0 || unconfigured.length > 0) && (
        <div className="border-t border-border">
          {p.domains.map((d) => (
            <div key={d.domainId} className="border-b border-border last:border-0">
              <div className="flex flex-wrap items-center gap-2.5 px-5 py-2.5">
                <StatusDot tone={d.status === 'verified' ? 'success' : d.status === 'failed' ? 'danger' : 'warning'} />
                <span className="text-[13px] font-medium">{d.name}</span>
                <span className="text-xs text-muted">{d.status === 'verified' ? '发信验证已通过' : d.lastError || '等待验证中'}</span>
                <div className="flex-1" />
                <Button size="xs" variant="ghost" onClick={() => setExpanded(expanded === d.domainId ? null : d.domainId)}>
                  {expanded === d.domainId ? '收起' : 'DNS 记录'}
                </Button>
                {d.status !== 'verified' && (
                  <Button size="xs" loading={busy === `check-${d.domainId}`} onClick={() => run(`check-${d.domainId}`, () => post(`/admin/providers/${p.id}/domains/${d.domainId}/check`).then(onChanged))}>
                    立即检查
                  </Button>
                )}
                <Button size="xs" variant="ghost" loading={busy === `sync-${d.domainId}`} onClick={() => run(`sync-${d.domainId}`, () => post(`/admin/providers/${p.id}/domains/${d.domainId}`).then(onChanged), 'DNS 记录已写入')}>
                  重写 DNS
                </Button>
              </div>
              {expanded === d.domainId && (
                <div className="mx-5 mb-3 overflow-x-auto rounded-lg border border-border">
                  <table className="w-full text-xs">
                    <thead className="bg-surface-2 text-left text-faint">
                      <tr className="[&>th]:px-3 [&>th]:py-2 [&>th]:font-medium">
                        <th>类型</th>
                        <th>名称</th>
                        <th>记录值</th>
                        <th>状态</th>
                      </tr>
                    </thead>
                    <tbody>
                      {d.records.map((r, i) => (
                        <tr key={i} className="border-t border-border align-top [&>td]:px-3 [&>td]:py-1.5">
                          <td className="font-mono">{r.type}</td>
                          <td className="font-mono">{r.name}</td>
                          <td className="max-w-md font-mono break-all">
                            {r.priority !== undefined ? `${r.priority} ` : ''}
                            {r.content}
                          </td>
                          <td>{r.status ?? '–'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ))}
          {unconfigured.map((d) => (
            <div key={d.id} className="flex items-center gap-2.5 border-b border-border px-5 py-2.5 last:border-0">
              <StatusDot tone="neutral" />
              <span className="text-[13px] font-medium">{d.name}</span>
              <span className="text-xs text-muted">尚未在 {p.name} 中配置</span>
              <div className="flex-1" />
              <Button size="xs" variant="primary" loading={busy === `sync-${d.id}`} onClick={() => run(`sync-${d.id}`, () => post(`/admin/providers/${p.id}/domains/${d.id}`).then(onChanged), '域名发信已配置')}>
                配置发信
              </Button>
            </div>
          ))}
        </div>
      )}
      {!PROVIDER_INFO[p.type].hasDomainApi && (
        <div className="border-t border-border px-5 py-3 text-xs text-muted text-pretty">
          {p.type === 'cloudflare'
            ? 'Cloudflare 暂未提供发信域名 API：请在 Cloudflare 控制台（Email Service > Email Sending）中为每个域名启用 Email Sending。接入后 Cloudflare 会自动管理 SPF 与 DKIM。'
            : 'SMTP 不支持域名自动配置 API：请自行在域名 DNS 中发布 SMTP 服务商要求的 SPF 与 DKIM 记录。“健康检查”会显示 SPF 是否已包含相关配置。'}
        </div>
      )}
      {editing && (
        <EditProviderDialog
          provider={p}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            onChanged();
          }}
        />
      )}
      <ConfirmDialog
        open={removing}
        danger
        icon={<Trash2 />}
        onClose={() => setRemoving(false)}
        title={`移除 ${p.name}？`}
        confirmLabel="移除"
        loading={busy === 'remove'}
        onConfirm={() =>
          run(
            'remove',
            () =>
              del(`/admin/providers/${p.id}`).then(() => {
                setRemoving(false);
                onChanged();
              }),
            '发信服务已移除',
          )
        }
      >
        OpenInbox 将停止通过该服务发信，已写入的 DNS 记录会保留。若已有域名指定使用该服务发信，请先切换其发信通道。
      </ConfirmDialog>
    </Card>
  );
}

function credentialFields(type: ProviderType) {
  if (type === 'cloudflare') return [];
  if (type === 'smtp')
    return [
      { key: 'host', label: 'SMTP 服务器', placeholder: 'smtp.example.com' },
      { key: 'port', label: '端口', placeholder: '587' },
      { key: 'username', label: '用户名', placeholder: '' },
      { key: 'password', label: '密码', placeholder: '', secret: true },
    ];
  if (type === 'mailjet')
    return [
      { key: 'apiKey', label: 'API 密钥', placeholder: '' },
      { key: 'apiSecret', label: 'Secret 密钥', placeholder: '', secret: true },
    ];
  return [{ key: 'apiKey', label: 'API 密钥', placeholder: type === 'resend' ? 're_...' : 'xkeysib-...', secret: true }];
}

const KEY_HELP: Record<ProviderType, { href: string; text: string }> = {
  cloudflare: { href: 'https://developers.cloudflare.com/email-service/', text: '复用 OpenInbox 已连接的 Cloudflare API 令牌发信，无需额外填写密钥。注意：Cloudflare 发信服务需要 Workers 付费版套餐，且每个发信域名需先在 Cloudflare 控制台完成接入。' },
  resend: { href: 'https://resend.com/api-keys', text: '请在 Resend → API Keys 中创建一个拥有完全访问权限（Full access）的密钥，以便 OpenInbox 自动为您完成域名验证。' },
  brevo: { href: 'https://app.brevo.com/settings/keys/api', text: '请在 Brevo → SMTP & API → API Keys 中创建 API 密钥。' },
  mailjet: { href: 'https://app.mailjet.com/account/apikeys', text: '请在 Mailjet → Account settings → API Key Management 中获取 API Key 和 Secret Key。' },
  smtp: { href: '', text: '请使用 587 端口（STARTTLS）或 465 端口（TLS）。Cloudflare Workers 已封禁 25 端口。' },
};

const encrypted: ReactNode = (
  <>
    <Lock className="h-[13px] w-[13px]" />
    静态加密存储
  </>
);

function ConnectDialog({ type, onClose, onConnected }: { type: ProviderType; onClose: () => void; onConnected: () => void }) {
  const info = PROVIDER_INFO[type];
  const [values, setValues] = useState<Record<string, string>>({ port: '587' });
  const [security, setSecurity] = useState<'starttls' | 'tls'>('starttls');
  const [daily, setDaily] = useState(info.dailyLimit?.toString() ?? '');
  const [monthly, setMonthly] = useState(info.monthlyLimit?.toString() ?? '');
  const [error, setError] = useState('');
  const [result, setResult] = useState<{ note?: string; domains: { domainId: number; status: string; error?: string; message?: string }[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const fields = credentialFields(type);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const config: Record<string, unknown> = { ...values };
      if (type === 'smtp') {
        config.port = Number(values.port);
        config.security = security;
      }
      const r = await post<{ note?: string; domains: { domainId: number; status: string; error?: string }[] }>('/admin/providers', {
        type,
        config,
        dailyLimit: daily ? Number(daily) : null,
        monthlyLimit: monthly ? Number(monthly) : null,
      });
      setResult(r);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={result ? onConnected : onClose}
      title={`连接 ${info.label}`}
      description={type === 'smtp' ? '支持任何提供 SMTP 凭据的邮件服务商。' : type === 'cloudflare' ? '使用您已连接的 Cloudflare API 令牌发信，无需单独配置凭据。' : `免费额度：${info.freeTier}。`}
      footerStart={!result && encrypted}
      footer={
        result ? (
          <Button variant="primary" onClick={onConnected}>
            完成
          </Button>
        ) : (
          <>
            <Button onClick={onClose}>取消</Button>
            <Button variant="primary" type="submit" form="connect-provider" loading={busy}>
              连接
            </Button>
          </>
        )
      }
    >
      {result ? (
        <div className="space-y-3">
          <Alert tone="success" title={`已连接 ${info.label}`}>
            {result.note ?? '凭据验证通过。域名配置结果如下：'}
          </Alert>
          {result.domains.map((d) => (
            <div key={d.domainId} className="flex items-center gap-2 text-[13px]">
              {d.status === 'verified' ? <CircleCheck className="h-4 w-4 text-success" /> : d.status === 'failed' ? <CircleX className="h-4 w-4 text-danger" /> : <TriangleAlert className="h-4 w-4 text-warning" />}
              <span>{d.status === 'verified' ? '已验证' : d.status === 'failed' ? (d.error ?? '验证失败') : 'DNS 记录已写入，正在等待服务商验证（通常需要几分钟）'}</span>
            </div>
          ))}
        </div>
      ) : (
        <form id="connect-provider" onSubmit={submit} className="space-y-4">
          {error && <Alert tone="danger">{error}</Alert>}
          <p className="text-[13px] text-muted text-pretty">
            {KEY_HELP[type].text}{' '}
            {KEY_HELP[type].href && (
              <a href={KEY_HELP[type].href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 font-medium text-primary-text hover:underline">
                前往获取 <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </p>
          <div className="grid gap-3.5 sm:grid-cols-2">
            {fields.map((f) => (
              <Field key={f.key} label={f.label} id={f.key} className={cn(fields.length === 1 && 'sm:col-span-2')}>
                {f.secret ? (
                  <PasswordInput id={f.key} value={values[f.key] ?? ''} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} placeholder={f.placeholder} required={f.key !== 'password'} />
                ) : (
                  <Input id={f.key} value={values[f.key] ?? ''} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} placeholder={f.placeholder} required={f.key !== 'username'} />
                )}
              </Field>
            ))}
            {type === 'smtp' && (
              <Field label="加密方式" className="sm:col-span-2">
                <div className="grid">
                  <SegmentedControl
                    value={security}
                    onChange={setSecurity}
                    options={[
                      { value: 'starttls', label: 'STARTTLS (587)' },
                      { value: 'tls', label: 'TLS (465)' },
                    ]}
                  />
                </div>
              </Field>
            )}
            <Field label="每日上限">
              <Input type="number" min={0} value={daily} onChange={(e) => setDaily(e.target.value)} placeholder="不限" />
            </Field>
            <Field label="每月上限">
              <Input type="number" min={0} value={monthly} onChange={(e) => setMonthly(e.target.value)} placeholder="不限" />
            </Field>
            <p className="-mt-1.5 text-xs text-muted sm:col-span-2">留空表示不限额度。</p>
          </div>
          {info.hasDomainApi && <p className="text-xs text-muted text-pretty">连接成功后，OpenInbox 会自动将您的所有域名注册到 {info.label} 并写入所需的 DNS 记录。</p>}
        </form>
      )}
    </Dialog>
  );
}

function EditProviderDialog({ provider: p, onClose, onSaved }: { provider: ProviderInfo; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(p.name);
  const [daily, setDaily] = useState(p.dailyLimit?.toString() ?? '');
  const [monthly, setMonthly] = useState(p.monthlyLimit?.toString() ?? '');
  const [priority, setPriority] = useState(String(p.priority));
  const [config, setConfig] = useState<Record<string, string>>(Object.fromEntries(Object.entries(p.config).map(([k, v]) => [k, String(v)])));
  const [secret, setSecret] = useState('');
  const { run, busy } = useAction();
  return (
    <Dialog
      open
      onClose={onClose}
      title={`编辑 ${p.name}`}
      footerStart={encrypted}
      footer={
        <>
          <Button onClick={onClose}>取消</Button>
          <Button
            variant="primary"
            loading={!!busy}
            onClick={() =>
              run(
                'save',
                async () => {
                  await patch(`/admin/providers/${p.id}`, {
                    name,
                    dailyLimit: daily ? Number(daily) : null,
                    monthlyLimit: monthly ? Number(monthly) : null,
                    priority: Number(priority) || 0,
                    config: p.type === 'smtp' ? { ...config, port: Number(config.port) } : config,
                  });
                  if (secret) await post(`/admin/providers/${p.id}/webhook-secret`, { secret });
                  onSaved();
                },
                '已保存',
              )
            }
          >
            保存
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="名称">
          <Input value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="每日上限">
            <Input type="number" value={daily} onChange={(e) => setDaily(e.target.value)} placeholder="不限" />
          </Field>
          <Field label="每月上限">
            <Input type="number" value={monthly} onChange={(e) => setMonthly(e.target.value)} placeholder="不限" />
          </Field>
          <Field label="优先级顺序" hint="数值越小越优先使用。">
            <Input type="number" value={priority} onChange={(e) => setPriority(e.target.value)} />
          </Field>
        </div>
        {credentialFields(p.type).length > 0 && <div className="space-y-3 rounded-[10px] border border-border p-3.5">
          <div className="text-xs font-medium text-muted">凭据（保持掩码不变即可保留原密钥）</div>
          {credentialFields(p.type).map((f) => (
            <Field key={f.key} label={f.label}>
              <Input value={config[f.key] ?? ''} onChange={(e) => setConfig({ ...config, [f.key]: e.target.value })} />
            </Field>
          ))}
          {p.type === 'smtp' && (
            <Field label="加密方式">
              <Select value={config.security ?? 'starttls'} onChange={(e) => setConfig({ ...config, security: e.target.value })}>
                <option value="starttls">STARTTLS (587)</option>
                <option value="tls">TLS (465)</option>
              </Select>
            </Field>
          )}
        </div>}
        {p.type === 'resend' && (
          <Field label="Webhook 签名密钥" hint="仅当您在 Resend 控制台手动注册了 Webhook 时需要填写（whsec_…）。">
            <Input value={secret} onChange={(e) => setSecret(e.target.value)} placeholder="whsec_..." className="font-mono" />
          </Field>
        )}
      </div>
    </Dialog>
  );
}

interface CloudflareInfo {
  connected: boolean;
  message?: string;
  source: 'secret' | 'stored' | null;
  account?: { id: string | null; name: string | null };
  worker?: { name: string | null; subdomain: string | null; d1Id: string | null };
  permissions: PermissionCheck[];
}

function CloudflareSection() {
  const cf = useQuery({ queryKey: ['admin', 'cloudflare'], queryFn: () => get<CloudflareInfo>('/admin/cloudflare') });
  const [token, setToken] = useState('');
  const [replacing, setReplacing] = useState(false);
  const { run, busy } = useAction();
  const data = cf.data;
  const source = data?.source === 'secret' ? '来自 CF_API_TOKEN 环境变量密钥' : data?.source === 'stored' ? '在 OpenInbox 中粘贴的令牌' : '未配置令牌';
  return (
    <Card>
      <CardHeader
        icon={<Cloud />}
        title="Cloudflare 连接"
        description={data ? `${data.connected ? (data.account?.name ?? '已连接') : (data.message ?? '未配置 API 令牌')} · ${source}` : undefined}
        action={
          data?.source !== 'secret' ? (
            <Button size="xs" icon={<KeyRound />} onClick={() => setReplacing((r) => !r)}>
              更换 API 令牌
            </Button>
          ) : undefined
        }
      />
      {cf.isLoading ? (
        <PageSpinner />
      ) : (
        <div className="flex flex-col gap-4 px-5 pt-3.5 pb-4">
          {replacing && (
            <form
              className="space-y-2 rounded-[10px] bg-surface-2 p-3"
              onSubmit={(e) => {
                e.preventDefault();
                run(
                  'token',
                  () =>
                    post('/admin/cloudflare/token', { token }).then(() => {
                      setToken('');
                      setReplacing(false);
                      cf.refetch();
                    }),
                  '令牌已保存',
                );
              }}
            >
              <Field label="更换 API 令牌">
                <div className="flex gap-2">
                  <Input type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder="输入新的 Cloudflare API 令牌" required autoFocus />
                  <Button type="submit" variant="primary" loading={busy === 'token'} className="h-9">
                    保存
                  </Button>
                </div>
              </Field>
              <a href={tokenTemplateUrl()} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-xs font-medium text-primary-text hover:underline">
                使用预填全部权限的模板创建令牌 <ExternalLink className="h-3 w-3" />
              </a>
            </form>
          )}
          <dl className="grid grid-cols-[110px_1fr] gap-y-1.5 text-[12.5px]">
            <dt className="text-faint">状态</dt>
            <dd className="flex items-center gap-1.5">
              {data?.connected ? <CircleCheck className="h-3.5 w-3.5 text-success" /> : <CircleX className="h-3.5 w-3.5 text-danger" />}
              {data?.connected ? 'API 令牌已连接' : (data?.message ?? '未配置 API 令牌')}
            </dd>
            <dt className="text-faint">账户</dt>
            <dd>{data?.account?.name ?? '–'}</dd>
            <dt className="text-faint">Worker</dt>
            <dd className="flex min-w-0 items-center gap-2">
              <span className="truncate">{data?.worker?.name ? `${data.worker.name}${data.worker.subdomain ? ` (${data.worker.name}.${data.worker.subdomain}.workers.dev)` : ''}` : '–'}</span>
              <button type="button" className="shrink-0 text-xs font-medium text-primary-text hover:underline" onClick={() => run('detect', () => post('/admin/cloudflare/detect').then(() => cf.refetch()), '已检测到 Worker')}>
                {busy === 'detect' ? '正在检测…' : '重新检测'}
              </button>
            </dd>
            <dt className="text-faint">D1 数据库</dt>
            <dd className="truncate font-mono text-xs">{data?.worker?.d1Id ?? '–'}</dd>
          </dl>
          <div className="border-t border-border pt-3">
            <div className="mb-1 text-xs font-medium text-faint">权限检查</div>
            {data?.permissions.length ? <PermissionList permissions={data.permissions} compact /> : <div className="text-[13px] text-muted">暂不可用。</div>}
          </div>
        </div>
      )}
    </Card>
  );
}

interface StorageInfo {
  mode: 'text' | 'r2';
  configured: boolean;
  source?: 'stored' | 'env' | null;
  bucket: string | null;
  accessKeyId: string | null;
  endpoint?: string | null;
  region?: string | null;
  useVpc?: boolean;
  vpcAvailable?: boolean;
  r2Enabled: boolean | null;
  bucketPermission: boolean;
  buckets?: string[];
  accountId: string | null;
  summary: { d1Bytes: number | null; messages: number };
}

function StorageSection() {
  const storage = useQuery({ queryKey: ['admin', 'storage'], queryFn: () => get<StorageInfo>('/admin/storage') });
  const [providerKind, setProviderKind] = useState<'vpc' | 's3' | 'r2'>('s3');
  const [bucket, setBucket] = useState('openinbox-mail');
  const [endpoint, setEndpoint] = useState('');
  const [region, setRegion] = useState('auto');
  const [keyId, setKeyId] = useState('');
  const [secret, setSecret] = useState('');
  const [initializedKind, setInitializedKind] = useState(false);
  const { run, busy } = useAction();
  const invalidate = useInvalidate();
  const s = storage.data;
  if (s && !initializedKind) {
    setInitializedKind(true);
    if (s.useVpc || s.vpcAvailable) setProviderKind('vpc');
    else if (s.endpoint) {
      setProviderKind('s3');
      setEndpoint(s.endpoint);
    } else if (s.r2Enabled) setProviderKind('r2');
    if (s.bucket) setBucket(s.bucket);
    if (s.region) setRegion(s.region);
  }
  const refresh = () => invalidate(['admin', 'storage'], ['admin', 'overview'], ['session']);
  const dash = s?.accountId ? `https://dash.cloudflare.com/${s.accountId}/r2` : 'https://dash.cloudflare.com/?to=/:account/r2';
  const link = 'inline-flex items-center gap-0.5 font-medium text-primary-text hover:underline';
  const backendLabel = s?.useVpc ? 'FLYS-2 内网专线 (VPC)' : s?.endpoint ? `自定义 S3 (${s.endpoint})` : 'Cloudflare R2';

  return (
    <section id="storage" className="scroll-mt-6">
      <Card>
        <CardHeader icon={<HardDrive />} title="附件存储" description={s?.mode === 'r2' ? `附件存储已开启 · ${backendLabel}` : '纯文本 (D1)'} />
        {storage.isLoading ? (
          <PageSpinner />
        ) : (
          <div className="flex flex-col gap-4 px-5 py-[18px]">
            {s?.configured && (
              <div className="grid">
                <SegmentedControl
                  value={s.mode}
                  onChange={(mode) => run('mode', () => post('/admin/storage/mode', { mode }).then(refresh), mode === 'r2' ? '附件存储已开启' : '已切换为纯文本 (D1) 模式')}
                  options={[
                    { value: 'text', label: '纯文本 (D1)' },
                    { value: 'r2', label: s.useVpc ? 'FLYS-2 内网专线 (VPC)' : s.endpoint ? '自定义 S3' : 'Cloudflare R2' },
                  ]}
                />
              </div>
            )}
            <p className="text-[13px] leading-relaxed text-muted text-pretty">
              {s?.mode === 'r2'
                ? `新收到的邮件原文及所有附件均会通过 ${backendLabel} 完整保存在存储桶“${s.bucket}”中，写信时也可以添加附件。`
                : '邮件正文保存在 D1 数据库中。除体积很小的邮件外，附件仅记录文件名而不保存内容，且写信时无法添加附件。'}
            </p>
            {s?.configured && (
              <div className="flex flex-wrap items-center gap-2.5 text-[12.5px]">
                <StatusPill tone="success">已连接</StatusPill>
                <span className="min-w-0 flex-1 truncate text-muted">
                  存储桶 {s.bucket} · 密钥 {s.accessKeyId}
                  {s.source === 'env' ? ' · Worker VPC 预设' : ''}
                </span>
                <Button
                  size="xs"
                  loading={busy === 'test'}
                  onClick={() =>
                    run(
                      'test',
                      async () => {
                        const r = await post<{ ok: boolean; message?: string }>('/admin/storage/test');
                        if (!r.ok) throw new Error(r.message);
                      },
                      '对象存储自检通过',
                    )
                  }
                >
                  立即自检
                </Button>
              </div>
            )}
            <div className="grid gap-3 border-t border-border pt-3">
              <div className="text-xs font-medium text-muted">存储服务类型</div>
              <SegmentedControl
                value={providerKind}
                onChange={(v) => setProviderKind(v as 'vpc' | 's3' | 'r2')}
                options={[
                  ...(s?.vpcAvailable ? [{ value: 'vpc', label: 'FLYS-2 内网专线 (VPC)' }] : []),
                  { value: 's3', label: '自定义 S3' },
                  { value: 'r2', label: 'Cloudflare R2' },
                ]}
              />
              {providerKind === 'r2' && (
                <div className="text-[12.5px] text-muted">
                  R2 提供 10 GB 免费存储额度，但需要在 Cloudflare 账户中绑定付款方式。{' '}
                  <a href={dash} target="_blank" rel="noreferrer" className={link}>
                    打开 R2 <ExternalLink className="h-3 w-3" />
                  </a>
                  {' · '}
                  <a href={`${dash}/api-tokens`} target="_blank" rel="noreferrer" className={link}>
                    R2 API 令牌 <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
              )}
              {providerKind === 'vpc' && (
                <div className="text-[12.5px] text-muted">
                  通过 Cloudflare Tunnel + Workers VPC 直连部署在 FLYS-2 上的私有自建 S3 服务（无需开放公网端口，也无需绑定信用卡）。
                </div>
              )}
              <form
                className="grid gap-2.5"
                onSubmit={(e) => {
                  e.preventDefault();
                  run(
                    'connect',
                    () =>
                      post('/admin/storage/r2', {
                        bucket,
                        accessKeyId: keyId,
                        secretAccessKey: secret,
                        useVpc: providerKind === 'vpc',
                        endpoint: providerKind === 's3' ? endpoint : providerKind === 'vpc' ? endpoint || undefined : undefined,
                        region: providerKind === 'r2' ? 'auto' : region || 'auto',
                      }).then(() => {
                        setSecret('');
                        refresh();
                      }),
                    '附件存储已开启',
                  );
                }}
              >
                <Input value={bucket} onChange={(e) => setBucket(e.target.value.toLowerCase())} placeholder="存储桶名称（例如 openinbox-cx）" className="font-mono text-xs" required />
                {providerKind === 's3' && (
                  <Input value={endpoint} onChange={(e) => setEndpoint(e.target.value)} placeholder="S3 Endpoint 地址（例如 https://s3.us-east-005.backblazeb2.com）" className="font-mono text-xs" required />
                )}
                {providerKind !== 'r2' && (
                  <Input value={region} onChange={(e) => setRegion(e.target.value)} placeholder="区域 Region（默认：auto）" className="font-mono text-xs" />
                )}
                <Input value={keyId} onChange={(e) => setKeyId(e.target.value)} placeholder="Access Key ID" className="font-mono text-xs" required />
                <Input type="password" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder="Secret Access Key" required />
                <div>
                  <Button type="submit" variant="primary" loading={busy === 'connect'}>
                    检测并开启
                  </Button>
                </div>
              </form>
            </div>
            <p className="text-xs text-faint text-pretty">凭据将加密存储，并在启用前执行实时写入、读取与删除自检。纯文本模式下已接收的历史邮件仍保持纯文本。</p>
          </div>
        )}
      </Card>
    </section>
  );
}
