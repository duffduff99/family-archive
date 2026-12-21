import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Button, Field, Input } from '../components/ui';
import { api } from '../lib/api';
import { keys } from '../lib/queries';
import type { Me } from '../lib/types';

function AuthShell({ title, subtitle, children }: { title: string; subtitle: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-canvas px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center text-center">
          <img src="/favicon.svg" alt="" className="mb-4 size-14 rounded-2xl shadow-sm" />
          <h1 className="font-serif text-3xl font-semibold tracking-tight">{title}</h1>
          <p className="mt-2 text-sm text-muted">{subtitle}</p>
        </div>
        <div className="rounded-2xl border border-line bg-surface p-6 shadow-sm">{children}</div>
      </div>
    </div>
  );
}

export function LoginPage() {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [params] = useSearchParams();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { user } = await api.post<{ user: Me }>('/api/auth/login', { username, password });
      qc.setQueryData(keys.me, user);
      const next = params.get('next');
      navigate(next && next.startsWith('/') && !next.startsWith('//') ? next : '/', { replace: true });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell title="Family Archive" subtitle="Sign in to see the family tree, photos and letters.">
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Field label="Username">{(id) => <Input id={id} autoComplete="username" autoCapitalize="none" value={username} onChange={(e) => setUsername(e.target.value)} required autoFocus />}</Field>
        <Field label="Password">{(id) => <Input id={id} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />}</Field>
        {error && <p className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p>}
        <Button type="submit" variant="primary" loading={busy} className="mt-1 w-full">
          Sign in
        </Button>
      </form>
    </AuthShell>
  );
}

export function SetupPage() {
  const [form, setForm] = useState({ code: '', username: '', displayName: '', password: '', confirm: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (form.password !== form.confirm) return setError('The two passwords do not match.');
    setBusy(true);
    setError('');
    try {
      const { user } = await api.post<{ user: Me }>('/api/setup', form);
      qc.setQueryData(keys.me, user);
      navigate('/', { replace: true });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell
      title="Welcome"
      subtitle={
        <>
          Create the first admin account. The setup code is printed in the server log
          (<code className="rounded bg-surface-2 px-1">docker logs family-archive</code>).
        </>
      }
    >
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Field label="Setup code">{(id) => <Input id={id} value={form.code} onChange={set('code')} required autoFocus autoComplete="off" className="font-mono" />}</Field>
        <Field label="Your name">{(id) => <Input id={id} value={form.displayName} onChange={set('displayName')} placeholder="e.g. Margaret" />}</Field>
        <Field label="Username">{(id) => <Input id={id} value={form.username} onChange={set('username')} required autoComplete="username" autoCapitalize="none" />}</Field>
        <Field label="Password" hint="At least 10 characters. A short sentence works well.">
          {(id) => <Input id={id} type="password" value={form.password} onChange={set('password')} required minLength={10} autoComplete="new-password" />}
        </Field>
        <Field label="Confirm password">{(id) => <Input id={id} type="password" value={form.confirm} onChange={set('confirm')} required autoComplete="new-password" />}</Field>
        {error && <p className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p>}
        <Button type="submit" variant="primary" loading={busy} className="mt-1 w-full">
          Create admin account
        </Button>
      </form>
    </AuthShell>
  );
}
