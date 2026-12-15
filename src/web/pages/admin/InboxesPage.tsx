import { useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, AtSign, Bot, ChevronRight, CircleCheck, Copy, Inbox, Plus, RefreshCw, Search, Trash2, UsersRound, X } from 'lucide-react';
import { del, get, patch, post, put, errorText } from '../../lib/api';
import { num } from '../../lib/format';
import { useAction, useInvalidate } from '../../lib/hooks';
import { cn, copyText } from '../../lib/utils';
import type { DomainInfo, MailboxAdmin, McpPromptInfo, UserSummary } from '../../lib/types';
import { Button, IconButton } from '../../components/ui/button';
import { AddressInput, ChoiceCards, Field, Input, SegmentedControl, Switch, Tick } from '../../components/ui/form';
import { Alert, Avatar, Card, CardHeader, EmptyState, PageHeader, PageSpinner } from '../../components/ui/misc';
import { Dialog, useToast } from '../../components/ui/overlay';

const KIND_OPTIONS = [
  { value: 'personal' as const, label: '个人邮箱', hint: '仅供单人阅读和回复邮件。' },
  { value: 'shared' as const, label: '共享邮箱', hint: '支持会话指派与内部备注，适合团队协作。' },
  { value: 'mcp' as const, label: 'MCP 邮箱', hint: '为 AI Agent 提供远程 MCP 服务，创建后自动生成一键接入提示词。' },
];

const grid = 'grid grid-cols-[minmax(0,1fr)_20px] items-center gap-4 px-5 md:grid-cols-[minmax(0,2.2fr)_110px_150px_minmax(0,1.4fr)_70px_20px]';

function useMailboxesAdmin() {
  return useQuery({ queryKey: ['admin', 'mailboxes'], queryFn: () => get<MailboxAdmin[]>('/admin/mailboxes') });
}
function useDomains() {
  return useQuery({ queryKey: ['admin', 'domains'], queryFn: () => get<DomainInfo[]>('/admin/domains') });
}
function useRefresh() {
  const invalidate = useInvalidate();
  return () => invalidate(['admin', 'mailboxes'], ['admin', 'users'], ['mailboxes'], ['admin', 'overview']);
}

