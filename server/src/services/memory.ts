import { prisma } from '../db.js';
import { safeParse } from './activity.js';

const KEYWORD_STOPWORDS = new Set(
  'the a an and or of to in for on with is are was were be been it this that as at by from'.split(' ')
);

export function extractKeywords(text: string, limit = 12): string {
  const freq = new Map<string, number>();
  for (const raw of text.toLowerCase().match(/[a-z0-9_]{3,}/g) ?? []) {
    if (KEYWORD_STOPWORDS.has(raw)) continue;
    freq.set(raw, (freq.get(raw) ?? 0) + 1);
  }
  return [...freq.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([w]) => w)
    .join(' ');
}

/** Keyword-overlap relevance score in [0,1]; simple but effective retrieval. */
export function relevanceScore(query: string, keywords: string): number {
  const qs = new Set(query.toLowerCase().match(/[a-z0-9_]{3,}/g) ?? []);
  if (!qs.size || !keywords) return 0;
  let hits = 0;
  for (const k of keywords.split(' ')) if (qs.has(k)) hits++;
  return hits / Math.min(qs.size, 12);
}

/**
 * Retrieves the most relevant long-term memories + recent conversation summaries
 * for an agent call. Embeddings-free: keyword overlap scoring (documented trade-off).
 */
export async function retrieveMemories(opts: {
  projectId: string;
  agentId?: string;
  query: string;
  limit?: number;
}): Promise<Array<{ id: string; type: string; content: string; createdAt: Date }>> {
  const rows = await prisma.memoryEntry.findMany({
    where: {
      OR: [
        { projectId: opts.projectId },
        ...(opts.agentId ? [{ agentId: opts.agentId }] : []),
      ],
      NOT: { type: 'short_term' },
    },
    orderBy: { createdAt: 'desc' },
    take: 120,
  });
  const scored = rows
    .map((r) => ({ row: r, score: relevanceScore(opts.query, r.keywords) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, opts.limit ?? 4);
  return scored.map((s) => ({
    id: s.row.id,
    type: s.row.type,
    content: s.row.content,
    createdAt: s.row.createdAt,
  }));
}

/** Returns un-summarized messages of a conversation beyond the last summary point. */
export async function getUnsummarizedMessages(conversationId: string, threshold: number) {
  const messages = await prisma.message.findMany({
    where: { conversationId },
    orderBy: { seq: 'asc' },
  });
  const lastSummaryIdx = findLastSummaryIndex(messages);
  const candidates = messages.slice(lastSummaryIdx + 1);
  return candidates.length >= threshold ? candidates : null;
}

function findLastSummaryIndex(messages: Array<{ metadata: string }>): number {
  for (let i = messages.length - 1; i >= 0; i--) {
    const meta = safeParse(messages[i].metadata);
    if (meta.summarizedUpTo === true) return i;
  }
  return -1;
}

/**
 * Summarizes a slice of conversation history into a long-term MemoryEntry.
 * The summarization itself uses the provided provider/model (cheap model recommended).
 * The "consumed" marker is written to the EXACT boundary message of the slice,
 * so messages appended concurrently are never skipped by a later run.
 */
export async function summarizeMessages(opts: {
  projectId: string;
  agentId?: string;
  conversationId: string;
  messages: Array<{ id?: string; senderName: string | null; senderType: string; content: string }>;
  generate: (prompt: string) => Promise<string>;
}): Promise<string> {
  const transcript = opts.messages
    .map((m) => `${m.senderType === 'user' ? 'User' : m.senderName ?? m.senderType}: ${m.content}`)
    .join('\n');
  // Only summarize what actually fits into the prompt; the consumed marker
  // must land on the LAST message included in the transcript, otherwise the
  // overflow is never summarized by anyone (permanent memory loss).
  const PROMPT_CHAR_BUDGET = 12_000 - 220; // minus instruction preamble (~220 chars)
  // Include whole messages until the budget is exhausted so the consumed
  // boundary maps exactly to a real message.
  const included: string[] = [];
  let used = 0;
  for (const m of opts.messages) {
    const line = `${m.senderType === 'user' ? 'User' : m.senderName ?? m.senderType}: ${m.content}`;
    if (included.length > 0 && used + line.length + 1 > PROMPT_CHAR_BUDGET) break;
    if (used + line.length + 1 > PROMPT_CHAR_BUDGET) break;
    included.push(line);
    used += line.length + 1;
  }
  const summary = await opts.generate(
    `Summarize the following multi-agent conversation into durable facts, decisions and open items. ` +
      `Keep it under 250 words. Focus on information future collaborators will need.\n\nCONVERSATION:\n` +
      included.join('\n')
  );
  const entry = await prisma.memoryEntry.create({
    data: {
      projectId: opts.projectId,
      agentId: null, // project-scoped so every teammate benefits
      type: 'summary',
      content: summary,
      keywords: extractKeywords(included.join('\n')),
      metadata: JSON.stringify({
        conversationId: opts.conversationId,
        messageCount: included.length,
        source: 'auto_summarization',
      }),
    },
  });
  // Mark the EXACT boundary of what was summarized as consumed.
  await prisma.$transaction(async (tx) => {
    const boundaryMessage = opts.messages[included.length - 1];
    if (!boundaryMessage?.id) return;
    const boundary = await tx.message.findUnique({ where: { id: boundaryMessage.id } });
    if (!boundary) return;
    await tx.message.update({
      where: { id: boundary.id },
      data: {
        metadata: JSON.stringify({ ...safeParse(boundary.metadata), summarizedUpTo: true }),
      },
    });
  });
  return entry.id;
}
