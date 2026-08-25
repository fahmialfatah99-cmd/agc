import { useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { getSocket } from '../lib/socket';
import { useQueryClient } from '@tanstack/react-query';
import { keys } from '../api/hooks';
import {
  useAgents,
  useConversations,
  useConversationDetail,
  useCreateConversation,
  useDeleteConversation,
  useMessages,
  useSendMessage,
} from '../api/hooks';
import type { Message } from '../api/types';
import { Avatar } from './Avatar';
import { Markdown } from './Markdown';
import {
  IconBot,
  IconChat,
  IconCheck,
  IconChevronDown,
  IconCopy,
  IconPlus,
  IconSend,
  IconTrash,
  IconWrench,
} from './icons';
import { Badge, Button, EmptyState, Field, Input, Modal, Select, Spinner, cn } from './ui';

export function ChatPanel({ projectId }: { projectId: string }) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const { data: conversations } = useConversations(projectId);
  const chatConversations = useMemo(
    () => (conversations ?? []).filter((c) => c.type !== 'task_thread'),
    [conversations]
  );

  // Auto-select first conversation.
  useEffect(() => {
    if (!chatConversations.length) return;
    if (!activeId || !chatConversations.some((c) => c.id === activeId)) {
      setActiveId(chatConversations[0].id);
    }
  }, [chatConversations, activeId]);

  return (
    <div className="flex h-full min-h-0">
      {/* Conversation list */}
      <aside className="flex w-56 shrink-0 flex-col border-r border-zinc-800">
        <NewConversationButton projectId={projectId} onCreated={setActiveId} />
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {chatConversations.map((c) => (
            <button
              key={c.id}
              onClick={() => setActiveId(c.id)}
              className={cn(
                'mb-1 w-full rounded-lg px-3 py-2 text-left text-sm transition-colors',
                c.id === activeId
                  ? 'bg-indigo-500/15 text-indigo-200 ring-1 ring-inset ring-indigo-500/30'
                  : 'text-zinc-300 hover:bg-surface-hover'
              )}
            >
              <span className="block truncate font-medium">{c.title ?? 'Untitled'}</span>
              <span className="text-[10px] uppercase tracking-wide text-zinc-500">
                {c.type === 'agent_group' ? `group · ${c.agentIds.length}` : 'direct'}
              </span>
            </button>
          ))}
        </div>
      </aside>

      {/* Thread */}
      {activeId ? (
        <Thread key={activeId} conversationId={activeId} projectId={projectId} />
      ) : (
        <div className="h-full flex-1">
          <EmptyState
            icon={<IconChat size={26} />}
            title="No conversations yet"
            subtitle="Create a group room with several agents, then send your first message."
          />
        </div>
      )}
    </div>
  );
}

