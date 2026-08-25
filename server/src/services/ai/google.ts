import type { AIProvider } from './providerTypes.js';
import { AIResponse, GenerateParams, ProviderType } from './providerTypes.js';
import { httpError, sseIterator, streamedAttempt } from './http.js';

const BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

/** Google Gemini generateContent / streamGenerateContent(?alt=sse) adapter.
 * The API key is sent via the `x-goog-api-key` header (never a query param)
 * so it can never leak into error messages or logs. */
export class GoogleProvider implements AIProvider {
  readonly type: ProviderType = 'google';

  constructor(private apiKey: string) {}

  private headers(): Record<string, string> {
    return {
      'Content-Type': 'application/json',
      'x-goog-api-key': this.apiKey,
    };
  }

  private body(p: GenerateParams): string {
    const contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];
    for (const m of p.messages) {
      if (m.role === 'system') continue;
      const role = m.role === 'assistant' ? 'model' : 'user';
      const last = contents[contents.length - 1];
      if (last && last.role === role) last.parts.push({ text: m.content });
      else contents.push({ role, parts: [{ text: m.content || '(empty)' }] });
    }
    if (contents.length === 0) contents.push({ role: 'user', parts: [{ text: '(begin)' }] });
    return JSON.stringify({
      systemInstruction: p.systemPrompt
        ? { role: 'user', parts: [{ text: p.systemPrompt }] }
        : undefined,
      contents,
      generationConfig: {
        temperature: p.temperature ?? 0.7,
        maxOutputTokens: p.maxTokens ?? 2048,
        topP: p.topP,
      },
    });
  }

  private url(model: string, stream: boolean): string {
    return `${BASE}/${encodeURIComponent(model)}${stream ? ':streamGenerateContent?alt=sse' : ':generateContent'}`;
  }

  async generate(params: GenerateParams): Promise<AIResponse> {
    return streamedAttempt({}, async ({ signal }) => {
      const res = await fetch(this.url(params.model, false), {
        method: 'POST',
        headers: this.headers(),
        body: this.body(params),
        signal,
      });
      if (!res.ok) throw await httpError(res);
      const json: any = await res.json();
      const cand = json.candidates?.[0];
      const text = (cand?.content?.parts ?? []).map((part: any) => part.text ?? '').join('');
      const u = json.usageMetadata;
      return {
        text,
        finishReason: cand?.finishReason,
        usage: u
          ? {
              promptTokens: u.promptTokenCount,
              completionTokens: u.candidatesTokenCount,
              totalTokens: u.totalTokenCount,
            }
          : undefined,
      };
    });
  }

  async stream(params: GenerateParams, onToken: (t: string) => void): Promise<AIResponse> {
    return streamedAttempt({}, async ({ signal, bump }) => {
      const res = await fetch(this.url(params.model, true), {
        method: 'POST',
        headers: this.headers(),
        body: this.body(params),
        signal,
      });
      if (!res.ok || !res.body) throw await httpError(res);
      let text = '';
      let usage: AIResponse['usage'];
      for await (const data of sseIterator(res.body)) {
        if (!data) continue;
        let json: any;
        try {
          json = JSON.parse(data);
        } catch {
          continue;
        }
        for (const part of json.candidates?.[0]?.content?.parts ?? []) {
          if (part.text) {
            text += part.text;
            bump();
            onToken(part.text);
          }
        }
        if (json.usageMetadata) {
          const u = json.usageMetadata;
          usage = {
            promptTokens: u.promptTokenCount,
            completionTokens: u.candidatesTokenCount,
            totalTokens: u.totalTokenCount,
          };
        }
        if (json.error) throw new Error(json.error.message);
      }
      return { text, usage };
    });
  }
}
