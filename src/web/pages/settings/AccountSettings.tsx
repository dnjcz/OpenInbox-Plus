import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { renderSVG } from 'uqr';
import { Bell, CircleAlert, KeyRound, Laptop, Monitor, Moon, Pencil, Plus, RefreshCw, Shield, Sun, Trash } from 'lucide-react';
import { del, get, patch, post, errorText } from '../../lib/api';
import { timeAgo } from '../../lib/format';
import { useAction } from '../../lib/hooks';
import { useRefreshSession, useUser } from '../../lib/session';
import { useTheme } from '../../lib/theme';
import { storageGet, storageSet } from '../../lib/utils';
import type { ProtocolPasswordItem } from '../../lib/types';
import { Button, IconButton } from '../../components/ui/button';
import { Field, Input, PasswordInput, SegmentedControl, Switch } from '../../components/ui/form';
import { Alert, Badge, Card, CardHeader, CopyButton, PageHeader } from '../../components/ui/misc';
import { Dialog } from '../../components/ui/overlay';
import { Tooltip } from '../../components/ui/tooltip';
import { PasswordStrength } from '../../components/PasswordStrength';

// Each section is its own page in the settings sidebar.
export function ProfileSettings() {
  return (
    <div className="space-y-6">
      <PageHeader title="个人资料" description="管理您的姓名和登录邮箱。" />
      <Profile />
    </div>
  );
}

export function AppearanceSettings() {
  return (
    <div className="space-y-6">
      <PageHeader title="外观" description="设置当前浏览器的主题外观与桌面通知。" />
      <Appearance />
    </div>
  );
}

export function SecuritySettings() {
  return (
    <div className="space-y-6">
      <PageHeader title="安全设置" description="管理您的登录密码与两步验证 (2FA)。" />
      <Password />
      <TwoFactor />
    </div>
  );
}

export function DevicesSettings() {
  return (
    <div className="space-y-6">
      <PageHeader title="登录设备" description="当前已登录您账号的浏览器会话。如发现不熟悉的设备，请及时退出。" />
      <Sessions />
    </div>
  );
}

function Profile() {
  const user = useUser();
  const refresh = useRefreshSession();
  const [name, setName] = useState(user?.name ?? '');
  const { run, busy } = useAction();
  return (
    <Card>
      <CardHeader title="个人资料" />
      <div className="space-y-4 p-5">
        <Field label="姓名">
          <Input value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="登录邮箱" hint="如需修改请联系管理员。">
          <Input value={user?.email ?? ''} disabled />
        </Field>
        <div className="flex justify-end">
          <Button variant="primary" loading={!!busy} onClick={() => run('save', () => patch('/account', { name }).then(refresh), '已保存')}>
            保存
          </Button>
        </div>
      </div>
    </Card>
  );
}

function Appearance() {
  const [theme, setTheme] = useTheme();
  const [notify, setNotify] = useState(storageGet('oi.notify', false));
  const toggleNotify = async (on: boolean) => {
    if (on && 'Notification' in window && Notification.permission !== 'granted') {
      const p = await Notification.requestPermission();
      if (p !== 'granted') return;
    }
    setNotify(on);
    storageSet('oi.notify', on);
  };
  return (
    <Card>
      <CardHeader title="主题与通知" />
      <div className="space-y-5 p-5">
        <Field label="主题">
          <SegmentedControl
            value={theme}
            onChange={setTheme}
            options={[
              { value: 'light', label: <span className="flex items-center gap-1.5"><Sun className="h-3.5 w-3.5" />浅色</span> },
              { value: 'dark', label: <span className="flex items-center gap-1.5"><Moon className="h-3.5 w-3.5" />深色</span> },
              { value: 'system', label: <span className="flex items-center gap-1.5"><Monitor className="h-3.5 w-3.5" />跟随系统</span> },
            ]}
          />
        </Field>
        <div className="flex items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-sm font-medium">
              <Bell className="h-4 w-4" /> 桌面通知
            </div>
            <div className="text-xs text-muted">当 OpenInbox 在后台标签页打开时，收到新邮件发送桌面通知（仅限当前浏览器）。</div>
          </div>
          <Switch checked={notify} onChange={toggleNotify} label="桌面通知" />
        </div>
      </div>
    </Card>
  );
}