function NewConversationButton({
  projectId,
  onCreated,
}: {
  projectId: string;
  onCreated: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [type, setType] = useState<'agent_group' | 'user_agent'>('agent_group');
  const [selected, setSelected] = useState<string[]>([]);
  const { data: agents } = useAgents(projectId);
  const create = useCreateConversation(projectId);
  const active = (agents ?? []).filter((a) => a.isActive);

  function toggle(id: string) {
    setSelected((prev) =>
      type === 'user_agent' ? [id] : prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!selected.length) return;
    const conv = await create.mutateAsync({ title: title || undefined, type, agentIds: selected });
    setOpen(false);
    setTitle('');
    setSelected([]);
    onCreated(conv.id);
  }

  return (
    <>
      <div className="p-2">
        <Button size="sm" variant="secondary" className="w-full" onClick={() => setOpen(true)}>
          <IconPlus size={13} /> New conversation
        </Button>
      </div>
      <Modal open={open} onClose={() => setOpen(false)} title="New conversation">
        <form onSubmit={submit} className="space-y-4">
          <Field label="Title (optional)">
            <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Sprint planning" />
          </Field>
          <Field label="Type" hint="Group rooms let multiple agents take turns responding.">
            <Select value={type} onChange={(e: any) => { setType(e.target.value); setSelected([]); }}>
              <option value="agent_group">Agent group</option>
              <option value="user_agent">Direct (one agent)</option>
            </Select>
          </Field>
          <div>
            <p className="mb-1 text-xs font-medium uppercase tracking-wide text-zinc-400">Participants</p>
            {!active.length && (
              <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-400">
                You need at least one active agent. Add one in the sidebar first.
              </p>
            )}
            <div className="max-h-48 space-y-1 overflow-y-auto rounded-lg border border-zinc-800 p-2">
              {active.map((a) => (
                <label key={a.id} className="flex cursor-pointer items-center gap-2 rounded-lg p-1.5 text-sm hover:bg-surface-hover">
                  <input
                    type={type === 'user_agent' ? 'radio' : 'checkbox'}
                    checked={selected.includes(a.id)}
                    onChange={() => toggle(a.id)}
                    className="accent-indigo-500"
                  />
                  <Avatar name={a.name} url={a.avatarUrl} size={22} />
                  <span className="text-zinc-200">{a.name}</span>
                  <span className="truncate text-xs text-zinc-500">{a.role}</span>
                </label>
              ))}
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={!selected.length || create.isPending}>Create</Button>
          </div>
        </form>
      </Modal>
    </>
  );
}

/** One mounted thread per conversation (keyed remount resets buffers). */
function Thread({ conversationId, projectId }: { conversationId: string; projectId: string }) {
  const qc = useQueryClient();
  const { data: detail } = useConversationDetail(conversationId);
  const { data, isLoading } = useMessages(conversationId);
  const sendMessage = useSendMessage();
  const deleteConv = useDeleteConversation(projectId);
  const messages = data?.messages ?? [];
  const [streamTexts, setStreamTexts] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<{ agentId: string; status: string; detail?: string } | null>(null);
  const [draft, setDraft] = useState('');
  const bottomRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [showJump, setShowJump] = useState(false);

  const streamingIds = Object.keys(streamTexts);

  // Socket wiring: tokens stream into a local buffer; the final persisted
  // message arrives as conversation:new_message and replaces the buffer.
  useEffect(() => {
    const socket = getSocket();
    socket.emit('subscribe', { projectId });

    const onToken = (payload: any) => {
      if (payload.conversationId !== conversationId) return;
      setStreamTexts((prev) => ({
        ...prev,
        [payload.messageId]: (prev[payload.messageId] ?? '') + payload.delta,
      }));
    };
    const onMessage = (payload: any) => {
      if (payload.conversationId !== conversationId) return;
      setStreamTexts((prev) => {
        if (!payload.message?.id && !payload.message?.senderType) return prev;
        // A system (error) message means the turn crashed mid-stream:
        // drop every partial buffer so no ghost "typing" bubble stays around.
        if (payload.message.senderType === 'system') return {};
        const copy = { ...prev };
        delete copy[payload.message.id];
        return copy;
      });
      qc.invalidateQueries({ queryKey: keys.messages(conversationId) });
    };
    const onStatus = (payload: any) => {
      if (payload.conversationId && payload.conversationId !== conversationId) return;
      setStatus(payload.status === 'idle' ? null : { agentId: payload.agentId, status: payload.status, detail: payload.detail });
    };

    socket.on('message:token', onToken);
    socket.on('conversation:new_message', onMessage);
    socket.on('agent:status_changed', onStatus);
    return () => {
      socket.off('message:token', onToken);
      socket.off('conversation:new_message', onMessage);
      socket.off('agent:status_changed', onStatus);
    };
  }, [conversationId, projectId, qc]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, streamingIds.length]);

  function onScroll() {
    const el = scrollRef.current;
    if (!el) return;
    setShowJump(el.scrollHeight - el.scrollTop - el.clientHeight > 140);
  }

  function jumpToBottom() {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }

  async function send(e?: React.FormEvent) {
    e?.preventDefault();
    const content = draft.trim();
    if (!content) return;
    setDraft('');
    await sendMessage.mutateAsync({ conversationId, content });
  }

  const agentById = new Map((detail?.agents ?? []).map((a) => [a.id, a]));
  const busy = sendMessage.isPending || streamingIds.length > 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex items-center justify-between border-b border-zinc-800 px-4 py-2.5">
        <div className="min-w-0">
          <h3 className="truncate text-sm font-semibold text-zinc-100">{detail?.title ?? 'Untitled'}</h3>
          <div className="mt-0.5 flex items-center gap-1">
            {(detail?.agents ?? []).map((a) => (
              <span key={a.id} title={`${a.name} (${a.role})`}>
                <Avatar name={a.name} url={a.avatarUrl} size={18} className="ring-1 ring-zinc-800" />
              </span>
            ))}
          </div>
        </div>
        <Button
          size="sm"
          variant="ghost"
          className="text-red-400 hover:bg-red-500/10"
          onClick={() => {
            if (confirm('Delete this conversation?')) deleteConv.mutate(conversationId);
          }}
        >
          <IconTrash size={13} />
        </Button>
      </header>

      <div ref={scrollRef} onScroll={onScroll} className="relative min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
        {isLoading ? (
          <Spinner className="mx-auto mt-8 h-5 w-5 text-zinc-600" />
        ) : messages.length === 0 && !streamingIds.length ? (
          <EmptyState
            icon={<IconSparkleChat />}
            title="Say hello"
            subtitle={
              detail?.type === 'agent_group'
                ? 'Your message will be broadcast; agents respond one by one according to the project orchestrator.'
                : 'Send a message to start working with this agent.'
            }
          />
        ) : (
          <>
            {messages.map((m) => (
              <MessageBubble
                key={m.id}
                message={m}
                agentName={m.senderId ? agentById.get(m.senderId)?.name : undefined}
                agentUrl={m.senderId ? agentById.get(m.senderId)?.avatarUrl : undefined}
              />
            ))}
            {Object.entries(streamTexts).map(([id, text]) => (
              <StreamingBubble key={id} text={text} />
            ))}
            {status && !streamingIds.length && (
              <div className="msg-in flex items-center gap-2.5 pl-11 text-xs text-zinc-500">
                <TypingDots />
                {agentById.get(status.agentId)?.name ?? 'Agent'}{' '}
                {status.status === 'thinking'
                  ? 'is thinking…'
                  : status.status === 'tool_running'
                    ? `is running ${status.detail ?? 'a tool'}…`
                    : 'is writing…'}
              </div>
            )}
          </>
        )}
        <div ref={bottomRef} />

        {showJump && (
          <button
            onClick={jumpToBottom}
            className="fade-in sticky bottom-2 left-full mr-1 flex h-8 w-8 items-center justify-center rounded-full border border-zinc-700 bg-surface-raised text-zinc-300 shadow-lg hover:text-white"
            aria-label="Scroll to latest"
          >
            <IconChevronDown size={15} />
          </button>
        )}
      </div>

      <form onSubmit={send} className="border-t border-zinc-800 p-3">
        <div className="flex items-end gap-2">
          <textarea
            rows={Math.min(5, draft.split('\n').length)}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void send();
              }
            }}
            placeholder={busy ? 'Agents are responding…' : 'Message the team… (Enter to send, Shift+Enter for newline)'}
            disabled={busy}
            className="max-h-40 flex-1 resize-none rounded-xl border border-zinc-700 bg-black/30 px-3.5 py-2.5 text-sm placeholder:text-zinc-600 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500/30 disabled:opacity-50"
          />
          <Button type="submit" disabled={busy || !draft.trim()} className="h-[42px] rounded-xl px-4">
            <IconSend size={14} />
          </Button>
        </div>
      </form>
    </div>
  );
}