function TypeChip({ kind }: { kind: MailboxAdmin['kind'] }) {
  const label = kind === 'mcp' ? 'MCP 邮箱' : kind === 'shared' ? '共享邮箱' : '个人邮箱';
  return (
    <span className={cn('inline-flex h-[22px] items-center rounded-md px-2 text-xs font-medium', kind === 'mcp' ? 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-400' : kind === 'shared' ? 'bg-primary-soft text-primary-text' : 'bg-surface-2 text-muted')}>
      {label}
    </span>
  );
}

function AvatarStack({ people, max = 4 }: { people: { name: string; email: string }[]; max?: number }) {
  if (!people.length) return <span className="text-[12.5px] text-faint">无成员</span>;
  return (
    <div className="flex items-center">
      {people.slice(0, max).map((p) => (
        <span key={p.email} className="-mr-1.5 rounded-full ring-2 ring-surface" title={p.name || p.email}>
          <Avatar name={p.name} address={p.email} size={26} />
        </span>
      ))}
      {people.length > max && <span className="ml-3 text-xs text-faint">+{people.length - max}</span>}
    </div>
  );
}

export function InboxesPage() {
  const mailboxes = useMailboxesAdmin();
  const domains = useDomains();
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const [mcpPrompt, setMcpPrompt] = useState<McpPromptInfo | null>(null);
  const [filter, setFilter] = useState('');
  const [kind, setKind] = useState<'all' | 'personal' | 'shared' | 'mcp'>('all');
  const refresh = useRefresh();
  const list = useMemo(() => mailboxes.data ?? [], [mailboxes.data]);
  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return list.filter((m) => (kind === 'all' || m.kind === kind) && (!q || m.address.includes(q) || m.displayName.toLowerCase().includes(q) || m.aliases.some((a) => a.address.includes(q))));
  }, [list, filter, kind]);
  if (mailboxes.isLoading) return <PageSpinner />;
  const counts = {
    all: list.length,
    personal: list.filter((m) => m.kind === 'personal').length,
    shared: list.filter((m) => m.kind === 'shared').length,
    mcp: list.filter((m) => m.kind === 'mcp').length,
  };

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="邮箱管理"
        description="管理所有接收邮件的邮箱地址。你可以在任意已连接域名下创建不限数量的邮箱；别名会将邮件投递至现有邮箱。"
        actions={
          <Button variant="primary" icon={<Plus className="h-[15px] w-[15px]" />} onClick={() => setCreating(true)} disabled={!domains.data?.length}>
            新建邮箱
          </Button>
        }
      />
      {list.length === 0 ? (
        <Card>
          <EmptyState icon={<Inbox />} title="暂无邮箱">
            {domains.data?.length ? '可创建如 support@ 的共享邮箱，或添加成员为其自动分配个人邮箱。' : '请先添加域名，然后再创建该域名下的邮箱。'}
          </EmptyState>
        </Card>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex h-[34px] w-full items-center gap-2 rounded-lg border border-border bg-surface px-2.5 focus-within:border-primary focus-within:ring-3 focus-within:ring-[var(--ring)] sm:w-[280px]">
              <Search className="h-[15px] w-[15px] text-faint" />
              <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="筛选邮箱" aria-label="筛选邮箱" className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-faint" />
            </div>
            <SegmentedControl
              value={kind}
              onChange={setKind}
              options={[
                { value: 'all', label: '全部', count: counts.all },
                { value: 'personal', label: '个人邮箱', count: counts.personal },
                { value: 'shared', label: '共享邮箱', count: counts.shared },
                { value: 'mcp', label: 'MCP 邮箱', count: counts.mcp },
              ]}
            />
          </div>
          <Card className="overflow-hidden">
            <div className={cn(grid, 'hidden h-[38px] border-b border-border bg-surface-2 text-xs font-medium text-faint md:grid')}>
              <span>地址</span>
              <span>类型</span>
              <span>成员</span>
              <span>别名</span>
              <span className="text-right">未读</span>
              <span />
            </div>
            {shown.map((m) => (
              <button key={m.id} type="button" onClick={() => navigate(`/admin/inboxes/${m.id}`)} className={cn(grid, 'min-h-[58px] w-full border-b border-border py-2 text-left text-[13px] transition-colors last:border-b-0 hover:bg-surface-2')}>
                <div className="flex min-w-0 items-center gap-3">
                  <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-surface-2 text-muted">{m.kind === 'mcp' ? <Bot className="h-[15px] w-[15px]" /> : m.kind === 'shared' ? <UsersRound className="h-[15px] w-[15px]" /> : <AtSign className="h-[15px] w-[15px]" />}</span>
                  <div className="min-w-0 leading-snug">
                    <div className="flex items-center gap-1.5 truncate font-semibold">
                      {m.address}
                      {m.isCatchAll && <span className="rounded-[5px] bg-surface-3 px-1.5 py-px text-[11px] font-medium text-muted">兜底接收</span>}
                    </div>
                    <div className="truncate text-[12.5px] text-muted">{m.displayName || '未设置显示名称'}</div>
                  </div>
                </div>
                <span className="hidden md:block">
                  <TypeChip kind={m.kind} />
                </span>
                <span className="hidden md:block">
                  <AvatarStack people={m.members} />
                </span>
                <span className={cn('hidden truncate text-[12.5px] md:block', m.aliases.length ? 'text-muted' : 'text-faint')}>{m.aliases.length ? m.aliases.map((a) => a.address).join(', ') : '暂无别名'}</span>
                <span className={cn('hidden text-right tabular-nums md:block', m.unread ? 'font-semibold' : 'text-faint')}>{num(m.unread)}</span>
                <ChevronRight className="h-[15px] w-[15px] text-faint" />
              </button>
            ))}
            {!shown.length && <div className="px-5 py-8 text-center text-[13px] text-muted">没有匹配的邮箱。</div>}
          </Card>
        </>
      )}
      {creating && domains.data && (
        <CreateInboxDialog
          domains={domains.data}
          onClose={() => setCreating(false)}
          onCreated={(promptInfo) => {
            setCreating(false);
            if (promptInfo) setMcpPrompt(promptInfo);
            refresh();
          }}
        />
      )}
      {mcpPrompt && <McpPromptDialog info={mcpPrompt} onClose={() => setMcpPrompt(null)} />}
    </div>
  );
}