function Password() {
  const user = useUser();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const { run, busy } = useAction();
  return (
    <Card>
      <CardHeader icon={<KeyRound className="h-5 w-5" />} title="修改密码" description="修改密码后，其他已登录设备将自动退出。" />
      <form
        className="space-y-4 p-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (next !== confirm) return;
          run('pw', () => post('/account/password', { current, next }).then(() => { setCurrent(''); setNext(''); setConfirm(''); }), '密码已修改');
        }}
      >
        <Field label="当前密码">
          <PasswordInput value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" required={!user?.mustChangePassword} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="新密码">
            <PasswordInput value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" required minLength={10} />
          </Field>
          <Field label="确认新密码" error={confirm && next !== confirm ? '两次输入的密码不一致' : undefined}>
            <PasswordInput value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" required />
          </Field>
        </div>
        <PasswordStrength password={next} />
        <div className="flex justify-end">
          <Button type="submit" variant="primary" loading={!!busy}>
            修改密码
          </Button>
        </div>
      </form>
    </Card>
  );
}

function TwoFactor() {
  const user = useUser();
  const refresh = useRefreshSession();
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null);
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const [disable, setDisable] = useState(false);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const { run, busy } = useAction();
  return (
    <Card>
      <CardHeader
        icon={<Shield className="h-5 w-5" />}
        title="两步验证 (2FA)"
        description="登录时需输入身份验证器应用生成的动态验证码。"
        action={user?.totpEnabled ? <Badge tone="success">已开启</Badge> : <Badge>未开启</Badge>}
      />
      <div className="p-5">
        {user?.totpEnabled ? (
          <Button variant="outline" onClick={() => setDisable(true)}>
            关闭两步验证
          </Button>
        ) : (
          <Button variant="primary" loading={busy === 'start'} onClick={() => run('start', async () => setSetup(await post<{ secret: string; uri: string }>('/account/2fa/setup')))}>
            设置两步验证
          </Button>
        )}
      </div>
      <Dialog
        open={!!setup && !codes}
        onClose={() => setSetup(null)}
        title="使用身份验证器应用扫码"
        footer={
          <Button
            variant="primary"
            loading={busy === 'enable'}
            onClick={() =>
              run('enable', async () => {
                setError('');
                try {
                  const r = await post<{ recoveryCodes: string[] }>('/account/2fa/enable', { code });
                  setCodes(r.recoveryCodes);
                } catch (e) {
                  setError(errorText(e));
                }
              })
            }
          >
            验证并开启
          </Button>
        }
      >
        {setup && (
          <div className="space-y-4">
            <div className="mx-auto w-48 rounded-lg bg-white p-2" dangerouslySetInnerHTML={{ __html: renderSVG(setup.uri, { border: 1 }) }} />
            <div className="text-center text-xs text-muted">
              或手动输入密钥：<span className="font-mono text-fg">{setup.secret.match(/.{1,4}/g)?.join(' ')}</span> <CopyButton text={setup.secret} />
            </div>
            {error && <Alert tone="danger">{error}</Alert>}
            <Field label="应用生成的 6 位验证码">
              <Input value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" className="text-center font-mono text-lg tracking-widest" autoFocus />
            </Field>
          </div>
        )}
      </Dialog>
      <Dialog
        open={!!codes}
        onClose={() => {
          setCodes(null);
          setSetup(null);
          refresh();
        }}
        title="保存备用恢复码"
        description="如果您无法使用手机，每个恢复码可作为一次性登录凭证使用。关闭此窗口后将不再显示，请妥善保存。"
        footer={
          <Button
            variant="primary"
            onClick={() => {
              setCodes(null);
              setSetup(null);
              refresh();
            }}
          >
            我已妥善保存
          </Button>
        }
      >
        <div className="grid grid-cols-2 gap-2 rounded-lg border border-border bg-surface-2 p-4 font-mono text-sm">
          {codes?.map((c) => <span key={c}>{c}</span>)}
        </div>
        <div className="mt-2 flex justify-end">
          <CopyButton text={(codes ?? []).join('\n')} label="复制全部" />
        </div>
      </Dialog>
      <Dialog
        open={disable}
        onClose={() => setDisable(false)}
        title="确定关闭两步验证？"
        size="sm"
        footer={
          <Button variant="danger" loading={busy === 'disable'} onClick={() => run('disable', () => post('/account/2fa/disable', { current: password }).then(() => { setDisable(false); setPassword(''); refresh(); }), '两步验证已关闭')}>
            确认关闭
          </Button>
        }
      >
        <Field label="当前密码">
          <PasswordInput value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />
        </Field>
      </Dialog>
    </Card>
  );
}

