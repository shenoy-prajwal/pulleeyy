// Repositories the user can watch, grouped by owner: their own account, each organization they
// belong to, and repositories shared with them. Listed a page at a time so large orgs load lazily.

import type { RepoChoice, RepoOwner, RepoPage } from '../shared/types.js';
import { graphql, rest } from './github.js';

const OWNERS = `
query {
  viewer {
    login name
    own: repositories(affiliations: [OWNER]) { totalCount }
    shared: repositories(affiliations: [COLLABORATOR]) { totalCount }
    organizations(first: 100) { nodes { login name repositories { totalCount } } }
  }
}`;

type OwnersData = {
  viewer: {
    login: string;
    name: string | null;
    own: { totalCount: number };
    shared: { totalCount: number };
    organizations: { nodes: Array<{ login: string; name: string | null; repositories: { totalCount: number } | null } | null> };
  };
};

function friendly(msg: string): string {
  if (/SAML|SSO/i.test(msg)) return 'Your token is not authorized for this organization’s single sign-on. Authorize it in your GitHub token settings.';
  if (/read:org|scope/i.test(msg)) return 'Listing this organization needs the read:org permission on your token.';
  return msg;
}

export async function listOwners(token: string): Promise<RepoOwner[]> {
  const res = await graphql<OwnersData>(token, OWNERS, {});
  const v = res.data?.viewer;
  if (!v) throw new Error(res.errors[0] || 'GitHub did not return your account.');
  const out: RepoOwner[] = [{ login: v.login, kind: 'user', name: v.name, repos: v.own.totalCount }];
  v.organizations.nodes.forEach((o, i) => {
    if (!o) return;
    const err = res.errors.find((e) => e.includes(o.login)) || (o.repositories ? undefined : res.errors[i]);
    out.push({ login: o.login, kind: 'org', name: o.name, repos: o.repositories?.totalCount ?? null, error: err ? friendly(err) : undefined });
  });
  if (v.shared.totalCount) out.push({ login: v.login, kind: 'shared', name: 'Shared with you', repos: v.shared.totalCount });
  return out;
}

interface RestRepo {
  full_name: string;
  archived: boolean;
  private: boolean;
  pushed_at: string | null;
  language: string | null;
}

/**
 * One page (100) of an owner's repositories, most recently pushed first, over REST so the pages
 * can be fetched in parallel. Archived repositories are left out.
 */
export async function listOwnerRepos(token: string, owner: string, kind: RepoOwner['kind'], page: number): Promise<RepoPage> {
  const q = `per_page=100&page=${page}&sort=pushed&direction=desc`;
  const path = kind === 'org' ? `/orgs/${owner}/repos?type=all&${q}` : `/user/repos?affiliation=${kind === 'shared' ? 'collaborator' : 'owner'}&${q}`;
  try {
    const list = await rest<RestRepo[]>(token, path, `${owner}\u2019s repositories`);
    const repos: RepoChoice[] = list
      .filter((r) => !r.archived)
      .map((r) => ({ name: r.full_name, language: r.language, pushedAt: r.pushed_at, openPrs: 0, isPrivate: r.private }));
    return { repos, next: list.length === 100 ? String(page + 1) : null, total: null };
  } catch (e) {
    return { repos: [], next: null, total: null, error: friendly((e as Error).message) };
  }
}

/** Exact open pull request counts for up to 50 repositories, in one aliased query. */
export async function openPrCounts(token: string, repos: string[]): Promise<Record<string, number>> {
  const list = repos.filter((r) => /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/.test(r)).slice(0, 50);
  if (!list.length) return {};
  const fields = list
    .map((r, i) => {
      const [owner, name] = r.split('/');
      return `r${i}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { pullRequests(states: OPEN) { totalCount } }`;
    })
    .join('\n');
  const res = await graphql<Record<string, { pullRequests: { totalCount: number } } | null>>(token, `query { ${fields} }`, {});
  const out: Record<string, number> = {};
  list.forEach((r, i) => {
    const v = res.data?.[`r${i}`];
    if (v) out[r] = v.pullRequests.totalCount;
  });
  return out;
}
