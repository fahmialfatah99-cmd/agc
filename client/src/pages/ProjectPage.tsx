import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { getSocket } from '../lib/socket';
import {
  useAgents,
  useDeleteAgent,
  useProject,
  useToggleAgent,
  useUpdateProject,
} from '../api/hooks';
import { Avatar } from '../components/Avatar';
import { AgentModal } from '../components/AgentModal';
import { ChatPanel } from '../components/ChatPanel';
import { FilesTab } from '../components/FilesTab';
import { TasksTab } from '../components/TasksTab';
import { ActivityTab } from '../components/ActivityTab';
import type { ProjectSettings } from '../api/types';
import { Badge, Button, Field, Modal, Select, cn } from '../components/ui';

import { IconActivity, IconChat, IconCheck, IconFolder } from '../components/icons';
const TABS = [
  { key: 'chat', label: 'Chat', Icon: IconChat },
  { key: 'files', label: 'Files', Icon: IconFolder },
  { key: 'tasks', label: 'Tasks', Icon: IconCheck },
  { key: 'activity', label: 'Activity', Icon: IconActivity },
] as const;

export function ProjectPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const { data: project } = useProject(projectId);
  const navigate = useNavigate();

  if (!projectId) return null;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex items-center justify-between border-b border-zinc-800 px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-3">
          <Link to="/dashboard" className="rounded p-1 text-zinc-400 hover:bg-surface-hover hover:text-zinc-200">←</Link>
          <h1 className="truncate font-semibold text-zinc-100">{project?.name ?? '…'}</h1>
          {project?.settings?.orchestrator_type && (
            <Badge tone="indigo">{project.settings.orchestrator_type.replace(/_/g, ' ')}</Badge>
          )}
        </div>
        <nav className="flex items-center gap-2">
          <Link to="/dashboard"><Button size="sm" variant="ghost">Dashboard</Button></Link>
          <Button size="sm" variant="ghost" onClick={() => navigate('/settings')}>Providers</Button>
        </nav>
      </header>
      {!project ? null : <ProjectBody projectId={projectId} project={project} />}
    </div>
  );
}

function ProjectBody({ projectId }: { projectId: string; project: any }) {
  // socket room subscription for all tabs
  useEffect(() => {
    const socket = getSocket();
    socket.emit('subscribe', { projectId });
    return () => {
      socket.emit('unsubscribe', { projectId });
    };
  }, [projectId]);

  const [tab, setTab] = useState<(typeof TABS)[number]['key']>('chat');
  return (
    <>
      <div className="flex gap-1 border-b border-zinc-800 px-4">
        {TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={cn(
              '-mb-px flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm transition-colors',
              tab === t.key ? 'border-indigo-500 text-indigo-300' : 'border-transparent text-zinc-400 hover:text-zinc-200'
            )}
          >
            <t.Icon size={14} />
            {t.label}
          </button>
        ))}
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-[240px_1fr]">
        <AgentsSidebar projectId={projectId} />
        <main className="min-h-0 overflow-hidden">
          {tab === 'chat' && <ChatPanel projectId={projectId} />}
          {tab === 'files' && <FilesTab projectId={projectId} />}
          {tab === 'tasks' && <TasksTab projectId={projectId} />}
          {tab === 'activity' && <ActivityTab projectId={projectId} />}
        </main>
      </div>
    </>
  );
}

