import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, ChevronDown, MailPlus, Pencil, Plus, RefreshCw, Server, Trash2 } from 'lucide-react';
import { del, get, patch, post, errorText } from '../../lib/api';
import { timeAgo } from '../../lib/format';
import { useAction, useInvalidate } from '../../lib/hooks';
import type { ExternalAccountItem } from '../../lib/types';
import { detectMailPreset } from '../../../shared/external-presets';
import { Button, IconButton } from '../../components/ui/button';
import { ChoiceCards, Field, Input, PasswordInput, Select } from '../../components/ui/form';
import { Alert, Badge, Card, CardHeader, EmptyState, PageHeader, PageSpinner } from '../../components/ui/misc';
import { Dialog, useToast } from '../../components/ui/overlay';

export function ExternalAccountsPage() {
  const q = useQuery({
    queryKey: ['external-accounts'],
    queryFn: () => get<{ accounts: ExternalAccountItem[] }>('/external-accounts'),
  });
  const invalidate = useInvalidate();
  const { run, busy } = useAction();
  const [editing, setEditing] = useState<ExternalAccountItem | 'new' | null>(null);
  const [removing, setRemoving] = useState<ExternalAccountItem | null>(null);
  const [deleteMail, setDeleteMail] = useState<'0' | '1'>('0');

  const refresh = () => invalidate(['external-accounts'], ['mailboxes'], ['threads']);
  const accounts = q.data?.accounts ?? [];

  if (q.isLoading) return <PageSpinner />;

  return (
    <div className="scroll-thin h-full overflow-y-auto">
      <div className="mx-auto flex max-w-3xl flex-col gap-5 px-4 pt-6 pb-12 sm:px-8 lg:pt-8">
        <PageHeader
          title="第三方邮箱托管"
          description="像 Thunderbird 一样在此绑定 QQ、163、Gmail、Outlook 或任意企业邮箱。邮件将统一汇入收件箱并双向同步状态，桌面客户端自动弹窗提醒。"
          actions={
            <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setEditing('new')}>
              添加第三方邮箱
            </Button>
          }
        />

        {accounts.length === 0 ? (
          <Card>
            <EmptyState
              icon={<MailPlus />}
              title="尚未绑定第三方邮箱"
              action={
                <Button variant="primary" size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setEditing('new')}>
                  立即添加
                </Button>
              }
            >
              支持自动识别主流邮局配置，也支持手动填写任意 IMAP / POP3 与 SMTP 服务器。
            </EmptyState>
          </Card>
        ) : (
          <div className="space-y-3">
            {accounts.map((acc) => (
              <Card key={acc.id}>
                <CardHeader
                  icon={<Server className="h-5 w-5" />}
                  title={
                    <span className="flex flex-wrap items-center gap-2">
                      <span>{acc.email}</span>
                      <Badge tone={acc.inProtocol === 'imap' ? 'primary' : undefined}>
                        {acc.inProtocol === 'imap' ? 'IMAP 双向同步' : 'POP3 单向代收'}
                      </Badge>
                      <Badge tone={acc.syncStatus === 'error' ? 'danger' : acc.syncStatus === 'ok' ? 'success' : undefined}>
                        {acc.syncStatus === 'syncing'
                          ? '同步中…'
                          : acc.syncStatus === 'error'
                            ? '连接异常'
                            : acc.activeChannel === 'flys2'
                              ? '国内实时节点'
                              : '边缘节点同步'}
                      </Badge>
                    </span>
                  }
                  description={
                    acc.lastError
                      ? `错误：${acc.lastError}`
                      : `${acc.displayName || acc.email} · ${acc.inHost}:${acc.inPort} / SMTP ${acc.smtpHost}:${acc.smtpPort}${acc.lastSyncAt ? ` · 上次同步于 ${timeAgo(acc.lastSyncAt)}` : ' · 等待首次同步'}`
                  }
                  action={
                    <div className="flex items-center gap-1.5">
                      <Button
                        size="xs"
                        icon={<RefreshCw className="h-3 w-3" />}
                        loading={busy === `sync-${acc.id}`}
                        onClick={() =>
                          run(`sync-${acc.id}`, () => post(`/external-accounts/${acc.id}/sync`).then(refresh), '已触发同步')
                        }
                      >
                        立即同步
                      </Button>
                      <IconButton
                        label="编辑配置"
                        icon={<Pencil />}
                        className="h-7 w-7 [&>svg]:h-3.5 [&>svg]:w-3.5"
                        onClick={() => setEditing(acc)}
                      />
                      <IconButton
                        label="移除托管"
                        icon={<Trash2 />}
                        className="h-7 w-7 text-danger [&>svg]:h-3.5 [&>svg]:w-3.5"
                        onClick={() => {
                          setDeleteMail('0');
                          setRemoving(acc);
                        }}
                      />
                    </div>
                  }
                />
              </Card>
            ))}
          </div>
        )}
      </div>

      {editing && (
        <AccountDialog
          initial={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            refresh();
          }}
        />
      )}

      {removing && (
        <Dialog
          open
          onClose={() => setRemoving(null)}
          size="sm"
          title={`移除 ${removing.email}`}
          description="请选择移除第三方托管后如何处理已拉取到 OpenInbox 的历史邮件："
          footer={
            <>
              <Button onClick={() => setRemoving(null)}>取消</Button>
              <Button
                variant="danger"
                loading={busy === 'remove'}
                onClick={() =>
                  run(
                    'remove',
                    () =>
                      del(`/external-accounts/${removing.id}?deleteMail=${deleteMail}`).then(() => {
                        setRemoving(null);
                        refresh();
                      }),
                    '已移除托管',
                  )
                }
              >
                确认移除
              </Button>
            </>
          }
        >
          <ChoiceCards
            value={deleteMail}
            onChange={setDeleteMail}
            options={[
              { value: '0', label: '仅断开同步，保留历史邮件', hint: '不再拉取或回写远端状态，已收到的邮件仍可查看。' },
              { value: '1', label: '彻底删除邮箱与所有邮件', hint: '从 OpenInbox 中永久删除该邮箱及全部历史邮件。' },
            ]}
          />
        </Dialog>
      )}
    </div>
  );
}

