// Where the GitHub token comes from, per the way the user connected in onboarding:
//   env    - GITHUB_TOKEN / GH_TOKEN set for the server
//   gh     - the GitHub CLI's login on this machine (`gh auth token`)
//   token  - a personal access token pasted in the UI, stored under DATA_DIR
//   device - GitHub's device flow, when GITHUB_CLIENT_ID names an OAuth app with it enabled

import { execFile } from 'node:child_process';
import type { AuthVia, DeviceStart } from '../shared/types.js';
import { config } from './config.js';
import { loadStoredToken, saveStoredToken } from './store.js';

export function envToken(): string | null {
  const t = (process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '').trim();
  return t || null;
}

let ghCache: { token: string | null; at: number } | null = null;
export async function ghToken(): Promise<string | null> {
  if (ghCache && Date.now() - ghCache.at < 60_000) return ghCache.token;
  const token = await new Promise<string | null>((resolve) => {
    const args = ['auth', 'token'];
    if (config.webHost !== 'github.com') args.push('--hostname', config.webHost);
    execFile('gh', args, { timeout: 5000 }, (err, stdout) => resolve(err ? null : String(stdout).trim() || null));
  });
  ghCache = { token, at: Date.now() };
  return token;
}

export function deviceFlowAvailable(): boolean {
  return !!process.env.GITHUB_CLIENT_ID;
}

export async function tokenFor(via: AuthVia | null | undefined): Promise<string | null> {
  switch (via) {
    case 'env':
      return envToken();
    case 'gh':
      return ghToken();
    case 'token':
    case 'device': {
      const s = await loadStoredToken();
      return s && s.via === via ? s.token : null;
    }
    default:
      return null;
  }
}

/** The login a token belongs to, or an error message. */
export async function verifyToken(token: string): Promise<{ login: string } | { error: string }> {
  try {
    const res = await fetch(`${config.apiUrl}/user`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'pulleeyy-local', 'X-GitHub-Api-Version': '2022-11-28' },
    });
    if (res.status === 401) return { error: 'GitHub did not accept that token.' };
    if (!res.ok) return { error: `GitHub returned ${res.status} when checking the token.` };
    const body = (await res.json()) as { login: string };
    return { login: body.login };
  } catch (e) {
    return { error: `Could not reach GitHub: ${(e as Error).message}` };
  }
}

// ---------------- device flow ----------------

let pending: { deviceCode: string; interval: number; expiresAt: number } | null = null;

export async function startDeviceFlow(): Promise<DeviceStart> {
  const clientId = process.env.GITHUB_CLIENT_ID;
  if (!clientId) throw new Error('GitHub sign-in needs GITHUB_CLIENT_ID (an OAuth app with device flow enabled).');
  const res = await fetch(`${config.webUrl}/login/device/code`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_id: clientId, scope: 'repo read:org' }),
  });
  const body = (await res.json()) as { device_code: string; user_code: string; verification_uri: string; interval: number; expires_in: number; error_description?: string };
  if (!res.ok || !body.device_code) throw new Error(body.error_description || `GitHub returned ${res.status}`);
  pending = { deviceCode: body.device_code, interval: body.interval, expiresAt: Date.now() + body.expires_in * 1000 };
  return { userCode: body.user_code, verificationUri: body.verification_uri, interval: body.interval, expiresIn: body.expires_in };
}

export async function pollDeviceFlow(): Promise<{ status: 'pending' } | { status: 'done'; login: string } | { status: 'error'; error: string }> {
  const clientId = process.env.GITHUB_CLIENT_ID;
  if (!clientId || !pending) return { status: 'error', error: 'No sign-in is in progress.' };
  if (Date.now() > pending.expiresAt) {
    pending = null;
    return { status: 'error', error: 'The sign-in code expired. Start again.' };
  }
  const res = await fetch(`${config.webUrl}/login/oauth/access_token`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_id: clientId, device_code: pending.deviceCode, grant_type: 'urn:ietf:params:oauth:grant-type:device_code' }),
  });
  const body = (await res.json()) as { access_token?: string; error?: string; error_description?: string };
  if (body.access_token) {
    pending = null;
    const who = await verifyToken(body.access_token);
    if ('error' in who) return { status: 'error', error: who.error };
    await saveStoredToken(body.access_token, 'device');
    return { status: 'done', login: who.login };
  }
  if (body.error === 'authorization_pending' || body.error === 'slow_down') return { status: 'pending' };
  pending = null;
  return { status: 'error', error: body.error_description || body.error || 'Sign-in failed.' };
}
