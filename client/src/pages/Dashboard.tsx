import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import { useProjects, useCreateProject, useDeleteProject } from '../api/hooks';
import { useAuthStore } from '../stores/auth';
import { Badge, Button, EmptyState, Field, Input, Modal, Textarea, timeAgo } from '../components/ui';
import { IconBot, IconChat, IconFolder, IconLogout, IconPlus, IconSettings, IconTasks, IconUser } from '../components/icons';

export function DashboardPage() {
  const { data: projects, isLoading } = useProjects();
  const user = useAuthStore((s) => s.user);
  const createProject = useCreateProject();
  const deleteProject = useDeleteProject();
  const navigate = useNavigate();
  const [showNew, setShowNew] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');

  async function create(e: React.FormEvent) {
    e.preventDefault();
    const p = await createProject.mutateAsync({ name, description: description || undefined });
    setShowNew(false);
    setName('');
    setDescription('');
    navigate(`/project/${p.id}`);
  }

  return (
    <div className="mx-auto max-w-6xl p-6">
      <header className="mb-8 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <IconBot size={26} className="text-indigo-400" />
          <div>
            <h1 className="text-lg font-bold text-zinc-100">AI Agent Collaboration Environment</h1>
            <p className="text-xs text-zinc-500">Signed in as {user?.email}</p>
          </div>
        </div>
        <nav className="flex items-center gap-2">
          <Link to="/settings"><Button variant="ghost" size="sm"><IconSettings size={14} /> Providers</Button></Link>
          <Link to="/profile"><Button variant="ghost" size="sm"><IconUser size={14} /> Profile</Button></Link>
          <Button
            variant="outline"
            size="sm"
            onClick={async () => {
              await api('/auth/logout', { method: 'POST' });
              location.reload();
            }}
          >
            <IconLogout size={14} /> Sign out
          </Button>
        </nav>
      </header>

      <div className="mb-4 flex items-center justify-between">
        <h2 className="font-semibold text-zinc-200">Your Projects</h2>
        <Button size="sm" onClick={() => setShowNew(true)}><IconPlus size={13} /> New Project</Button>
      </div>

      {isLoading ? (
        <p className="text-sm text-zinc-500">Loading…</p>
      ) : !projects?.length ? (
        <EmptyState
          icon={<IconFolder size={26} />}
          title="No projects yet"
          subtitle="A project is a workspace where your AI agents collaborate: shared chat, files, tasks and memory."
          action={<Button onClick={() => setShowNew(true)} className="mt-2">Create your first project</Button>}
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {projects.map((p) => (
            <div key={p.id} className="group flex flex-col rounded-xl border border-zinc-800 bg-surface-raised p-5 shadow-sm transition-all hover:-translate-y-0.5 hover:border-zinc-700 hover:shadow-lg hover:shadow-black/30">
              <button className="text-left" onClick={() => navigate(`/project/${p.id}`)}>
                <h3 className="font-semibold text-zinc-100 group-hover:text-indigo-300">{p.name}</h3>
                <p className="mt-1 line-clamp-2 min-h-[32px] text-xs text-zinc-500">{p.description || 'No description'}</p>
              </button>
              <div className="mt-3 flex flex-wrap gap-1.5 text-[11px] text-zinc-400">
                <Badge><IconBot size={10} /> {p._count?.agents ?? 0} agents</Badge>
                <Badge><IconChat size={10} /> {p._count?.conversations ?? 0} chats</Badge>
                <Badge><IconTasks size={10} /> {p._count?.tasks ?? 0} tasks</Badge>
              </div>
              {p.recentActivity && p.recentActivity.length > 0 && (
                <p className="mt-3 truncate text-[11px] text-zinc-600" title={`${p.recentActivity[0].action} · ${timeAgo(p.recentActivity[0].createdAt)}`}>
                  Last: {p.recentActivity[0].action} · {timeAgo(p.recentActivity[0].createdAt)}
                </p>
              )}
              <div className="mt-4 flex gap-2">
                <Button size="sm" variant="secondary" onClick={() => navigate(`/project/${p.id}`)} className="flex-1">Open</Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-red-400 hover:bg-red-500/10"
                  onClick={() => {
                    if (confirm(`Delete "${p.name}" with all agents, chats and files?`)) deleteProject.mutate(p.id);
                  }}
                >
                  Delete
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal open={showNew} onClose={() => setShowNew(false)} title="Create project">
        <form onSubmit={create} className="space-y-4">
          <Field label="Name">
            <Input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Research Team Alpha" autoFocus />
          </Field>
          <Field label="Description (optional)">
            <Textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What should this team work on?" />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setShowNew(false)}>Cancel</Button>
            <Button type="submit" disabled={createProject.isPending}>{createProject.isPending ? 'Creating…' : 'Create'}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
