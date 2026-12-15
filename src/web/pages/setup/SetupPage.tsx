import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { ArrowLeft, Check, ChevronDown, CircleCheck, CircleDashed, CircleX, Cloud, Download, ExternalLink, KeyRound, LoaderCircle, Mail, RefreshCw, ShieldCheck, Sparkles, TriangleAlert, X } from 'lucide-react';
import { ApiError, errorText, get, post } from '../../lib/api';
import { cn, downloadBlob } from '../../lib/utils';
import { runDomainSetup } from '../../lib/domain-setup';
import { ACCOUNT_TOKENS_URL, tokenTemplateUrl, TOKEN_PERMISSIONS } from '../../../shared/constants';
import type { DomainSetupStep, PermissionCheck, ZoneInspection } from '../../lib/types';
import { LogoMark } from '../../components/Logo';
import { Button } from '../../components/ui/button';
import { Checkbox, Field, Input, PasswordInput, Select } from '../../components/ui/form';
import { Alert, Badge, Card, CopyButton } from '../../components/ui/misc';
import { PasswordStrength } from '../../components/PasswordStrength';

interface Check {
  ok: boolean;
  message: string;
  warning?: boolean;
  pending?: boolean;
}

type KeyState = 'missing' | 'activating' | 'generated' | 'set';

interface SetupStatus {
  setupComplete: boolean;
  checks: {
    database: Check;
    encryptionKey: Check & { state: KeyState };
    cloudflare: Check & { source: 'secret' | 'stored' | null };
    worker: Check & { name?: string; subdomain?: string | null; accountName?: string };
    zones: Check & { count: number };
  };
  permissions: PermissionCheck[];
  // usable: whether the token can manage the zone (null: not checked).
  zones: { id: string; name: string; status: string; usable: boolean | null }[];
}

type Stage = 'checks' | 'admin' | 'domain' | 'done';

export function SetupPage() {
  const [stage, setStage] = useState<Stage>('checks');
  const [claim, setClaim] = useState<{ domainId: number; address: string; domain: string } | null>(null);
  // The generated recovery key, kept only in this page's memory: the server shows it once.
  const [recoveryKey, setRecoveryKey] = useState<string | null>(null);
  // "Check again" also looks for the Worker again instead of using what setup remembered.
  const force = useRef(false);
  const status = useQuery({
    queryKey: ['setup-status'],
    queryFn: () => {
      const refresh = force.current;
      force.current = false;
      return get<SetupStatus>(`/setup/status${refresh ? '?refresh=1' : ''}`);
    },
    retry: false,
    // A new key reaches the Worker within seconds; check until it has.
    refetchInterval: (q) => (q.state.data?.checks.encryptionKey.state === 'activating' ? 2000 : false),
  });
  // A check the owner asked for (not the background polling). It shows for at least a moment, so
  // a fast answer still reads as "checked" instead of nothing happening.
  const [rechecking, setRechecking] = useState(false);
  const recheck = async (refresh?: boolean) => {
    force.current = !!refresh;
    setRechecking(true);
    try {
      await Promise.all([status.refetch(), new Promise((r) => setTimeout(r, 700))]);
    } finally {
      setRechecking(false);
    }
  };

  const steps: { id: Stage; label: string }[] = [
    { id: 'checks', label: '连接 Cloudflare' },
    { id: 'admin', label: '创建管理员账号' },
    { id: 'domain', label: '配置邮件服务' },
  ];
  const current = stage === 'done' ? 3 : steps.findIndex((s) => s.id === stage);

  return (
    <div className="min-h-full bg-bg">
      <div className="mx-auto max-w-2xl px-4 py-10 sm:py-14">
        <div className="mb-8 flex flex-col items-center text-center">
          <LogoMark size={48} />
          <h1 className="mt-4 text-2xl font-semibold tracking-tight">欢迎使用 OpenInbox</h1>
          <p className="mt-1.5 max-w-md text-sm text-muted">运行在你自己的 Cloudflare 账户中，基于自有域名的专属邮件服务。整个设置仅需约两分钟。</p>
        </div>
        <ol className="mb-6 flex items-center justify-center gap-2 text-[13px]">
          {steps.map((s, i) => (
            <li key={s.id} className="flex items-center gap-2">
              <span
                className={cn(
                  'flex h-6 w-6 items-center justify-center rounded-full text-xs font-semibold',
                  i < current ? 'bg-success text-white' : i === current ? 'bg-primary text-primary-fg' : 'bg-surface-3 text-muted',
                )}
              >
                {i < current ? <Check className="h-3.5 w-3.5" /> : i + 1}
              </span>
              <span className={cn('hidden sm:inline', i === current ? 'font-medium text-fg' : 'text-muted')}>{s.label}</span>
              {i < steps.length - 1 && <span className="mx-1 h-px w-6 bg-border-strong sm:w-10" />}
            </li>
          ))}
        </ol>

        {stage === 'checks' && (
          <ChecksStage
            status={status.data}
            checking={rechecking || status.isLoading}
            checkedAt={status.dataUpdatedAt}
            error={status.error}
            refetch={recheck}
            recoveryKey={recoveryKey}
            onRecoveryKey={setRecoveryKey}
            onContinue={() => setStage('admin')}
          />
        )}
        {stage === 'admin' && status.data && (
          <AdminStage
            zones={status.data.zones.filter((z) => z.usable !== false)}
            keyState={status.data.checks.encryptionKey.state}
            onBack={() => setStage('checks')}
            onClaimed={(c) => {
              setClaim(c);
              setStage('domain');
            }}
          />
        )}
        {stage === 'domain' && claim && <DomainStage claim={claim} onDone={() => setStage('done')} />}
        {stage === 'done' && claim && <DoneStage address={claim.address} />}
      </div>
    </div>
  );
}

