import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import { zipSync } from 'fflate';
import { CalendarClock, Download, FileUp, Funnel, PenLine, Plus, Tag, Trash, Forward } from 'lucide-react';
import { del, get, patch, post, put, api, errorText } from '../../lib/api';
import { useAction, useInvalidate } from '../../lib/hooks';
import { cleanSignature } from '../../lib/sanitize';
import { cn, downloadBlob } from '../../lib/utils';
import { LABEL_COLORS } from '../../../shared/constants';
import type { Label, Mailbox } from '../../lib/types';
import { Button } from '../../components/ui/button';
import { Checkbox, Field, Input, Select, Switch, Textarea } from '../../components/ui/form';
import { Alert, Card, CardHeader, EmptyState, PageHeader, PageSpinner } from '../../components/ui/misc';
import { Dialog } from '../../components/ui/overlay';
import { labelChip, labelDot } from '../mail/labels';

interface BoxSettings {
  signature: string;
  autoReply: { enabled: boolean; subject: string; body: string; startAt?: number | null; endAt?: number | null } | null;
  forwardTo: string[];
  displayName: string;
  destinations: { address: string; verified: boolean }[];
}

interface Filter {
  id: number;
  name: string;
  conditions: { match?: 'all' | 'any'; from?: string; to?: string; subject?: string; body?: string; hasAttachment?: boolean; isList?: boolean };
  actions: { labelIds?: number[]; folder?: 'inbox' | 'archive' | 'spam' | 'trash'; markRead?: boolean; star?: boolean; forwardTo?: string; neverSpam?: boolean };
  enabled: boolean;
}

export type MailSection = 'signature' | 'auto-reply' | 'forwarding' | 'labels' | 'filters' | 'import-export';

export const MAIL_SECTIONS: { id: MailSection; label: string; description: string }[] = [
  { id: 'signature', label: '邮件签名', description: '设置发件人显示名称，以及撰写新邮件和回复时自动附带的签名。' },
  { id: 'auto-reply', label: '自动回复', description: '收到来信时自动发送回复（例如休假或外出期间）。同一发件人每 4 天最多收到一次，邮件列表不会触发自动回复。' },
  { id: 'forwarding', label: '邮件转发', description: '在本地保留副本的同时，将所有收到的邮件转发至其他邮箱地址。转发通过 Cloudflare 处理，不占用您的发信配额。' },
  { id: 'labels', label: '标签', description: '使用标签整理会话，还可通过收信规则自动添加标签。' },
  { id: 'filters', label: '收信规则', description: '新邮件到达时按顺序自动执行的处理规则。' },
  { id: 'import-export', label: '导入与导出', description: '从其他邮箱导入 .eml 格式邮件，或将当前邮箱中的所有邮件打包导出为 .eml 压缩包。' },
];

// One mail section for one inbox. The inbox comes from ?inbox= so the choice survives switching
// sections.
export function MailboxSettings({ section }: { section: MailSection }) {
  const boxes = useQuery({ queryKey: ['mailboxes'], queryFn: () => get<Mailbox[]>('/mailboxes') });
  const [params, setParams] = useSearchParams();
  const meta = MAIL_SECTIONS.find((s) => s.id === section)!;
  if (boxes.isLoading) return <PageSpinner />;
  if (!boxes.data?.length) return <EmptyState title="暂无可用邮箱">请联系管理员为您分配邮箱访问权限。</EmptyState>;
  const box = boxes.data.find((b) => b.id === Number(params.get('inbox'))) ?? boxes.data[0];
  return (
    <div className="space-y-6">
      <PageHeader
        title={meta.label}
        description={meta.description}
        actions={
          boxes.data.length > 1 && (
            <Select value={box.id} onChange={(e) => setParams({ inbox: e.target.value }, { replace: true })} className="min-w-64" aria-label="选择邮箱">
              {boxes.data.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.address}
                </option>
              ))}
            </Select>
          )
        }
      />
      {section === 'signature' && <Signature box={box} key={box.id} />}
      {section === 'auto-reply' && <AutoReply box={box} key={box.id} />}
      {section === 'forwarding' && <Forwarding box={box} key={box.id} />}
      {section === 'labels' && <Labels box={box} key={box.id} />}
      {section === 'filters' && <Filters box={box} key={box.id} />}
      {section === 'import-export' && <ImportExport box={box} key={box.id} />}
    </div>
  );
}

