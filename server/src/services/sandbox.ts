import { execFile, execFile as execFileCb, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';

export type CodeLanguage = 'python' | 'javascript';

export interface ExecutionResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
  mode: 'process' | 'docker';
}

const EXT: Record<CodeLanguage, string> = { python: 'py', javascript: 'js' };
const RUNNER: Record<CodeLanguage, string> = { python: 'python3', javascript: 'node' };

// ---------------------------------------------------------------------------
// Global concurrency guard: every sandboxed execution holds one slot so a
// burst of agent turns cannot spawn dozens of interpreters at once.
// ---------------------------------------------------------------------------
const MAX_CONCURRENT = Math.max(1, config.sandbox.maxConcurrent);
let active = 0;
const waiters: Array<() => void> = [];
async function acquireSlot(): Promise<void> {
  if (active < MAX_CONCURRENT) {
    active++;
    return;
  }
  await new Promise<void>((r) => waiters.push(r));
  active++;
}
function releaseSlot(): void {
  active--;
  waiters.shift()?.();
}

let dockerAvailable: boolean | null = null;
function hasDocker(): Promise<boolean> {
  if (dockerAvailable !== null) return Promise.resolve(dockerAvailable);
  return new Promise((resolve) => {
    execFile('docker', ['info', '--format', 'ok'], { timeout: 5000 }, (err) => {
      dockerAvailable = !err;
      resolve(dockerAvailable);
    });
  });
}

/**
 * Executes untrusted code inside the project workspace directory.
 *
 * - process mode: child_process with hard timeout + SIGKILL, minimal env,
 *   POSIX rlimits (CPU / address space / file size), cwd restricted to the
 *   workspace. Lightweight; NOT a kernel-level boundary — use only when all
 *   users of this deployment are trusted.
 * - docker mode: isolated container (--network none, memory/cpu caps, tmpfs,
 *   non-root, dropped capabilities). When SANDBOX_MODE=docker is requested the
 *   deployment FAILS CLOSED: a broken docker setup never falls back to running
 *   code directly on the host.
 */
export async function executeCode(
  projectId: string,
  language: CodeLanguage,
  code: string
): Promise<ExecutionResult> {
  await acquireSlot();
  const startedTotal = Date.now();
  try {
    return await executeCodeInner(projectId, language, code, startedTotal);
  } finally {
    releaseSlot();
  }
}

async function executeCodeInner(
  projectId: string,
  language: CodeLanguage,
  code: string,
  startedTotal: number
): Promise<ExecutionResult> {
  const workspace = path.join(config.workspacesRoot, projectId);
  fs.mkdirSync(workspace, { recursive: true });

  const sandboxDir = path.join(workspace, '.sandbox');
  fs.mkdirSync(sandboxDir, { recursive: true });
  // CSPRNG filename inside the shared per-project temp dir.
  const fileName = `run-${crypto.randomBytes(12).toString('hex')}.${EXT[language]}`;
  const absFile = path.join(sandboxDir, fileName);
  fs.writeFileSync(absFile, code, { encoding: 'utf8', mode: 0o644 });

  let wantDocker: boolean;
  if (config.sandbox.mode === 'docker') {
    wantDocker = true; // explicit isolation requirement
  } else if (config.sandbox.mode === 'process') {
    wantDocker = false; // explicitly lightweight; operator accepted weaker isolation
  } else {
    // Auto mode: prefer docker when a working daemon is present.
    wantDocker = await hasDocker();
  }

  try {
    if (wantDocker) {
      try {
        return await runInDocker(projectId, language, `.sandbox/${fileName}`, startedTotal);
      } catch (e) {
        if (config.sandbox.mode === 'docker') {
          // Fail closed: the operator explicitly requested isolation.
          console.error('[sandbox] docker mode requested but execution failed:', e);
          return {
            stdout: '',
            stderr:
              `[Sandbox] Code execution is configured to require Docker isolation, but it failed: ` +
              `${e instanceof Error ? e.message : String(e)}. Execution was refused (no fallback to host).`,
            exitCode: null,
            timedOut: false,
            durationMs: Date.now() - startedTotal,
            mode: 'docker',
          };
        }
        console.warn('[sandbox] docker execution failed, falling back to process:', e);
      }
    }
    return await runInProcess(language, absFile, workspace, startedTotal);
  } finally {
    fs.rmSync(absFile, { force: true });
  }
}

/**
 * Wraps the interpreter in `sh -c 'ulimit ...; exec "$@"'` with FIXED arguments
 * (no user input is ever interpolated into the shell string). This enforces:
 *   -t : CPU seconds        -v : address-space KB (best-effort)
 *   -f : max file size KB   (blocks disk-fill from the workspace volume)
 *   -u : max processes
 */
