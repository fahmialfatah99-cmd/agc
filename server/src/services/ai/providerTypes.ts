export type ChatRole = 'system' | 'user' | 'assistant';

export interface ChatMessage {
  role: ChatRole;
  content: string;
}

export interface AIProvider {
  readonly type: ProviderType;
  generate(params: GenerateParams): Promise<AIResponse>;
  stream(params: GenerateParams, onToken: (token: string) => void): Promise<AIResponse>;
}

export interface GenerateParams {
  model: string;
  systemPrompt?: string;
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
  topP?: number;
  frequencyPenalty?: number;
  presencePenalty?: number;
}

export interface TokenUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
}

export interface AIResponse {
  text: string;
  usage?: TokenUsage;
  finishReason?: string;
}

export const PROVIDER_TYPES = [
  'openai',
  'anthropic',
  'google',
  'mistral',
  'cohere',
  'openrouter',
  'custom_openai_compatible',
] as const;

export type ProviderType = (typeof PROVIDER_TYPES)[number];

export class ProviderError extends Error {
  status?: number;
  retryable: boolean;

  constructor(message: string, opts: { status?: number; retryable?: boolean } = {}) {
    super(message);
    this.name = 'ProviderError';
    this.status = opts.status;
    this.retryable =
      opts.retryable ?? (opts.status === undefined || opts.status === 429 || opts.status! >= 500);
  }
}
