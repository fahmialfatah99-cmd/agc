import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  useDeleteProviderConfig,
  useProviderConfigs,
  useProviderModels,
  useSaveProviderConfig,
  useTestProvider,
} from '../api/hooks';
import { PROVIDER_LABELS, type ProviderConfigView, type ProviderType } from '../api/types';
import { Badge, Button, Field, Input, Select, cn, timeAgo } from '../components/ui';

type Draft = Partial<Record<ProviderType, { apiKey?: string; baseUrl?: string; defaultModel?: string }>>;

export function SettingsPage() {
  const { data: configs } = useProviderConfigs();
  const save = useSaveProviderConfig();
  const del = useDeleteProviderConfig();
  const test = useTestProvider();
  const [drafts, setDrafts] = useState<Draft>({});
  const [results, setResults] = useState<Partial<Record<ProviderType, string | null>>>({});

  const byProvider = new Map((configs ?? []).map((c) => [c.provider as ProviderType, c]));
  const providers = Object.keys(PROVIDER_LABELS) as ProviderType[];

  async function persist(p: ProviderType, d: { apiKey?: string; baseUrl?: string; defaultModel?: string }) {
    await save.mutateAsync({
      provider: p,
      apiKey: d.apiKey || undefined,
      baseUrl: p === 'custom_openai_compatible' ? d.baseUrl ?? undefined : undefined,
      defaultModel: d.defaultModel !== undefined ? d.defaultModel || null : undefined,
    });
    setDrafts((prev) => ({ ...prev, [p]: {} }));
  }

  async function runTest(p: ProviderType) {
    setResults((r) => ({ ...r, [p]: null }));
    try {
      const res = await test.mutateAsync(p);
      setResults((r) => ({ ...r, [p]: res.ok ? '✓ Connected' : `✗ ${res.error ?? 'Failed'}` }));
    } catch (e: any) {
      setResults((r) => ({ ...r, [p]: `✗ ${e.message}` }));
    }
  }

  return (
    <div className="mx-auto max-w-3xl p-6">
      <header className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="text-lg font-bold text-zinc-100">Provider settings</h1>
          <p className="text-xs text-zinc-500">API keys are encrypted with AES-256-GCM and never sent back to the browser.</p>
        </div>
        <Link to="/dashboard"><Button size="sm" variant="ghost">← Dashboard</Button></Link>
      </header>

      <div className="space-y-3">
        {providers.map((p) => (
          <ProviderCard
            key={p}
            provider={p}
            cfg={byProvider.get(p)}
            draft={drafts[p] ?? {}}
            result={results[p]}
            onDraft={(d) => setDrafts((prev) => ({ ...prev, [p]: { ...prev[p], ...d } }))}
            onPersist={() => persist(p, drafts[p] ?? {})}
            onRemove={() => {
              const c = byProvider.get(p);
              if (c) confirm(`Remove ${PROVIDER_LABELS[p]} config?`) && del.mutate(c.id);
            }}
            onTest={() => runTest(p)}
            testPending={test.isPending}
          />
        ))}
      </div>

      <p className="mt-6 rounded-xl border border-zinc-800 bg-black/20 p-4 text-xs leading-relaxed text-zinc-500">
        <strong className="text-zinc-400">Tip:</strong> server-level fallback keys can also be provided via environment
        variables (<code className="font-mono text-zinc-400">OPENAI_API_KEY</code>,{' '}
        <code className="font-mono text-zinc-400">ANTHROPIC_API_KEY</code>, …). Keys added here take priority.
        For local models without an internet-facing endpoint, use the custom provider with your Ollama / LM Studio / vLLM URL.
      </p>
    </div>
  );
}

