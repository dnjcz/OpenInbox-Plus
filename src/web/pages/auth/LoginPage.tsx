import { useState, type FormEvent } from 'react';
import { Monitor } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { post, errorText } from '../../lib/api';
import { useRefreshSession, useSession } from '../../lib/session';
import { Button } from '../../components/ui/button';
import { Field, Input, PasswordInput } from '../../components/ui/form';
import { Alert } from '../../components/ui/misc';
import { AuthLayout } from './AuthLayout';

export function LoginPage() {
  const { data: session } = useSession();
  const refresh = useRefreshSession();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await post('/auth/login', { email, password });
      await refresh();
      const next = params.get('next');
      navigate(next && next.startsWith('/') && !next.startsWith('//') ? next : '/', { replace: true });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout title={`登录 ${session?.instanceName ?? 'OpenInbox'}`} footer={<Link to="/recover" className="hover:text-fg">所有者无法登录？</Link>}>
      <form onSubmit={submit} className="space-y-4">
        {error && <Alert tone="danger">{error}</Alert>}
        <Field label="邮箱" id="email">
          <Input id="email" type="email" autoComplete="username" autoFocus required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@yourdomain.com" />
        </Field>
        <Field label="密码" id="password">
          <PasswordInput id="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Button type="submit" variant="primary" className="w-full justify-center" size="lg" loading={busy}>
          登录
        </Button>
      </form>
      {typeof navigator !== 'undefined' && !navigator.userAgent.includes('Electron') && (
        <div className="mt-5 flex items-center justify-between gap-3 rounded-lg border border-border bg-surface-2 px-3.5 py-2.5 text-xs">
          <div className="flex items-center gap-2.5 text-muted">
            <Monitor className="h-4 w-4 shrink-0 text-primary-text" />
            <span>推荐使用 Windows 桌面端（支持系统通知与开机自启）</span>
          </div>
          <Link to="/download" className="shrink-0 font-medium text-primary-text hover:underline">
            前往下载
          </Link>
        </div>
      )}
    </AuthLayout>
  );
}