function Sessions() {
  const q = useQuery({ queryKey: ['sessions'], queryFn: () => get<{ id: string; ip: string | null; userAgent: string | null; createdAt: number; lastSeenAt: number; current: boolean }[]>('/account/sessions') });
  const { run } = useAction();
  const describe = (ua: string | null) => {
    if (!ua) return '未知设备';
    const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : '浏览器';
    const os = /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Linux/.test(ua) ? 'Linux' : '';
    return `${browser}${os ? ` (${os})` : ''}`;
  };
  useEffect(() => undefined, []);
  return (
    <Card>
      <CardHeader
        icon={<Laptop className="h-5 w-5" />}
        title="登录设备 / 会话"
        action={
          (q.data?.length ?? 0) > 1 && (
            <Button size="sm" onClick={() => run('all', () => post('/account/sessions/revoke-others').then(() => q.refetch()), '已退出其他所有设备')}>
              退出其他设备
            </Button>
          )
        }
      />
      <div className="divide-y divide-border">
        {q.data?.map((s) => (
          <div key={s.id} className="flex items-center gap-3 px-5 py-3">
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium">
                {describe(s.userAgent)} {s.current && <Badge tone="success">当前设备</Badge>}
              </div>
              <div className="text-xs text-muted">
                {s.ip ?? '未知 IP'} · 最后活跃于 {timeAgo(s.lastSeenAt)} · 登录于 {timeAgo(s.createdAt)}
              </div>
            </div>
            {!s.current && (
              <Button size="xs" variant="ghost" icon={<Trash className="h-3.5 w-3.5" />} onClick={() => run('rm', () => del(`/account/sessions/${s.id}`).then(() => q.refetch()))}>
                退出登录
              </Button>
            )}
          </div>
        ))}
      </div>
    </Card>
  );
}

