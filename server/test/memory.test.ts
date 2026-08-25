import { describe, expect, it } from 'vitest';
import fs from "node:fs";
import { extractKeywords, relevanceScore } from '../src/services/memory.js';

describe('memory keyword extraction & retrieval scoring', () => {
  it('extracts salient keywords ignoring stopwords', () => {
    const kw = extractKeywords('The database migration failed because the database was locked by postgres');
    expect(kw).toContain('database');
    expect(kw).toContain('migration');
    expect(kw.split(' ')).not.toContain('the');
    expect(kw.split(' ')).not.toContain('was');
  });

  it('scores overlap between query and stored keywords', () => {
    expect(relevanceScore('postgres migration', 'database migration postgres locked')).toBeGreaterThan(0);
    expect(relevanceScore('quantum computing', 'database migration postgres')).toBe(0);
  });
});

describe('long-term summarization pipeline', () => {
  it('stores summaries and marks messages consumed (in-memory fakes)', async () => {
    // Exercise summarizeMessages against a temporary sqlite DB via prisma.
    process.env.DATABASE_URL ||= 'file:./unit-memory.db';
    const { execFileSync } = await import('node:child_process');
    const { fileURLToPath } = await import('node:url');
    const serverDir = fileURLToPath(new URL('..', import.meta.url));
    try {
      fs.rmSync(`${serverDir}prisma/unit-memory.db`, { force: true });
      execFileSync(`${serverDir}node_modules/.bin/prisma`, ['migrate', 'deploy'], {
        cwd: serverDir,
        env: { ...process.env },
        stdio: 'pipe',
      });
    } catch {
      /* db already migrated */
    }
    const { prisma } = await import('../src/db.js');
    const { summarizeMessages, getUnsummarizedMessages } = await import('../src/services/memory.js');

    const user = await prisma.user.create({
      data: { email: `m-${Date.now()}@t.local`, name: 'M', passwordHash: 'x' },
    });
    const project = await prisma.project.create({ data: { userId: user.id, name: 'MP' } });
    const conv = await prisma.conversation.create({
      data: { projectId: project.id, type: 'agent_group', agentIds: '[]' },
    });

    const total = 10;
    for (let i = 1; i <= total; i++) {
      await prisma.message.create({
        data: {
          conversationId: conv.id,
          seq: i,
          senderType: i % 2 ? 'user' : 'agent',
          senderName: i % 2 ? 'U' : 'Bot',
          content: `decision number ${i}: use sqlite`,
        },
      });
    }

    // Threshold 12 -> nothing pending yet
    expect(await getUnsummarizedMessages(conv.id, 12)).toBeNull();
    // Threshold 8 -> 10 messages pending
    const pending = await getUnsummarizedMessages(conv.id, 8);
    expect(pending?.length).toBe(10);

    const summaryId = await summarizeMessages({
      projectId: project.id,
      conversationId: conv.id,
      messages: pending!.map((m) => ({
        id: m.id,
        senderName: m.senderName,
        senderType: m.senderType,
        content: m.content,
      })),
      generate: async (prompt) => 'Summary: team decided to use sqlite repeatedly.',
    });
    expect(summaryId).toBeTruthy();

    const entry = await prisma.memoryEntry.findUnique({ where: { id: summaryId } });
    expect(entry?.type).toBe('summary');
    expect(entry?.keywords).toContain('sqlite');
    expect(entry?.metadata && JSON.parse(entry.metadata).conversationId).toBe(conv.id);

    // After summarization the consumed slice is not returned again.
    expect(await getUnsummarizedMessages(conv.id, 8)).toBeNull();

    await prisma.project.delete({ where: { id: project.id } });
    await prisma.user.delete({ where: { id: user.id } }).catch(() => {});
  });
});
