import { Prisma } from '@prisma/client';
import { prisma } from '../db.js';

export interface NewMessage {
  conversationId: string;
  /** Optional pre-generated id so streaming events can reference this row before it exists. */
  id?: string;
  senderType: 'user' | 'agent' | 'system';
  senderId?: string | null;
  senderName?: string | null;
  content: string;
  metadata?: string;
}

/**
 * Message inserts are serialized through a process-wide queue.
 *
 * Concurrent senders (user HTTP requests + orchestrator turns) previously
 * raced on `count()+1` and tripped the (conversationId, seq) unique index.
 * A mutex is the correct fix for a single-node SQLite deployment: it removes
 * both the race AND the write contention that made parallel transactions
 * time out. Each insert allocates `max(seq)+1`, so sequences stay gap-free
 * per conversation.
 */
let writeChain: Promise<unknown> = Promise.resolve();

async function allocateAndInsert(data: NewMessage): Promise<{ id: string } & any> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const agg = await prisma.message.aggregate({
        _max: { seq: true },
        where: { conversationId: data.conversationId },
      });
      return await prisma.message.create({
        data: { ...data, seq: (agg._max.seq ?? 0) + 1 },
      });
    } catch (e) {
      lastError = e;
      const known = e instanceof Prisma.PrismaClientKnownRequestError;
      // P2002 (unique violation) can only come from another writer that
      // bypassed this queue (e.g. a second app instance) — retry those too.
      const transient = !known || e.code === 'P2002' || e.code === 'P2024' ||
        /database is locked|SQLITE_BUSY/i.test(String(e?.message));
      if (!transient) throw e;
      await new Promise((r) => setTimeout(r, 30 * (attempt + 1)));
    }
  }
  throw lastError ?? new Error('Could not allocate message sequence');
}

export function createMessage(data: NewMessage): Promise<{ id: string } & any> {
  const run = () => allocateAndInsert(data);
  const result = writeChain.then(run, run);
  // Replace the tail with a never-rejecting promise; old resolved chains are
  // garbage-collected naturally.
  writeChain = result.catch(() => {});
  return result;
}
