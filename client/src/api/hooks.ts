import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, jsonBody } from './client';
import { MODEL_CATALOG } from './types';
import type {
  ActivityEntry,
  Agent,
  AgentPreset,
  Artifact,
  Conversation,
  ConversationDetail,
  Message,
  Project,
  ProviderConfigView,
  ProviderType,
  Task,
} from './types';

export const keys = {
  projects: ['projects'] as const,
  project: (id: string) => ['project', id] as const,
  agents: (projectId: string) => ['agents', projectId] as const,
  conversations: (projectId: string) => ['conversations', projectId] as const,
  messages: (conversationId: string) => ['messages', conversationId] as const,
  tasks: (projectId: string) => ['tasks', projectId] as const,
  files: (projectId: string) => ['files', projectId] as const,
  activity: (projectId: string) => ['activity', projectId] as const,
  providers: ['providers'] as const,
};

// ---- Auth ----
export function useMe() {
  return useQuery({
    queryKey: ['me'],
    queryFn: () => api<{ id: string; email: string; name: string }>('/auth/me'),
    retry: false,
  });
}

// ---- Projects ----
export function useProjects() {
  return useQuery({ queryKey: keys.projects, queryFn: () => api<Project[]>('/projects') });
}
export function useProject(id: string | undefined) {
  return useQuery({
    queryKey: keys.project(id ?? ''),
    queryFn: () => api<Project>(`/projects/${id}`),
    enabled: Boolean(id),
  });
}
export function useCreateProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { name: string; description?: string }) =>
      api<Project>('/projects', { method: 'POST', ...jsonBody(body) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.projects }),
  });
}
export function useUpdateProject(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Partial<Project>) =>
      api<Project>(`/projects/${projectId}`, { method: 'PUT', ...jsonBody(body) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.projects });
      qc.invalidateQueries({ queryKey: keys.project(projectId) });
    },
  });
}
export function useDeleteProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`/projects/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.projects }),
  });
}

// ---- Agents ----
export function useAgents(projectId: string | undefined) {
  return useQuery({
    queryKey: keys.agents(projectId ?? ''),
    queryFn: () => api<Agent[]>(`/projects/${projectId}/agents`),
    enabled: Boolean(projectId),
  });
}
export function useCreateAgent(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api<Agent>(`/projects/${projectId}/agents`, { method: 'POST', ...jsonBody(body) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.agents(projectId) }),
  });
}
export function useUpdateAgent(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string } & Record<string, unknown>) =>
      api<Agent>(`/agents/${id}`, { method: 'PUT', ...jsonBody(body) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.agents(projectId) }),
  });
}
export function useDeleteAgent(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`/agents/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.agents(projectId) }),
  });
}
export function useToggleAgent(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<Agent>(`/agents/${id}/toggle`, { method: 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.agents(projectId) }),
  });
}
export function usePresets() {
  return useQuery({
    queryKey: ['presets'],
    queryFn: () => api<AgentPreset[]>('/meta/agent-presets'),
    staleTime: Infinity,
  });
}

// ---- Provider configs ----
export function useProviderConfigs() {
  return useQuery({ queryKey: keys.providers, queryFn: () => api<ProviderConfigView[]>('/providers') });
}
export function useSaveProviderConfig() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { provider: ProviderType; apiKey?: string; baseUrl?: string | null; defaultModel?: string | null }) =>
      api<ProviderConfigView>('/providers', { method: 'POST', ...jsonBody(body) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.providers }),
  });
}
export function useDeleteProviderConfig() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`/providers/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.providers }),
  });
}
export function useTestProvider() {
  return useMutation({
    mutationFn: (provider: ProviderType) =>
      api<{ ok: boolean; error?: string }>('/providers/test', { method: 'POST', ...jsonBody({ provider }) }),
  });
}

/**
 * Model list for dropdowns. Fixed providers return the curated catalog;
 * OpenRouter & custom endpoints are fetched LIVE from the source (cached
 * server-side). Falls back to the bundled catalog as placeholder data.
 */
interface ModelList {
  source: 'catalog' | 'live' | 'endpoint' | 'unavailable';
  models: string[];
  error?: string;
}

export function useProviderModels(type: ProviderType | undefined) {
  return useQuery({
    queryKey: ['models', type],
    queryFn: () => api<ModelList>(`/providers/models?type=${type}`),
    enabled: Boolean(type),
    staleTime: 10 * 60_000,
    retry: false,
    placeholderData: (): ModelList => ({ source: 'catalog', models: MODEL_CATALOG[type ?? 'openai'] }),
  });
}

// ---- Conversations & messages ----
export function useConversations(projectId: string | undefined) {
  return useQuery({
    queryKey: keys.conversations(projectId ?? ''),
    queryFn: () => api<Conversation[]>(`/projects/${projectId}/conversations`),
    enabled: Boolean(projectId),
  });
}
export function useCreateConversation(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { title?: string; type: 'user_agent' | 'agent_group'; agentIds: string[] }) =>
      api<Conversation>(`/projects/${projectId}/conversations`, { method: 'POST', ...jsonBody(body) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.conversations(projectId) }),
  });
}
export function useConversationDetail(conversationId: string | undefined) {
  return useQuery({
    queryKey: ['conversation', conversationId],
    queryFn: () => api<ConversationDetail>(`/conversations/${conversationId}`),
    enabled: Boolean(conversationId),
  });
}
export function useDeleteConversation(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`/conversations/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.conversations(projectId) });
    },
  });
}
export function useMessages(conversationId: string | undefined) {
  return useQuery({
    queryKey: keys.messages(conversationId ?? ''),
    queryFn: () => api<{ messages: Message[]; hasMore: boolean }>(`/conversations/${conversationId}/messages`),
    enabled: Boolean(conversationId),
  });
}
export function useSendMessage() {
  return useMutation({
    mutationFn: ({ conversationId, content }: { conversationId: string; content: string }) =>
      api<Message>(`/conversations/${conversationId}/messages`, {
        method: 'POST',
        ...jsonBody({ content }),
      }),
  });
}

