import { prisma } from '../db.js';
import { executeCode, type CodeLanguage } from './sandbox.js';
import { config } from '../config.js';
import {
  listWorkspaceFiles,
  safeWorkspacePath,
  writeFileArtifact,
  normalizeRel,
  readRealFile,
  statRealFile,
  workspaceDirFor,
  PathSafetyError,
} from './fileService.js';

export const TOOL_NAMES = [
  'list_files',
  'read_file',
  'write_file',
  'execute_code',
  'web_search',
] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

/** Tool capability groups used in the Agent form. */
export const TOOL_GROUPS: Record<string, ToolName[]> = {
  file_read: ['list_files', 'read_file'],
  file_write: ['write_file'],
  code_execution: ['execute_code'],
  web_search: ['web_search'],
};

/**
 * Expands capability group names (file_read, code_execution, ...) into concrete
 * tool names. Direct tool names are passed through.
 */
export function expandTools(groupsOrTools: string[]): ToolName[] {
  const out = new Set<ToolName>();
  for (const g of groupsOrTools) {
    if ((TOOL_NAMES as readonly string[]).includes(g)) out.add(g as ToolName);
    for (const t of TOOL_GROUPS[g] ?? []) out.add(t);
  }
  return [...out];
}

export interface ToolContext {
  projectId: string;
  actorId: string; // "agent:<uuid>" or "user:<uuid>"
  agentId?: string;
}

export interface ToolResult {
  ok: boolean;
  output: string;
  artifactPath?: string;
}

interface ToolDef {
  name: ToolName;
  description: string;
  argsSchema: string; // human-readable JSON schema summary injected into prompts
  enabled: (tools: string[]) => boolean;
  run: (ctx: ToolContext, args: any) => Promise<ToolResult>;
}

function str(args: any): args is Record<string, unknown> {
  return typeof args === 'object' && args !== null && !Array.isArray(args);
}