function AgentsSidebar({ projectId }: { projectId: string }) {
  const { data: agents, isLoading } = useAgents(projectId);
  const toggle = useToggleAgent(projectId);
  const deleteAgent = useDeleteAgent(projectId);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { data: project } = useProject(projectId);
  const updateProject = useUpdateProject(projectId);

  return (
    <aside className="flex min-h-0 flex-col overflow-y-auto border-r border-zinc-800">
      <div className="flex items-center justify-between px-3 py-3">
        <h2 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">Agents</h2>
        <button
          onClick={() => setSettingsOpen(true)}
          title="Collaboration settings"
          className="rounded p-1 text-zinc-500 hover:bg-surface-hover hover:text-zinc-200"
        >
          🎛️
        </button>
      </div>

      <div className="space-y-1 px-2">
        {(agents ?? []).map((a) => (
          <div
            key={a.id}
            className={cn(
              'group flex items-center gap-2 rounded-lg px-2 py-1.5 transition-colors hover:bg-surface-hover',
              !a.isActive && 'opacity-40'
            )}
          >
            <button className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={() => setEditing(a)}>
              <Avatar name={a.name} url={a.avatarUrl} size={26} />
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium text-zinc-200">{a.name}</span>
                <span className="block truncate text-[10px] text-zinc-500">{a.role || a.model.split('/').pop()}</span>
              </span>
            </button>
            <div className="hidden shrink-0 gap-0.5 group-hover:flex">
              <button
                title={a.isActive ? 'Deactivate' : 'Activate'}
                onClick={() => toggle.mutate(a.id)}
                className="rounded p-1 text-[10px] text-zinc-500 hover:bg-black/40 hover:text-zinc-200"
              >
                {a.isActive ? '⏸' : '▶'}
              </button>
              <button
                title="Delete"
                onClick={() => confirm(`Delete ${a.name}?`) && deleteAgent.mutate(a.id)}
                className="rounded p-1 text-[10px] text-red-400/70 hover:bg-red-500/10 hover:text-red-400"
              >
                ✕
              </button>
            </div>
            {a.isActive && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500 group-hover:hidden" />}
          </div>
        ))}
        {isLoading && <p className="px-2 py-3 text-xs text-zinc-600">Loading…</p>}
        {!isLoading && !agents?.length && (
          <p className="rounded-lg bg-indigo-500/10 px-3 py-2 text-[11px] leading-relaxed text-indigo-300/80">
            No agents yet. Add your first agent to start collaborating.
          </p>
        )}
      </div>

      <div className="mt-2 px-2 pb-3">
        <Button size="sm" variant="secondary" className="w-full" onClick={() => { setEditing(null); setModalOpen(true); }}>
          + New agent
        </Button>
      </div>

      <AgentModal
        projectId={projectId}
        open={modalOpen || Boolean(editing)}
        editing={editing}
        onClose={() => {
          setModalOpen(false);
          setEditing(null);
        }}
      />

      <Modal open={settingsOpen} onClose={() => setSettingsOpen(false)} title="Collaboration settings">
        <OrchestrationForm
          settings={project?.settings ?? {}}
          onSave={async (s) => {
            await updateProject.mutateAsync({ settings: s });
            setSettingsOpen(false);
          }}
        />
      </Modal>
    </aside>
  );
}

function OrchestrationForm({
  settings,
  onSave,
}: {
  settings: ProjectSettings;
  onSave: (s: ProjectSettings) => void;
}) {
  const [form, setForm] = useState<ProjectSettings>({ ...settings });
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSave(form);
      }}
      className="space-y-4"
    >
      <Field label="Orchestrator mode" hint="How agents take turns in group conversations.">
        <Select value={form.orchestrator_type ?? 'round_robin'} onChange={(e: any) => setForm({ ...form, orchestrator_type: e.target.value })}>
          <option value="round_robin">Round-robin (turn-taking)</option>
          <option value="moderator">Moderator (coordinator decides)</option>
          <option value="free_for_all">Free-for-all (all respond)</option>
        </Select>
      </Field>
      <Field label={`Max turns per message: ${form.max_turns ?? 3}`} hint="Safety budget — stops runaway loops.">
        <input
          type="range"
          min={1}
          max={12}
          value={form.max_turns ?? 3}
          onChange={(e) => setForm({ ...form, max_turns: parseInt(e.target.value, 10) })}
          className="w-full accent-indigo-500"
        />
      </Field>
      <label className="flex items-start gap-2 rounded-lg border border-zinc-800 p-3 text-sm text-zinc-300">
        <input
          type="checkbox"
          checked={Boolean(form.allow_agent_to_agent)}
          onChange={(e) => setForm({ ...form, allow_agent_to_agent: e.target.checked })}
          className="mt-0.5 accent-indigo-500"
        />
        <span>
          Agent-to-agent chaining
          <span className="block text-xs text-zinc-500">After an agent responds, another agent may reply to it (uses more tokens).</span>
        </span>
      </label>
      <Field label={`Summary threshold: ${form.summary_threshold ?? 20}`} hint="Messages before long-term memory summarization kicks in.">
        <input
          type="range"
          min={10}
          max={50}
          step={2}
          value={form.summary_threshold ?? 20}
          onChange={(e) => setForm({ ...form, summary_threshold: parseInt(e.target.value, 10) })}
          className="w-full accent-indigo-500"
        />
      </Field>
      <div className="flex justify-end">
        <Button type="submit">Save</Button>
      </div>
    </form>
  );
}
