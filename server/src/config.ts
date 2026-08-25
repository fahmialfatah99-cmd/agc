import dotenv from 'dotenv';
import path from 'node:path';
import fs from 'node:fs';

dotenv.config();

const rootDir = path.resolve(import.meta.dirname, '..');

function str(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (v === undefined) throw new Error(`Missing required env var: ${name}`);
  return v;
}

function int(name: string, fallback: number): number {
  const v = process.env[name];
  return v ? parseInt(v, 10) : fallback;
}

const dataRoot = path.isAbsolute(str('FILE_STORAGE_PATH', './data/uploads'))
  ? str('FILE_STORAGE_PATH', './data/uploads')
  : path.resolve(rootDir, str('FILE_STORAGE_PATH', './data/uploads'));

export const config = {
  port: int('PORT', 4000),
  nodeEnv: str('NODE_ENV', 'development'),
  clientOrigin: str('CLIENT_ORIGIN', 'http://localhost:5173').split(',').map((s) => s.trim()),
  jwtSecret: str('JWT_SECRET', 'dev-only-secret-change-me'),
  encryptionKey: str(
    'ENCRYPTION_KEY',
    '0000000000000000000000000000000000000000000000000000000000000000'
  ),
  databaseUrl: str('DATABASE_URL', 'file:./dev.db'),
  // Secure cookies over plain HTTP break sessions on non-localhost deployments,
  // so this is opt-in: set COOKIE_SECURE=true when serving over HTTPS.
  cookieSecure: str('COOKIE_SECURE', 'false') === 'true',
  dataRoot,
  workspacesRoot: path.join(dataRoot, 'workspaces'),
  providerEnvKeys: {
    openai: process.env.OPENAI_API_KEY || '',
    anthropic: process.env.ANTHROPIC_API_KEY || '',
    google: process.env.GOOGLE_API_KEY || '',
    mistral: process.env.MISTRAL_API_KEY || '',
    cohere: process.env.COHERE_API_KEY || '',
    openrouter: process.env.OPENROUTER_API_KEY || '',
    custom_openai_compatible: '',
  } as Record<string, string>,
  sandbox: {
    mode: str('SANDBOX_MODE', 'process') as 'process' | 'docker' | 'auto',
    pythonImage: str('SANDBOX_PYTHON_IMAGE', 'python:3.11-slim'),
    nodeImage: str('SANDBOX_NODE_IMAGE', 'node:20-slim'),
    timeoutMs: int('MAX_CODE_EXECUTION_TIMEOUT_MS', 10000),
    maxOutputBytes: 64 * 1024,
    maxConcurrent: int('MAX_CONCURRENT_SANDBOX', 4),
  },
  serperApiKey: process.env.SERPER_API_KEY || '',
  seedDemo: str('SEED_DEMO', 'false') === 'true',
  aiTimeoutMs: int('AI_TIMEOUT_MS', 120_000),
  aiMaxRetries: int('AI_MAX_RETRIES', 3),
};

fs.mkdirSync(config.workspacesRoot, { recursive: true });

const KNOWN_DEFAULT_JWT = new Set([
  'dev-only-secret-change-me',
  'change-me-to-a-long-random-string',
  'please-change-me-in-production',
]);
const KNOWN_DEFAULT_ENC = /^(0{64}|a{64}|b{64})$/i;

if (config.nodeEnv === 'production') {
  // Fail closed: a deployment reachable by others must never run on secrets
  // that are public in the repository. Development keeps a warning only.
  if (KNOWN_DEFAULT_JWT.has(config.jwtSecret)) {
    throw new Error(
      'Refusing to start: JWT_SECRET is a known default. Generate one with `openssl rand -hex 32` and set it in .env.'
    );
  }
  if (KNOWN_DEFAULT_ENC.test(config.encryptionKey)) {
    throw new Error(
      'Refusing to start: ENCRYPTION_KEY is a known default. Generate one with `openssl rand -hex 32` and set it in .env.'
    );
  }
} else {
  if (KNOWN_DEFAULT_JWT.has(config.jwtSecret) || KNOWN_DEFAULT_ENC.test(config.encryptionKey)) {
    console.warn('⚠️  Using default JWT_SECRET/ENCRYPTION_KEY — fine for local dev, never in production.');
  }
}

export function workspaceDir(projectId: string): string {
  const dir = path.join(config.workspacesRoot, projectId);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
