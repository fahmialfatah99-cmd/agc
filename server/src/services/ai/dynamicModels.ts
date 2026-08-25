import { prisma } from '../../db.js';
import { decryptSecret } from '../../crypto.js';
import { ProviderError } from './providerTypes.js';

interface CacheEntry {
  at: number;
  ids: string[];
}

const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const cache = new Map<string, CacheEntry>();

function getCached(key: string): string[] | null {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.ids;
  return null;
}

function normalizeIds(json: any): string[] {
  const rows: any[] = Array.isArray(json) ? json : (json?.data ?? []);
  const ids = rows
    .map((m) => (typeof m === 'string' ? m : m?.id))
    .filter((id): id is string => typeof id === 'string' && id.length > 0);
  return [...new Set(ids)].sort((a, b) => a.localeCompare(b));
}

/** OpenRouter exposes its full model index publicly. */
export async function fetchOpenRouterModels(): Promise<string[]> {
  const cached = getCached('openrouter');
  if (cached) return cached;
  const res = await fetch('https://openrouter.ai/api/v1/models', {
    signal: AbortSignal.timeout(8_000),
    headers: { accept: 'application/json' },
  });
  if (!res.ok) throw new ProviderError(`OpenRouter model list HTTP ${res.status}`, {});
  const ids = normalizeIds(await res.json());
  if (!ids.length) throw new ProviderError('OpenRouter returned an empty model list', {});
  cache.set('openrouter', { at: Date.now(), ids });
  return ids;
}

/**
 * Lists models exposed by the user's configured OpenAI-compatible endpoint
 * (Ollama, LM Studio, vLLM, ...) via GET /v1/models.
 */
export async function fetchCustomEndpointModels(userId: string): Promise<string[]> {
  const cfg = await prisma.providerConfig.findUnique({
    where: { userId_provider: { userId, provider: 'custom_openai_compatible' } },
  });
  if (!cfg?.baseUrl) {
    throw new ProviderError('Add your custom endpoint in Settings → Providers first.', {
      status: 400,
    });
  }
  const cacheKey = `custom:${cfg.baseUrl}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  const base = cfg.baseUrl.replace(/\/+$/, '');
  const url = base.endsWith('/models') ? base : `${base}/models`;
  const headers: Record<string, string> = { accept: 'application/json' };
  if (cfg.apiKeyEncrypted) {
    try {
      headers.Authorization = `Bearer ${decryptSecret({
        ciphertext: cfg.apiKeyEncrypted,
        iv: cfg.apiKeyIv,
        tag: cfg.apiKeyTag,
      })}`;
    } catch {
      /* keyless endpoints are fine */
    }
  }
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(8_000) });
  if (!res.ok) throw new ProviderError(`Endpoint returned HTTP ${res.status} for /models`, {});
  const ids = normalizeIds(await res.json());
  if (!ids.length) throw new ProviderError('Endpoint returned an empty model list', {});
  cache.set(cacheKey, { at: Date.now(), ids });
  return ids;
}
