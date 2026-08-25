import { prisma } from '../../db.js';
import { decryptSecret } from '../../crypto.js';
import { config } from '../../config.js';
import type { AIProvider } from './providerTypes.js';
import { ProviderError, ProviderType } from './providerTypes.js';
import { OpenAICompatibleProvider } from './openaiCompatible.js';
import { AnthropicProvider } from './anthropic.js';
import { GoogleProvider } from './google.js';
import { CohereProvider } from './cohere.js';

export const MODEL_CATALOG: Record<ProviderType, string[]> = {
  // Newest first — curated to currently-served API IDs (verified Aug 2026).
  openai: [
    'gpt-5.6',
    'gpt-5.6-sol',
    'gpt-5.6-terra',
    'gpt-5.6-luna',
    'gpt-5.5',
    'gpt-5.5-pro',
    'gpt-5.4',
    'gpt-5.4-mini',
    'gpt-5.4-nano',
    'gpt-5.2',
    'gpt-5.2-pro',
    'gpt-5.1',
    'gpt-5.1-thinking',
    'gpt-5',
    'gpt-5-mini',
    'gpt-5-nano',
    'o3',
    'o4-mini',
  ],
  anthropic: [
    'claude-opus-5',
    'claude-sonnet-5',
    'claude-fable-5',
    'claude-haiku-4-5-20251001',
    'claude-opus-4-8',
    'claude-opus-4-7',
    'claude-opus-4-6',
    'claude-sonnet-4-6',
    'claude-opus-4-5-20251101',
    'claude-sonnet-4-5-20250929',
  ],
  google: [
    'gemini-3.7-flash',
    'gemini-3.6-flash',
    'gemini-3.5-flash',
    'gemini-3.5-flash-lite',
    'gemini-3.1-pro',
    'gemini-3.1-flash-lite',
    'gemini-3-pro',
    'gemini-2.5-pro',
    'gemini-2.5-flash',
  ],
  mistral: [
    'mistral-large-latest', // Large 3 (open-weight flagship)
    'mistral-medium-latest', // Medium 3.5
    'mistral-small-latest', // Small 4
    'ministral-14b-latest',
    'ministral-8b-latest',
    'devstral-medium-latest',
    'codestral-latest',
  ],
  cohere: [
    'command-a-plus-05-2026',
    'command-a-03-2025',
    'north-mini-code-1-0',
    'command-r7b-12-2024',
    'command-r-plus-08-2024',
    'command-r-08-2024',
  ],
  openrouter: [
    'anthropic/claude-opus-5',
    'anthropic/claude-sonnet-5',
    'anthropic/claude-fable-5',
    'anthropic/claude-opus-4.8',
    'openai/gpt-5.6-sol',
    'openai/gpt-5.6-terra',
    'openai/gpt-5.6-luna',
    'openai/gpt-5.5',
    'google/gemini-3.7-flash',
    'google/gemini-3.6-flash',
    'google/gemini-3.5-flash',
    'google/gemini-3.5-flash-lite',
    'x-ai/grok-4.6',
    'x-ai/grok-4.5',
    'meta-llama/llama-4-maverick',
    'meta-llama/llama-4-scout',
    'deepseek/deepseek-v4-pro',
    'deepseek/deepseek-v4-flash',
    'qwen/qwen3.8-max',
    'moonshotai/kimi-k3',
    'z-ai/glm-5.3',
    'mistralai/mistral-large-2512',
    'cohere/command-a',
  ],
  custom_openai_compatible: [],
};

/**
 * Resolves credentials for a user's provider: their encrypted ProviderConfig first,
 * then environment fallback keys.
 */
export async function createProvider(
  userId: string,
  type: ProviderType
): Promise<{ provider: AIProvider; baseUrl: string | null; source: 'user' | 'env' }> {
  if (!(type as string in config.providerEnvKeys) && type !== 'custom_openai_compatible') {
    throw new ProviderError(`Unknown provider type: ${type}`, { status: 400 });
  }
  const cfg = await prisma.providerConfig.findUnique({
    where: { userId_provider: { userId, provider: type } },
  });
  if (!cfg && type === 'custom_openai_compatible') {
    throw new ProviderError('No configuration found for custom endpoint. Add it in Settings.', {
      status: 400,
    });
  }
  let apiKey = '';
  let baseUrl: string | null = null;
  let source: 'user' | 'env' = 'user';
  if (cfg) {
    // Empty ciphertext = intentionally stored without a key (e.g. local Ollama).
    apiKey = cfg.apiKeyEncrypted
      ? decryptSecret({ ciphertext: cfg.apiKeyEncrypted, iv: cfg.apiKeyIv, tag: cfg.apiKeyTag })
      : '';
    baseUrl = cfg.baseUrl;
  } else {
    apiKey = config.providerEnvKeys[type] ?? '';
    source = 'env';
    if (!apiKey) {
      throw new ProviderError(
        `No API key configured for "${type}". Add one in Settings → Providers.`,
        { status: 400 }
      );
    }
  }
  return { provider: instantiate(type, apiKey, baseUrl), baseUrl, source };
}

export function instantiate(
  type: ProviderType,
  apiKey: string,
  baseUrl?: string | null
): AIProvider {
  switch (type) {
    case 'openai':
    case 'mistral':
    case 'openrouter':
    case 'custom_openai_compatible':
      return new OpenAICompatibleProvider(type, apiKey, baseUrl);
    case 'anthropic':
      return new AnthropicProvider(apiKey);
    case 'google':
      return new GoogleProvider(apiKey);
    case 'cohere':
      return new CohereProvider(apiKey);
    default:
      throw new ProviderError(`Unsupported provider: ${type}`, { status: 400 });
  }
}

/** Quick connectivity check used by the settings page ("Test" button). */
export async function testProvider(
  userId: string,
  type: ProviderType
): Promise<{ ok: boolean; error?: string }> {
  try {
    const cfg = await prisma.providerConfig.findUnique({
      where: { userId_provider: { userId, provider: type } },
    });
    const { provider } = await createProvider(userId, type);
    const res = await provider.generate({
      model:
        cfg?.defaultModel ??
        (type === 'custom_openai_compatible' ? 'default' : MODEL_CATALOG[type][0]),
      systemPrompt: 'You are a health-check endpoint. Reply with exactly: OK',
      messages: [{ role: 'user', content: 'ping' }],
      maxTokens: 16,
      temperature: 0,
    });
    return { ok: true, error: res.text ? undefined : 'Empty response' };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