function TypingDots() {
  return (
    <span className="inline-flex items-center gap-1">
      <span className="typing-dot inline-block h-1.5 w-1.5 rounded-full bg-indigo-400" />
      <span className="typing-dot inline-block h-1.5 w-1.5 rounded-full bg-indigo-400" />
      <span className="typing-dot inline-block h-1.5 w-1.5 rounded-full bg-indigo-400" />
    </span>
  );
}

function IconSparkleChat() {
  return <IconBot size={26} />;
}

function MessageBubble({
  message,
  agentName,
  agentUrl,
}: {
  message: Message;
  agentName?: string;
  agentUrl?: string | null;
}) {
  const meta = message.metadata ?? {};
  const isUser = message.senderType === 'user';
  const isSystem = message.senderType === 'system';
  const [copied, setCopied] = useState(false);

  if (isSystem) {
    return (
      <div className="msg-in mx-auto max-w-lg rounded-xl border border-amber-500/20 bg-amber-500/[0.07] px-3.5 py-2 text-center text-xs leading-relaxed text-amber-300/90">
        {message.content}
      </div>
    );
  }

  const time = new Date(message.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  return (
    <div className={cn('msg-in group flex gap-3', isUser && 'flex-row-reverse')}>
      {isUser ? (
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-b from-zinc-700 to-zinc-800 text-zinc-300 ring-1 ring-zinc-700">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-6 8-6s8 2 8 6"/></svg>
        </span>
      ) : (
        <Avatar name={agentName ?? message.senderName ?? '?'} url={agentUrl} size={32} className="ring-1 ring-zinc-800" />
      )}
      <div className={cn('flex max-w-[75%] flex-col', isUser && 'items-end')}>
        <div className="mb-0.5 flex items-center gap-2 text-xs text-zinc-500">
          <span className="font-medium text-zinc-400">{isUser ? 'You' : agentName ?? message.senderName}</span>
          {!!meta.model && <Badge>{meta.model.split('/').pop()}</Badge>}
          {!!meta.toolCalls?.length &&
            meta.toolCalls.map((t, i) => (
              <Badge key={i} tone={t.ok ? 'indigo' : 'amber'}>
                <IconWrench size={10} /> {t.tool}
              </Badge>
            ))}
          <span className="opacity-0 transition-opacity group-hover:opacity-100">{time}</span>
        </div>
        <div className="group/msg relative">
          <div
            className={cn(
              'inline-block break-words rounded-2xl px-3.5 py-2.5 text-left shadow-sm',
              isUser
                ? 'bg-indigo-600 text-white rounded-tr-md'
                : 'bg-surface-raised text-zinc-200 ring-1 ring-zinc-800 rounded-tl-md'
            )}
          >
            {message.content.match(/```|[#*`>\-|\d]+[.)]/) ? (
              <Markdown content={message.content} />
            ) : (
              <span className="whitespace-pre-wrap text-sm leading-relaxed">{message.content}</span>
            )}
          </div>
          <button
            title="Copy message"
            onClick={() => {
              navigator.clipboard?.writeText(message.content).then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 1200);
              });
            }}
            className={cn(
              'absolute top-1 hidden rounded-md border border-zinc-700/70 bg-black/60 p-1 backdrop-blur group-hover/msg:block',
              isUser ? '-left-8' : '-right-8'
            )}
          >
            {copied ? <IconCheck size={12} className="text-emerald-400" /> : <IconCopy size={12} className="text-zinc-400" />}
          </button>
        </div>
        {!!meta.tokens?.completionTokens && (
          <div className="mt-0.5 text-[10px] text-zinc-600">
            {meta.tokens.promptTokens ?? '?'}→{meta.tokens.completionTokens} tokens
          </div>
        )}
      </div>
    </div>
  );
}

function StreamingBubble({ text }: { text: string }) {
  return (
    <div className="msg-in flex gap-3">
      <span className="mt-0.5 flex h-8 w-8 shrink-0 animate-pulse items-center justify-center rounded-full bg-indigo-500/25 text-indigo-300 ring-1 ring-indigo-500/40">
        <IconBot size={15} />
      </span>
      <div className="inline-block max-w-[75%] rounded-2xl rounded-tl-md bg-surface-raised px-3.5 py-2.5 text-left text-sm leading-relaxed text-zinc-200 ring-1 ring-indigo-500/30">
        {text ? (
          <Markdown content={text} />
        ) : (
          <span className="inline-block h-4 w-6 animate-pulse rounded bg-zinc-700 align-middle" />
        )}
        <span className="ml-0.5 inline-block h-3.5 w-[7px] translate-y-[2px] animate-pulse bg-indigo-400" />
      </div>
    </div>
  );
}
