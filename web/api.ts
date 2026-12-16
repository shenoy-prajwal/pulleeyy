import type { Dashboard, DeviceStart, RepoChoice, ReviewJob, Session, Setup } from '../shared/types';

async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error || `${res.status} ${res.statusText}`);
  return data as T;
}

export type Auth = { user: string; via: Setup['via'] };

export const api = {
  session: () => call<Session>('GET', '/api/session'),
  connect: (method: 'github' | 'sample') => call<Auth | { device: true }>('POST', '/api/auth/connect', { method }),
  token: (token: string) => call<Auth>('POST', '/api/auth/token', { token }),
  deviceStart: () => call<DeviceStart>('POST', '/api/auth/device/start', {}),
  devicePoll: () => call<{ status: 'pending' } | ({ status: 'done' } & Auth) | { status: 'error'; error: string }>('POST', '/api/auth/device/poll', {}),
  disconnect: () => call<{ ok: true }>('POST', '/api/auth/disconnect', {}),
  repos: (via: string) => call<RepoChoice[]>('GET', `/api/repos?via=${encodeURIComponent(via)}`),
  saveSetup: (s: Omit<Setup, 'connectedAt'> & { connectedAt?: number }) => call<Setup>('PUT', '/api/setup', s),
  dashboard: () => call<Dashboard>('GET', '/api/dashboard'),
  sync: () => call<{ ok: true }>('POST', '/api/sync', {}),
  risk: (id: string, done: boolean) => call<{ ok: true }>('POST', '/api/risks', { id, done }),
  review: (owner: string, repo: string, n: number, refresh = false) => call<ReviewJob>('GET', `/api/review/${owner}/${repo}/${n}${refresh ? '?refresh=1' : ''}`),
};
