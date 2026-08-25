import type { AIProvider } from './providerTypes.js';
import { AIResponse, ChatMessage, GenerateParams, ProviderType } from './providerTypes.js';
import { httpError, sseIterator, streamedAttempt } from './http.js';

const API = 'https://api.cohere.com/v2/chat';

/** Cohere v2 chat adapter (command-r family). Penalties are not supported and ignored. */
export class CohereProvider implements AIProvider {
  readonly type: ProviderType = 'cohere';

  constructor(private apiKey: string) {}

  private headers(): Record<string, string> {
    return {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${this.apiKey}`,
      accept: 'application/json',
    };
  }

  private body(p: GenerateParams, stream: boolean): string {
    // Cohere requires the first non-system message to be user; merge same-role turns.
    const messages: ChatMessage[] = [];
    if (p.systemPrompt) messages.push({ role: 'system', content: p.systemPrompt });
    for (const m of p.messages) {
      if (m.role === 'system') continue;
      const last = messages[messages.length - 1];
      if (last && last.role === m.role) last.content += `\n\n${m.content}`;
      else messages.push({ role: m.role, content: m.content || '(empty)' });
    }
    while (messages.length && messages[0].role !== 'user') messages.shift();
    if (!messages.length) messages.push({ role: 'user', content: '(begin)' });
    return JSON.stringify({
      model: p.model,
      messages,
      temperature: p.temperature ?? 0.7,
      max_tokens: p.maxTokens ?? 2048,
      p: p.topP ?? 1,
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
      const text = (json.message?.content ?? []).map((c: any) => c.text ?? '').join('');
      return { text, finishReason: json.finish_reason };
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
        if (!data) continue;
        let event: any;
        try {
          event = JSON.parse(data);
        } catch {
          continue;
        }
        if (event.type === 'content-delta' && event.delta?.message?.content?.text) {
          const t = event.delta.message.content.text;
          text += t;
          bump();
          onToken(t);
        } else if (event.type === 'message-start') {
          usage.input = event.delta?.message?.usage?.billed_units?.input_tokens;
        } else if (event.type === 'message-end') {
          usage.output = event.delta?.usage?.billed_units?.output_tokens;
        }
      }
      return {
        text,
        usage: {
          promptTokens: usage.input,
          completionTokens: usage.output,
        },
      };
    });
  }
}
