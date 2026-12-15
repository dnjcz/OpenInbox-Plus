import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, AtSign, ChevronRight, CircleCheck, Clock, Copy, Crown, KeyRound, Minus, Search, ShieldCheck, ShieldOff, UserPlus, UsersRound } from 'lucide-react';
import { del, get, patch, post, put, errorText } from '../../lib/api';
import { timeAgo } from '../../lib/format';
import { useAction, useInvalidate } from '../../lib/hooks';
import { useUser } from '../../lib/session';
import { cn, copyText } from '../../lib/utils';
import type { DomainInfo, MailboxAdmin, UserSummary } from '../../lib/types';
import { Button } from '../../components/ui/button';
import { AddressInput, ChoiceCards, Field, Input, SegmentedControl, Select, Switch, Tick } from '../../components/ui/form';
import { Alert, Avatar, Badge, Card, CardHeader, CopyButton, EmptyState, PageHeader, PageSpinner } from '../../components/ui/misc';
import { ConfirmDialog, Dialog, useToast } from '../../components/ui/overlay';

const grid = 'grid grid-cols-[minmax(0,1fr)_20px] items-center gap-4 px-5 md:grid-cols-[minmax(0,2.2fr)_90px_minmax(0,1.5fr)_80px_minmax(0,1fr)_20px]';

type RoleFilter = 'all' | 'admins' | 'members' | 'disabled';

function useUsers() {
  return useQuery({ queryKey: ['admin', 'users'], queryFn: () => get<UserSummary[]>('/admin/users') });
}
function useRefresh() {
  const invalidate = useInvalidate();
  return () => invalidate(['admin', 'users'], ['admin', 'mailboxes'], ['mailboxes'], ['admin', 'overview']);
}

const ROLE_LABELS: Record<UserSummary['role'], string> = {
  owner: '所有者',
  admin: '管理员',
  member: '普通成员',
};

function RoleChip({ role }: { role: UserSummary['role'] }) {
  return (
    <span className={cn('inline-flex h-[22px] items-center rounded-md px-2 text-xs font-medium capitalize', role === 'owner' ? 'bg-primary-soft text-primary-text' : role === 'admin' ? 'bg-surface-3 text-muted' : 'bg-surface-2 text-muted')}>
      {ROLE_LABELS[role] ?? role}
    </span>
  );
}

function lastSignIn(u: UserSummary): string {
  return u.lastLoginAt ? timeAgo(u.lastLoginAt) : u.mustChangePassword ? '尚未登录' : '从未登录';
}