function useBoxSettings(box: Mailbox, watchPending = false) {
  const q = useQuery({
    queryKey: ['box-settings', box.id],
    queryFn: () => get<BoxSettings>(`/mailboxes/${box.id}/settings`),
    // Forwarding: the owner of a new address clicks the verification link in another tab or app.
    refetchOnWindowFocus: watchPending ? (query) => !!query.state.data?.destinations.some((d) => !d.verified) : false,
  });
  const [s, setS] = useState<BoxSettings | null>(null);
  const { run, busy } = useAction();
  const invalidate = useInvalidate();
  useEffect(() => {
    if (q.data) setS(q.data);
  }, [q.data]);
  const save = (key: string, body: Partial<BoxSettings>, msg: string) =>
    run(key, () => patch(`/mailboxes/${box.id}/settings`, body).then(() => invalidate(['box-settings', box.id], ['mailboxes'])), msg);
  return { s, setS, save, busy };
}

function Signature({ box }: { box: Mailbox }) {
  const { s, setS, save, busy } = useBoxSettings(box);
  if (!s) return <PageSpinner />;
  return (
    <Card>
      <CardHeader icon={<PenLine className="h-5 w-5" />} title="发件人名称与签名" description={box.canSend ? undefined : '您对此邮箱仅有读取权限，无法使用它发送邮件。'} />
      <div className="space-y-4 p-5">
        <Field label="发件人名称">
          <Input value={s.displayName} onChange={(e) => setS({ ...s, displayName: e.target.value })} disabled={!box.canSend} />
        </Field>
        <Field label="邮件签名" hint="支持纯文本或 HTML（例如由签名生成器导出的代码）。表格、图片、链接和样式会保留，脚本与定位属性将被移除。">
          <Textarea value={s.signature} onChange={(e) => setS({ ...s, signature: e.target.value })} rows={4} className="font-mono text-[13px]" disabled={!box.canSend} />
        </Field>
        {s.signature && (
          <div>
            <div className="mb-1.5 text-[12.5px] font-medium">预览</div>
            <div className="rounded-lg border border-border bg-surface-2 p-3 text-[13px]" dangerouslySetInnerHTML={{ __html: cleanSignature(s.signature) }} />
          </div>
        )}
        <div className="flex justify-end">
          <Button variant="primary" disabled={!box.canSend} loading={busy === 'sig'} onClick={() => save('sig', { displayName: s.displayName, signature: cleanSignature(s.signature) }, '已保存')}>
            保存
          </Button>
        </div>
      </div>
    </Card>
  );
}