const PROCESS_RLIMITS = {
  cpuSeconds: Math.max(1, Math.ceil(config.sandbox.timeoutMs / 1000)),
  addrSpaceKb: 512 * 1024,
  fileSizeKb: 32 * 1024,
  maxProcs: 64,
};

function runnerCommand(language: CodeLanguage, absFile: string): { cmd: string; args: string[] } {
  const ulimit = [
    `-t ${PROCESS_RLIMITS.cpuSeconds}`,
    `-v ${PROCESS_RLIMITS.addrSpaceKb}`,
    `-f ${PROCESS_RLIMITS.fileSizeKb}`,
    `-u ${PROCESS_RLIMITS.maxProcs}`,
  ].join(' ');
  return {
    cmd: '/bin/sh',
    args: ['-c', `ulimit ${ulimit} 2>/dev/null; exec "$@"`, '--', RUNNER[language], absFile],
  };
}

function runInProcess(
  language: CodeLanguage,
  absFile: string,
  cwd: string,
  started: number
): Promise<ExecutionResult> {
  return new Promise((resolve) => {
    const { cmd, args } = runnerCommand(language, absFile);
    const child = spawn(cmd, args, {
      cwd,
      env: {
        PATH: '/usr/local/bin:/usr/bin:/bin',
        HOME: cwd,
        PYTHONDONTWRITEBYTECODE: '1',
        NODE_OPTIONS: '--max-old-space-size=256',
        LANG: 'C.UTF-8',
      },
    });
    let stdout = Buffer.alloc(0) as Buffer<ArrayBufferLike>;
    let stderr = Buffer.alloc(0) as Buffer<ArrayBufferLike>;
    let timedOut = false;

    const cap = (buf: Buffer, chunk: Buffer): Buffer =>
      buf.length < config.sandbox.maxOutputBytes ? Buffer.concat([buf, chunk]) : buf;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, config.sandbox.timeoutMs);

    child.stdout.on('data', (c: Buffer) => (stdout = cap(stdout, c)));
    child.stderr.on('data', (c: Buffer) => (stderr = cap(stderr, c)));
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({
        stdout: '',
        stderr: `Failed to start ${RUNNER[language]}: ${err.message}`,
        exitCode: null,
        timedOut: false,
        durationMs: Date.now() - started,
        mode: 'process',
      });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({
        stdout: stdout.toString('utf8'),
        stderr:
          stderr.toString('utf8') +
          (timedOut ? `\n[Sandbox] Killed after ${config.sandbox.timeoutMs}ms timeout` : ''),
        exitCode: code,
        timedOut,
        durationMs: Date.now() - started,
        mode: 'process',
      });
    });
  });
}

/** Deterministic container name lets us kill leaked containers deterministically. */
let containerSeq = 0;

function runInDocker(
  projectId: string,
  language: CodeLanguage,
  relFile: string,
  started: number
): Promise<ExecutionResult> {
  const image = language === 'python' ? config.sandbox.pythonImage : config.sandbox.nodeImage;
  const workspacePath = `${config.workspacesRoot}/${projectId}`;
  const name = `aace-sbx-${projectId.slice(0, 8)}-${process.pid}-${containerSeq++}`;
  const args = [
    'run',
    '--rm',
    '--network=none',
    '--memory=256m',
    '--memory-swap=256m',
    '--cpus=0.5',
    '--pids-limit=64',
    '--read-only',
    '--user', '1000:1000',
    '--cap-drop=ALL',
    '--security-opt=no-new-privileges',
    '--tmpfs=/tmp:size=16m,noexec',
    '-v=' + workspacePath + ':/workspace',
    '-w=/workspace',
    '--name=' + name,
    image,
    RUNNER[language],
    `/workspace/${relFile}`,
  ];
  return new Promise((resolve, reject) => {
    execFileCb(
      'docker',
      args,
      { timeout: config.sandbox.timeoutMs + 5000, maxBuffer: config.sandbox.maxOutputBytes * 2 },
      (err, stdout, stderr) => {
        if (err && (err as any).code === 'ENOENT') return reject(err);
        // The timeout above kills only the CLI client — make sure the daemon
        // container itself does not keep burning CPU afterwards.
        if (err && (err as any).killed) {
          execFileCb('docker', ['rm', '-f', name], { timeout: 10_000 }, () => {});
        }
        const timedOut = Boolean(err && (err as any).killed);
        resolve({
          stdout: String(stdout ?? ''),
          stderr: String(stderr ?? '') + (timedOut ? '\n[Sandbox] Timed out' : ''),
          exitCode: err && typeof (err as any).code === 'number' ? (err as any).code : err ? 1 : 0,
          timedOut,
          durationMs: Date.now() - started,
          mode: 'docker',
        });
      }
    );
  });
}
