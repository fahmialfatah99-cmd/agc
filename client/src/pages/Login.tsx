import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import { useAuthStore } from '../stores/auth';
import { Button, Input, Field } from '../components/ui';
import { reconnectSocket } from '../lib/socket';

export function AuthShell({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-full items-center justify-center bg-[radial-gradient(ellipse_at_top,#1e1b4b_0%,#09090b_55%)] p-4">
      <div className="w-full max-w-sm space-y-6 rounded-2xl border border-zinc-800/80 bg-surface-raised/90 p-8 shadow-2xl">
        <div className="space-y-1 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-indigo-500/30 bg-gradient-to-b from-indigo-500/25 to-indigo-600/10 text-indigo-300 shadow-lg shadow-indigo-950/40">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><rect x="4" y="8" width="16" height="12" rx="3"/><path d="M12 8V4m-2 0h4"/><circle cx="9" cy="13.5" r="0.6" fill="currentColor" stroke="none"/><circle cx="15" cy="13.5" r="0.6" fill="currentColor" stroke="none"/><path d="M9 17h6"/></svg>
          </div>
          <h1 className="text-xl font-bold text-zinc-100">{title}</h1>
          <p className="text-sm text-zinc-500">{subtitle}</p>
        </div>
        {children}
      </div>
    </div>
  );
}

export function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const data = await api<{ accessToken: string; user: any }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      }).catch((err: any) => {
        throw new Error(err.issues?.[0]?.message ?? err.message ?? 'Login failed');
      });
      useAuthStore.getState().setSession(data.user, data.accessToken);
      reconnectSocket();
      navigate('/dashboard');
    } catch (err: any) {
      setError(err.message ?? 'Login failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell title="Welcome back" subtitle="Sign in to your agent workspace">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Email">
          <Input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" autoFocus />
        </Field>
        <Field label="Password">
          <Input type="password" required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" />
        </Field>
        {error && <p className="rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-400">{error}</p>}
        <Button type="submit" disabled={busy} className="w-full">{busy ? 'Signing in…' : 'Sign in'}</Button>
      </form>
      <p className="text-center text-sm text-zinc-500">
        No account? <Link to="/register" className="text-indigo-400 hover:underline">Create one</Link>
      </p>
      <p className="rounded-lg border border-zinc-800 bg-black/20 px-3 py-2 text-center text-xs text-zinc-500">
        Demo: <span className="font-mono text-zinc-400">demo@aace.local</span> / <span className="font-mono text-zinc-400">demo12345</span>
      </p>
    </AuthShell>
  );
}

export function RegisterPage() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const data = await api<{ accessToken: string; user: any }>('/auth/register', {
        method: 'POST',
        body: JSON.stringify({ name, email, password }),
      });
      useAuthStore.getState().setSession(data.user, data.accessToken);
      reconnectSocket();
      navigate('/dashboard');
    } catch (err: any) {
      setError(err.issues?.[0]?.message ?? err.message ?? 'Registration failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell title="Create account" subtitle="Build your team of collaborating AI agents">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Name">
          <Input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Ada Lovelace" autoFocus />
        </Field>
        <Field label="Email">
          <Input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
        </Field>
        <Field label="Password" hint="Minimum 8 characters">
          <Input type="password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" />
        </Field>
        {error && <p className="rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-400">{error}</p>}
        <Button type="submit" disabled={busy} className="w-full">{busy ? 'Creating…' : 'Create account'}</Button>
      </form>
      <p className="text-center text-sm text-zinc-500">
        Already registered? <Link to="/login" className="text-indigo-400 hover:underline">Sign in</Link>
      </p>
    </AuthShell>
  );
}
