import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { requireAuth, type AuthedRequest } from '../middleware/auth.js';
import { AppError } from '../errors.js';
import { encryptSecret, decryptSecret, maskSecret } from '../crypto.js';
import { PROVIDER_TYPES, type ProviderType } from '../services/ai/providerTypes.js';
import { MODEL_CATALOG, createProvider, testProvider } from '../services/ai/index.js';
import {
  fetchCustomEndpointModels,
  fetchOpenRouterModels,
} from '../services/ai/dynamicModels.js';

export const providersRouter = Router();

const configBody = z.object({
  provider: z.enum(PROVIDER_TYPES),
  apiKey: z.string().max(2000).optional(), // omit to keep existing key
  baseUrl: z.string().url().max(500).optional().nullable(),
  defaultModel: z.string().max(160).optional().nullable(),
  label: z.string().max(120).optional().nullable(),
});

providersRouter.use(requireAuth);

/** List provider configs WITHOUT ever exposing keys. */
providersRouter.get('/', async (req: AuthedRequest, res, next) => {
  try {
    const rows = await prisma.providerConfig.findMany({
      where: { userId: req.user!.id },
      orderBy: { createdAt: 'asc' },
    });
    res.json(
      rows.map((r) => ({
        id: r.id,
        provider: r.provider,
        hasKey: Boolean(r.apiKeyEncrypted),
        keyPreview: r.apiKeyEncrypted ? previewKey(r) : null,
        baseUrl: r.baseUrl,
        defaultModel: r.defaultModel,
        label: r.label,
        createdAt: r.createdAt,
      }))
    );
  } catch (e) {
    next(e);
  }
});

function previewKey(r: { apiKeyEncrypted: string; apiKeyIv: string; apiKeyTag: string }): string {
  try {
    return maskSecret(
      decryptSecret({ ciphertext: r.apiKeyEncrypted, iv: r.apiKeyIv, tag: r.apiKeyTag })
    );
  } catch {
    return '(undecryptable — re-enter the key)';
  }
}

/** Create or update (upsert per provider). Keys are stored AES-256-GCM encrypted. */
providersRouter.post('/', async (req: AuthedRequest, res, next) => {
  try {
    const body = configBody.parse(req.body);
    if (body.provider === 'custom_openai_compatible' && !body.baseUrl && !req.body.keepExistingBaseUrl) {
      throw new AppError(422, 'Custom endpoint requires a base URL');
    }
    const existing = await prisma.providerConfig.findUnique({
      where: { userId_provider: { userId: req.user!.id, provider: body.provider } },
    });
    const enc = body.apiKey ? encryptSecret(body.apiKey) : null;
    const shared = {
      baseUrl: body.baseUrl === undefined ? existing?.baseUrl ?? null : body.baseUrl,
      defaultModel: body.defaultModel === undefined ? existing?.defaultModel ?? null : body.defaultModel,
      label: body.label === undefined ? existing?.label ?? null : body.label,
    };
    let row;
    if (existing) {
      row = await prisma.providerConfig.update({
        where: { id: existing.id },
        data: {
          ...shared,
          ...(enc ? { apiKeyEncrypted: enc.ciphertext, apiKeyIv: enc.iv, apiKeyTag: enc.tag } : {}),
        },
      });
    } else if (body.provider === 'custom_openai_compatible') {
      // Local endpoints (Ollama, LM Studio, vLLM) legitimately run without keys.
      const noKey = enc ?? { ciphertext: '', iv: '', tag: '' };
      row = await prisma.providerConfig.create({
        data: {
          userId: req.user!.id,
          provider: body.provider,
          ...shared,
          apiKeyEncrypted: noKey.ciphertext,
          apiKeyIv: noKey.iv,
          apiKeyTag: noKey.tag,
        },
      });
    } else {
      if (!enc) throw new AppError(422, 'API key is required when adding a provider');
      row = await prisma.providerConfig.create({
        data: {
          userId: req.user!.id,
          provider: body.provider,
          ...shared,
          apiKeyEncrypted: enc.ciphertext,
          apiKeyIv: enc.iv,
          apiKeyTag: enc.tag,
        },
      });
    }
    res.status(existing ? 200 : 201).json({
      id: row.id,
      provider: row.provider,
      hasKey: Boolean(row.apiKeyEncrypted),
      keyPreview: row.apiKeyEncrypted ? previewKey(row) : null,
      baseUrl: row.baseUrl,
      defaultModel: row.defaultModel,
      label: row.label,
    });
  } catch (e) {
    next(e);
  }
});

providersRouter.delete('/:id', async (req: AuthedRequest, res, next) => {
  try {
    const existing = await prisma.providerConfig.findFirst({
      where: { id: req.params.id, userId: req.user!.id },
    });
    if (!existing) throw new AppError(404, 'Provider config not found');
    await prisma.providerConfig.delete({ where: { id: existing.id } });
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

providersRouter.post('/test', async (req: AuthedRequest, res, next) => {
  try {
    const { provider } = z.object({ provider: z.enum(PROVIDER_TYPES) }).parse(req.body);
    // Ensure a key exists for this user before testing.
    await createProvider(req.user!.id, provider);
    res.json(await testProvider(req.user!.id, provider));
  } catch (e) {
    if (e instanceof AppError || (e as any)?.status) {
      res.json({ ok: false, error: (e as Error).message });
      return;
    }
    next(e);
  }
});

/**
 * Model list for the agent-form dropdown.
 * - Fixed providers: curated catalog.
 * - openrouter: LIVE index fetched from OpenRouter's public API (cached 6h),
 *   falling back to the catalog when unreachable.
 * - custom_openai_compatible: LIVE GET /models from the user's endpoint.
 */
providersRouter.get('/models', async (req: AuthedRequest, res, next) => {
  try {
    const { type } = z
      .object({ type: z.enum(PROVIDER_TYPES) })
      .parse({ type: req.query.type });

    if (type === 'custom_openai_compatible') {
      const cfg = await prisma.providerConfig.findUnique({
        where: { userId_provider: { userId: req.user!.id, provider: 'custom_openai_compatible' } },
      });
      try {
        return res.json({ source: 'endpoint', models: await fetchCustomEndpointModels(req.user!.id) });
      } catch (e: any) {
        // Graceful degradation: keep the saved default model selectable so the
        // user can still create/edit agents while the endpoint is down.
        return res.json({
          source: 'unavailable',
          error: e?.message ?? 'Endpoint not reachable',
          models: cfg?.defaultModel ? [cfg.defaultModel] : [],
        });
      }
    }

    if (type === 'openrouter') {
      try {
        return res.json({ source: 'live', models: await fetchOpenRouterModels() });
      } catch {
        return res.json({ source: 'catalog', models: MODEL_CATALOG.openrouter });
      }
    }

    res.json({ source: 'catalog', models: MODEL_CATALOG[type] });
  } catch (e) {
    next(e);
  }
});