function AutoReply({ box }: { box: Mailbox }) {
  const { s, setS, save, busy } = useBoxSettings(box);
  if (!s) return <PageSpinner />;
  const reply = s.autoReply ?? { enabled: false, subject: '', body: '' };
  const toLocal = (ms?: number | null) => (ms ? new Date(ms - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : '');
  return (
    <Card>
      <CardHeader
        icon={<CalendarClock className="h-5 w-5" />}
        title="发送自动回复"
        description={reply.enabled ? '已开启，点击保存以应用更改。' : '已关闭'}
        action={<Switch checked={reply.enabled} onChange={(v) => setS({ ...s, autoReply: { ...reply, enabled: v } })} disabled={!box.canSend} label="自动回复" />}
      />
      <div className="space-y-4 p-5">
        <Field label="回复主题" hint="留空则默认使用“Re: <原邮件主题>”。">
          <Input value={reply.subject} onChange={(e) => setS({ ...s, autoReply: { ...reply, subject: e.target.value } })} />
        </Field>
        <Field label="回复内容">
          <Textarea value={reply.body} onChange={(e) => setS({ ...s, autoReply: { ...reply, body: e.target.value } })} rows={4} placeholder="感谢您的来信。我目前外出不在，将于周一返回后尽快回复您。" />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="开始时间（可选）">
            <Input type="datetime-local" value={toLocal(reply.startAt)} onChange={(e) => setS({ ...s, autoReply: { ...reply, startAt: e.target.value ? new Date(e.target.value).getTime() : null } })} />
          </Field>
          <Field label="结束时间（可选）">
            <Input type="datetime-local" value={toLocal(reply.endAt)} onChange={(e) => setS({ ...s, autoReply: { ...reply, endAt: e.target.value ? new Date(e.target.value).getTime() : null } })} />
          </Field>
        </div>
        <p className="text-xs text-muted">自动回复将通过您的发信服务商发送，并计入其发信额度限制。</p>
        <div className="flex justify-end">
          <Button variant="primary" disabled={!box.canSend} loading={busy === 'auto'} onClick={() => save('auto', { autoReply: { ...reply, body: reply.body } }, reply.enabled ? '自动回复已开启' : '已保存')}>
            保存
          </Button>
        </div>
      </div>
    </Card>
  );
}

function Forwarding({ box }: { box: Mailbox }) {
  const { s, setS, save, busy } = useBoxSettings(box, true);
  if (!s) return <PageSpinner />;
  return (
    <Card>
      <CardHeader icon={<Forward className="h-5 w-5" />} title="将副本转发至" />
      <div className="space-y-3 p-5">
        {s.destinations.length === 0 ? (
          <Alert tone="neutral">暂无可用的转发地址。请由管理员在“管理后台 → 系统设置 → 转发地址”中添加并完成验证。</Alert>
        ) : (
          s.destinations.map((d) => (
            <Checkbox
              key={d.address}
              disabled={!d.verified}
              label={d.address}
              hint={d.verified ? undefined : '等待该邮箱所有者点击验证链接'}
              checked={s.forwardTo.includes(d.address)}
              onChange={(v) => setS({ ...s, forwardTo: v ? [...s.forwardTo, d.address] : s.forwardTo.filter((x) => x !== d.address) })}
            />
          ))
        )}
        {s.destinations.length > 0 && (
          <div className="flex justify-end">
            <Button variant="primary" disabled={!box.canSend} loading={busy === 'fwd'} onClick={() => save('fwd', { forwardTo: s.forwardTo }, '转发设置已保存')}>
              保存
            </Button>
          </div>
        )}
      </div>
    </Card>
  );
}

function Labels({ box }: { box: Mailbox }) {
  const [name, setName] = useState('');
  const [color, setColor] = useState<string>('blue');
  const [editing, setEditing] = useState<Label | null>(null);
  const { run } = useAction();
  const invalidate = useInvalidate();
  const refresh = () => invalidate(['mailboxes'], ['threads']);
  return (
    <Card>
      <CardHeader icon={<Tag className="h-5 w-5" />} title="自定义标签" description="点击标签可重命名、更改颜色或删除。" />
      <div className="space-y-4 p-5">
        <div className="flex flex-wrap gap-2">
          {box.labels.length === 0 && <span className="text-[13px] text-muted">暂无标签。</span>}
          {box.labels.map((l) => (
            <button key={l.id} type="button" onClick={() => setEditing(l)} className="label-chip rounded-md px-2.5 py-1 text-xs font-medium" style={labelChip(l.color)}>
              {l.name}
            </button>
          ))}
        </div>
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            run('add', () => post(`/mailboxes/${box.id}/labels`, { name, color }).then(() => { setName(''); refresh(); }), '标签已创建');
          }}
        >
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="新建标签名称" required className="max-w-56" />
          <ColorPicker value={color} onChange={setColor} />
          <Button type="submit" icon={<Plus className="h-4 w-4" />}>
            添加
          </Button>
        </form>
      </div>
      {editing && (
        <Dialog
          open
          onClose={() => setEditing(null)}
          title="编辑标签"
          size="sm"
          footer={
            <>
              <Button variant="ghost" icon={<Trash className="h-4 w-4" />} onClick={() => run('del', () => del(`/labels/${editing.id}`).then(() => { setEditing(null); refresh(); }), '标签已删除')}>
                删除
              </Button>
              <Button variant="primary" onClick={() => run('save', () => patch(`/labels/${editing.id}`, { name: editing.name, color: editing.color }).then(() => { setEditing(null); refresh(); }), '已保存')}>
                保存
              </Button>
            </>
          }
        >
          <div className="space-y-3">
            <Input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
            <ColorPicker value={editing.color} onChange={(c) => setEditing({ ...editing, color: c })} />
          </div>
        </Dialog>
      )}
    </Card>
  );
}