function AccountDialog({
  initial,
  onClose,
  onSaved,
}: {
  initial: ExternalAccountItem | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [displayName, setDisplayName] = useState(initial?.displayName ?? '');
  const [email, setEmail] = useState(initial?.email ?? '');
  const [password, setPassword] = useState('');
  const [inProtocol, setInProtocol] = useState<'imap' | 'pop3'>(initial?.inProtocol ?? 'imap');
  const [inHost, setInHost] = useState(initial?.inHost ?? '');
  const [inPort, setInPort] = useState(initial?.inPort ?? 993);
  const [inSecurity, setInSecurity] = useState<'tls' | 'starttls' | 'none'>(initial?.inSecurity ?? 'tls');
  const [inUsername, setInUsername] = useState(initial?.inUsername ?? '');
  const [smtpHost, setSmtpHost] = useState(initial?.smtpHost ?? '');
  const [smtpPort, setSmtpPort] = useState(initial?.smtpPort ?? 465);
  const [smtpSecurity, setSmtpSecurity] = useState<'tls' | 'starttls' | 'none'>(initial?.smtpSecurity ?? 'tls');
  const [smtpUsername, setSmtpUsername] = useState(initial?.smtpUsername ?? '');
  const [syncChannel, setSyncChannel] = useState<'auto' | 'flys2' | 'worker'>(initial?.syncChannel ?? 'auto');
  const [advanced, setAdvanced] = useState(!!initial);
  const [authHint, setAuthHint] = useState('');
  const [error, setError] = useState('');
  const [testing, setTesting] = useState(false);
  const [testedOk, setTestedOk] = useState(false);
  const [busy, setBusy] = useState(false);

  const applyPreset = (val: string, proto = inProtocol) => {
    const preset = detectMailPreset(val);
    if (!preset) {
      setAuthHint('');
      return;
    }
    setAuthHint(`${preset.label}：${preset.authHint}`);
    if (proto === 'pop3' && preset.pop3) {
      setInHost(preset.pop3.host);
      setInPort(preset.pop3.port);
      setInSecurity(preset.pop3.security);
    } else {
      setInHost(preset.imap.host);
      setInPort(preset.imap.port);
      setInSecurity(preset.imap.security);
    }
    setSmtpHost(preset.smtp.host);
    setSmtpPort(preset.smtp.port);
    setSmtpSecurity(preset.smtp.security);
  };

  const payload = () => ({
    email: email.trim(),
    displayName: displayName.trim(),
    inProtocol,
    inHost: inHost.trim(),
    inPort: Number(inPort),
    inSecurity,
    inUsername: inUsername.trim() || email.trim(),
    inPassword: password,
    smtpHost: smtpHost.trim(),
    smtpPort: Number(smtpPort),
    smtpSecurity,
    smtpUsername: smtpUsername.trim() || inUsername.trim() || email.trim(),
    smtpPassword: password,
    syncChannel,
  });

  const testConn = async () => {
    setTesting(true);
    setError('');
    setTestedOk(false);
    try {
      const res = await post<{ ok: boolean; stage?: string; error?: string }>('/external-accounts/test', payload());
      if (res.ok) {
        setTestedOk(true);
        toast.success('收发服务器连接测试通过');
      } else {
        setError(`${res.stage === 'smtp' ? 'SMTP 发信' : '收信'}连接失败：${res.error || '请检查地址、端口或授权码'}`);
      }
    } catch (e) {
      setError(errorText(e));
    } finally {
      setTesting(false);
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (initial) {
        const p: Record<string, unknown> = {
          displayName: displayName.trim(),
          inProtocol,
          inHost: inHost.trim(),
          inPort: Number(inPort),
          inSecurity,
          inUsername: inUsername.trim() || email.trim(),
          smtpHost: smtpHost.trim(),
          smtpPort: Number(smtpPort),
          smtpSecurity,
          smtpUsername: smtpUsername.trim() || email.trim(),
          syncChannel,
        };
        if (password) {
          p.inPassword = password;
          p.smtpPassword = password;
        }
        await patch(`/external-accounts/${initial.id}`, p);
      } else {
        await post('/external-accounts', payload());
      }
      onSaved();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={initial ? `编辑 ${initial.email}` : '添加第三方邮箱'}
      description="输入邮箱与授权码即可自动识别主流邮局服务器；也可展开高级设置自定义任意 IMAP / POP3 + SMTP。"
      footer={
        <>
          <Button type="button" onClick={testConn} loading={testing} disabled={!email || (!initial && !password) || !inHost || !smtpHost}>
            测试连接
          </Button>
          <Button variant="primary" type="submit" form="ext-form" loading={busy} disabled={!email || (!initial && !password) || !inHost || !smtpHost}>
            {initial ? '保存设置' : '连接并开始托管'}
          </Button>
        </>
      }
    >
      <form id="ext-form" onSubmit={submit} className="space-y-4">
        {error && <Alert tone="danger">{error}</Alert>}
        {testedOk && (
          <Alert tone="success">
            <span className="inline-flex items-center gap-1.5">
              <CheckCircle2 className="h-4 w-4" /> 收发服务器测试通过，可以保存。
            </span>
          </Alert>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="发件显示名称" id="ext-dn">
            <Input id="ext-dn" value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="张三" />
          </Field>
          <Field label="邮箱地址" id="ext-email">
            <Input
              id="ext-email"
              type="email"
              value={email}
              disabled={!!initial}
              onChange={(e) => {
                setEmail(e.target.value);
                if (!initial) applyPreset(e.target.value);
              }}
              placeholder="name@qq.com"
              required
              autoFocus={!initial}
            />
          </Field>
        </div>

        {authHint && <Alert>{authHint}</Alert>}

        <Field label={initial ? '密码 / 授权码（留空则保持原密码不变）' : '密码 / 客户端授权码'} id="ext-pw">
          <PasswordInput id="ext-pw" value={password} onChange={(e) => setPassword(e.target.value)} required={!initial} placeholder="输入授权码或应用专用密码" />
        </Field>

        <div>
          <button
            type="button"
            onClick={() => setAdvanced((v) => !v)}
            className="inline-flex items-center gap-1 text-xs font-medium text-primary-text hover:underline"
          >
            <ChevronDown className={`h-3.5 w-3.5 transition-transform ${advanced ? '' : '-rotate-90'}`} />
            服务器高级设置（IMAP/POP3 &amp; SMTP）
          </button>
        </div>

        {advanced && (
          <div className="space-y-3 rounded-lg border border-border bg-surface-2 p-3.5">
            <div className="grid gap-2.5 sm:grid-cols-5">
              <Field label="收信协议">
                <Select
                  value={inProtocol}
                  onChange={(e) => {
                    const p = e.target.value as 'imap' | 'pop3';
                    setInProtocol(p);
                    if (!initial) applyPreset(email, p);
                  }}
                >
                  <option value="imap">IMAP（双向）</option>
                  <option value="pop3">POP3（单向）</option>
                </Select>
              </Field>
              <Field label="收信加密">
                <Select value={inSecurity} onChange={(e) => setInSecurity(e.target.value as 'tls' | 'starttls' | 'none')}>
                  <option value="tls">SSL/TLS</option>
                  <option value="starttls">STARTTLS</option>
                  <option value="none">无加密（明文）</option>
                </Select>
              </Field>
              <Field label="收信服务器" className="sm:col-span-2">
                <Input value={inHost} onChange={(e) => setInHost(e.target.value)} placeholder="imap.qq.com" required />
              </Field>
              <Field label="端口">
                <Input type="number" value={inPort} onChange={(e) => setInPort(Number(e.target.value))} required />
              </Field>
            </div>
            <div className="grid gap-2.5 sm:grid-cols-4">
              <Field label="发信加密">
                <Select value={smtpSecurity} onChange={(e) => setSmtpSecurity(e.target.value as 'tls' | 'starttls' | 'none')}>
                  <option value="tls">SSL/TLS</option>
                  <option value="starttls">STARTTLS</option>
                  <option value="none">无加密（明文）</option>
                </Select>
              </Field>
              <Field label="SMTP 服务器" className="sm:col-span-2">
                <Input value={smtpHost} onChange={(e) => setSmtpHost(e.target.value)} placeholder="smtp.qq.com" required />
              </Field>
              <Field label="端口">
                <Input type="number" value={smtpPort} onChange={(e) => setSmtpPort(Number(e.target.value))} required />
              </Field>
            </div>
            <div className="grid gap-2.5 sm:grid-cols-2">
              <Field label="登录用户名（默认同邮箱）">
                <Input value={inUsername} onChange={(e) => { setInUsername(e.target.value); setSmtpUsername(e.target.value); }} placeholder={email || 'name@example.com'} />
              </Field>
              <Field label="同步通道">
                <Select value={syncChannel} onChange={(e) => setSyncChannel(e.target.value as 'auto' | 'flys2' | 'worker')}>
                  <option value="auto">自动最优（推荐）</option>
                  <option value="flys2">国内实时节点 (FLYS-2)</option>
                  <option value="worker">海外边缘节点 (Cloudflare)</option>
                </Select>
              </Field>
            </div>
          </div>
        )}
      </form>
    </Dialog>
  );
}
