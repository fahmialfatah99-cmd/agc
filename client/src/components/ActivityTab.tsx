import { useEffect, useState } from 'react';
import { getSocket } from '../lib/socket';
import { keys, useActivity } from '../api/hooks';
import { useQueryClient } from '@tanstack/react-query';
import { Spinner, timeAgo } from './ui';
import {
  IconActivity,
  IconBot,
  IconChat,
  IconCheck,
  IconFile,
  IconFolder,
  IconPlus,
  IconSettings,
  IconSparkles,
  IconTrash,
  IconWrench,
} from './icons';
import type { P } from './icons';

type IconCmp = (p: P) => JSX.Element;

const ACTION_STYLE: Record<string, { Icon: IconCmp; cls: string }> = {
  message_sent: { Icon: IconChat, cls: 'text-sky-400 bg-sky-500/10' },
  message_received: { Icon: IconBot, cls: 'text-indigo-400 bg-indigo-500/10' },
  tool_executed: { Icon: IconWrench, cls: 'text-violet-400 bg-violet-500/10' },
  code_executed: { Icon: IconWrench, cls: 'text-fuchsia-400 bg-fuchsia-500/10' },
  file_created: { Icon: IconFile, cls: 'text-emerald-400 bg-emerald-500/10' },
  file_updated: { Icon: IconFile, cls: 'text-teal-400 bg-teal-500/10' },
  file_deleted: { Icon: IconTrash, cls: 'text-red-400 bg-red-500/10' },
  task_created: { Icon: IconPlus, cls: 'text-zinc-300 bg-zinc-500/10' },
  task_updated: { Icon: IconActivity, cls: 'text-amber-400 bg-amber-500/10' },
  task_executed: { Icon: IconCheck, cls: 'text-emerald-400 bg-emerald-500/10' },
  memory_summarized: { Icon: IconSparkles, cls: 'text-indigo-300 bg-indigo-500/10' },
  agent_created: { Icon: IconBot, cls: 'text-emerald-400 bg-emerald-500/10' },
  agent_updated: { Icon: IconSettings, cls: 'text-zinc-300 bg-zinc-500/10' },
  agent_deleted: { Icon: IconTrash, cls: 'text-red-400 bg-red-500/10' },
  agent_toggled: { Icon: IconSettings, cls: 'text-amber-400 bg-amber-500/10' },
  project_created: { Icon: IconFolder, cls: 'text-emerald-400 bg-emerald-500/10' },
  project_updated: { Icon: IconFolder, cls: 'text-zinc-300 bg-zinc-500/10' },
  error: { Icon: IconX2, cls: 'text-red-400 bg-red-500/10' },
};

function IconX2({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <path d="M18 6L6 18M6 6l12 12" />
    </svg>
  );
}

function humanAction(action: string): string {
  return action
    .split('_')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

export function ActivityTab({ projectId }: { projectId: string }) {
  const { data: entries, isLoading } = useActivity(projectId);
  const qc = useQueryClient();
  const [live, setLive] = useState<Array<any>>([]);

  // Live tail: prepend socket events; refetch keeps things consistent.
  useEffect(() => {
    const socket = getSocket();
    socket.emit('subscribe', { projectId });
    const onActivity = (entry: any) => {
      if (entry.projectId !== projectId) return;
      setLive((prev) => [entry, ...prev].slice(0, 50));
    };
    socket.on('project:activity', onActivity);
    return () => {
      socket.off('project:activity', onActivity);
      void qc.invalidateQueries({ queryKey: keys.activity(projectId) });
    };
  }, [projectId, qc]);

  if (isLoading) return <Spinner className="mx-auto mt-8 h-5 w-5 text-zinc-600" />;

  const all = [...live, ...(entries ?? []).filter((e) => !live.some((l) => l.id === e.id))];

  return (
    <div className="fade-in h-full overflow-y-auto p-4">
      <div className="space-y-0.5">
        {all.map((e) => {
          const style = ACTION_STYLE[e.action] ?? { Icon: IconActivity, cls: 'text-zinc-400 bg-zinc-500/10' };
          const { Icon } = style;
          return (
            <div key={e.id} className="flex items-start gap-3 rounded-lg px-3 py-2 transition-colors hover:bg-surface-hover/60">
              <span className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${style.cls}`}>
                <Icon size={13} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm text-zinc-300">
                  <span className="font-medium">{humanAction(e.action)}</span>
                  {e.details?.name ? ` — ${e.details.name}` : ''}
                  {e.details?.path ? ` — ${e.details.path}` : ''}
                  {e.details?.tool ? ` — ${e.details.tool}` : ''}
                </p>
                {e.details?.error && (
                  <p className="truncate text-xs text-red-400/80">{String(e.details.error).slice(0, 160)}</p>
                )}
                {e.details?.outputPreview && (
                  <p className="truncate font-mono text-[11px] text-zinc-500">{e.details.outputPreview}</p>
                )}
              </div>
              <span className="shrink-0 pt-0.5 text-[11px] text-zinc-600">{timeAgo(e.createdAt)}</span>
            </div>
          );
        })}
        {!all.length && (
          <p className="pt-8 text-center text-sm text-zinc-600">No activity yet.</p>
        )}
      </div>
    </div>
  );
}
