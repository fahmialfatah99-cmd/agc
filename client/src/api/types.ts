export interface User {
  id: string;
  email: string;
  name: string;
  createdAt?: string;
}

export interface ProjectSettings {
  orchestrator_type?: 'round_robin' | 'moderator' | 'free_for_all';
  max_turns?: number;
  agent_order?: string[];
  moderator_agent_id?: string | null;
  allow_agent_to_agent?: boolean;
  summary_threshold?: number;
}

export interface Project {
  id: string;
  name: string;
  description?: string | null;
  settings: ProjectSettings;
  createdAt: string;
  updatedAt: string;
  _count?: { agents: number; conversations: number; tasks: number; artifacts: number };
  recentActivity?: ActivityEntry[];
}

export type ProviderType =
  | 'openai'
  | 'anthropic'
  | 'google'
  | 'mistral'
  | 'cohere'
  | 'openrouter'
  | 'custom_openai_compatible';

export interface Agent {
  id: string;
  projectId: string;
  name: string;
  role: string;
  avatarUrl?: string | null;
  systemPrompt: string;
  provider: ProviderType;
  model: string;
  temperature: number;
  maxTokens: number;
  topP: number;
  frequencyPenalty: number;
  presencePenalty: number;
  tools: string[] | string;
  memoryEnabled: boolean;
  maxContextMessages: number;
  isActive: boolean;
  createdAt: string;
}

export interface Conversation {
  id: string;
  projectId: string;
  title?: string | null;
  type: 'user_agent' | 'agent_group' | 'task_thread';
  agentIds: string[];
  metadata?: any;
  messageCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ConversationDetail extends Conversation {
  agents: Array<Pick<Agent, 'id' | 'name' | 'role' | 'avatarUrl' | 'provider' | 'model' | 'isActive'>>;
}

export interface Message {
  id: string;
  conversationId: string;
  seq: number;
  senderType: 'user' | 'agent' | 'system';
  senderId?: string | null;
  senderName?: string | null;
  content: string;
  metadata?: {
    tokens?: { promptTokens?: number; completionTokens?: number };
    model?: string;
    toolCalls?: Array<{ tool: string; ok: boolean }>;
    error?: boolean;
  };
  createdAt: string;
}

export interface ProviderConfigView {
  id: string;
  provider: ProviderType;
  hasKey: boolean;
  keyPreview: string | null;
  baseUrl?: string | null;
  defaultModel?: string | null;
  label?: string | null;
  createdAt?: string;
}

export interface Task {
  id: string;
  projectId: string;
  title: string;
  description?: string | null;
  assignedAgentId?: string | null;
  assignedAgent?: { id: string; name: string; avatarUrl?: string | null } | null;
  status: 'pending' | 'in_progress' | 'completed' | 'failed';
  priority: 'low' | 'medium' | 'high';
  result?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Artifact {
  id: string;
  path: string;
  name: string;
  contentType: string;
  size: number;
  source: string;
  createdBy?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ActivityEntry {
  id: string;
  agentId?: string | null;
  action: string;
  details: any;
  createdAt: string;
}

export interface AgentPreset {
  key: string;
  name: string;
  role: string;
  systemPrompt: string;
  suggestedTools: string[];
}

export const PROVIDER_LABELS: Record<ProviderType, string> = {
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  google: 'Google Gemini',
  mistral: 'Mistral AI',
  cohere: 'Cohere',
  openrouter: 'OpenRouter',
  custom_openai_compatible: 'Custom (OpenAI-compatible)',
};

export const MODEL_CATALOG: Record<ProviderType, string[]> = {
  openai: [
    'gpt-5.6', 'gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-5.6-luna',
    'gpt-5.5', 'gpt-5.5-pro',
    'gpt-5.4', 'gpt-5.4-mini', 'gpt-5.4-nano',
    'gpt-5.2', 'gpt-5.2-pro', 'gpt-5.1', 'gpt-5.1-thinking',
    'gpt-5', 'gpt-5-mini', 'gpt-5-nano', 'o3', 'o4-mini',
  ],
  anthropic: [
    'claude-opus-5', 'claude-sonnet-5', 'claude-fable-5',
    'claude-haiku-4-5-20251001', 'claude-opus-4-8', 'claude-opus-4-7',
    'claude-opus-4-6', 'claude-sonnet-4-6',
    'claude-opus-4-5-20251101', 'claude-sonnet-4-5-20250929',
  ],
  google: [
    'gemini-3.7-flash', 'gemini-3.6-flash', 'gemini-3.5-flash',
    'gemini-3.5-flash-lite', 'gemini-3.1-pro', 'gemini-3.1-flash-lite',
    'gemini-3-pro', 'gemini-2.5-pro', 'gemini-2.5-flash',
  ],
  mistral: [
    'mistral-large-latest', 'mistral-medium-latest', 'mistral-small-latest',
    'ministral-14b-latest', 'ministral-8b-latest',
    'devstral-medium-latest', 'codestral-latest',
  ],
  cohere: [
    'command-a-plus-05-2026', 'command-a-03-2025', 'north-mini-code-1-0',
    'command-r7b-12-2024', 'command-r-plus-08-2024', 'command-r-08-2024',
  ],
  openrouter: [
    'anthropic/claude-opus-5', 'anthropic/claude-sonnet-5', 'anthropic/claude-fable-5',
    'anthropic/claude-opus-4.8',
    'openai/gpt-5.6-sol', 'openai/gpt-5.6-terra', 'openai/gpt-5.6-luna', 'openai/gpt-5.5',
    'google/gemini-3.7-flash', 'google/gemini-3.6-flash', 'google/gemini-3.5-flash',
    'google/gemini-3.5-flash-lite',
    'x-ai/grok-4.6', 'x-ai/grok-4.5',
    'meta-llama/llama-4-maverick', 'meta-llama/llama-4-scout',
    'deepseek/deepseek-v4-pro', 'deepseek/deepseek-v4-flash',
    'qwen/qwen3.8-max', 'moonshotai/kimi-k3', 'z-ai/glm-5.3',
    'mistralai/mistral-large-2512', 'cohere/command-a',
  ],
  custom_openai_compatible: [],
};
