import { getToken } from '../stores/auth';

let refreshing: Promise<string | null> | null = null;

async function refreshAccessToken(): Promise<string | null> {
  if (!refreshing) {
    refreshing = (async () => {
      try {
        const res = await fetch('/api/auth/refresh', { method: 'POST', credentials: 'include' });
        if (!res.ok) return null;
        const data = await res.json();
        const { useAuthStore } = await import('../stores/auth');
        useAuthStore.getState().setSession(data.user, data.accessToken);
        return data.accessToken as string;
      } catch {
        return null;
      } finally {
        setTimeout(() => (refreshing = null), 0);
      }
    })();
  }
  return refreshing;
}

export class ApiError extends Error {
  status: number;
  issues?: Array<{ path: string; message: string }>;
  constructor(status: number, message: string, issues?: any[]) {
    super(message);
    this.status = status;
    this.issues = issues;
  }
}

export async function api<T = any>(
  path: string,
  options: RequestInit & { retry?: boolean } = {}
): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = {
    ...(options.body && !(options.body instanceof FormData)
      ? { 'Content-Type': 'application/json' }
      : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...((options.headers as Record<string, string>) ?? {}),
  };
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { ...options, headers, credentials: 'include' });
  } catch {
    throw new ApiError(0, 'Cannot reach the server');
  }

  if (res.status === 401 && options.retry !== false) {
    const newToken = await refreshAccessToken();
    if (newToken) return api<T>(path, { ...options, retry: false });
    const { useAuthStore } = await import('../stores/auth');
    useAuthStore.getState().clear();
    throw new ApiError(401, 'Session expired');
  }

  const isJson = res.headers.get('content-type')?.includes('application/json');
  const body = isJson ? await res.json().catch(() => ({})) : {};
  if (!res.ok) {
    throw new ApiError(res.status, (body as any).error ?? `Request failed (${res.status})`, (body as any).issues);
  }
  return body as T;
}

export const jsonBody = (data: unknown): Partial<RequestInit> => ({ body: JSON.stringify(data) });
