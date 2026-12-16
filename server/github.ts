import { config } from './config.js';

export class GitHubError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

function headers(token: string, accept = 'application/vnd.github+json'): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    Accept: accept,
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'pulleeyy-local',
  };
}

async function explain(res: Response, what: string): Promise<GitHubError> {
  let message = '';
  try {
    const body = (await res.json()) as { message?: string };
    message = body.message || '';
  } catch {
    /* not JSON */
  }
  const sso = res.headers.get('x-github-sso');
  if (sso) {
    const url = /url=([^;\s]+)/.exec(sso)?.[1];
    return new GitHubError(`Your token is not authorized for this organization's SSO. Authorize it${url ? ` at ${url}` : ' in your GitHub token settings'}, then retry.`, res.status);
  }
  if (res.status === 401) return new GitHubError('GitHub rejected the token (401). Check GITHUB_TOKEN or run `gh auth login` again.', 401);
  if (res.status === 404) return new GitHubError(`${what} was not found, or your token cannot see it.`, 404);
  if (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0') {
    const reset = Number(res.headers.get('x-ratelimit-reset')) * 1000;
    return new GitHubError(`GitHub API rate limit reached; it resets at ${new Date(reset).toLocaleTimeString()}.`, 403);
  }
  return new GitHubError(`GitHub returned ${res.status} for ${what}${message ? `: ${message}` : ''}`, res.status);
}

export async function rest<T>(token: string, apiPath: string, what = apiPath): Promise<T> {
  const res = await fetch(config.apiUrl + apiPath, { headers: headers(token) });
  if (!res.ok) throw await explain(res, what);
  return (await res.json()) as T;
}

/** Follows page numbers until a short page or maxPages. */
export async function restPaged<T>(token: string, apiPath: string, maxPages: number, what = apiPath): Promise<T[]> {
  const out: T[] = [];
  const sep = apiPath.includes('?') ? '&' : '?';
  for (let page = 1; page <= maxPages; page++) {
    const items = await rest<T[]>(token, `${apiPath}${sep}per_page=100&page=${page}`, what);
    out.push(...items);
    if (items.length < 100) break;
  }
  return out;
}

export interface GraphQLResult<T> {
  data: T | null;
  errors: string[];
}

export async function graphql<T>(token: string, query: string, variables: Record<string, unknown>): Promise<GraphQLResult<T>> {
  const res = await fetch(config.graphqlUrl, {
    method: 'POST',
    headers: { ...headers(token), 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) throw await explain(res, 'the GitHub GraphQL API');
  const body = (await res.json()) as { data?: T; errors?: Array<{ message: string }> };
  return { data: body.data ?? null, errors: (body.errors || []).map((e) => e.message) };
}

/** A file's text at a commit, or null when it is missing, binary or too large. */
export async function rawFile(token: string, owner: string, repo: string, filePath: string, ref: string): Promise<string | null> {
  const encoded = filePath.split('/').map(encodeURIComponent).join('/');
  const res = await fetch(`${config.apiUrl}/repos/${owner}/${repo}/contents/${encoded}?ref=${encodeURIComponent(ref)}`, {
    headers: headers(token, 'application/vnd.github.raw'),
  });
  if (!res.ok) {
    if (res.status === 404) return null;
    throw await explain(res, filePath);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > config.maxFileBytes || buf.includes(0)) return null;
  return buf.toString('utf8');
}

/** The repository at a commit as a gzipped tar stream (GitHub redirects to a signed codeload URL). */
export async function tarball(token: string, owner: string, repo: string, ref: string): Promise<{ body: ReadableStream<Uint8Array>; size: number | null }> {
  const res = await fetch(`${config.apiUrl}/repos/${owner}/${repo}/tarball/${encodeURIComponent(ref)}`, {
    headers: headers(token),
    redirect: 'follow',
  });
  if (!res.ok || !res.body) throw await explain(res, `the ${owner}/${repo} snapshot`);
  const len = Number(res.headers.get('content-length'));
  return { body: res.body, size: Number.isFinite(len) && len > 0 ? len : null };
}
