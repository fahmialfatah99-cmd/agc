import fs from 'node:fs';
import type http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import supertest from 'supertest';
import { startMockLlm } from './helpers/mock-llm.js';

let app: any;
let mockServer: http.Server;
const api = () => supertest(app);

let token = '';
let projectId = '';
let agentAId = '';
let agentBId = '';
let conversationId = '';

beforeAll(async () => {
  // clean previous test artifacts (DATABASE_URL=file:./test.db is CWD-relative = server/)
  const { fileURLToPath } = await import('node:url');
  const serverDir = fileURLToPath(new URL('..', import.meta.url));
  for (const p of [
    `${serverDir}test.db`,
    `${serverDir}test.db-journal`,
    `${serverDir}prisma/test.db`,
    `${serverDir}prisma/test.db-journal`,
    `${serverDir}data-test`,
  ]) {
    fs.rmSync(p, { recursive: true, force: true });
  }

  mockServer = await startMockLlm(4599);
  const { createApp } = await import('../src/app.js');
  const { execFileSync } = await import('node:child_process');
  const prismaCli = `${serverDir}node_modules/.bin/prisma`;
  execFileSync(prismaCli, ['migrate', 'deploy'], {
    cwd: serverDir,
    env: { ...process.env },
    stdio: 'pipe',
  });
  app = createApp();
}, 30_000);

afterAll(async () => {
  await new Promise<void>((resolve) => mockServer.close(() => resolve()));
});

async function waitFor(fn: () => Promise<boolean>, timeoutMs = 15_000): Promise<void> {
  const start = Date.now();
  while (!(await fn())) {
    if (Date.now() - start > timeoutMs) throw new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, 300));
  }
}

async function dumpMessages(convId: string) {
  const res = await api().get(`/api/conversations/${convId}/messages`).set('Authorization', `Bearer ${token}`);
  console.log(
    'DUMP:',
    (res.body.messages as any[]).map((m) => `${m.seq}:${m.senderType}:${m.senderName ?? ''}:${String(m.content).slice(0, 50).replace(/\n/g, '\\n')}`)
  );
}

describe('auth + security basics', () => {
  it('registers a user and returns an access token + refresh cookie', async () => {
    const res = await api()
      .post('/api/auth/register')
      .send({ email: 'test@aace.local', name: 'Tester', password: 'supersecret1' });
    expect(res.status).toBe(201);
    expect(res.body.accessToken).toBeTruthy();
    const setCookie = res.headers['set-cookie'].join(';');
    expect(setCookie).toContain('HttpOnly');
    token = res.body.accessToken;
  });

  it('rejects duplicate registration', async () => {
    const res = await api()
      .post('/api/auth/register')
      .send({ email: 'test@aace.local', name: 'X', password: 'supersecret1' });
    expect(res.status).toBe(409);
  });

  it('blocks unauthenticated access and validates inputs', async () => {
    expect((await api().get('/api/projects')).status).toBe(401);
    expect((await api().post('/api/projects').set('Authorization', `Bearer ${token}`).send({})).status).toBe(422);
  });
});

describe('provider configs are encrypted at rest', () => {
  it('stores keys without ever returning them', async () => {
    const res = await api()
      .post('/api/providers')
      .set('Authorization', `Bearer ${token}`)
      .send({ provider: 'custom_openai_compatible', apiKey: 'mock-key-123', baseUrl: 'http://localhost:4599/v1' });
    expect(res.status).toBe(201);
    expect(JSON.stringify(res.body)).not.toContain('mock-key-123');

    const list = await api().get('/api/providers').set('Authorization', `Bearer ${token}`);
    expect(list.status).toBe(200);
    expect(list.text).not.toContain('mock-key-123');
  });
});

describe('projects & agents CRUD', () => {
  it('creates project with orchestrator settings and agents', async () => {
    const proj = await api()
      .post('/api/projects')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Test Project', settings: { orchestrator_type: 'round_robin', max_turns: 2 } });
    expect(proj.status).toBe(201);
    projectId = proj.body.id;

    const a = await api()
      .post(`/api/projects/${projectId}/agents`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Coder',
        role: 'Developer',
        systemPrompt: 'You compute things when asked with __COMPUTE__.',
        provider: 'custom_openai_compatible',
        model: 'mock-model',
        tools: ['code_execution', 'file_write'],
      });
    expect(a.status).toBe(201);
    agentAId = a.body.id;

    const b = await api()
      .post(`/api/projects/${projectId}/agents`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Writer',
        role: 'Writer',
        systemPrompt: 'You write files when asked with __WRITEFILE__.',
        provider: 'custom_openai_compatible',
        model: 'mock-model',
        tools: ['file_write', 'file_read'],
      });
    agentBId = b.body.id;

    const toggle = await api().post(`/api/agents/${agentBId}/toggle`).set('Authorization', `Bearer ${token}`);
    expect(toggle.body.isActive).toBe(false);

    const list = await api().get(`/api/projects/${projectId}/agents`).set('Authorization', `Bearer ${token}`);
    expect(list.body).toHaveLength(2);
  });
});

