import { useState } from 'react';
import { useAgents, useCreateTask, useDeleteTask, useExecuteTask, useTasks, useUpdateTask } from '../api/hooks';
import type { Task } from '../api/types';
import { Avatar } from './Avatar';
import { Badge, Button, Field, Input, Modal, Select, Spinner, Textarea, cn, timeAgo } from './ui';
import { IconCheck, IconPlay, IconPlus, IconTrash } from './icons';

const COLUMNS: Array<Task['status'] | 'pending'> = ['pending', 'in_progress', 'completed', 'failed'];
const COLUMN_LABELS: Record<string, string> = {
  pending: 'Pending',
  in_progress: 'In progress',
  completed: 'Completed',
  failed: 'Failed',
};

export function TasksTab({ projectId }: { projectId: string }) {
  const { data: tasks, isLoading } = useTasks(projectId);
  const { data: agents } = useAgents(projectId);
  const createTask = useCreateTask(projectId);
  const updateTask = useUpdateTask(projectId);
  const deleteTask = useDeleteTask(projectId);
  const executeTask = useExecuteTask();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState('medium');
  const [assignedAgentId, setAssignedAgentId] = useState('');
  const [running, setRunning] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    await createTask.mutateAsync({
      title,
      description: description || undefined,
      priority,
      assignedAgentId: assignedAgentId || null,
    });
    setOpen(false);
    setTitle('');
    setDescription('');
    setAssignedAgentId('');
  }

  function run(t: Task) {
    setRunning(t.id);
    executeTask
      .mutateAsync(t.id)
      .catch(() => alert('Could not start the task. Is a provider key configured?'))
      .finally(() => setTimeout(() => setRunning(null), 1500));
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-2.5">
        <p className="text-xs text-zinc-500">Assign work to agents — execution runs in a dedicated thread with full tool access.</p>
        <Button size="sm" onClick={() => setOpen(true)}><IconPlus size={13} /> New task</Button>
      </div>

      <div className="min-h-0 flex-1 overflow-auto p-4">
        {isLoading ? (
          <Spinner className="mx-auto mt-8 h-5 w-5 text-zinc-600" />
        ) : (
          <div className="grid h-full grid-cols-1 gap-3 md:grid-cols-4">
            {COLUMNS.map((status) => {
              const items = (tasks ?? []).filter((t) => t.status === status);
              return (
                <div key={status} className="rounded-xl border border-zinc-800 bg-black/20">
                  <div className="flex items-center justify-between px-3 py-2 text-xs font-semibold uppercase tracking-wide text-zinc-400">
                    <span>{COLUMN_LABELS[status]}</span>
                    <Badge>{items.length}</Badge>
                  </div>
                  <div className="space-y-2 px-2 pb-2">
                    {items.map((t) => {
                      const agent = (agents ?? []).find((a) => a.id === t.assignedAgentId);
                      return (
                        <div key={t.id} className="group rounded-lg border border-zinc-800 bg-surface-raised p-3">
                          <div className="flex items-start justify-between gap-2">
                            <p className="text-sm font-medium text-zinc-200">{t.title}</p>
                            <PriorityDot priority={t.priority} />
                          </div>
                          {t.description && (
                            <p className="mt-1 line-clamp-2 text-xs text-zinc-500">{t.description}</p>
                          )}
                          <div className="mt-2 flex flex-wrap items-center gap-1.5">
                            {agent ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-300">
                                <Avatar name={agent.name} url={agent.avatarUrl} size={14} /> {agent.name}
                              </span>
                            ) : (
                              <select
                                className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-300 focus:outline-none"
                                value=""
                                onChange={(e) =>
                                  updateTask.mutate({ id: t.id, assignedAgentId: e.target.value })
                                }
                              >
                                <option value="" disabled>assign…</option>
                                {(agents ?? []).filter((a) => a.isActive).map((a) => (
                                  <option key={a.id} value={a.id}>{a.name}</option>
                                ))}
                              </select>
                            )}
                            <span className="text-[10px] text-zinc-600">{timeAgo(t.updatedAt)}</span>
                          </div>
                          {t.result && (
                            <details className="mt-1.5">
                              <summary className="cursor-pointer text-[10px] uppercase tracking-wide text-indigo-400">Result</summary>
                              <p className="mt-1 max-h-32 overflow-y-auto whitespace-pre-wrap break-words rounded bg-black/40 p-2 text-[11px] text-zinc-400">{t.result}</p>
                            </details>
                          )}
                          <div className="mt-2 hidden gap-1 group-hover:flex">
                            {status === 'pending' && (
                              <Button size="sm" variant="secondary" disabled={running === t.id || !t.assignedAgentId} onClick={() => run(t)}>
                                <IconPlay size={11} /> Run
                              </Button>
                            )}
                            {(status === 'pending' || status === 'in_progress') && (
                              <Button size="sm" variant="ghost"><IconCheck size={11} /> Done
                              </Button>
                            )}
                            <Button size="sm" variant="ghost" className="text-red-400 hover:bg-red-500/10" onClick={() => deleteTask.mutate(t.id)}>
                              ✕
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                    {!items.length && <p className="px-2 py-3 text-center text-[11px] text-zinc-700">—</p>}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <Modal open={open} onClose={() => setOpen(false)} title="New task">
        <form onSubmit={submit} className="space-y-4">
          <Field label="Title">
            <Input required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Write project README" autoFocus />
          </Field>
          <Field label="Description">
            <Textarea rows={4} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Details, acceptance criteria…" />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Priority">
              <Select value={priority} onChange={(e: any) => setPriority(e.target.value)}>
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
              </Select>
            </Field>
            <Field label="Assign to">
              <Select value={assignedAgentId} onChange={(e: any) => setAssignedAgentId(e.target.value)}>
                <option value="">Unassigned</option>
                {(agents ?? []).filter((a) => a.isActive).map((a) => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={createTask.isPending}>Create task</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

function PriorityDot({ priority }: { priority: Task['priority'] }) {
  return (
    <span
      title={`${priority} priority`}
      className={cn(
        'mt-1 h-2 w-2 shrink-0 rounded-full',
        priority === 'low' && 'bg-emerald-500',
        priority === 'medium' && 'bg-amber-500',
        priority === 'high' && 'bg-red-500'
      )}
    />
  );
}
