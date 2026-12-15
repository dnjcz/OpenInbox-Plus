import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { post, errorText } from '../../lib/api';
import { Button } from '../../components/ui/button';
import { Field, Input, PasswordInput } from '../../components/ui/form';
import { Alert } from '../../components/ui/misc';
import { AuthLayout } from './AuthLayout';

// The owner proves control of the deployment with the recovery key, ENCRYPTION_KEY (the app's own inbox can't
// receive a reset link while they're locked out). Other users ask an admin to reset them.
export function RecoverPage() {
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [key, setKey] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await post('/auth/recover', { email, setupKey: key, newPassword: password });
      setDone(true);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout title="找回所有者账号" subtitle="普通成员和管理员请联系管理员重置密码。" footer={<Link to="/login" className="hover:text-fg">返回登录</Link>}>
      {done ? (
        <div className="space-y-4">
          <Alert tone="success" title="密码已重置">所有者账号的双重验证（2FA）已关闭。请登录后前往“账号设置”重新开启。</Alert>
          <Button variant="primary" className="w-full justify-center" onClick={() => navigate('/login')}>
            前往登录
          </Button>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          {error && <Alert tone="danger">{error}</Alert>}
          <Field label="所有者邮箱" id="email">
            <Input id="email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <Field label="恢复密钥" id="key" hint="初始设置时仅显示一次的密钥，即该 Worker 的 ENCRYPTION_KEY 机密环境变量。">
            <PasswordInput id="key" required value={key} onChange={(e) => setKey(e.target.value)} />
          </Field>
          <Field label="新密码" id="password">
            <PasswordInput id="password" autoComplete="new-password" required minLength={10} value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          <Button type="submit" variant="primary" className="w-full justify-center" loading={busy}>
            重置密码
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}