export function ProtocolSettings() {
  const user = useUser();
  const q = useQuery({
    queryKey: ['protocol-passwords'],
    queryFn: () => get<ProtocolPasswordItem[]>('/account/protocol-passwords'),
    enabled: !!user?.allowProtocols,
  });
  const { run, busy } = useAction();
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [renaming, setRenaming] = useState<ProtocolPasswordItem | null>(null);
  const [renameVal, setRenameVal] = useState('');
  const [shownSecret, setShownSecret] = useState<{ title: string; name: string; password: string } | null>(null);

  const domain = user?.email.split('@')[1] || 'cx-studio.cn';
  const tipContent = (
    <div className="max-w-xs space-y-1.5 text-left leading-relaxed">
      <div className="font-semibold">客户端服务器配置说明</div>
      <div>• IMAP（收信）：<code className="font-mono">imap.{domain}</code> 端口 <code className="font-mono">49376</code>（SSL/TLS）</div>
      <div>• POP3（收信）：<code className="font-mono">pop.{domain}</code> 端口 <code className="font-mono">44686</code>（SSL/TLS）</div>
      <div>• SMTP（发信）：<code className="font-mono">smtp.{domain}</code> 端口 <code className="font-mono">53175</code>（SSL/TLS）或 <code className="font-mono">61374</code>（STARTTLS）</div>
      <div className="opacity-85">用户名填您的完整邮箱地址，密码请填写下方生成的专用授权密码（非网页登录密码）。</div>
    </div>
  );

  return (
    <div className="space-y-6">
      <PageHeader title="客户端协议 (IMAP / SMTP / POP3)" description="生成专用授权密码，以便在 Outlook、Foxmail、Apple Mail 等第三方邮件客户端中收发邮件。" />
      {!user?.allowProtocols ? (
        <Alert tone="warning">当前账号尚未开通 IMAP / SMTP / POP3 协议权限，请联系超级管理员在成员管理中为您开启。</Alert>
      ) : (
        <Card>
          <CardHeader
            icon={<KeyRound className="h-5 w-5" />}
            title={
              <span className="inline-flex items-center gap-1.5">
                协议授权密码列表
                <Tooltip rich content={tipContent}>
                  <button type="button" aria-label="客户端配置说明" className="inline-flex items-center text-muted hover:text-fg">
                    <CircleAlert className="h-4 w-4" />
                  </button>
                </Tooltip>
              </span>
            }
            description="授权密码由系统高强度随机生成，仅在生成或重置时显示一次。"
            action={
              <Button variant="primary" size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => { setNewName(''); setCreating(true); }}>
                生成授权密码
              </Button>
            }
          />
          <div className="divide-y divide-border">
            {!q.data?.length ? (
              <div className="px-5 py-6 text-center text-[13px] text-muted">暂无授权密码。点击右上角“生成授权密码”即可创建一个。</div>
            ) : (
              q.data.map((item) => (
                <div key={item.id} className="flex flex-wrap items-center gap-3 px-5 py-3.5 text-[13px]">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 font-medium">
                      <span className="truncate">{item.name}</span>
                      <code className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-xs text-muted">{item.passwordPrefix}</code>
                    </div>
                    <div className="mt-0.5 text-xs text-muted">
                      创建于 {timeAgo(item.createdAt)}
                      {item.lastUsedAt ? ` · 最近使用于 ${timeAgo(item.lastUsedAt)} (${item.lastProtocol || 'PROTOCOL'})` : ' · 尚未使用'}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="xs"
                      icon={<RefreshCw className="h-3 w-3" />}
                      loading={busy === `reset-${item.id}`}
                      onClick={() =>
                        run(`reset-${item.id}`, async () => {
                          const r = await post<{ item: ProtocolPasswordItem; password: string }>(`/account/protocol-passwords/${item.id}/reset`);
                          setShownSecret({ title: '授权密码已重置', name: r.item.name, password: r.password });
                          await q.refetch();
                        })
                      }
                    >
                      重置密码
                    </Button>
                    <IconButton
                      label="重命名"
                      icon={<Pencil />}
                      className="h-7 w-7 [&>svg]:h-3.5 [&>svg]:w-3.5"
                      onClick={() => {
                        setRenaming(item);
                        setRenameVal(item.name);
                      }}
                    />
                    <IconButton
                      label="删除"
                      icon={<Trash />}
                      className="h-7 w-7 text-danger [&>svg]:h-3.5 [&>svg]:w-3.5"
                      onClick={() => run(`del-${item.id}`, () => del(`/account/protocol-passwords/${item.id}`).then(() => q.refetch()), '授权密码已删除')}
                    />
                  </div>
                </div>
              ))
            )}
          </div>
        </Card>
      )}

      <Dialog
        open={creating}
        onClose={() => setCreating(false)}
        size="sm"
        title="生成协议授权密码"
        description="请为该授权密码命名（例如：手机邮箱、Outlook），方便日后区分与管理。"
        footer={
          <>
            <Button onClick={() => setCreating(false)}>取消</Button>
            <Button
              variant="primary"
              disabled={!newName.trim()}
              loading={busy === 'create-pw'}
              onClick={() =>
                run('create-pw', async () => {
                  const r = await post<{ item: ProtocolPasswordItem; password: string }>('/account/protocol-passwords', { name: newName.trim() });
                  setCreating(false);
                  setShownSecret({ title: '授权密码已生成', name: r.item.name, password: r.password });
                  await q.refetch();
                })
              }
            >
              生成
            </Button>
          </>
        }
      >
        <Field label="密码名称">
          <Input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="例如：iPhone 邮件" autoFocus />
        </Field>
      </Dialog>

      <Dialog
        open={!!renaming}
        onClose={() => setRenaming(null)}
        size="sm"
        title="重命名授权密码"
        footer={
          <>
            <Button onClick={() => setRenaming(null)}>取消</Button>
            <Button
              variant="primary"
              disabled={!renameVal.trim()}
              loading={busy === 'rename-pw'}
              onClick={() =>
                renaming &&
                run('rename-pw', async () => {
                  await patch(`/account/protocol-passwords/${renaming.id}`, { name: renameVal.trim() });
                  setRenaming(null);
                  await q.refetch();
                }, '已重命名')
              }
            >
              保存
            </Button>
          </>
        }
      >
        <Field label="新名称">
          <Input value={renameVal} onChange={(e) => setRenameVal(e.target.value)} autoFocus />
        </Field>
      </Dialog>

      <Dialog
        open={!!shownSecret}
        onClose={() => setShownSecret(null)}
        size="sm"
        tone="success"
        title={shownSecret?.title ?? '授权密码'}
        description={`名称：${shownSecret?.name ?? ''}。此密码仅显示这一次，关闭窗口后将无法再次查看，请立即复制保存。`}
        footer={
          <Button variant="primary" onClick={() => setShownSecret(null)}>
            我已保存
          </Button>
        }
      >
        <div className="flex items-center gap-2 rounded-lg border border-border bg-surface-2 px-3.5 py-2.5">
          <code className="min-w-0 flex-1 font-mono text-sm tracking-wider select-all">{shownSecret?.password}</code>
          {shownSecret && <CopyButton text={shownSecret.password} />}
        </div>
      </Dialog>
    </div>
  );
}