function ProviderCard({
  provider: p,
  cfg,
  draft,
  result,
  onDraft,
  onPersist,
  onRemove,
  onTest,
  testPending,
}: {
  provider: ProviderType;
  cfg?: ProviderConfigView;
  draft: { apiKey?: string; baseUrl?: string; defaultModel?: string };
  result?: string | null;
  onDraft: (d: { apiKey?: string; baseUrl?: string; defaultModel?: string }) => void;
  onPersist: () => void;
  onRemove: () => void;
  onTest: () => void;
  testPending: boolean;
}) {
  // Per-provider live/catalog model list for the default-model dropdown.
  const modelsQuery = useProviderModels(p);
  const isCustom = p === 'custom_openai_compatible';
  const savedDefault = cfg?.defaultModel ?? '';

  const modelOptions = (() => {
    const base = modelsQuery.data?.models ?? [];
    if (isCustom) return base; // unknown until endpoint configured
    return savedDefault && !base.includes(savedDefault) ? [...base, savedDefault].sort() : base;
  })();

  const selectedModel = draft.defaultModel ?? savedDefault;
  // A custom endpoint counts as configured even without an API key
  // (local Ollama / vLLM setups are keyless by design).
  const configured = Boolean(cfg && (cfg.hasKey || (isCustom && cfg.baseUrl)));

  return (
    <div className={cn('rounded-xl border bg-surface-raised p-4', configured ? 'border-zinc-800' : 'border-dashed border-zinc-800')}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-800 bg-black/40 text-xs font-bold text-indigo-300">
            {PROVIDER_LABELS[p].slice(0, 2).toUpperCase()}
          </span>
          <h3 className="font-semibold text-zinc-100">{PROVIDER_LABELS[p]}</h3>
          {configured ? (
            <Badge tone="green">{cfg!.hasKey ? cfg!.keyPreview : 'endpoint ready'}</Badge>
          ) : (
            <Badge tone="amber">not configured</Badge>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          {cfg?.createdAt && <span className="text-[11px] text-zinc-600">added {timeAgo(cfg.createdAt)}</span>}
          {/* Test & Remove must exist for EVERY saved config — including keyless ones. */}
          {cfg && (
            <>
              <Button size="sm" variant="outline" onClick={onTest} disabled={testPending || !configured}>
                Test
              </Button>
              <Button size="sm" variant="ghost" className="text-red-400 hover:bg-red-500/10" onClick={onRemove}>
                Remove
              </Button>
            </>
          )}
        </div>
      </div>

      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <Field label={cfg?.hasKey ? 'Replace API key' : 'API key'}>
          <Input
            type="password"
            placeholder={cfg?.hasKey ? '•••••••••••• (unchanged)' : 'Paste API key…'}
            value={draft.apiKey ?? ''}
            onChange={(e) => onDraft({ apiKey: e.target.value })}
          />
        </Field>
        {!isCustom && (
          <Field
            label="Default model"
            hint={
              modelsQuery.isLoading
                ? 'Loading models…'
                : modelsQuery.data?.source === 'live'
                  ? 'Live list fetched from OpenRouter.'
                  : 'Curated list.'
            }
          >
            <Select
              value={selectedModel}
              disabled={modelsQuery.isLoading || !modelOptions.length}
              onChange={(e) => onDraft({ defaultModel: e.target.value })}
            >
              {!modelOptions.length ? (
                <option value="">No models available</option>
              ) : (
                <>
                  <option value="">— provider default —</option>
                  {modelOptions.map((m) => (
                    <option key={m} value={m}>{m}</option>
                  ))}
                </>
              )}
            </Select>
          </Field>
        )}
      </div>

      <div className="mt-2 flex items-end gap-2">
        {isCustom ? (
          <>
            <Field label="Base URL" hint="e.g. http://localhost:11434/v1 (Ollama)">
              <Input
                placeholder="http://localhost:11434/v1"
                defaultValue={cfg?.baseUrl ?? ''}
                onChange={(e) => onDraft({ baseUrl: e.target.value })}
              />
            </Field>
            <Field label="Default model" hint="e.g. llama3.1">
              <Input
                placeholder="llama3.1"
                defaultValue={savedDefault}
                onChange={(e) => onDraft({ defaultModel: e.target.value })}
              />
            </Field>
            <Button
              variant="secondary"
              disabled={!draft.baseUrl && !draft.defaultModel && draft.defaultModel !== ''}
              title="Edit Base URL or Default model, then save"
              onClick={onPersist}
            >
              {cfg ? 'Update endpoint' : 'Save endpoint'}
            </Button>
          </>
        ) : (
          <Button
            variant="secondary"
            disabled={!draft.apiKey && draft.defaultModel === undefined}
            title={draft.apiKey || draft.defaultModel !== undefined ? '' : 'Pick a model or type a new key first'}
            onClick={onPersist}
          >
            {cfg?.hasKey || cfg?.defaultModel ? 'Update' : 'Save'}
          </Button>
        )}
      </div>

      {result !== undefined && result !== null && (
        <p className={cn('mt-2 rounded-lg px-3 py-1.5 text-xs', result.startsWith('✓') ? 'bg-emerald-500/10 text-emerald-400' : 'bg-red-500/10 text-red-400')}>
          {result}
        </p>
      )}
    </div>
  );
}
