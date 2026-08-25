import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import { useAuthStore } from '../stores/auth';
import { Button, Field, Input } from '../components/ui';

export function ProfilePage() {
  const user = useAuthStore((s) => s.user);
  const setUser = useAuthStore((s) => s.setUser);
  const [name, setName] = useState(user?.name ?? '');
  const [saved, setSaved] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [pwMessage, setPwMessage] = useState('');

  async function changePassword(e: React.FormEvent) {
    e.preventDefault();
    setPwMessage('');
    try {
      await api('/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setPwMessage('✓ Password changed. Other sessions were signed out.');
      setCurrentPassword('');
      setNewPassword('');
    } catch (err: any) {
      setPwMessage(`✗ ${err.message}`);
    }
  }

  return (
    <div className="mx-auto max-w-xl p-6">
      <header className="mb-6 flex items-center justify-between">
        <h1 className="text-lg font-bold text-zinc-100">Profile</h1>
        <Link to="/dashboard"><Button size="sm" variant="ghost">← Dashboard</Button></Link>
      </header>

      <div className="space-y-4 rounded-xl border border-zinc-800 bg-surface-raised p-5">
        <div className="flex items-center gap-3">
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-indigo-600/30 text-xl">🧑</span>
          <div>
            <p className="font-semibold text-zinc-100">{user?.name}</p>
            <p className="text-xs text-zinc-500">{user?.email}</p>
          </div>
        </div>

        <form
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              const updated = await api<{ id: string; email: string; name: string }>('/auth/me', {
                method: 'PUT',
                body: JSON.stringify({ name }),
              });
              setUser(updated);
              setSaved(true);
              setTimeout(() => setSaved(false), 2000);
            } catch (err: any) {
              setSaved(false);
            }
          }}
          className="space-y-3 border-t border-zinc-800 pt-4"
        >
          <Field label="Display name">
            <Input value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Button size="sm" variant="secondary" type="submit">
            {saved ? 'Saved ✓' : 'Save name'}
          </Button>
        </form>

        <form onSubmit={changePassword} className="space-y-3 border-t border-zinc-800 pt-4">
          <Field label="Current password">
            <Input type="password" required value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} />
          </Field>
          <Field label="New password" hint="Minimum 8 characters">
            <Input type="password" required minLength={8} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
          </Field>
          {pwMessage && (
            <p className={`text-xs ${pwMessage.startsWith('✓') ? 'text-emerald-400' : 'text-red-400'}`}>{pwMessage}</p>
          )}
          <div className="flex justify-between">
            <Button
              size="sm"
              variant="ghost"
              className="text-red-400 hover:bg-red-500/10"
              onClick={async () => {
                if (!confirm('Sign out on ALL devices?')) return;
                await api('/auth/logout-all', { method: 'POST' });
                location.href = '/login';
              }}
            >
              Sign out all devices
            </Button>
            <Button size="sm" variant="secondary" type="submit">Change password</Button>
          </div>
        </form>
      </div>
    </div>
  );
}