export function UsersPage() {
  const me = useUser();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const users = useUsers();
  const [creating, setCreating] = useState(false);
  const [secret, setSecret] = useState<{ name: string; email: string; password: string } | null>(null);
  const [filter, setFilter] = useState('');
  const [role, setRole] = useState<RoleFilter>('all');
  const refresh = useRefresh();
  const list = useMemo(() => users.data ?? [], [users.data]);
  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return list.filter(
      (u) =>
        (role === 'all' || (role === 'admins' ? u.role !== 'member' : role === 'members' ? u.role === 'member' : u.status === 'disabled')) &&
        (!q || u.email.includes(q) || u.name.toLowerCase().includes(q) || u.mailboxes.some((m) => m.address.includes(q))),
    );
  }, [list, filter, role]);

  // "Invite people" on the overview links here with ?add=1.
  useEffect(() => {
    if (params.get('add')) {
      setCreating(true);
      setParams({}, { replace: true });
    }
  }, [params, setParams]);

  if (users.isLoading) return <PageSpinner />;
  const counts = {
    all: list.length,
    admins: list.filter((u) => u.role !== 'member').length,
    members: list.filter((u) => u.role === 'member').length,
    disabled: list.filter((u) => u.status === 'disabled').length,
  };

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="成员管理"
        description="管理可登录系统的账号。每位成员仅能查看自己所属的邮箱。"
        actions={
          <Button variant="primary" icon={<UserPlus className="h-[15px] w-[15px]" />} onClick={() => setCreating(true)}>
            添加成员
          </Button>
        }
      />
      {list.length === 0 ? (
        <Card>
          <EmptyState icon={<UsersRound />} title="暂无成员" />
        </Card>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex h-[34px] w-full items-center gap-2 rounded-lg border border-border bg-surface px-2.5 focus-within:border-primary focus-within:ring-3 focus-within:ring-[var(--ring)] sm:w-[280px]">
              <Search className="h-[15px] w-[15px] text-faint" />
              <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="筛选成员" aria-label="筛选成员" className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-faint" />
            </div>
            <SegmentedControl
              value={role}
              onChange={setRole}
              options={[
                { value: 'all', label: '全部', count: counts.all },
                { value: 'admins', label: '管理员', count: counts.admins },
                { value: 'members', label: '普通成员', count: counts.members },
                ...(counts.disabled ? [{ value: 'disabled' as const, label: '已停用', count: counts.disabled }] : []),
              ]}
            />
          </div>
          <Card className="overflow-hidden">
            <div className={cn(grid, 'hidden h-[38px] border-b border-border bg-surface-2 text-xs font-medium text-faint md:grid')}>
              <span>成员</span>
              <span>角色</span>
              <span>邮箱</span>
              <span>两步验证</span>
              <span>最近登录</span>
              <span />
            </div>
            {shown.map((u) => (
              <button key={u.id} type="button" onClick={() => navigate(`/admin/users/${u.id}`)} className={cn(grid, 'min-h-[58px] w-full border-b border-border py-2 text-left text-[13px] transition-colors last:border-b-0 hover:bg-surface-2')}>
                <div className="flex min-w-0 items-center gap-3">
                  <Avatar name={u.name} address={u.email} size={32} />
                  <div className="min-w-0 leading-snug">
                    <div className="flex items-center gap-1.5 truncate font-semibold">
                      <span className="truncate">{u.name || u.email}</span>
                      {u.id === me?.id && <span className="font-normal text-faint">（你）</span>}
                      {u.status === 'disabled' && (
                        <Badge tone="danger" pill>
                          已停用
                        </Badge>
                      )}
                    </div>
                    <div className="truncate text-[12.5px] text-muted">{u.email}</div>
                  </div>
                </div>
                <span className="hidden md:block">
                  <RoleChip role={u.role} />
                </span>
                <span className={cn('hidden truncate text-[12.5px] md:block', u.mailboxes.length ? 'text-muted' : 'text-faint')}>
                  {u.mailboxes.length ? (
                    <>
                      {u.mailboxes[0].address}
                      {u.mailboxes.length > 1 && <span className="text-faint"> +{u.mailboxes.length - 1}</span>}
                    </>
                  ) : (
                    '未分配邮箱'
                  )}
                </span>
                <span className="hidden md:block" title={u.totpEnabled ? '已开启两步验证' : '未开启两步验证'}>
                  {u.totpEnabled ? <ShieldCheck className="h-4 w-4 text-success" /> : <Minus className="h-4 w-4 text-faint" />}
                </span>
                <span className="hidden truncate text-[12.5px] text-muted md:block">{lastSignIn(u)}</span>
                <ChevronRight className="h-[15px] w-[15px] text-faint" />
              </button>
            ))}
            {!shown.length && <div className="px-5 py-8 text-center text-[13px] text-muted">没有匹配的成员。</div>}
          </Card>
        </>
      )}

      {creating && (
        <CreateUserDialog
          onClose={() => setCreating(false)}
          onCreated={(r) => {
            setCreating(false);
            setSecret(r);
            refresh();
          }}
        />
      )}
      {secret && <SecretDialog secret={secret} onClose={() => setSecret(null)} />}
    </div>
  );
}

export function UserDetailPage() {
  const { id } = useParams();
  const users = useUsers();
  const user = users.data?.find((u) => u.id === Number(id));
  if (users.isLoading) return <PageSpinner />;
  if (!user)
    return (
      <Card>
        <EmptyState icon={<UsersRound />} title="未找到该成员" action={<Link to="/admin/users" className="text-[13px] font-medium text-primary-text hover:underline">返回成员管理</Link>} />
      </Card>
    );
  return <UserDetail key={user.id} user={user} users={users.data ?? []} />;
}

