import type { AIProvider } from './providerTypes.js';
import {
  AIResponse,
  GenerateParams,
  ProviderError,
  ProviderType,
  TokenUsage,
} from './providerTypes.js';
import { httpError, sseIterator, streamedAttempt } from './http.js';

const BASE_URLS: Partial<Record<ProviderType, string>> = {
  openai: 'https://api.openai.com/v1',
  mistral: 'https://api.mistral.ai/v1',
  openrouter: 'https://openrouter.ai/api/v1',
};

/**
 * Adapter for every provider speaking the OpenAI /v1/chat/completions dialect:
 * OpenAI, Mistral, OpenRouter and any user-configured OpenAI-compatible endpoint
 * (Ollama, LM Studio, vLLM, ...).
 */
export class OpenAICompatibleProvider implements AIProvider {
  constructor(
    public readonly type: ProviderType,
    private apiKey: string,
    private baseUrl?: string | null
  ) {}

  private endpoint(): string {
    if (this.type === 'custom_openai_compatible') {
      const base = (this.baseUrl || '').replace(/\/+$/, '');
      if (!base) throw new ProviderError('Custom provider requires a base URL', { status: 400 });
      return base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
    }
    return `${BASE_URLS[this.type]}/chat/completions`;
  }

  private headers(): Record<string, string> {
    const h: Record<string, string> = { 'Content-Type': 'application/json' };
    if (this.apiKey) h['Authorization'] = `Bearer ${this.apiKey}`;
    if (this.type === 'openrouter') {
      h['HTTP-Referer'] = 'https://aace.local';
      h['X-Title'] = 'AI Agent Collaboration Environment';
    }
    return h;
  }

  /**
   * Reasoning models (o1/o3/o4-mini, gpt-5.x) reject sampling params
   * (temperature/top_p/penalties) and require `max_completion_tokens`.
   */
  private isReasoningModel(model: string): boolean {
    return /^(o[134](-|$)|gpt-5)/i.test(model || '');
  }

  private body(p: GenerateParams, stream: boolean): string {
    const messages: Array<{ role: string; content: string }> = [];
    if (p.systemPrompt) messages.push({ role: 'system', content: p.systemPrompt });
    for (const m of p.messages) messages.push({ role: m.role, content: m.content });
    const reasoning = this.isReasoningModel(p.model);
    const payload: Record<string, unknown> = {
      model: p.model,
      messages,
      stream,
      ...(reasoning
        ? { max_completion_tokens: p.maxTokens ?? 2048 }
        : {
            temperature: p.temperature ?? 0.7,
            max_tokens: p.maxTokens ?? 2048,
            top_p: p.topP ?? 1,
            frequency_penalty: p.frequencyPenalty ?? 0,
            presence_penalty: p.presencePenalty ?? 0,
          }),
    };
    // Ask for token usage in stream mode. Only sent to endpoints known to
    // tolerate the field; strict self-hosted servers can 400 on unknown keys.
    if (stream && this.type !== 'custom_openai_compatible') {
      payload.stream_options = { include_usage: true };
    }
    return JSON.stringify(payload);
  }

  async generate(params: GenerateParams): Promise<AIResponse> {
    return streamedAttempt({}, async ({ signal }) => {
      const res = await fetch(this.endpoint(), {
        method: 'POST',
        headers: this.headers(),
        body: this.body(params, false),
        signal,
      });
      if (!res.ok) throw await httpError(res);
      const json: any = await res.json();
      const choice = json.choices?.[0];
      const usage: TokenUsage | undefined = json.usage
        ? {
            promptTokens: json.usage.prompt_tokens,
            completionTokens: json.usage.completion_tokens,
            totalTokens: json.usage.total_tokens,
          }
        : undefined;
      return { text: choice?.message?.content ?? '', usage, finishReason: choice?.finish_reason };
    });
  }

  async stream(params: GenerateParams, onToken: (t: string) => void): Promise<AIResponse> {
    return streamedAttempt({}, async ({ signal, bump }) => {
      const res = await fetch(this.endpoint(), {
        method: 'POST',
        headers: this.headers(),
        body: this.body(params, true),
        signal,
      });
      if (!res.ok || !res.body) throw await httpError(res);
      let text = '';
      let usage: TokenUsage | undefined;
      let finishReason: string | undefined;
      for await (const data of sseIterator(res.body)) {
        if (data === '[DONE]') break;
        let json: any;
        try {
          json = JSON.parse(data);
        } catch {
          continue; // tolerate keep-alive comments / partial frames
        }
        const choice = json.choices?.[0];
        const delta = choice?.delta?.content;
        if (typeof delta === 'string' && delta) {
          text += delta;
          bump();
          onToken(delta);
        }
        // Reasoning models may stream summary deltas under a different key.
        if (!delta && typeof choice?.delta?.reasoning === 'string' && choice.delta.reasoning) {
          text += choice.delta.reasoning;
          bump();
          onToken(choice.delta.reasoning);
        }
        if (choice?.finish_reason) finishReason = choice.finish_reason;
        if (json.usage) {
          usage = {
            promptTokens: json.usage.prompt_tokens,
            completionTokens: json.usage.completion_tokens,
            totalTokens: json.usage.total_tokens,
          };
        }
        if (json.error) {
          throw new ProviderError(json.error.message ?? 'Provider stream error', {
            status: json.error.code,
          });
        }
      }
      return { text, usage, finishReason };
    });
  }
}