type StepState = 'locked' | 'active' | 'working' | 'done' | 'warning' | 'error';

// One step of the first screen. Steps unlock in order; each shows a spinner while the server works
// on it.
function SetupStep({ n, title, state, summary, last, children }: { n: number; title: string; state: StepState; summary: ReactNode; last?: boolean; children?: ReactNode }) {
  const done = state === 'done' || state === 'warning';
  return (
    <li className="relative flex gap-4 px-5 py-4 sm:px-6" aria-current={state === 'active' || state === 'working' ? 'step' : undefined}>
      {!last && <span className={cn('absolute top-[46px] -bottom-3 left-[32px] w-0.5 rounded-full sm:left-[36px]', done ? 'bg-success/40' : 'bg-border')} />}
      <span
        className={cn(
          'relative flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-full text-xs font-semibold transition-colors',
          state === 'locked' && 'bg-surface-3 text-faint',
          state === 'active' && 'bg-primary text-primary-fg',
          state === 'working' && 'bg-primary-soft text-primary-text',
          state === 'done' && 'bg-success text-white',
          state === 'warning' && 'bg-warning-soft text-warning',
          state === 'error' && 'bg-danger-soft text-danger',
        )}
      >
        {state === 'working' ? (
          <LoaderCircle className="h-4 w-4 animate-spin" />
        ) : state === 'done' ? (
          <Check className="h-3.5 w-3.5" strokeWidth={3} />
        ) : state === 'warning' ? (
          <TriangleAlert className="h-3.5 w-3.5" />
        ) : state === 'error' ? (
          <X className="h-3.5 w-3.5" strokeWidth={3} />
        ) : (
          n
        )}
      </span>
      <div className="min-w-0 flex-1 pt-[3px]">
        <div className={cn('text-sm font-semibold', state === 'locked' && 'text-faint')}>{title}</div>
        <div className={cn('mt-0.5 text-[13px]', state === 'locked' ? 'text-faint' : state === 'error' ? 'text-danger' : 'text-muted')} aria-live="polite">
          {summary}
        </div>
        {children}
      </div>
    </li>
  );
}

// Appears once something has been running for a while, so a slow Cloudflare call doesn't look stuck.
function SlowNote({ after, children }: { after: number; children: ReactNode }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setShow(true), after * 1000);
    return () => clearTimeout(t);
  }, [after]);
  return show ? <div className="mt-1.5 text-xs text-faint animate-fade-in">{children}</div> : null;
}

