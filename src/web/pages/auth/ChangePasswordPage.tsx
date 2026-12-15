import { useState, type FormEvent } from 'react';
import { post, errorText } from '../../lib/api';
import { useRefreshSession } from '../../lib/session';
import { Button } from '../../components/ui/button';
import { Field, PasswordInput } from '../../components/ui/form';
import { Alert } from '../../components/ui/misc';
import { PasswordStrength } from '../../components/PasswordStrength';
import { AuthLayout } from './AuthLayout';

export function ChangePasswordPage({ forced }: { forced?: boolean }) {
  const refresh = useRefreshSession();
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (next !== confirm) return setError('两次输入的密码不一致。');
    setBusy(true);
    setError('');
    try {
      await post('/account/password', { next });
      await refresh();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <AuthLayout title="设置新密码" subtitle={forced ? '你的账号使用的是临时密码，请先设置你自己的密码以继续。' : undefined}>
      <form onSubmit={submit} className="space-y-4">
        {error && <Alert tone="danger">{error}</Alert>}
        <Field label="新密码" id="next" hint="至少 10 个字符，推荐使用容易记住的短句。">
          <PasswordInput id="next" autoComplete="new-password" autoFocus required value={next} onChange={(e) => setNext(e.target.value)} />
        </Field>
        <PasswordStrength password={next} />
        <Field label="确认新密码" id="confirm">
          <PasswordInput id="confirm" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </Field>
        <Button type="submit" variant="primary" size="lg" className="w-full justify-center" loading={busy}>
          保存密码
        </Button>
      </form>
    </AuthLayout>
  );
}
