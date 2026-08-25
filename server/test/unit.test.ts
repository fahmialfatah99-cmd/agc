import { describe, expect, it } from 'vitest';
import { encryptSecret, decryptSecret, maskSecret } from '../src/crypto.js';
import { extractToolCall, expandTools, buildToolSection, runTool } from '../src/services/tools.js';
import { safeWorkspacePath, PathSafetyError } from '../src/services/fileService.js';
import { parseSettings } from '../src/services/orchestrator.js';

process.env.ENCRYPTION_KEY = '2222222222222222222222222222222222222222222222222222222222222222';

describe('AES-256-GCM secret encryption', () => {
  it('round-trips a key and produces distinct ciphertexts per call', () => {
    const enc1 = encryptSecret('sk-live-abc123');
    const enc2 = encryptSecret('sk-live-abc123');
    expect(enc1.ciphertext).not.toEqual(enc2.ciphertext); // random IV
    expect(decryptSecret(enc1)).toBe('sk-live-abc123');
    expect(decryptSecret(enc2)).toBe('sk-live-abc123');
    expect(maskSecret('sk-live-abc123def')).toContain('••••');
  });
});

describe('tool whitelist enforcement (injection -> RCE regression)', () => {
  const ctx = { projectId: 'p', actorId: 'agent:x' };
  it('refuses a tool that is not in the agent allowlist', async () => {
    const res = await runTool(ctx, 'execute_code', { language: 'python', code: 'print(1)' }, [
      'web_search',
    ]);
    expect(res.ok).toBe(false);
    expect(res.output).toContain('not enabled for this agent');
  });
  it('lets an allowed tool pass the gate (fails later on missing file, not on policy)', async () => {
    const res = await runTool(ctx, 'read_file', { path: 'nope/missing.txt' }, ['read_file']);
    expect(res.output).not.toContain('not enabled for this agent');
    expect(res.output).toContain('Invalid path or unreadable file');
  });
});

describe('tool protocol parser', () => {
  it('parses an explicit ```tool fence', () => {
    const text = 'Sure!\n```tool\n{"tool":"read_file","args":{"path":"a.md"}}\n```';
    expect(extractToolCall(text)?.tool).toBe('read_file');
    expect(extractToolCall(text)?.args).toEqual({ path: 'a.md' });
  });

  it('tolerates ```json fences containing a tool action', () => {
    const text = '```json\n{"tool":"execute_code","args":{"language":"python","code":"print(1)"}}\n```';
    expect(extractToolCall(text)?.tool).toBe('execute_code');
  });

  it('returns null for plain prose', () => {
    expect(extractToolCall('Just answering normally.')).toBeNull();
  });

  it('rejects unknown tool names', () => {
    expect(extractToolCall('```tool\n{"tool":"rm_rf","args":{}}\n```')).toBeNull();
  });
});

describe('tool group expansion', () => {
  it('maps capability groups to concrete tool names', () => {
    expect(expandTools(['file_read', 'code_execution']).sort()).toEqual(['execute_code', 'list_files', 'read_file']);
  });
  it('builds a prompt section only when tools exist', () => {
    expect(buildToolSection([])).toBe('');
    expect(buildToolSection(['write_file'])).toContain('write_file');
  });
});

describe('workspace path safety', () => {
  it('allows normal relative paths', () => {
    expect(safeWorkspacePath('p1', 'docs/report.md').endsWith('p1/docs/report.md' + '')).toBe(true);
  });
  it('blocks traversal attempts', () => {
    expect(() => safeWorkspacePath('p1', '../../etc/passwd')).toThrow(PathSafetyError);
    expect(() => safeWorkspacePath('p1', '/etc/passwd')).not.toThrow(); // leading slash stripped
  });
});

describe('project settings parsing', () => {
  it('merges defaults with stored JSON', () => {
    const s = parseSettings({ settings: '{"orchestrator_type":"moderator","max_turns":5}' } as any);
    expect(s.orchestrator_type).toBe('moderator');
    expect(s.max_turns).toBe(5);
  });
});