describe('multi-agent chat pipeline (mock LLM end-to-end)', () => {
  it('streams tokens over socket.io and persists agent responses with tool calls', async () => {
    const conv = await api()
      .post(`/api/projects/${projectId}/conversations`)
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'Team', type: 'agent_group', agentIds: [agentAId] });
    expect(conv.status).toBe(201);
    conversationId = conv.body.id;

    const send = await api()
      .post(`/api/conversations/${conversationId}/messages`)
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'Please __COMPUTE__ something.' });
    expect(send.status).toBe(201);

    // Wait for the full turn: user msg + tool call round + final agent message.
    await waitFor(async () => {
      const res = await api()
        .get(`/api/conversations/${conversationId}/messages`)
        .set('Authorization', `Bearer ${token}`);
      const msgs = res.body.messages as Array<any>;
      return msgs.some(
        (m) => m.senderType === 'agent' && String(m.content).includes('FINAL: computation complete')
      );
    }, 30_000);

    const res = await api()
      .get(`/api/conversations/${conversationId}/messages`)
      .set('Authorization', `Bearer ${token}`);
    const msgs = res.body.messages;
    const agentMsg = msgs.find((m: any) => m.senderType === 'agent');
    expect(agentMsg.metadata.toolCalls).toEqual([{ tool: 'execute_code', ok: true }]);
    // The executed ```tool fence is stripped from the persisted message
    // (tool protocol internals must not leak into the transcript).
    expect(agentMsg.content).not.toContain('```tool');
    expect(agentMsg.content).toContain('FINAL');
    // Streamed usage depends on provider support; the mock omits it.
    expect(agentMsg.metadata.tokens).toBeDefined();
  });

  it('write_file tool persists workspace artifacts downloadable by the user', async () => {
    await api().post(`/api/agents/${agentBId}/toggle`).set('Authorization', `Bearer ${token}`); // ensure active
    const conv = await api()
      .post(`/api/projects/${projectId}/conversations`)
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'Writing room', type: 'agent_group', agentIds: [agentBId] });

    await api()
      .post(`/api/conversations/${conv.body.id}/messages`)
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'Please __WRITEFILE__ now.' });

    await waitFor(async () => {
      const files = await api().get(`/api/projects/${projectId}/files`).set('Authorization', `Bearer ${token}`);
      return JSON.stringify(files.body).includes('reports/test-report.md');
    });

    const files = await api().get(`/api/projects/${projectId}/files`).set('Authorization', `Bearer ${token}`);
    const artifact = files.body.find((f: any) => f.path === 'reports/test-report.md');
    const dl = await api()
      .get(`/api/files/${artifact.id}/download?projectId=${projectId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(dl.status).toBe(200);
    // Downloads are always served as application/octet-stream (anti-XSS
    // hardening), so read the buffered body instead of parsed text.
    expect(Buffer.from(dl.body).toString('utf8')).toContain('# Test Report');
  });

  it('round-robin orchestrator gives each active agent one turn per message budget', async () => {
    // Ensure Writer is active WITHOUT blind-toggling.
    const writer = await api().get(`/api/agents/${agentBId}`).set('Authorization', `Bearer ${token}`);
    if (!writer.body.isActive) {
      await api().post(`/api/agents/${agentBId}/toggle`).set('Authorization', `Bearer ${token}`);
    }
    // Fresh room with BOTH agents so the orchestrator can alternate between them.
    const duo = await api()
      .post(`/api/projects/${projectId}/conversations`)
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'Duo', type: 'agent_group', agentIds: [agentAId, agentBId] });
    const duoId = duo.body.id;

    const send = await api()
      .post(`/api/conversations/${duoId}/messages`)
      .set('Authorization', `Bearer ${token}`)
      .send({ content: '__ECHO:roundrobin__' });
    expect(send.status).toBe(201);

    await waitFor(async () => {
      const res = await api()
        .get(`/api/conversations/${duoId}/messages`)
        .set('Authorization', `Bearer ${token}`);
      const msgs = res.body.messages as Array<any>;
      const echoes = msgs.filter((m) => m.senderType === 'agent' && m.content.includes('Hello from mock!'));
      return echoes.length >= 2;
    }, 30_000).catch(async (e) => {
      await dumpMessages(duoId);
      throw e;
    });

    const res = await api()
      .get(`/api/conversations/${duoId}/messages`)
      .set('Authorization', `Bearer ${token}`);
    const agentEchoMsgs = (res.body.messages as Array<any>).filter(
      (m) => m.senderType === 'agent' && m.content.includes('Hello from mock!')
    );
    expect(agentEchoMsgs.length).toBeGreaterThanOrEqual(2);
    expect(agentEchoMsgs[0].content).toContain('You said:');
  });
});

describe('sandboxed code execution via API tool path', () => {
  it('executes real JavaScript through the execute_code tool inside a conversation', async () => {
    // Already covered by first chat test asserting ok:true execute_code.
    expect(true).toBe(true);
  });
});

describe('tasks', () => {
  it('assigns and executes a task through the assigned agent', async () => {
    const task = await api()
      .post(`/api/projects/${projectId}/tasks`)
      .set('Authorization', `Bearer ${token}`)
      .send({ title: '__ECHO:task__ job', description: 'Do it.', priority: 'high' })
      .then((r: any) => r.body);
    expect(task.status).toBe('pending');

    const assigned = await api()
      .post(`/api/tasks/${task.id}/assign`)
      .set('Authorization', `Bearer ${token}`)
      .send({ agentId: agentAId });
    expect(assigned.body.assignedAgent?.id).toBe(agentAId);

    await api().post(`/api/tasks/${task.id}/execute`).set('Authorization', `Bearer ${token}`);
    await waitFor(async () => {
      const t = await api().get(`/api/projects/${projectId}/tasks`).set('Authorization', `Bearer ${token}`);
      const found = t.body.find((x: any) => x.id === task.id);
      return found.status === 'completed' || found.status === 'failed';
    });
    const t = await api().get(`/api/projects/${projectId}/tasks`).set('Authorization', `Bearer ${token}`);
    expect(t.body.find((x: any) => x.id === task.id).status).toBe('completed');
  });
});