function UserDetail({ user, users }: { user: UserSummary; users: UserSummary[] }) {
  const me = useUser();
  const navigate = useNavigate();
  const refresh = useRefresh();
  const mailboxes = useQuery({ queryKey: ['admin', 'mailboxes'], queryFn: () => get<MailboxAdmin[]>('/admin/mailboxes') });
  const [name, setName] = useState(user.name);
  const [email, setEmail] = useState(user.email);
  const [role, setRole] = useState<'member' | 'admin'>(user.role === 'admin' ? 'admin' : 'member');
  const [secret, setSecret] = useState<{ name: string; email: string; password: string } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const { run, busy } = useAction();
  const isOwner = user.role === 'owner';
  const isMe = user.id === me?.id;
  const label = user.name || user.email;

  // Access is stored per inbox, so changing it rewrites that inbox's member list.
  const setAccess = (m: MailboxAdmin, access: { canSend: boolean } | null) => {
    const others = m.members.filter((x) => x.userId !== user.id).map((x) => ({ userId: x.userId, canSend: x.canSend }));
    const next = access ? [...others, { userId: user.id, canSend: access.canSend }] : others;
    return run(`access-${m.id}`, () => put(`/admin/mailboxes/${m.id}/members`, { members: next }).then(refresh), access ? undefined : `已从 ${m.address} 移除`);
  };

  return (
    <div className="flex flex-col gap-5">
      <Link to="/admin/users" className="-mb-3 flex w-fit items-center gap-1.5 text-[13px] text-muted hover:text-fg">
        <ArrowLeft className="h-3.5 w-3.5" />
        成员管理
      </Link>
      <div className="flex flex-wrap items-center gap-4">
        <Avatar name={user.name} address={user.email} size={52} />
        <div className="min-w-0 flex-1">
          <h1 className="flex flex-wrap items-center gap-2 text-[22px] leading-tight font-semibold tracking-[-0.02em]">
            <span className="truncate">{label}</span>
            <RoleChip role={user.role} />
            {user.status === 'disabled' && (
              <Badge tone="danger" pill>
                已停用
              </Badge>
            )}
          </h1>
          <p className="mt-1 text-[13px] text-muted">
            {user.email} · 添加于 {new Date(user.createdAt).toLocaleDateString('zh-CN', { year: 'numeric', month: 'short', day: 'numeric' })} · {user.lastLoginAt ? `最近登录于 ${timeAgo(user.lastLoginAt)}` : '从未登录'}
          </p>
        </div>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader title="常规设置" />
            <div className="grid gap-x-5 gap-y-4 px-5 py-[18px] sm:grid-cols-2">
              <Field label="姓名" id="uname">
                <Input id="uname" value={name} onChange={(e) => setName(e.target.value)} />
              </Field>
              <Field label="登录邮箱" id="uemail">
                <Input id="uemail" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
              </Field>
              <Field label="角色" className="sm:col-span-2" hint={isOwner ? '所有者创建并初始化了此实例，无法在此更改所有权。' : undefined}>
                {isOwner ? (
                  <div className="flex h-9 items-center gap-2 text-[13px] text-muted">
                    <Crown className="h-4 w-4 text-primary-text" /> 所有者：拥有全部系统权限，包括使用恢复密钥找回账号。
                  </div>
                ) : (
                  <ChoiceCards
                    value={role}
                    onChange={setRole}
                    options={[
                      { value: 'member', label: '普通成员', hint: '仅可使用已分配的邮箱，无管理权限。' },
                      { value: 'admin', label: '管理员', hint: '可管理域名、发信服务商、邮箱和成员。' },
                    ]}
                  />
                )}
              </Field>
            </div>
            <div className="flex justify-end border-t border-border px-5 py-3">
              <Button variant="primary" size="sm" loading={busy === 'general'} onClick={() => run('general', () => patch(`/admin/users/${user.id}`, { name, email, ...(isOwner ? {} : { role }) }).then(refresh), '成员信息已更新')}>
                保存
              </Button>
            </div>
          </Card>

          <Card>
            <CardHeader title="邮箱权限" description="勾选该成员可访问的邮箱。关闭“允许发信”可设为只读权限。管理员默认无法查看自己未加入的邮箱。" />
            {mailboxes.isLoading ? (
              <div className="px-5 py-5 text-[13px] text-muted">正在加载邮箱…</div>
            ) : !mailboxes.data?.length ? (
              <div className="px-5 py-5 text-[13px] text-muted">暂无邮箱。</div>
            ) : (
              mailboxes.data.map((m) => {
                const member = m.members.find((x) => x.userId === user.id);
                const working = busy === `access-${m.id}`;
                return (
                  <div
                    key={m.id}
                    className={cn('flex min-h-[52px] cursor-pointer items-center gap-3 border-b border-border px-5 py-2 text-[13px] transition-colors last:border-b-0 hover:bg-surface-2', working && 'opacity-60')}
                    onClick={() => !working && setAccess(m, member ? null : { canSend: true })}
                  >
                    <Tick checked={!!member} onChange={(v) => setAccess(m, v ? { canSend: true } : null)} label={m.address} />
                    <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-surface-2 text-muted">{m.kind === 'shared' ? <UsersRound className="h-3.5 w-3.5" /> : <AtSign className="h-3.5 w-3.5" />}</span>
                    <div className="min-w-0 flex-1 leading-snug">
                      <div className={cn('truncate font-medium', !member && 'text-muted')}>{m.address}</div>
                      <div className="truncate text-xs text-faint">
                        {m.kind === 'shared' ? '共享邮箱' : '个人邮箱'} · {m.members.length} 位成员
                      </div>
                    </div>
                    {member && (
                      <span className="flex shrink-0 items-center gap-2 text-xs text-muted" onClick={(e) => e.stopPropagation()}>
                        允许发信
                        <Switch checked={member.canSend} onChange={(c) => setAccess(m, { canSend: c })} label={`允许使用 ${m.address} 发信`} disabled={working} />
                      </span>
                    )}
                  </div>
                );
              })
            )}
          </Card>

          {!isOwner && !isMe && (
            <div className="flex flex-wrap items-center gap-4 rounded-xl border border-[color-mix(in_oklch,var(--danger)_30%,var(--border))] bg-surface px-5 py-4">
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-danger">删除此成员</div>
                <div className="text-[12.5px] text-muted text-pretty">删除后该成员将立即失去登录权限。其邮箱与历史邮件会予以保留，你可以将访问权限移交给其他成员。</div>
              </div>
              <Button variant="danger" onClick={() => setDeleting(true)}>
                删除成员
              </Button>
            </div>
          )}
        </div>

        <Card>
          <CardHeader title="登录与安全" />
          <SecurityRow icon={<CircleCheck />} label="登录状态" value={user.status === 'active' ? '允许登录' : '已停用'} tone={user.status === 'active' ? 'success' : 'danger'}>
            {!isOwner && (
              <Button size="xs" loading={busy === 'status'} onClick={() => run('status', () => patch(`/admin/users/${user.id}`, { status: user.status === 'active' ? 'disabled' : 'active' }).then(refresh), user.status === 'active' ? '已停用登录权限' : '已启用登录权限')}>
                {user.status === 'active' ? '停用' : '启用'}
              </Button>
            )}
          </SecurityRow>
          <SecurityRow icon={<ShieldCheck />} label="两步验证" value={user.totpEnabled ? '已开启' : '未开启'} tone={user.totpEnabled ? 'success' : undefined}>
            {user.totpEnabled && (
              <Button size="xs" icon={<ShieldOff />} loading={busy === '2fa'} onClick={() => run('2fa', () => post(`/admin/users/${user.id}/reset-2fa`).then(refresh), '已为该成员重置两步验证')}>
                重置两步验证
              </Button>
            )}
          </SecurityRow>
          <SecurityRow icon={<KeyRound />} label="登录密码" value={user.mustChangePassword ? '临时密码' : '已设置'}>
            <Button
              size="xs"
              disabled={isOwner && !isMe}
              loading={busy === 'reset'}
              onClick={() =>
                run('reset', async () => {
                  const r = await post<{ password: string }>(`/admin/users/${user.id}/reset-password`);
                  setSecret({ name: user.name, email: user.email, password: r.password });
                  await refresh();
                })
              }
            >
              重置密码
            </Button>
          </SecurityRow>
          <SecurityRow icon={<Clock />} label="最近登录" value={lastSignIn(user)} />
          <SecurityRow icon={<KeyRound />} label="IMAP / SMTP / POP3" value={user.allowProtocols ? '允许开通' : '不允许'} tone={user.allowProtocols ? 'success' : undefined}>
            {me?.role === 'owner' && !isOwner && (
              <Switch
                checked={user.allowProtocols}
                onChange={(v) => run('protocols', () => patch(`/admin/users/${user.id}`, { allowProtocols: v }).then(refresh), v ? '已允许该成员开通客户端协议' : '已关闭该成员客户端协议权限')}
                label="允许开通 IMAP / SMTP / POP3 协议"
                disabled={busy === 'protocols'}
              />
            )}
          </SecurityRow>
        </Card>
      </div>

      {deleting && (
        <DeleteUserDialog
          user={user}
          users={users}
          onClose={() => setDeleting(false)}
          onDeleted={() => {
            refresh();
            navigate('/admin/users');
          }}
        />
      )}
      {secret && <SecretDialog secret={secret} onClose={() => setSecret(null)} />}
    </div>
  );
}