// ---- Tasks ----
export function useTasks(projectId: string | undefined) {
  return useQuery({
    queryKey: keys.tasks(projectId ?? ''),
    queryFn: () => api<Task[]>(`/projects/${projectId}/tasks`),
    enabled: Boolean(projectId),
  });
}
export function useCreateTask(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api<Task>(`/projects/${projectId}/tasks`, { method: 'POST', ...jsonBody(body) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.tasks(projectId) }),
  });
}
export function useUpdateTask(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string } & Record<string, unknown>) =>
      api<Task>(`/tasks/${id}`, { method: 'PUT', ...jsonBody(body) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.tasks(projectId) }),
  });
}
export function useDeleteTask(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`/tasks/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.tasks(projectId) }),
  });
}
export function useExecuteTask() {
  return useMutation({
    mutationFn: (id: string) => api(`/tasks/${id}/execute`, { method: 'POST' }),
  });
}

// ---- Files ----
export function useFiles(projectId: string | undefined) {
  return useQuery({
    queryKey: keys.files(projectId ?? ''),
    queryFn: () => api<Artifact[]>(`/projects/${projectId}/files`),
    enabled: Boolean(projectId),
  });
}
export function useUploadFiles(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (fileList: FileList | null) => {
      if (!fileList?.length) return [];
      const fd = new FormData();
      for (const f of Array.from(fileList)) fd.append('files', f);
      return api<Artifact[]>(`/projects/${projectId}/files/upload`, { method: 'POST', body: fd });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.files(projectId) }),
  });
}
export function useUpdateFile(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string } & Record<string, unknown>) =>
      api<Artifact>(`/files/${id}`, { method: 'PUT', ...jsonBody(body) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.files(projectId) }),
  });
}
export function useDeleteFile(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`/files/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.files(projectId) }),
  });
}
export async function fetchFileContent(id: string, projectId?: string): Promise<string> {
  const q = projectId && id.startsWith('ws:') ? `?projectId=${projectId}` : '';
  return (await api<{ content: string }>(`/files/${id}/content${q}`)).content;
}

/**
 * Authenticated download: the API rejects plain navigation (no Bearer header),
 * so fetch the bytes with credentials and hand them to the browser via an
 * object URL.
 */
export async function downloadFile(
  file: Pick<Artifact, 'id'> & { name?: string; path: string },
  projectId?: string
): Promise<void> {
  const { getToken } = await import('../stores/auth');
  const q = projectId && file.id.startsWith('ws:') ? `?projectId=${projectId}` : '';
  const res = await fetch(`/api/files/${file.id}/download${q}`, {
    headers: getToken() ? { Authorization: `Bearer ${getToken()}` } : undefined,
  });
  if (!res.ok) throw new Error(`Download failed (HTTP ${res.status})`);
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name || file.path.split('/').pop() || 'file';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---- Activity ----
export function useActivity(projectId: string | undefined) {
  return useQuery({
    queryKey: keys.activity(projectId ?? ''),
    queryFn: () => api<ActivityEntry[]>(`/projects/${projectId}/activity`),
    enabled: Boolean(projectId),
  });
}