function ColorPicker({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  return (
    <div className="flex items-center gap-1">
      {LABEL_COLORS.map((c) => (
        <button key={c} type="button" onClick={() => onChange(c)} aria-label={c} className={cn('h-6 w-6 rounded-full ring-2 ring-offset-2 ring-offset-surface', value === c ? 'ring-fg' : 'ring-transparent')} style={labelDot(c)} />
      ))}
    </div>
  );
}

function Filters({ box }: { box: Mailbox }) {
  const q = useQuery({ queryKey: ['filters', box.id], queryFn: () => get<Filter[]>(`/mailboxes/${box.id}/filters`) });
  const [editing, setEditing] = useState<Partial<Filter> | null>(null);
  const { run } = useAction();
  const folderNames: Record<string, string> = { inbox: '收件箱', archive: '归档', spam: '垃圾邮件', trash: '回收站' };
  const describe = (f: Filter) => {
    const c = f.conditions;
    const conds = [c.from && `发件人包含“${c.from}”`, c.to && `收件人包含“${c.to}”`, c.subject && `主题包含“${c.subject}”`, c.body && `正文包含“${c.body}”`, c.hasAttachment && '包含附件', c.isList && '来自邮件列表']
      .filter(Boolean)
      .join(c.match === 'any' ? ' 或 ' : ' 且 ');
    const a = f.actions;
    const acts = [
      a.labelIds?.length && `添加标签“${a.labelIds.map((id) => box.labels.find((l) => l.id === id)?.name).filter(Boolean).join('、')}”`,
      a.folder && `移至${folderNames[a.folder] ?? a.folder}`,
      a.markRead && '标为已读',
      a.star && '添加星标',
      a.neverSpam && '永不移入垃圾邮件',
      a.forwardTo && `转发至 ${a.forwardTo}`,
    ]
      .filter(Boolean)
      .join('，');
    return `当满足 ${conds || '…'} → ${acts || '…'}`;
  };
  return (
    <Card>
      <CardHeader icon={<Funnel className="h-5 w-5" />} title="收信规则" action={<Button size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => setEditing({ conditions: { match: 'all' }, actions: {}, enabled: true, name: '' })}>新建规则</Button>} />
      <div className="divide-y divide-border">
        {q.data?.length === 0 && <div className="px-5 py-4 text-[13px] text-muted">暂无收信规则。</div>}
        {q.data?.map((f) => (
          <div key={f.id} className="flex items-center gap-3 px-5 py-3">
            <Switch checked={f.enabled} onChange={(v) => run('t', () => put(`/filters/${f.id}`, { ...f, enabled: v }).then(() => q.refetch()))} />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium">{f.name || '未命名规则'}</div>
              <div className="truncate text-xs text-muted">{describe(f)}</div>
            </div>
            <Button size="xs" variant="ghost" onClick={() => setEditing(f)}>
              编辑
            </Button>
            <Button size="xs" variant="ghost" icon={<Trash className="h-3.5 w-3.5" />} onClick={() => run('d', () => del(`/filters/${f.id}`).then(() => q.refetch()))} />
          </div>
        ))}
      </div>
      {editing && <FilterDialog box={box} filter={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); q.refetch(); }} />}
    </Card>
  );
}