function ResultLine({ check, children }: { check: Check; children?: ReactNode }) {
  return (
    <div className="flex gap-2.5 py-1.5">
      {check.ok && !check.warning ? <CircleCheck className="mt-0.5 h-4 w-4 shrink-0 text-success" /> : check.ok ? <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" /> : <CircleX className="mt-0.5 h-4 w-4 shrink-0 text-danger" />}
      <div className="min-w-0 flex-1 text-[13px]">
        <div className={check.ok ? 'text-fg' : 'text-danger'}>{check.message}</div>
        {children}
      </div>
    </div>
  );
}

// While a check runs, step 4 lists what it is looking up.
function PendingLines({ items }: { items: string[] }) {
  return (
    <div className="mt-2 rounded-lg border border-border px-3 py-1">
      {items.map((label) => (
        <div key={label} className="flex items-center gap-2.5 py-1.5 text-[13px] text-muted">
          <LoaderCircle className="h-4 w-4 shrink-0 animate-spin text-primary" />
          {label}
        </div>
      ))}
    </div>
  );
}

function ChecksStage({
  status,
  checking,
  checkedAt,
  error,
  refetch,
  recoveryKey,
  onRecoveryKey,
  onContinue,
}: {
  status?: SetupStatus;
  checking: boolean;
  checkedAt: number;
  error: unknown;
  refetch: (force?: boolean) => Promise<unknown>;
  recoveryKey: string | null;
  onRecoveryKey: (key: string) => void;
  onContinue: () => void;
}) {
  const qc = useQueryClient();
  const [showPerms, setShowPerms] = useState(false);
  const [changingToken, setChangingToken] = useState(false);
  const [replacingKey, setReplacingKey] = useState(false);
  // Which token form is waiting on the server.
  const [connecting, setConnecting] = useState<'token' | 'change' | 'newKey' | null>(null);
  const [keySaved, setKeySaved] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const c = status?.checks;
  const missing = status?.permissions.filter((p) => !p.ok && !p.untested) ?? [];
  const missingRequired = missing.filter((p) => !p.optional);
  const missingOptional = missing.filter((p) => p.optional);
  const untested = status?.permissions.filter((p) => p.untested) ?? [];
  const keyState = c?.encryptionKey.state;
  const activating = keyState === 'activating';
  // A key generated on this page that the owner hasn't confirmed saving yet.
  const freshKey = !!recoveryKey && !keySaved;

  const dbState: StepState = !c || checking ? 'working' : c.database.ok ? 'done' : 'error';
  const cfState: StepState = !c
    ? 'locked'
    : connecting === 'token' || connecting === 'change' || (checking && c.cloudflare.ok)
      ? 'working'
      : !c.database.ok
        ? 'locked'
        : c.cloudflare.ok || activating
          ? 'done'
          : c.cloudflare.source
            ? 'error'
            : 'active';
  const keyStepState: StepState = !c
    ? 'locked'
    : keyState === 'set'
      ? c.encryptionKey.warning
        ? 'warning'
        : 'done'
      : activating || connecting === 'newKey'
        ? 'working'
        : keyState === 'generated'
          ? freshKey
            ? 'active'
            : 'done'
          : 'locked';
  const keyDone = keyStepState === 'done' || keyStepState === 'warning';
  // The recovery key only exists once a token is connected, so its step appears then.
  const showKeyStep = !!c && (c.cloudflare.ok || activating || keyState === 'generated' || connecting === 'newKey');
  const cfDone = cfState === 'done' || (checking && !!c?.cloudflare.ok);
  const findState: StepState =
    !cfDone || !keyDone
      ? 'locked'
      : checking
        ? 'working'
        : !c!.worker.ok || !c!.zones.ok || missingRequired.length
          ? 'error'
          : missingOptional.length
            ? 'warning'
            : 'done';
  const ready = findState === 'done' || findState === 'warning';
  const canChangeToken = !!c && c.cloudflare.ok && c.cloudflare.source === 'stored' && !checking;
  const problems = !c
    ? 0
    : [!c.database.ok, !!c.cloudflare.source && !c.cloudflare.ok, cfDone && keyDone && !c.worker.ok, cfDone && keyDone && !c.zones.ok].filter(Boolean).length +
      (cfDone && keyDone ? missingRequired.length : 0);

  const busy = (form: 'token' | 'change' | 'newKey') => (on: boolean) => setConnecting(on ? form : null);
  const saved = (key: string | null) => {
    if (key) {
      onRecoveryKey(key);
      setKeySaved(false);
    }
    return refetch();
  };

  useEffect(() => {
    if (status?.setupComplete) qc.invalidateQueries({ queryKey: ['session'] });
  }, [status?.setupComplete, qc]);

  if (error && !status) {
    return <Alert tone="danger" title="初始化服务暂不可用" action={<Button size="sm" onClick={() => refetch()}>重试</Button>}>{errorText(error)}</Alert>;
  }

  const permSummary = missingRequired.length
    ? `缺少 ${missingRequired.length} 项必需权限。请在 Cloudflare 中编辑令牌后重新检查。`
    : untested.length
      ? '目前一切正常。账户中添加域名后将自动检查域名级权限。'
      : missingOptional.length
        ? `缺少 ${missingOptional.length} 项可选权限，部分附加功能将不可用。`
        : '该令牌包含 OpenInbox 所需的全部权限。';

  return (
    <div className="space-y-4">
      <Card className="overflow-hidden">
        <ol className="py-1">
          <SetupStep n={1} title="检查当前部署" state={dbState} summary={c && !checking ? c.database.message : '正在检查数据库…'} />

          <SetupStep
            n={2}
            title="连接 Cloudflare"
            state={cfState}
            summary={
              connecting === 'token' || connecting === 'change'
                ? '正在向 Cloudflare 验证令牌并查找当前 Worker…'
                : !c
                  ? '正在等待部署检查完成…'
                  : cfState === 'working'
                    ? '正在向 Cloudflare 验证令牌…'
                    : activating
                      ? '令牌已连接。'
                      : cfState === 'locked'
                        ? 'API 令牌用于让 OpenInbox 为你的域名自动配置电子邮件路由和 DNS 记录。'
                        : c.cloudflare.ok || c.cloudflare.source
                          ? c.cloudflare.message
                          : '请在 Cloudflare 中创建 API 令牌并粘贴到此处。OpenInbox 将使用它为你自动配置电子邮件路由与 DNS，同时验证你对该部署的所有权。'
            }
          >
            {(cfState === 'active' || cfState === 'error' || connecting === 'token') && (
              <TokenForm createsKey={keyState === 'missing'} onBusy={busy('token')} onSaved={saved} />
            )}
            {(connecting === 'token' || connecting === 'change') && <SlowNote after={8}>仍在等待 Cloudflare 响应，可能还需要几秒钟。</SlowNote>}
            {canChangeToken && !changingToken && !connecting && (
              <button type="button" className="mt-1 text-[13px] text-primary-text hover:underline" onClick={() => setChangingToken(true)}>
                更换其他令牌
              </button>
            )}
            {canChangeToken && changingToken && (
              <TokenForm
                onBusy={busy('change')}
                onSaved={async (key) => {
                  await saved(key);
                  setChangingToken(false);
                }}
                onCancel={() => setChangingToken(false)}
              />
            )}
            {c?.cloudflare.ok && c.cloudflare.source === 'secret' && (
              <div className="mt-1 text-xs text-faint">当前来自 CF_API_TOKEN 机密环境变量。如需更换，请前往 Worker 的“设置 → 变量和机密”修改。</div>
            )}
          </SetupStep>

          {showKeyStep && (
            <SetupStep
              n={3}
              title="保存恢复密钥"
              state={keyStepState}
              summary={
                keyState === 'missing' || !c
                  ? '连接 Cloudflare 后将自动为你生成。忘记密码时需要凭此密钥找回账号。'
                  : activating
                    ? '正在将密钥作为 ENCRYPTION_KEY 保存到当前 Worker，通常只需几秒钟。'
                    : freshKey
                      ? '此密钥仅显示这一次。请妥善保存在密码管理器中，下一步需要粘贴确认。'
                      : c.encryptionKey.message
              }
            >
              {activating && <SlowNote after={20}>耗时比平时略长，请保持页面开启，系统会自动继续。</SlowNote>}
              {recoveryKey && (freshKey || showKey) && <RecoveryKey value={recoveryKey} />}
              {freshKey && (
                <Button variant="primary" size="sm" className="mt-3" icon={<Check className="h-4 w-4" />} onClick={() => setKeySaved(true)}>
                  我已妥善保存
                </Button>
              )}
              {recoveryKey && !freshKey && (
                <button type="button" className="mt-1 text-[13px] text-primary-text hover:underline" onClick={() => setShowKey((s) => !s)}>
                  {showKey ? '隐藏密钥' : '再次显示密钥'}
                </button>
              )}
              {!recoveryKey && keyState === 'generated' && !replacingKey && (
                <button type="button" className="mt-1 text-[13px] text-primary-text hover:underline" onClick={() => setReplacingKey(true)}>
                  忘记保存密钥？重新生成一个
                </button>
              )}
              {!recoveryKey && keyState === 'generated' && replacingKey && (
                <TokenForm
                  newKey
                  onBusy={busy('newKey')}
                  onSaved={async (key) => {
                    await saved(key);
                    setReplacingKey(false);
                  }}
                  onCancel={() => setReplacingKey(false)}
                />
              )}
            </SetupStep>
          )}

          <SetupStep
            n={showKeyStep ? 4 : 3}
            title="查找你的域名"
            state={findState}
            last
            summary={
              findState === 'locked'
                ? '查找当前 Worker、账户下的域名以及令牌所拥有的权限。'
                : findState === 'working'
                  ? '正在查询你的 Cloudflare 账户信息…'
                  : findState === 'error'
                    ? '请修复下方问题后重新检查。'
                    : 'OpenInbox 所需的一切均已就绪。'
            }
          >
            {findState === 'working' && <PendingLines items={['正在查找当前 Worker', '正在列出账户下的域名', '正在检查令牌权限']} />}
            {findState === 'working' && <SlowNote after={6}>Cloudflare 响应稍慢，请稍候。</SlowNote>}
            {findState !== 'working' && findState !== 'locked' && (
              <div className="mt-2 rounded-lg border border-border px-3 py-1">
                <ResultLine check={c!.worker} />
                <ResultLine check={c!.zones}>
                  {c!.zones.ok && (
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {status!.zones
                        .filter((z) => z.usable !== false)
                        .map((z) => (
                          <Badge key={z.id}>{z.name}</Badge>
                        ))}
                    </div>
                  )}
                  <NotCovered zones={status!.zones.filter((z) => z.usable === false).map((z) => z.name)} />
                  {!c!.zones.ok && c!.zones.count === 0 && (
                    <a href="https://dash.cloudflare.com/?to=/:account/add-site" target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 text-primary-text hover:underline">
                      在 Cloudflare 中添加域名 <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}
                </ResultLine>
                {!!status?.permissions.length && (
                  <div className="py-1.5">
                    <button type="button" className="flex w-full items-start gap-2.5 text-left text-[13px]" onClick={() => setShowPerms((s) => !s)} aria-expanded={showPerms || missingRequired.length > 0}>
                      {missingRequired.length ? (
                        <CircleX className="mt-0.5 h-4 w-4 shrink-0 text-danger" />
                      ) : missingOptional.length ? (
                        <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
                      ) : (
                        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-success" />
                      )}
                      <span className={cn('flex-1', missingRequired.length ? 'text-danger' : 'text-fg')}>{permSummary}</span>
                      <ChevronDown className={cn('mt-0.5 h-4 w-4 shrink-0 text-muted transition-transform', (showPerms || missingRequired.length > 0) && 'rotate-180')} />
                    </button>
                    {(showPerms || missingRequired.length > 0) && <PermissionList permissions={status.permissions} />}
                  </div>
                )}
              </div>
            )}
          </SetupStep>
        </ol>
      </Card>
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-1">
          <Button variant="ghost" icon={<RefreshCw className="h-4 w-4" />} onClick={() => refetch(true)} loading={checking} disabled={!!connecting || checking}>
            {checking ? '正在检查…' : '重新检查'}
          </Button>
          {!checking && c && (
            <span key={checkedAt} className="flex min-w-0 animate-fade-in items-center gap-1.5 truncate text-xs text-faint" role="status">
              {problems ? <CircleX className="h-3.5 w-3.5 shrink-0 text-danger" /> : <CircleCheck className="h-3.5 w-3.5 shrink-0 text-success" />}
              <span className="truncate">
                {problems ? `发现 ${problems} 个问题` : ready ? '所有检查均已通过' : '未发现问题'} · {new Date(checkedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
              </span>
            </span>
          )}
        </div>
        <Button variant="primary" size="lg" disabled={!ready || checking} onClick={onContinue}>
          继续
        </Button>
      </div>
    </div>
  );
}

// Domains the token can see but not manage (#12): it was limited to the others.
function NotCovered({ zones }: { zones: string[] }) {
  if (!zones.length) return null;
  return (
    <div className="mt-1.5 text-xs text-muted">
      此令牌未涵盖以下域名：{zones.join('、')}。如需使用，请在 Cloudflare 中将其加入令牌的区域资源范围，然后重新检查。
    </div>
  );
}

export function PermissionList({ permissions, compact }: { permissions: PermissionCheck[]; compact?: boolean }) {
  // Two columns of one-line rows; the reason each is needed shows on hover.
  if (compact)
    return (
      <div className="grid gap-x-5 sm:grid-cols-2">
        {permissions.map((p) => (
          <div key={p.key} className="flex h-[30px] items-center gap-2 text-[12.5px]" title={p.why}>
            {p.ok ? <CircleCheck className="h-3.5 w-3.5 shrink-0 text-success" /> : p.untested ? <CircleDashed className="h-3.5 w-3.5 shrink-0 text-faint" /> : p.optional ? <CircleX className="h-3.5 w-3.5 shrink-0 text-faint" /> : <CircleX className="h-3.5 w-3.5 shrink-0 text-danger" />}
            <span className={cn('min-w-0 flex-1 truncate', p.ok ? 'text-fg' : 'text-muted')}>
              {p.name}
              {p.optional && '（可选）'}
            </span>
            <span className="shrink-0 text-[11.5px] text-faint">{p.access}</span>
          </div>
        ))}
      </div>
    );
  return (
    <div className="mt-3 overflow-hidden rounded-lg border border-border">
      {permissions.map((p) => (
        <div key={p.key} className="flex items-center gap-3 border-b border-border px-3 py-2 last:border-0">
          {p.ok ? <Check className="h-4 w-4 text-success" /> : p.untested ? <CircleDashed className="h-4 w-4 text-faint" /> : p.optional ? <TriangleAlert className="h-4 w-4 text-warning" /> : <CircleX className="h-4 w-4 text-danger" />}
          <div className="min-w-0 flex-1">
            <div className="text-[13px]">
              <span className="text-muted">{p.scope} →</span> <span className="font-medium">{p.name}</span> <span className="text-muted">· {p.access}</span>
              {p.optional && <span className="ml-1.5 text-xs text-faint">（可选）</span>}
            </div>
            <div className="text-xs text-muted">
              {p.why}
              {p.untested && <span className="text-faint"> · 添加域名后检查</span>}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

// The recovery key the deploy used to ask for: shown once, right after connecting the token
// generated it.
function RecoveryKey({ value }: { value: string }) {
  return (
    <div className="mt-3 space-y-3 rounded-lg border border-warning/40 bg-warning-soft p-4">
      <div className="flex items-start gap-2 text-[13px]">
        <KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
        <div>
          <div className="font-medium text-fg">请立即保存你的恢复密钥</div>
          <div className="mt-0.5 text-muted">
            此密钥仅显示这一次。下一步需要粘贴确认，日后如果忘记密码也需要凭它找回访问权限。请将其妥善保存在密码管理器中。
          </div>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <code data-testid="recovery-key" className="min-w-0 flex-1 break-all rounded-md border border-border bg-surface px-3 py-2 font-mono text-[13px] select-all">
          {value}
        </code>
        <div className="flex gap-1">
          <CopyButton text={value} />
          <button
            type="button"
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-muted hover:bg-surface-2 hover:text-fg"
            onClick={() =>
              downloadBlob(
                new Blob([`OpenInbox 恢复密钥 (ENCRYPTION_KEY) - ${location.host}\n\n${value}\n`], { type: 'text/plain' }),
                'openinbox-recovery-key.txt',
              )
            }
          >
            <Download className="h-3.5 w-3.5" /> 下载
          </button>
        </div>
      </div>
    </div>
  );
}

function TokenForm({
  onSaved,
  onBusy,
  onCancel,
  newKey = false,
  createsKey = false,
}: {
  onSaved: (recoveryKey: string | null) => Promise<unknown>;
  onBusy?: (busy: boolean) => void;
  onCancel?: () => void;
  newKey?: boolean;
  createsKey?: boolean;
}) {
  const [token, setToken] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [showPerms, setShowPerms] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    onBusy?.(true);
    setError('');
    try {
      const r = await post<{ recoveryKey: string | null }>('/setup/token', { token, newKey });
      // Stay busy until the page has the new status, so the step doesn't flash back to the form.
      await onSaved(r.recoveryKey);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
      onBusy?.(false);
    }
  };
  const paste = (
    <div className="flex flex-wrap gap-2">
      <Input
        type="password"
        aria-label="Cloudflare API 令牌"
        placeholder="粘贴你的 API 令牌"
        className="min-w-0 flex-1 basis-56"
        value={token}
        onChange={(e) => setToken(e.target.value)}
        disabled={busy}
        required
      />
      <Button type="submit" variant="primary" loading={busy}>
        {busy ? '正在验证…' : '连接'}
      </Button>
      {onCancel && (
        <Button type="button" variant="ghost" onClick={onCancel} disabled={busy}>
          取消
        </Button>
      )}
    </div>
  );
  return (
    <form onSubmit={submit} className="mt-3 rounded-lg border border-border bg-surface-2 p-3.5 sm:p-4">
      {newKey ? (
        <div className="space-y-3">
          <p className="text-[13px] text-muted">请再次粘贴你的 Cloudflare API 令牌以验证此部署归你所有。新生成的恢复密钥将替换旧密钥。</p>
          {paste}
        </div>
      ) : (
        <ol className="space-y-4">
          <li className="flex gap-3">
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-surface text-[11px] font-semibold text-muted ring-1 ring-border">1</span>
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-medium">创建令牌</div>
              <div className="mt-0.5 text-[12.5px] text-muted">点击下方链接将打开已预填所需权限的 Cloudflare 页面。请选择你的账户和域名，创建令牌并复制。</div>
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                <a href={tokenTemplateUrl()} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-[13px] font-medium text-primary-fg hover:bg-primary-hover">
                  <Cloud className="h-4 w-4" /> 创建令牌 <ExternalLink className="h-3.5 w-3.5" />
                </a>
                <button type="button" className="inline-flex items-center gap-1 text-[12.5px] text-muted hover:text-fg" onClick={() => setShowPerms((s) => !s)} aria-expanded={showPerms}>
                  查看所需权限 <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', showPerms && 'rotate-180')} />
                </button>
                <a href={ACCOUNT_TOKENS_URL} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[12.5px] text-muted hover:text-fg">
                  API 令牌管理页 <ExternalLink className="h-3 w-3" />
                </a>
              </div>
              {showPerms && (
                <ul className="mt-2.5 grid gap-x-4 gap-y-0.5 text-xs text-muted sm:grid-cols-2">
                  {TOKEN_PERMISSIONS.map((p) => (
                    <li key={p.key}>
                      {p.scope} · {p.name} · {p.access}
                      {p.optional && '（可选）'}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </li>
          <li className="flex gap-3">
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-surface text-[11px] font-semibold text-muted ring-1 ring-border">2</span>
            <div className="min-w-0 flex-1 space-y-2">
              <div>
                <div className="text-[13px] font-medium">粘贴到此处</div>
                <div className="mt-0.5 text-[12.5px] text-muted">
                  令牌将加密存储，且不会再次显示。{createsKey && ' 连接成功后还将为你生成恢复密钥。'}
                </div>
              </div>
              {paste}
            </div>
          </li>
        </ol>
      )}
      {error && (
        <div className="mt-3">
          <Alert tone="danger">{error}</Alert>
        </div>
      )}
    </form>
  );
}

function AdminStage({
  zones,
  keyState,
  onBack,
  onClaimed,
}: {
  zones: SetupStatus['zones'];
  keyState: KeyState;
  onBack: () => void;
  onClaimed: (c: { domainId: number; address: string; domain: string }) => void;
}) {
  const [zoneId, setZoneId] = useState(zones.find((z) => z.status === 'active')?.id ?? zones[0]?.id ?? '');
  const [localPart, setLocalPart] = useState('admin');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [setupKey, setSetupKey] = useState('');
  const [replaceMx, setReplaceMx] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const zone = zones.find((z) => z.id === zoneId);
  const inspection = useQuery({ queryKey: ['zone', zoneId], queryFn: () => get<ZoneInspection>(`/setup/zones/${zoneId}`), enabled: !!zoneId, retry: false });
  const mx = inspection.data;
  const needsConfirm = mx?.mxState === 'other';

  useEffect(() => setReplaceMx(false), [zoneId]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (password !== confirm) return setError('两次输入的密码不一致。');
    if (needsConfirm && !replaceMx) return setError(`请勾选确认由 OpenInbox 接管 ${zone?.name} 的邮件服务。`);
    setBusy(true);
    setError('');
    try {
      const r = await post<{ domainId: number }>('/setup/claim', { zoneId, localPart, displayName: name, password, setupKey, replaceMx });
      onClaimed({ domainId: r.domainId, address: `${localPart.toLowerCase()}@${zone?.name}`, domain: zone?.name ?? '' });
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <Card className="p-6">
      <form onSubmit={submit} className="space-y-5">
        <div>
          <h2 className="text-base font-semibold">创建管理员邮箱</h2>
          <p className="mt-1 text-[13px] text-muted">此地址将作为你的首个邮箱和登录账号。稍后你可以添加更多域名、邮箱和成员。</p>
        </div>
        {error && <Alert tone="danger">{error}</Alert>}
        <Field label="域名" id="zone">
          <Select id="zone" value={zoneId} onChange={(e) => setZoneId(e.target.value)}>
            {zones.map((z) => (
              <option key={z.id} value={z.id}>
                {z.name}
                {z.status !== 'active' ? ` (${z.status})` : ''}
              </option>
            ))}
          </Select>
        </Field>
        {inspection.isLoading && (
          <div className="flex items-center gap-2 text-[13px] text-muted">
            <LoaderCircle className="h-4 w-4 animate-spin" /> 正在检查 {zone?.name} 当前的邮件路由配置…
          </div>
        )}
        {mx && mx.mxState === 'none' && <Alert tone="success">{mx.name} 目前尚未配置邮件接收，OpenInbox 将自动完成设置。</Alert>}
        {mx && mx.mxState === 'cloudflare' && <Alert tone="success">{mx.name} 已启用 Cloudflare 电子邮件路由，OpenInbox 将接管其邮件路由。</Alert>}
        {mx && mx.mxState === 'other' && (
          <Alert tone="warning" title={`${mx.name} 当前使用其他邮件服务`}>
            <div>当前 MX 记录指向 {mx.mx.map((m) => m.host).join(', ')}。继续操作将替换这些记录，使发往 {mx.name} 的所有邮件改由 OpenInbox 接收。</div>
            <div className="mt-2">
              <Checkbox checked={replaceMx} onChange={setReplaceMx} label={`确认将 ${mx.name} 的邮件迁移至 OpenInbox`} />
            </div>
          </Alert>
        )}
        {mx && mx.conflicts.length > 0 && (
          <Alert tone="neutral" title="现有路由规则">
            {mx.conflicts.map((c) => c.address).join('、')} 在电子邮件路由中已有独立规则，将继续绕过 OpenInbox。你稍后可以在域名管理页禁用这些规则。
          </Alert>
        )}
        {inspection.error ? <Alert tone="danger">{errorText(inspection.error)}</Alert> : null}
        <Field label="你的邮箱地址" id="local">
          <div className="flex items-center overflow-hidden rounded-lg border border-border bg-surface focus-within:border-primary focus-within:ring-3 focus-within:ring-[var(--ring)]">
            <input id="local" className="h-9 min-w-0 flex-1 bg-transparent px-3 text-sm outline-none" value={localPart} onChange={(e) => setLocalPart(e.target.value.trim())} required />
            <span className="border-l border-border bg-surface-2 px-3 py-2 text-sm text-muted">@{zone?.name}</span>
          </div>
        </Field>
        <Field label="你的姓名" id="name" hint="将作为你发送邮件时显示的发件人名称。">
          <Input id="name" value={name} onChange={(e) => setName(e.target.value)} required placeholder="例如：张三" />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="密码" id="password">
            <PasswordInput id="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={10} />
          </Field>
          <Field label="确认密码" id="confirm">
            <PasswordInput id="confirm" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
          </Field>
        </div>
        <PasswordStrength password={password} />
        <div className="rounded-lg border border-border bg-surface-2 p-4">
          <Field
            label={
              <span className="inline-flex items-center gap-1.5">
                <KeyRound className="h-4 w-4 text-primary" /> 恢复密钥
              </span>
            }
            id="key"
            hint={
              keyState === 'set'
                ? '请粘贴为此 Worker 配置的 ENCRYPTION_KEY，以验证你对该部署的所有权。'
                : '请粘贴上一步生成的恢复密钥以确认你已妥善保存。如果已丢失，请返回上一步重新生成。'
            }
          >
            <PasswordInput id="key" value={setupKey} onChange={(e) => setSetupKey(e.target.value)} required placeholder={keyState === 'set' ? 'ENCRYPTION_KEY' : '恢复密钥'} />
          </Field>
        </div>
        <div className="flex items-center justify-between pt-1">
          <Button variant="ghost" icon={<ArrowLeft className="h-4 w-4" />} onClick={onBack}>
            上一步
          </Button>
          <Button type="submit" variant="primary" size="lg" loading={busy} disabled={!zoneId || inspection.isLoading}>
            {busy ? '正在创建账号…' : '创建并开始配置'}
          </Button>
        </div>
      </form>
    </Card>
  );
}

function DomainStage({ claim, onDone }: { claim: { domainId: number; address: string; domain: string }; onDone: () => void }) {
  const [steps, setSteps] = useState<DomainSetupStep[]>([]);
  const [error, setError] = useState('');
  const [running, setRunning] = useState(false);

  const run = useMemo(
    () => async () => {
      setRunning(true);
      setError('');
      try {
        const r = await runDomainSetup(claim.domainId, setSteps);
        if (r.done) onDone();
        else if (r.error) setError(r.error);
      } catch (err) {
        setError(err instanceof ApiError ? err.message : errorText(err));
      } finally {
        setRunning(false);
      }
    },
    [claim.domainId, onDone],
  );

  // Start once (StrictMode runs effects twice in development).
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    run();
  }, [run]);

  const shown: DomainSetupStep[] = steps.length
    ? steps
    : [
        { id: 'routing', label: '开启电子邮件路由', status: 'pending' },
        { id: 'catchall', label: '将域名下的所有邮件路由至 OpenInbox', status: 'pending' },
        { id: 'dmarc', label: '添加 DMARC 记录', status: 'pending' },
        { id: 'verify', label: '验证邮件接收状态', status: 'pending' },
      ];
  const firstPending = shown.findIndex((s) => s.status !== 'done' && s.status !== 'skipped');

  return (
    <Card className="p-6">
      <h2 className="text-base font-semibold">正在配置 {claim.domain}</h2>
      <p className="mt-1 text-[13px] text-muted">你的账号 {claim.address} 已创建就绪，正在通过 Cloudflare API 配置域名。</p>
      <div className="mt-5 space-y-3">
        {shown.map((s, i) => (
          <div key={s.id} className="flex gap-3">
            <div className="mt-0.5">
              {s.status === 'done' ? (
                <CircleCheck className="h-5 w-5 text-success" />
              ) : s.status === 'error' ? (
                <CircleX className="h-5 w-5 text-danger" />
              ) : i === firstPending && running ? (
                <LoaderCircle className="h-5 w-5 animate-spin text-primary" />
              ) : (
                <div className="h-5 w-5 rounded-full border-2 border-border-strong" />
              )}
            </div>
            <div>
              <div className="text-sm font-medium">{s.label}</div>
              {s.message && <div className={cn('text-[13px]', s.status === 'error' ? 'text-danger' : 'text-muted')}>{s.message}</div>}
            </div>
          </div>
        ))}
      </div>
      {error && (
        <div className="mt-5 space-y-3">
          <Alert tone="danger" title="配置中断">
            {error}
          </Alert>
          <div className="flex gap-2">
            <Button variant="primary" icon={<RefreshCw className="h-4 w-4" />} onClick={run} loading={running}>
              重试
            </Button>
            <Button variant="ghost" onClick={onDone}>
              暂时跳过
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}

function DoneStage({ address }: { address: string }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  // Navigate first: once the session refreshes, the setup routes are replaced by the app.
  const go = () => {
    navigate('/admin?welcome=1', { replace: true });
    qc.invalidateQueries({ queryKey: ['session'] });
  };
  return (
    <Card className="p-8 text-center">
      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-success-soft">
        <Sparkles className="h-7 w-7 text-success" />
      </div>
      <h2 className="mt-4 text-lg font-semibold">一切就绪</h2>
      <p className="mx-auto mt-1.5 max-w-md text-sm text-muted">
        发往 <span className="font-medium text-fg">{address}</span> 的邮件现在都会进入 OpenInbox。接下来，请连接一个发信服务商（Resend、Brevo、Mailjet、Cloudflare 或 SMTP），以便发送和回复邮件。
      </p>
      <div className="mt-6 flex justify-center gap-2">
        <Button variant="primary" size="lg" icon={<Mail className="h-4 w-4" />} onClick={go}>
          进入管理后台
        </Button>
      </div>
    </Card>
  );
}