export const TOOLS: Record<ToolName, ToolDef> = {
  list_files: {
    name: 'list_files',
    description: 'List all files available in the project workspace.',
    argsSchema: '{}',
    enabled: () => true,
    run: async (ctx) => {
      const files = await prisma.artifact.findMany({
        where: { projectId: ctx.projectId },
        select: { path: true, size: true },
        orderBy: { path: 'asc' },
      });
      const listing = files.map((f) => `${f.path} (${f.size} bytes)`).join('\n');
      return { ok: true, output: files.length ? `Workspace files:\n${listing}` : 'Workspace is empty.' };
    },
  },
  read_file: {
    name: 'read_file',
    description: 'Read the text content of a workspace file.',
    argsSchema: '{"path": "docs/report.md"}',
    enabled: () => true,
    run: async (ctx, args) => {
      if (!str(args) || typeof args.path !== 'string') return { ok: false, output: 'read_file requires {"path": "..."}' };
      try {
        const abs = safeWorkspacePath(ctx.projectId, args.path as string);
        const st = statRealFile(abs, workspaceDirFor(ctx.projectId));
        if (!st.isFile()) return { ok: false, output: `Not a regular file: ${args.path}` };
        const content = readRealFile(abs, workspaceDirFor(ctx.projectId)).toString('utf8').slice(0, 32_000);
        const truncatedNote = content.length >= 32_000 ? '\n...[truncated]' : '';
        return { ok: true, output: `Content of ${normalizeRel(args.path as string)}:\n\n${content}${truncatedNote}` };
      } catch (e) {
        if (e instanceof PathSafetyError) return { ok: false, output: `Refused: ${e.message}` };
        return { ok: false, output: `Invalid path or unreadable file: ${args.path}` };
      }
    },
  },
  write_file: {
    name: 'write_file',
    description: 'Create or overwrite a text file in the workspace.',
    argsSchema: '{"path": "output/result.md", "content": "..."}',
    enabled: () => true,
    run: async (ctx, args) => {
      if (!str(args) || typeof args.path !== 'string' || typeof args.content !== 'string')
        return { ok: false, output: 'write_file requires {"path": "...", "content": "..."}' };
      try {
        const rec = await writeFileArtifact(
          { projectId: ctx.projectId, path: args.path as string, createdBy: ctx.actorId, source: 'agent' },
          args.content as string,
          guessContentType(args.path as string)
        );
        return { ok: true, output: `Wrote ${rec.size} bytes to ${rec.path}.`, artifactPath: rec.path };
      } catch {
        return { ok: false, output: `Invalid path: ${args.path}` };
      }
    },
  },
  execute_code: {
    name: 'execute_code',
    description:
      'Execute Python 3 or JavaScript (Node.js) code in a sandbox and get stdout/stderr. Use print()/console.log() for output.',
    argsSchema: '{"language": "python", "code": "print(sum(range(10)))"}',
    enabled: () => true,
    run: async (ctx, args) => {
      if (!str(args)) return { ok: false, output: 'execute_code requires an object argument' };
      const language = args.language === 'javascript' ? 'javascript' : args.language === 'python' ? 'python' : null;
      if (!language || typeof args.code !== 'string')
        return { ok: false, output: 'execute_code requires {"language": "python"|"javascript", "code": "..."}' };
      const result = await executeCode(ctx.projectId, language as CodeLanguage, args.code as string);
      const parts = [`exit=${result.exitCode ?? 'signal'} mode=${result.mode} ${result.durationMs}ms`];
      if (result.stdout) parts.push(`stdout:\n${result.stdout}`);
      else parts.push('stdout: (empty)');
      if (result.stderr) parts.push(`stderr:\n${result.stderr}`);
      return { ok: !result.timedOut && result.exitCode === 0, output: parts.join('\n') };
    },
  },
  web_search: {
    name: 'web_search',
    description: 'Search the web and return top results with snippets.',
    argsSchema: '{"query": "latest news about AI agents"}',
    enabled: (tools) => tools.includes('web_search'),
    run: async (_ctx, args) => {
      if (!config.serperApiKey)
        return { ok: false, output: 'web_search is disabled: no SERPER_API_KEY configured on the server.' };
      if (!str(args) || typeof args.query !== 'string')
        return { ok: false, output: 'web_search requires {"query": "..."}' };
      const res = await fetch('https://google.serper.dev/search', {
        method: 'POST',
        headers: { 'X-API-KEY': config.serperApiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ q: args.query, num: 6 }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) return { ok: false, output: `Search failed: HTTP ${res.status}` };
      const json: any = await res.json();
      const lines = (json.organic ?? []).map(
        (r: any, i: number) => `${i + 1}. ${r.title}\n   ${r.link}\n   ${r.snippet ?? ''}`
      );
      return { ok: true, output: lines.length ? lines.join('\n') : 'No results found.' };
    },
  },
};

/**
 * Builds the tool protocol section appended to an agent's system prompt.
 * Universal across providers: the model answers either in prose or with one
 * fenced ```tool block containing a JSON action.
 */
export function buildToolPromptSection(toolNames: ToolName[]): string {
  if (!toolNames.length) return '';
  const defs = toolNames
    .map((n) => `- ${n}: ${TOOLS[n].description} Arguments JSON schema: ${TOOLS[n].argsSchema}`)
    .join('\n');
  return `
# TOOL PROTOCOL
You can use tools by responding with EXACTLY ONE fenced code block tagged \`tool\`, containing a single JSON object:
\`\`\`tool
{"tool": "<tool_name>", "args": { ... }}
\`\`\`
Rules:
- Respond with prose when you don't need a tool.
- Only call a tool when you need it. After each tool result you may continue or call another tool.
- When your task is complete, respond with your final answer in plain prose WITHOUT a tool block.
- Never invent tool names. Available tools:
${defs}
`.trim();
}

export { buildToolPromptSection as buildToolSection };

export interface ParsedToolCall {
  tool: string;
  args: any;
  rawBlock: string;
}

/** Extracts a tool call from assistant output, tolerating ```json fences too. */
export function extractToolCall(text: string): ParsedToolCall | null {
  // Prefer an explicit ```tool fence anywhere in the output.
  const m = /```tool\s*\n([\s\S]*?)```/.exec(text);
  const candidates: string[] = [];
  if (m) candidates.push(m[1]);
  else {
    const jm = /```(?:json)?\s*\n(\{[\s\S]*?"tool"[\s\S]*?\})\s*```/.exec(text);
    if (jm) candidates.push(jm[1]);
    const bare = /\{\s*"tool"\s*:\s*"[\s\S]*\}/.exec(text.replace(/```/g, ''));
    if (!m && !jm && bare) candidates.push(bare[0]);
  }
  for (const c of candidates) {
    try {
      const parsed = JSON.parse(c.trim());
      if (parsed && typeof parsed.tool === 'string' && parsed.tool in TOOLS) {
        return { tool: parsed.tool, args: parsed.args ?? {}, rawBlock: m?.[0] ?? '' };
      }
    } catch {
      /* try next */
    }
  }
  return null;
}

export async function runTool(
  ctx: ToolContext,
  toolName: string,
  rawArgs: any,
  allowedTools?: readonly string[]
): Promise<ToolResult> {
  const def = TOOLS[toolName as ToolName];
  if (!def) return { ok: false, output: `Unknown tool: ${toolName}` };
  // Security control (not just prompt hygiene): a model emitting an unlisted
  // tool must never reach the executor, even via indirect injection.
  if (allowedTools && !allowedTools.includes(toolName)) {
    return { ok: false, output: `Tool "${toolName}" is not enabled for this agent. Enabled tools: ${allowedTools.join(', ') || '(none)'}` };
  }
  try {
    return await def.run(ctx, rawArgs);
  } catch (e) {
    return { ok: false, output: `Tool error: ${e instanceof Error ? e.message : String(e)}` };
  }
}

export function guessContentType(p: string): string {
  const ext = p.split('.').pop()?.toLowerCase();
  switch (ext) {
    case 'md': return 'text/markdown';
    case 'txt': return 'text/plain';
    case 'html': return 'text/html';
    case 'css': return 'text/css';
    case 'js': case 'mjs': return 'text/javascript';
    case 'ts': return 'text/typescript';
    case 'py': return 'text/x-python';
    case 'json': return 'application/json';
    case 'csv': return 'text/csv';
    case 'png': return 'image/png';
    case 'jpg': case 'jpeg': return 'image/jpeg';
    case 'svg': return 'image/svg+xml';
    case 'pdf': return 'application/pdf';
    default: return 'application/octet-stream';
  }
}