function FilterDialog({ box, filter, onClose, onSaved }: { box: Mailbox; filter: Partial<Filter>; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState<Partial<Filter>>(filter);
  const { run, busy } = useAction();
  const c = f.conditions ?? {};
  const a = f.actions ?? {};
  const setC = (patch: Partial<Filter['conditions']>) => setF({ ...f, conditions: { ...c, ...patch } });
  const setA = (patch: Partial<Filter['actions']>) => setF({ ...f, actions: { ...a, ...patch } });
  const save = () => run('save', () => (f.id ? put(`/filters/${f.id}`, f) : post(`/mailboxes/${box.id}/filters`, f)).then(onSaved), '规则已保存');
  return (
    <Dialog open onClose={onClose} title={f.id ? '编辑规则' : '新建规则'} size="lg" footer={<><Button variant="ghost" onClick={onClose}>取消</Button><Button variant="primary" loading={!!busy} onClick={save}>保存规则</Button></>}>
      <div className="space-y-5">
        <Field label="规则名称">
          <Input value={f.name ?? ''} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="例如：账单与收据" />
        </Field>
        <div className="space-y-3 rounded-lg border border-border p-4">
          <div className="flex items-center gap-2 text-[13px] font-medium">
            当新邮件满足以下
            <Select value={c.match ?? 'all'} onChange={(e) => setC({ match: e.target.value as 'all' | 'any' })} className="h-8 w-auto">
              <option value="all">全部</option>
              <option value="any">任一</option>
            </Select>
            条件时：
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="发件人包含"><Input value={c.from ?? ''} onChange={(e) => setC({ from: e.target.value || undefined })} /></Field>
            <Field label="收件人包含"><Input value={c.to ?? ''} onChange={(e) => setC({ to: e.target.value || undefined })} /></Field>
            <Field label="主题包含"><Input value={c.subject ?? ''} onChange={(e) => setC({ subject: e.target.value || undefined })} /></Field>
            <Field label="正文包含"><Input value={c.body ?? ''} onChange={(e) => setC({ body: e.target.value || undefined })} /></Field>
          </div>
          <div className="flex flex-wrap gap-5">
            <Checkbox label="包含附件" checked={!!c.hasAttachment} onChange={(v) => setC({ hasAttachment: v || undefined })} />
            <Checkbox label="来自邮件列表" checked={!!c.isList} onChange={(v) => setC({ isList: v || undefined })} />
          </div>
        </div>
        <div className="space-y-3 rounded-lg border border-border p-4">
          <div className="text-[13px] font-medium">执行以下操作：</div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="移动到">
              <Select value={a.folder ?? ''} onChange={(e) => setA({ folder: (e.target.value || undefined) as Filter['actions']['folder'] })}>
                <option value="">保留在收件箱</option>
                <option value="archive">归档（跳过收件箱）</option>
                <option value="spam">垃圾邮件</option>
                <option value="trash">回收站</option>
              </Select>
            </Field>
            <Field label="添加标签">
              <Select value={a.labelIds?.[0] ?? ''} onChange={(e) => setA({ labelIds: e.target.value ? [Number(e.target.value)] : undefined })}>
                <option value="">无</option>
                {box.labels.map((l) => (
                  <option key={l.id} value={l.id}>{l.name}</option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="flex flex-wrap gap-5">
            <Checkbox label="标为已读" checked={!!a.markRead} onChange={(v) => setA({ markRead: v || undefined })} />
            <Checkbox label="添加星标" checked={!!a.star} onChange={(v) => setA({ star: v || undefined })} />
            <Checkbox label="永不移入垃圾邮件" checked={!!a.neverSpam} onChange={(v) => setA({ neverSpam: v || undefined })} />
          </div>
        </div>
      </div>
    </Dialog>
  );
}

function ImportExport({ box }: { box: Mailbox }) {
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState('');
  const invalidate = useInvalidate();

  const importFiles = async (files: FileList) => {
    setError('');
    let done = 0;
    let dupes = 0;
    for (const file of Array.from(files)) {
      setProgress(`正在导入第 ${done + 1} / ${files.length} 封邮件…`);
      try {
        const r = await api<{ status: string }>(`/mailboxes/${box.id}/import`, { raw: file, headers: { 'Content-Type': 'message/rfc822' } });
        if (r.status === 'duplicate') dupes++;
      } catch (e) {
        setError(`${file.name}: ${errorText(e)}`);
      }
      done++;
    }
    setProgress(`已将 ${done - dupes} 封邮件导入归档${dupes ? `（跳过 ${dupes} 封已存在的邮件）` : ''}。`);
    invalidate(['threads'], ['mailboxes']);
  };

  const exportAll = async () => {
    setError('');
    const files: Record<string, Uint8Array> = {};
    let after = 0;
    let count = 0;
    try {
      for (;;) {
        const page = await get<{ messages: { id: number; subject: string; sent_at: number }[]; next: number | null }>(`/mailboxes/${box.id}/export?after=${after}`);
        for (const m of page.messages) {
          setProgress(`正在下载第 ${++count} 封邮件…`);
          const res = await fetch(`/api/messages/${m.id}/raw`, { credentials: 'same-origin' });
          if (!res.ok) continue;
          const date = new Date(m.sent_at).toISOString().slice(0, 10);
          const name = `${date}-${m.id}-${(m.subject || 'message').replace(/[^\w -]+/g, '').trim().slice(0, 50)}.eml`;
          files[name] = new Uint8Array(await res.arrayBuffer());
        }
        if (!page.next) break;
        after = page.next;
      }
      setProgress('正在生成 ZIP 压缩包…');
      const zip = zipSync(files, { level: 6 });
      downloadBlob(new Blob([zip as BlobPart], { type: 'application/zip' }), `${box.address}-${new Date().toISOString().slice(0, 10)}.zip`);
      setProgress(`已成功导出 ${count} 封邮件。`);
    } catch (e) {
      setError(errorText(e));
      setProgress(null);
    }
  };

  return (
    <Card>
      <CardHeader icon={<Download className="h-5 w-5" />} title="邮件导入与导出 (.eml)" description="导入的邮件将自动存入“归档”。" />
      <div className="space-y-4 p-5">
        {error && <Alert tone="danger">{error}</Alert>}
        {progress && <Alert tone="neutral">{progress}</Alert>}
        <div className="flex flex-wrap gap-2">
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-border bg-surface-2 px-3.5 py-2 text-sm font-medium hover:bg-surface-3">
            <FileUp className="h-4 w-4" /> 导入 .eml 文件
            <input type="file" accept=".eml,message/rfc822" multiple hidden onChange={(e) => e.target.files && importFiles(e.target.files)} />
          </label>
          <Button icon={<Download className="h-4 w-4" />} onClick={exportAll}>
            导出为 ZIP
          </Button>
        </div>
        <p className="text-xs text-muted">导出操作在您的浏览器中逐封进行，因此在免费套餐下也支持任意容量的邮箱导出。</p>
      </div>
    </Card>
  );
}