function MembersEditor({ value, onChange }: { value: { userId: number; canSend: boolean }[]; onChange: (v: { userId: number; canSend: boolean }[]) => void }) {
  const users = useQuery({ queryKey: ['admin', 'users'], queryFn: () => get<UserSummary[]>('/admin/users') });
  return (
    <div className="scroll-thin max-h-64 overflow-y-auto rounded-lg border border-border">
      {(users.data ?? []).map((u) => {
        const m = value.find((x) => x.userId === u.id);
        const toggle = (v: boolean) => onChange(v ? [...value, { userId: u.id, canSend: true }] : value.filter((x) => x.userId !== u.id));
        return (
          <div key={u.id} className="flex h-11 cursor-pointer items-center gap-2.5 border-b border-border px-3 text-[13px] last:border-b-0" onClick={() => toggle(!m)}>
            <Tick checked={!!m} onChange={toggle} label={u.name || u.email} />
            <Avatar name={u.name} address={u.email} size={24} />
            <span className="min-w-0 flex-1 truncate">
              {u.name || u.email}
              <span className="ml-2 text-xs text-faint">{u.email}</span>
            </span>
            {m && (
              <span className="flex shrink-0 items-center gap-2 text-xs text-muted" onClick={(e) => e.stopPropagation()}>
                允许发信
                <Switch checked={m.canSend} onChange={(c) => onChange(value.map((x) => (x.userId === u.id ? { ...x, canSend: c } : x)))} label="允许发信" />
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

function CreateInboxDialog({ domains, onClose, onCreated }: { domains: DomainInfo[]; onClose: () => void; onCreated: (mcpPrompt?: McpPromptInfo) => void }) {
  const [localPart, setLocalPart] = useState('');
  const [domainId, setDomainId] = useState(domains[0]?.id ?? 0);
  const [displayName, setDisplayName] = useState('');
  const [kind, setKind] = useState<'personal' | 'shared' | 'mcp'>('shared');
  const [members, setMembers] = useState<{ userId: number; canSend: boolean }[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await post<{ id: number; mcpPrompt?: McpPromptInfo }>('/admin/mailboxes', { localPart, domainId, displayName, kind, members });
      onCreated(res.mcpPrompt);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title="新建邮箱"
      description="创建一个拥有独立文件夹和标签的收信地址。如需为团队成员开设邮箱，请前往“成员管理”添加成员，系统会自动为其创建专属邮箱。"
      footer={
        <>
          <Button onClick={onClose}>取消</Button>
          <Button variant="primary" type="submit" form="create-inbox" loading={busy} disabled={!localPart}>
            创建邮箱
          </Button>
        </>
      }
    >
      <form id="create-inbox" onSubmit={submit} className="space-y-4">
        {error && <Alert tone="danger">{error}</Alert>}
        <Field label="邮箱地址" id="addr">
          <AddressInput id="addr" local={localPart} onLocal={setLocalPart} domainId={domainId} onDomain={setDomainId} domains={domains} placeholder="support" autoFocus />
        </Field>
        <Field label="显示名称" id="dn" hint="使用此邮箱发信时显示的发件人名称。">
          <Input id="dn" value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="客户支持" />
        </Field>
        <Field label="类型" hint={KIND_OPTIONS.find((o) => o.value === kind)?.hint}>
          <div className="flex">
            <SegmentedControl
              value={kind}
              onChange={setKind}
              options={[
                { value: 'personal', label: '个人邮箱' },
                { value: 'shared', label: '共享邮箱' },
                { value: 'mcp', label: 'MCP 邮箱' },
              ]}
            />
          </div>
        </Field>
        <Field label="成员">
          <MembersEditor value={members} onChange={setMembers} />
        </Field>
      </form>
    </Dialog>
  );
}

function McpPromptDialog({ info, onClose, onReset }: { info: McpPromptInfo; onClose: () => void; onReset?: () => void }) {
  const toast = useToast();
  return (
    <Dialog
      open
      onClose={onClose}
      icon={<CircleCheck />}
      tone="success"
      title={`MCP 邮箱已就绪：${info.address}`}
      description="直接复制下方提示词发送给您的 AI Agent（如 Antigravity / Claude Code / Cursor），AI 将自动下载规约、核对 SHA-256 并完成 MCP 服务器配置。"
      footer={
        <>
          {onReset && (
            <Button icon={<RefreshCw className="h-3.5 w-3.5" />} onClick={onReset}>
              重置密钥
            </Button>
          )}
          <Button
            variant="primary"
            icon={<Copy className="h-3.5 w-3.5" />}
            onClick={() => copyText(info.prompt).then(() => toast.success('已复制接入提示词'))}
          >
            复制提示词
          </Button>
          <Button onClick={onClose}>完成</Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="flex items-center justify-between rounded-lg border border-border bg-surface-2 px-3 py-2 text-xs text-muted">
          <span>当前密钥前缀：<code className="font-mono text-fg">{info.tokenPrefix}</code></span>
          <span>MCP 协议：Streamable HTTP</span>
        </div>
        <pre className="scroll-thin max-h-72 overflow-auto rounded-lg border border-border bg-surface-2 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap text-fg select-all">
          {info.prompt}
        </pre>
      </div>
    </Dialog>
  );
}

export function InboxDetailPage() {
  const { id } = useParams();
  const mailboxes = useMailboxesAdmin();
  const domains = useDomains();
  const mailbox = mailboxes.data?.find((m) => m.id === Number(id));
  if (mailboxes.isLoading) return <PageSpinner />;
  if (!mailbox)
    return (
      <Card>
        <EmptyState icon={<Inbox />} title="未找到该邮箱" action={<Link to="/admin/inboxes" className="text-[13px] font-medium text-primary-text hover:underline">返回邮箱管理</Link>} />
      </Card>
    );
  return <InboxDetail key={mailbox.id} mailbox={mailbox} domains={domains.data ?? []} />;
}

function InboxDetail({ mailbox, domains }: { mailbox: MailboxAdmin; domains: DomainInfo[] }) {
  const navigate = useNavigate();
  const refresh = useRefresh();
  const [displayName, setDisplayName] = useState(mailbox.displayName);
  const [kind, setKind] = useState(mailbox.kind);
  const [alias, setAlias] = useState('');
  const [aliasDomain, setAliasDomain] = useState(mailbox.domainId);
  const [editMembers, setEditMembers] = useState(false);
  const [members, setMembers] = useState(mailbox.members.map((m) => ({ userId: m.userId, canSend: m.canSend })));
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [mcpPrompt, setMcpPrompt] = useState<McpPromptInfo | null>(null);
  const { run, busy } = useAction();
  const saveMembers = (next: { userId: number; canSend: boolean }[]) => run('members', () => put(`/admin/mailboxes/${mailbox.id}/members`, { members: next }).then(refresh), '成员已保存');

  return (
    <div className="flex flex-col gap-5">
      <Link to="/admin/inboxes" className="-mb-3 flex w-fit items-center gap-1.5 text-[13px] text-muted hover:text-fg">
        <ArrowLeft className="h-3.5 w-3.5" />
        邮箱管理
      </Link>
      <PageHeader
        title={mailbox.address}
        description={`${mailbox.kind === 'shared' ? '共享邮箱' : '个人邮箱'} · 创建于 ${new Date(mailbox.createdAt).toLocaleDateString('zh-CN', { year: 'numeric', month: 'short', day: 'numeric' })} · ${num(mailbox.threads)} 个会话${mailbox.isCatchAll ? ' · 当前域名的兜底邮箱' : ''}`}
      />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader title="常规设置" />
            <div className="grid gap-x-5 gap-y-4 px-5 py-[18px] sm:grid-cols-2">
              <Field label="邮箱地址">
                <Input value={mailbox.address} disabled />
              </Field>
              <Field label="显示名称" id="mdn" hint="使用此邮箱发信时显示的发件人名称。">
                <Input id="mdn" value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
              </Field>
              <Field label="类型" className="sm:col-span-2">
                <ChoiceCards value={kind} onChange={setKind} options={KIND_OPTIONS} />
              </Field>
            </div>
            <div className="flex justify-end border-t border-border px-5 py-3">
              <Button variant="primary" size="sm" loading={busy === 'general'} onClick={() => run('general', () => patch(`/admin/mailboxes/${mailbox.id}`, { displayName, kind }).then(refresh), '已保存')}>
                保存
              </Button>
            </div>
          </Card>

          {mailbox.kind === 'mcp' && (
            <Card>
              <CardHeader
                icon={<Bot className="h-5 w-5" />}
                title="AI MCP 服务器接入"
                description="生成并复制接入提示词发给 AI Agent，即可自动配置并连接此邮箱。"
              />
              <div className="flex flex-wrap gap-2.5 px-5 py-4">
                <Button
                  variant="primary"
                  size="sm"
                  loading={busy === 'mcp-prompt'}
                  onClick={() => run('mcp-prompt', async () => setMcpPrompt(await get<McpPromptInfo>(`/admin/mailboxes/${mailbox.id}/mcp-prompt`)))}
                >
                  查看接入提示词
                </Button>
                <Button
                  size="sm"
                  icon={<RefreshCw className="h-3.5 w-3.5" />}
                  loading={busy === 'mcp-reset'}
                  onClick={() => run('mcp-reset', async () => setMcpPrompt(await post<McpPromptInfo>(`/admin/mailboxes/${mailbox.id}/mcp-token/reset`)), 'MCP 密钥已重置')}
                >
                  重置 MCP 密钥
                </Button>
              </div>
            </Card>
          )}

          <Card>
            <CardHeader title="别名" description="发往这些地址的邮件都会进入此邮箱，回复时也会自动使用对应的别名作为发件地址。系统默认支持加号别名（如 name+anything@）。" />
            {mailbox.aliases.length === 0 ? (
              <div className="flex items-center gap-2.5 border-b border-border px-5 py-3.5 text-[13px] text-muted">
                <AtSign className="h-3.5 w-3.5 text-faint" />
                暂无别名。你可以添加其他地址将邮件投递至此邮箱。
              </div>
            ) : (
              mailbox.aliases.map((a) => (
                <div key={a.id} className="flex h-[46px] items-center gap-2.5 border-b border-border pr-3 pl-5 text-[13px]">
                  <AtSign className="h-3.5 w-3.5 text-faint" />
                  <span className="min-w-0 flex-1 truncate font-medium">{a.address}</span>
                  <IconButton label="移除别名" onClick={() => run('rm', () => del(`/admin/mailboxes/${mailbox.id}/aliases/${a.id}`).then(refresh), '别名已移除')} icon={<X />} className="h-7 w-7 [&>svg]:h-3.5 [&>svg]:w-3.5" />
                </div>
              ))
            )}
            <form
              className="flex gap-2 px-5 py-3.5"
              onSubmit={(e) => {
                e.preventDefault();
                run(
                  'alias',
                  () =>
                    post(`/admin/mailboxes/${mailbox.id}/aliases`, { localPart: alias, domainId: aliasDomain }).then(() => {
                      setAlias('');
                      refresh();
                    }),
                  '别名已添加',
                );
              }}
            >
              <div className="min-w-0 flex-1">
                <AddressInput local={alias} onLocal={setAlias} domainId={aliasDomain} onDomain={setAliasDomain} domains={domains} placeholder="new-alias" />
              </div>
              <Button type="submit" icon={<Plus className="h-3.5 w-3.5" />} loading={busy === 'alias'} disabled={!alias} className="h-9">
                添加别名
              </Button>
            </form>
          </Card>

          <div className="flex flex-wrap items-center gap-4 rounded-xl border border-[color-mix(in_oklch,var(--danger)_30%,var(--border))] bg-surface px-5 py-4">
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold text-danger">删除此邮箱及其所有邮件</div>
              <div className="text-[12.5px] text-muted text-pretty">
                将永久删除 {num(mailbox.threads)} 个会话、所有附件以及 {mailbox.aliases.length} 个别名。如需保留副本，请先前往“设置 → 导入与导出”导出邮件。
              </div>
            </div>
            <Button variant="danger" onClick={() => setConfirmDelete(true)}>
              删除邮箱
            </Button>
          </div>
        </div>

        <Card>
          <CardHeader
            title={
              <>
                成员 <span className="font-normal text-faint">{mailbox.members.length}</span>
              </>
            }
            action={
              <button type="button" className="text-[12.5px] font-medium text-primary-text hover:underline" onClick={() => setEditMembers(true)}>
                {mailbox.members.length ? '编辑' : '添加'}
              </button>
            }
          />
          {mailbox.members.length === 0 && <div className="px-5 py-5 text-[13px] text-muted">暂无成员：目前没有人可以查看此邮箱。</div>}
          {mailbox.members.map((m) => (
            <div key={m.userId} className="flex items-center gap-2.5 border-b border-border py-2.5 pr-3 pl-5 last:border-b-0">
              <Avatar name={m.name} address={m.email} size={30} />
              <div className="min-w-0 flex-1 leading-snug">
                <div className="truncate text-[13px] font-medium">{m.name || m.email}</div>
                <div className="truncate text-xs text-faint">
                  {m.email}
                  {!m.canSend && ' · 只读'}
                </div>
              </div>
              <IconButton
                label="移除成员"
                onClick={() => saveMembers(mailbox.members.filter((x) => x.userId !== m.userId).map((x) => ({ userId: x.userId, canSend: x.canSend })))}
                icon={<X />}
                className="h-7 w-7 [&>svg]:h-3.5 [&>svg]:w-3.5"
              />
            </div>
          ))}
          <p className="px-5 pt-1 pb-4 text-xs text-faint text-pretty">管理员默认无法查看自己未加入的邮箱。</p>
        </Card>
      </div>

      <Dialog
        open={editMembers}
        onClose={() => setEditMembers(false)}
        title="成员"
        description="成员可以阅读此邮箱中的邮件。关闭“允许发信”即可设为只读权限。"
        footer={
          <>
            <Button onClick={() => setEditMembers(false)}>取消</Button>
            <Button
              variant="primary"
              loading={busy === 'members'}
              onClick={async () => {
                await saveMembers(members);
                setEditMembers(false);
              }}
            >
              保存成员
            </Button>
          </>
        }
      >
        <MembersEditor value={members} onChange={setMembers} />
      </Dialog>
      <Dialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        size="sm"
        icon={<Trash2 />}
        tone="danger"
        title={`确定删除 ${mailbox.address} 吗？`}
        description={`此操作将删除该邮箱及其所有邮件：包括 ${num(mailbox.threads)} 个会话、${mailbox.aliases.length} 个别名以及所有标签和过滤规则。操作不可撤销。`}
        footer={
          <>
            <Button onClick={() => setConfirmDelete(false)}>取消</Button>
            <Button
              variant="danger"
              disabled={confirmText.trim().toLowerCase() !== mailbox.address}
              loading={busy === 'delete'}
              onClick={() =>
                run(
                  'delete',
                  () =>
                    del(`/admin/mailboxes/${mailbox.id}?confirm=${encodeURIComponent(confirmText.trim())}`).then(() => {
                      refresh();
                      navigate('/admin/inboxes');
                    }),
                  '邮箱已删除',
                )
              }
            >
              删除邮箱及邮件
            </Button>
          </>
        }
      >
        <Field label="请输入完整邮箱地址以确认删除。" id="confirm-addr">
          <Input id="confirm-addr" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} placeholder={mailbox.address} className="focus:border-danger focus:ring-[color-mix(in_oklch,var(--danger)_25%,transparent)]" />
        </Field>
      </Dialog>
      {mcpPrompt && (
        <McpPromptDialog
          info={mcpPrompt}
          onClose={() => setMcpPrompt(null)}
          onReset={() => run('mcp-reset', async () => setMcpPrompt(await post<McpPromptInfo>(`/admin/mailboxes/${mailbox.id}/mcp-token/reset`)), 'MCP 密钥已重置')}
        />
      )}
    </div>
  );
}