function SecurityRow({ icon, label, value, tone, children }: { icon: ReactNode; label: string; value: string; tone?: 'success' | 'danger'; children?: ReactNode }) {
  return (
    <div className="flex min-h-[52px] items-center gap-3 border-b border-border py-2 pr-3 pl-5 text-[13px] last:border-b-0">
      <span className="text-faint [&>svg]:h-[15px] [&>svg]:w-[15px]">{icon}</span>
      <div className="min-w-0 flex-1 leading-snug">
        <div className="text-xs text-faint">{label}</div>
        <div className={cn('truncate font-medium', tone === 'success' ? 'text-success' : tone === 'danger' ? 'text-danger' : 'text-fg')}>{value}</div>
      </div>
      {children}
    </div>
  );
}

function SecretDialog({ secret, onClose }: { secret: { name: string; email: string; password: string }; onClose: () => void }) {
  const toast = useToast();
  const rows: [string, string, boolean][] = [
    ['登录地址', location.host, false],
    ['登录邮箱', secret.email, false],
    ['临时密码', secret.password, true],
  ];
  return (
    <Dialog
      open
      onClose={onClose}
      size="sm"
      icon={<CircleCheck />}
      tone="success"
      title="请分享以下登录信息"
      description={`请通过私密渠道发送给${secret.name ? ` ${secret.name}` : '该成员'}。临时密码仅单次有效，首次登录时需设置新密码。`}
      footer={
        <>
          <Button
            icon={<Copy className="h-3.5 w-3.5" />}
            onClick={() => copyText(`登录地址：${location.origin}\n登录邮箱：${secret.email}\n临时密码：${secret.password}`).then(() => toast.success('已复制'))}
          >
            复制全部
          </Button>
          <Button variant="primary" onClick={onClose}>
            完成
          </Button>
        </>
      }
    >
      <div className="overflow-hidden rounded-[10px] border border-border text-[13px]">
        {rows.map(([k, v, mono]) => (
          <div key={k} className="flex min-h-11 items-center gap-2.5 border-b border-border py-1.5 pr-2 pl-3.5 last:border-b-0">
            <span className="w-[84px] shrink-0 text-[12.5px] text-faint">{k}</span>
            <span className={cn('min-w-0 flex-1 truncate', mono && 'font-mono tracking-[0.02em]')}>{v}</span>
            {mono && <CopyButton text={v} />}
          </div>
        ))}
      </div>
    </Dialog>
  );
}

function CreateUserDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (r: { name: string; email: string; password: string }) => void }) {
  const me = useUser();
  const domains = useQuery({ queryKey: ['admin', 'domains'], queryFn: () => get<DomainInfo[]>('/admin/domains') });
  const mailboxes = useQuery({ queryKey: ['admin', 'mailboxes'], queryFn: () => get<MailboxAdmin[]>('/admin/mailboxes') });
  const [name, setName] = useState('');
  const [role, setRole] = useState<'member' | 'admin'>('member');
  const [mode, setMode] = useState<'new' | 'existing'>('new');
  const [localPart, setLocalPart] = useState('');
  const [domainId, setDomainId] = useState<number | ''>('');
  const [email, setEmail] = useState('');
  const [shared, setShared] = useState<number[]>([]);
  const [allowProtocols, setAllowProtocols] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const domainList = domains.data ?? [];
  const domain = domainList.find((d) => d.id === domainId) ?? domainList[0];
  const suggested = name.toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.|\.$/g, '');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await post<{ email: string; password: string }>('/admin/users', {
        name,
        role,
        email: mode === 'existing' ? email : undefined,
        newMailbox: mode === 'new' ? { localPart: localPart || suggested, domainId: domain?.id } : null,
        mailboxIds: shared,
        ...(me?.role === 'owner' ? { allowProtocols } : {}),
      });
      onCreated({ name, ...r });
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title="添加成员"
      description="系统将为其生成临时密码，首次登录时需自行设置新密码。"
      footer={
        <>
          <Button onClick={onClose}>取消</Button>
          {/* The domains load with the dialog; until then a new inbox has no domain to go on. */}
          <Button variant="primary" type="submit" form="create-user" loading={busy} disabled={mode === 'new' && !domain}>
            添加成员
          </Button>
        </>
      }
    >
      <form id="create-user" onSubmit={submit} className="space-y-4">
        {error && <Alert tone="danger">{error}</Alert>}
        <div className="grid grid-cols-[1fr_150px] gap-2.5">
          <Field label="姓名" id="name">
            <Input id="name" value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
          </Field>
          <Field label="角色" id="role">
            <Select id="role" value={role} onChange={(e) => setRole(e.target.value as 'member' | 'admin')}>
              <option value="member">普通成员</option>
              <option value="admin">管理员</option>
            </Select>
          </Field>
        </div>
        <p className="-mt-2 text-xs text-muted">{role === 'admin' ? '管理员可管理域名、发信服务商、邮箱和成员。' : '普通成员仅可使用已分配的邮箱，无管理权限。'}</p>
        <ChoiceCards
          value={mode}
          onChange={setMode}
          options={[
            { value: 'new', label: '同时创建新邮箱', hint: '该地址将作为其个人邮箱与登录账号。' },
            { value: 'existing', label: '仅设置登录邮箱', hint: '可使用任意邮箱登录，并在下方为其分配共享邮箱权限。' },
          ]}
        />
        {mode === 'new' ? (
          <Field label="邮箱地址" id="local">
            <AddressInput id="local" local={localPart} onLocal={setLocalPart} domainId={domain?.id} onDomain={setDomainId} domains={domainList} placeholder={suggested || 'jane'} />
          </Field>
        ) : (
          <Field label="登录邮箱" id="email">
            <Input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </Field>
        )}
        {!!mailboxes.data?.length && (
          <Field label="同时授予以下邮箱权限">
            <div className="scroll-thin flex max-h-40 flex-col gap-2 overflow-y-auto pt-0.5">
              {mailboxes.data.map((m) => {
                const on = shared.includes(m.id);
                const toggle = (v: boolean) => setShared((s) => (v ? [...s, m.id] : s.filter((x) => x !== m.id)));
                return (
                  <div key={m.id} className="flex cursor-pointer items-center gap-2.5 text-[13px]" onClick={() => toggle(!on)}>
                    <Tick checked={on} onChange={toggle} label={m.address} />
                    {m.address}
                    <span className="truncate text-faint">· {m.displayName || (m.kind === 'shared' ? '共享邮箱' : '个人邮箱')}</span>
                  </div>
                );
              })}
            </div>
          </Field>
        )}
        {me?.role === 'owner' && (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-surface-2 px-3.5 py-2.5">
            <div className="min-w-0">
              <div className="text-[13px] font-medium">允许开通 IMAP / SMTP / POP3 协议</div>
              <div className="text-xs text-muted">默认不允许。开启后，该成员可在个人设置中生成客户端授权密码。</div>
            </div>
            <Switch checked={allowProtocols} onChange={setAllowProtocols} label="允许开通 IMAP / SMTP / POP3 协议" />
          </div>
        )}
      </form>
    </Dialog>
  );
}

