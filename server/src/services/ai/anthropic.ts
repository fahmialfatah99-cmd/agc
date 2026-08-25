import type { AIProvider } from './providerTypes.js';
import {
  AIResponse,
  ChatMessage,
  GenerateParams,
  ProviderError,
  ProviderType,
} from './providerTypes.js';
import { httpError, sseIterator, streamedAttempt } from './http.js';

const API = 'https://api.anthropic.com/v1/messages';

/** Anthropic Messages API adapter (claude-3.x family). */
export class AnthropicProvider implements AIProvider {
  readonly type: ProviderType = 'anthropic';

  constructor(private apiKey: string) {}

  private headers(): Record<string, string> {
    return {
      'Content-Type': 'application/json',
      'x-api-key': this.apiKey,
      'anthropic-version': '2023-06-01',
    };
  }

  private body(p: GenerateParams, stream: boolean): string {
    // Anthropic requires max_tokens, the first message to be `user`, and
    // strictly alternating roles.
    const messages: ChatMessage[] = [];
    for (const m of p.messages) {
      if (m.role === 'system') continue;
      const last = messages[messages.length - 1];
      if (last && last.role === m.role) last.content += `\n\n${m.content}`;
      else messages.push({ role: m.role, content: m.content || '(empty)' });
    }
    // A windowed history frequently opens on an agent reply; the Messages API
    // rejects that with HTTP 400 ("first message must use the user role").
    while (messages.length && messages[0].role !== 'user') messages.shift();
    if (messages.length === 0) messages.push({ role: 'user', content: '(begin)' });
    return JSON.stringify({
      model: p.model,
      system: p.systemPrompt || undefined,
      messages,
      max_tokens: p.maxTokens ?? 2048,
      temperature: p.temperature ?? 0.7,
      top_p: p.topP,
      stream,
    });
  }

  async generate(params: GenerateParams): Promise<AIResponse> {
    return streamedAttempt({}, async ({ signal }) => {
      const res = await fetch(API, {
        method: 'POST',
        headers: this.headers(),
        body: this.body(params, false),
        signal,
      });
      if (!res.ok) throw await httpError(res);
      const json: any = await res.json();
      const text = (json.content ?? [])
        .filter((b: any) => b.type === 'text')
        .map((b: any) => b.text)
        .join('');
      return {
        text,
        usage: json.usage
          ? { promptTokens: json.usage.input_tokens, completionTokens: json.usage.output_tokens }
          : undefined,
        finishReason: json.stop_reason,
      };
    });
  }

  async stream(params: GenerateParams, onToken: (t: string) => void): Promise<AIResponse> {
    return streamedAttempt({}, async ({ signal, bump }) => {
      const res = await fetch(API, {
        method: 'POST',
        headers: this.headers(),
        body: this.body(params, true),
        signal,
      });
      if (!res.ok || !res.body) throw await httpError(res);
      let text = '';
      const usage: { input?: number; output?: number } = {};
      for await (const data of sseIterator(res.body)) {
        if (!data || data === '[DONE]') continue;
        let event: any;
        try {
          event = JSON.parse(data);
        } catch {
          continue;
        }
        switch (event.type) {
          case 'content_block_delta':
            if (event.delta?.type === 'text_delta' && event.delta.text) {
              text += event.delta.text;
              bump();
              onToken(event.delta.text);
            }
            break;
          case 'message_start':
            usage.input = event.message?.usage?.input_tokens;
            break;
          case 'message_delta':
            usage.output = event.usage?.output_tokens;
            break;
          case 'error':
            throw new ProviderError(event.error?.message ?? 'Anthropic stream error', {});
        }
      }
      return {
        text,
        usage: {
          promptTokens: usage.input,
          completionTokens: usage.output,
          totalTokens:
            usage.input !== undefined && usage.output !== undefined
              ? usage.input + usage.output
              : undefined,
        },
      };
    });
  }
}
