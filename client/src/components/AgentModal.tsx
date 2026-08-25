import { useEffect, useMemo, useState } from 'react';
import { useAgents, useCreateAgent, useDeleteAgent, usePresets, useProviderConfigs, useProviderModels, useToggleAgent, useUpdateAgent } from '../api/hooks';
import type { Agent, AgentPreset, ProviderType } from '../api/types';
import { PROVIDER_LABELS } from '../api/types';
import { Avatar } from './Avatar';
import { Badge, Button, Field, Input, Modal, Select, Spinner, Textarea, cn } from './ui';

const TOOL_OPTIONS = [
  { key: 'file_read', label: 'Read files', desc: 'list_files + read_file' },
  { key: 'file_write', label: 'Write files', desc: 'create/update workspace files' },
  { key: 'code_execution', label: 'Run code', desc: 'sandboxed Python/JS' },
  { key: 'web_search', label: 'Web search', desc: 'requires server search key' },
];

export function AgentModal({
  projectId,
  open,
  onClose,
  editing,
}: {
  projectId: string;
  open: boolean;
  onClose: () => void;
  editing?: Agent | null;
}) {
  const presets = usePresets();
  const providerConfigs = useProviderConfigs();
  const create = useCreateAgent(projectId);
  const update = useUpdateAgent(projectId);

  const [form, setForm] = useState(() => formFrom(editing));
  const [presetKey, setPresetKey] = useState('');
  const [modelFilter, setModelFilter] = useState('');

  const modelsQuery = useProviderModels(form.provider);
  const modelOptions = useMemo(() => {
    const base = modelsQuery.data?.models ?? [];
    // Keep a legacy/unknown current id selectable instead of silently dropping it.
    return form.model && !base.includes(form.model) ? [...base, form.model].sort() : base;
  }, [modelsQuery.data, form.model]);

  // Searchable view over potentially hundreds of models (e.g. OpenRouter's
  // live index). Matching is substring + case-insensitive so "ox al" finds
  // "stealth/ox-alpha".
  const filteredModels = useMemo(() => {
    const q = modelFilter.trim().toLowerCase();
    if (!q) return modelOptions;
    const hits = modelOptions.filter((m) => m.toLowerCase().includes(q.replace(/\s+/g, '-')) || m.toLowerCase().includes(q));
    // Always keep the current selection visible even when it does not match.
    return form.model && !hits.includes(form.model) ? [form.model, ...hits] : hits;
  }, [modelOptions, modelFilter, form.model]);

  // Reset the search whenever the provider (or dialog) changes context.
  useEffect(() => {
    setModelFilter('');
  }, [form.provider]);

  // When the chosen model is not offered by the (new) provider list, snap to first.
  useEffect(() => {
    if (!modelOptions.length) return;
    if (!modelOptions.includes(form.model)) {
      setForm((f) => ({ ...f, model: modelOptions[0] }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelOptions.join('\u0000')]);


  // Reset the form whenever the modal opens for a different agent.
  const [lastEdit, setLastEdit] = useState<string | null | undefined>(undefined);
  if (open && editing?.id !== lastEdit) {
    setLastEdit(editing?.id ?? null);
    setForm(formFrom(editing));
    setPresetKey('');
  }
  if (!open) return null;

  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const configured = new Set((providerConfigs.data ?? []).map((c) => c.provider));

  function applyPreset(key: string) {
    setPresetKey(key);
    const preset: AgentPreset | undefined = presets.data?.find((p) => p.key === key);
    if (!preset) return;
    setForm((f) => ({
      ...f,
      name: f.name || preset.name,
      role: preset.role,
      systemPrompt: preset.systemPrompt,
      tools: [...new Set([...f.tools, ...preset.suggestedTools])],
    }));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const payload = { ...form, model: form.model };
    try {
      JSON.parse(JSON.stringify(payload)); // sanity
    } catch {
      /* noop */
    }
    if (editing) await update.mutateAsync({ id: editing.id, ...payload });
    else await create.mutateAsync(payload);
    onClose();
  }

  return (
    <Modal open={open} onClose={onClose} title={editing ? `Edit agent — ${editing.name}` : 'New agent'} wide>
      <form onSubmit={submit} className="grid gap-4 md:grid-cols-2">
        {/* Left column: identity */}
        <div className="space-y-3">
          {!editing && (
            <Field label="Preset personality" hint="Optional starting template — everything stays editable.">
              <Select value={presetKey} onChange={(e: any) => applyPreset(e.target.value)}>
                <option value="">— Choose a preset —</option>
                {(presets.data ?? []).map((p) => (
                  <option key={p.key} value={p.key}>{p.name}</option>
                ))}
              </Select>
            </Field>
          )}
          <div className="flex items-end gap-3">
            <Field label="Name">
              <Input required value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="Ada" />
            </Field>
            <Avatar name={form.name || '?'} size={40} className="mb-1.5" />
          </div>
          <Field label="Role">
            <Input value={form.role} onChange={(e) => set('role', e.target.value)} placeholder="Backend Developer" />
          </Field>
          <Field label="System prompt" hint="Personality, expertise and collaboration rules.">
            <Textarea
              required
              rows={10}
              value={form.systemPrompt}
              onChange={(e) => set('systemPrompt', e.target.value)}
              placeholder="You are…"
            />
          </Field>
          <div>
            <p className="mb-1 text-xs font-medium uppercase tracking-wide text-zinc-400">Tools</p>
            <div className="grid grid-cols-2 gap-2">
              {TOOL_OPTIONS.map((t) => (
                <label
                  key={t.key}
                  className={cn(
                    'flex cursor-pointer items-start gap-2 rounded-lg border p-2.5 text-xs transition-colors',
                    form.tools.includes(t.key)
                      ? 'border-indigo-500/60 bg-indigo-500/10 text-indigo-200'
                      : 'border-zinc-800 text-zinc-400 hover:border-zinc-700'
                  )}
                >
                  <input
                    type="checkbox"
                    checked={form.tools.includes(t.key)}
                    onChange={() =>
                      set(
                        'tools',
                        form.tools.includes(t.key)
                          ? form.tools.filter((x) => x !== t.key)
                          : [...form.tools, t.key]
                      )
                    }
                    className="mt-0.5 accent-indigo-500"
                  />
                  <span>
                    <span className="block font-medium">{t.label}</span>
                    <span className="text-[10px] opacity-70">{t.desc}</span>
                  </span>
                </label>
              ))}
            </div>
          </div>
        </div>

        {/* Right column: model + params */}
        <div className="space-y-3">
          <Field
            label="Provider"
            hint={
              !configured.has(form.provider)
                ? '⚠ No API key yet — add one in Settings → Providers before chatting.'
                : undefined
            }
          >
            <Select
              value={form.provider}
              onChange={(e: any) => set('provider', e.target.value as ProviderType)}
            >
              {Object.entries(PROVIDER_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label} {configured.has(k as ProviderType) ? '✓' : ''}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label={`Model${modelOptions.length ? ` (${filteredModels.length === modelOptions.length ? modelOptions.length : `${filteredModels.length}/${modelOptions.length}`})` : ''}`}
            hint={
              modelsQuery.isLoading
                ? 'Loading models…'
                : modelsQuery.data?.source === 'live'
                  ? 'Live list fetched from OpenRouter — use the search box to filter (e.g. "ox alpha").'
                  : modelsQuery.data?.source === 'endpoint'
                    ? 'Live list fetched from your endpoint (/models).'
                    : modelsQuery.data?.source === 'unavailable'
                      ? `⚠ ${modelsQuery.data.error ?? 'Endpoint unavailable.'} Using the saved default model.`
                      : form.provider === 'custom_openai_compatible'
                        ? 'Add the endpoint in Settings → Providers to load its models.'
                        : 'Curated list — selection only, no manual typing.'
            }
          >
            <div className="space-y-1.5">
              {modelOptions.length > 12 && (
                <Input
                  type="search"
                  value={modelFilter}
                  onChange={(e) => setModelFilter(e.target.value)}
                  placeholder="Search models…"
                />
              )}
              <Select
                value={form.model}
                disabled={modelsQuery.isLoading || !modelOptions.length}
                onChange={(e) => set('model', e.target.value)}
              >
                {modelsQuery.isLoading ? (
                  <option value="">Loading models…</option>
                ) : !modelOptions.length ? (
                  <option value="">No models available</option>
                ) : !filteredModels.length ? (
                  <option value="">No models match "{modelFilter}"</option>
                ) : (
                  filteredModels.map((m) => <option key={m} value={m}>{m}</option>)
                )}
              </Select>
            </div>
          </Field>

          <SliderField label="Temperature" min={0} max={2} step={0.05} value={form.temperature} onChange={(v) => set('temperature', v)} hint="Higher = more creative" />
          <SliderField label="Max tokens" min={128} max={16384} step={64} value={form.maxTokens} onChange={(v) => set('maxTokens', v)} />
          <SliderField label="Top P" min={0} max={1} step={0.05} value={form.topP} onChange={(v) => set('topP', v)} />

          <div className="grid grid-cols-2 gap-3">
            <SliderField label="Freq penalty" min={-2} max={2} step={0.1} value={form.frequencyPenalty} onChange={(v) => set('frequencyPenalty', v)} />
            <SliderField label="Presence penalty" min={-2} max={2} step={0.1} value={form.presencePenalty} onChange={(v) => set('presencePenalty', v)} />
          </div>

          <Field label="Context window" hint={`Number of recent messages each call includes (short-term memory).`}>
            <Input
              type="number"
              min={4}
              max={100}
              value={form.maxContextMessages}
              onChange={(e) => set('maxContextMessages', parseInt(e.target.value || '20', 10))}
            />
          </Field>

          <label className="flex items-center gap-2 rounded-lg border border-zinc-800 p-3 text-sm text-zinc-300">
            <input type="checkbox" checked={form.memoryEnabled} onChange={(e) => set('memoryEnabled', e.target.checked)} className="accent-indigo-500" />
            Long-term memory
            <span className="text-xs text-zinc-500">(auto-summarized facts are injected into prompts)</span>
          </label>
        </div>

        <div className="md:col-span-2 flex justify-end gap-2 border-t border-zinc-800 pt-4">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={create.isPending || update.isPending}>
            {create.isPending || update.isPending ? <Spinner /> : editing ? 'Save changes' : 'Create agent'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function SliderField({
  label,
  min,
  max,
  step,
  value,
  onChange,
  hint,
}: {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (v: number) => void;
  hint?: string;
}) {
  return (
    <div>
      <div className="flex items-center justify-between text-xs">
        <span className="font-medium uppercase tracking-wide text-zinc-400">{label}</span>
        <span className="font-mono text-zinc-300">{value}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="mt-1 w-full accent-indigo-500"
      />
      {hint && <p className="text-[10px] text-zinc-600">{hint}</p>}
    </div>
  );
}

function formFrom(editing?: Agent | null) {
  let tools: string[] = [];
  let rawTools: any = editing?.tools;
  if (typeof rawTools === 'string') {
    try {
      rawTools = JSON.parse(rawTools);
    } catch {
      rawTools = [];
    }
  }
  if (Array.isArray(rawTools)) tools = rawTools.filter((t: unknown) => typeof t === 'string');
  return {
    name: editing?.name ?? '',
    role: editing?.role ?? '',
    systemPrompt: editing?.systemPrompt ?? '',
    provider: editing?.provider ?? ('openai' as ProviderType),
    model: editing?.model ?? 'gpt-4o-mini',
    temperature: editing?.temperature ?? 0.7,
    maxTokens: editing?.maxTokens ?? 2048,
    topP: editing?.topP ?? 1,
    frequencyPenalty: editing?.frequencyPenalty ?? 0,
    presencePenalty: editing?.presencePenalty ?? 0,
    maxContextMessages: editing?.maxContextMessages ?? 20,
    memoryEnabled: editing?.memoryEnabled ?? true,
    tools,
  };
}