function DeleteUserDialog({ user, users, onClose, onDeleted }: { user: UserSummary; users: UserSummary[]; onClose: () => void; onDeleted: () => void }) {
  const [reassign, setReassign] = useState<number | ''>('');
  const { run, busy } = useAction();
  const target = users.find((u) => u.id === reassign);
  return (
    <ConfirmDialog
      open
      danger
      onClose={onClose}
      title={`确定删除 ${user.name || user.email} 吗？`}
      confirmLabel="删除成员"
      loading={!!busy}
      onConfirm={() => run('delete', () => del(`/admin/users/${user.id}${reassign ? `?reassignTo=${reassign}` : ''}`).then(onDeleted), '成员已删除')}
    >
      <p>删除后该成员将立即失去访问权限，其邮箱与邮件会予以保留。</p>
      <div className="mt-4 text-fg">
        <Field label="将其邮箱权限与已指派会话移交给" hint={target ? `该成员的邮箱访问权限和已指派会话将移交给 ${target.name || target.email}。` : undefined}>
          <Select value={reassign} onChange={(e) => setReassign(e.target.value ? Number(e.target.value) : '')}>
            <option value="">不移交任何人</option>
            {users
              .filter((u) => u.id !== user.id)
              .map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name || u.email}
                </option>
              ))}
          </Select>
        </Field>
      </div>
    </ConfirmDialog>
  );
}
