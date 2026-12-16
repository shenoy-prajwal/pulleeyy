// Listing open pull requests: watched repositories plus review requests and the viewer's own.

import type { CiState, PrStatus, PrSummary } from '../shared/types.js';
import { config } from './config.js';
import { graphql } from './github.js';
import { extractPrRefs } from './analysis/contracts.js';
import { summarizeComment } from './analysis/risks.js';

export const PR_FIELDS = `
  number title url isDraft updatedAt createdAt additions deletions changedFiles reviewDecision
  headRefName baseRefName headRefOid
  author { login }
  repository { nameWithOwner }
  commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
`;

export interface GqlPr {
  number: number;
  title: string;
  url: string;
  isDraft: boolean;
  updatedAt: string;
  createdAt: string;
  headRefOid: string;
  additions: number;
  deletions: number;
  changedFiles: number;
  reviewDecision: 'APPROVED' | 'CHANGES_REQUESTED' | 'REVIEW_REQUIRED' | null;
  headRefName: string;
  baseRefName: string;
  author: { login: string } | null;
  repository: { nameWithOwner: string };
  commits: { nodes: Array<{ commit: { statusCheckRollup: { state: string } | null } }> };
  body?: string;
  reviewThreads?: { nodes: Array<{ isResolved: boolean; comments: { nodes: Array<{ id: string; body: string }> } }> };
}

export function mapStatus(pr: Pick<GqlPr, 'isDraft' | 'reviewDecision'>): PrStatus {
  if (pr.isDraft) return 'draft';
  if (pr.reviewDecision === 'CHANGES_REQUESTED') return 'changes';
  if (pr.reviewDecision === 'APPROVED') return 'approved';
  return 'needs';
}

export function mapCi(state: string | null | undefined): CiState {
  switch (state) {
    case 'SUCCESS':
      return 'pass';
    case 'FAILURE':
    case 'ERROR':
      return 'fail';
    case 'PENDING':
    case 'EXPECTED':
      return 'pending';
    default:
      return 'none';
  }
}

export function toSummary(pr: GqlPr): PrSummary {
  const [owner, repo] = pr.repository.nameWithOwner.split('/');
  return {
    id: `${pr.repository.nameWithOwner}#${pr.number}`,
    owner,
    repo,
    number: pr.number,
    title: pr.title,
    url: pr.url,
    author: pr.author?.login || 'ghost',
    branch: pr.headRefName,
    base: pr.baseRefName,
    status: mapStatus(pr),
    ci: mapCi(pr.commits.nodes[0]?.commit.statusCheckRollup?.state),
    additions: pr.additions,
    deletions: pr.deletions,
    changedFiles: pr.changedFiles,
    updatedAt: pr.updatedAt,
    createdAt: pr.createdAt,
    headSha: pr.headRefOid,
    reach: null,
    linked: extractPrRefs(pr.body || '', pr.repository.nameWithOwner, config.webHost),
    riskItems: pr.reviewThreads
      ? pr.reviewThreads.nodes.flatMap((t) => (t.comments.nodes[0] ? [{ id: t.comments.nodes[0].id, sev: summarizeComment(t.comments.nodes[0].body).sev, done: t.isResolved }] : []))
      : null,
  };
}

const SEARCH = `
query($q: String!, $after: String) {
  search(query: $q, type: ISSUE, first: 50, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes { ... on PullRequest { ${PR_FIELDS} body reviewThreads(first: 40) { nodes { isResolved comments(first: 1) { nodes { id body } } } } } }
  }
}`;

async function search(token: string, q: string, maxPages: number): Promise<{ prs: GqlPr[]; errors: string[] }> {
  const prs: GqlPr[] = [];
  const errors: string[] = [];
  let after: string | null = null;
  for (let page = 0; page < maxPages; page++) {
    const res: Awaited<ReturnType<typeof graphql<{ search: { pageInfo: { hasNextPage: boolean; endCursor: string }; nodes: Array<GqlPr | Record<string, never>> } }>>> =
      await graphql(token, SEARCH, { q, after });
    errors.push(...res.errors);
    const s = res.data?.search;
    if (!s) break;
    for (const n of s.nodes) if (n && 'number' in n) prs.push(n as GqlPr);
    if (!s.pageInfo.hasNextPage) break;
    after = s.pageInfo.endCursor;
  }
  return { prs, errors };
}

/** Splits repo qualifiers so each search stays under GitHub's query length limit. */
function repoQueries(repos: string[]): string[] {
  const base = 'is:pr is:open archived:false sort:updated-desc';
  const out: string[] = [];
  let cur: string[] = [];
  for (const r of repos) {
    const next = [...cur, `repo:${r}`];
    if (`${base} ${next.join(' ')}`.length > 250 && cur.length) {
      out.push(`${base} ${cur.join(' ')}`);
      cur = [`repo:${r}`];
    } else cur = next;
  }
  if (cur.length) out.push(`${base} ${cur.join(' ')}`);
  return out;
}

/** Open pull requests in the watched repositories, newest update first. */
export async function listPrs(token: string, repos: string[]): Promise<{ prs: PrSummary[]; errors: string[] }> {
  const results = await Promise.all(repoQueries(repos).map((q) => search(token, q, 6).catch((e: Error) => ({ prs: [] as GqlPr[], errors: [e.message] }))));
  const byId = new Map<string, PrSummary>();
  const errors: string[] = [];
  for (const r of results) {
    errors.push(...r.errors);
    for (const pr of r.prs) {
      const s = toSummary(pr);
      byId.set(s.id, s);
    }
  }
  const prs = Array.from(byId.values()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  // Links are read both ways: a PR that names another is linked from it too.
  const key = (repo: string, n: number) => `${repo.toLowerCase()}#${n}`;
  const index = new Map(prs.map((p) => [key(`${p.owner}/${p.repo}`, p.number), p]));
  // "owner/repo#12" can name an issue too: keep only references that are pull requests.
  const unknown = new Map<string, { repo: string; number: number }>();
  for (const p of prs) for (const r of p.linked) if (!index.has(key(r.repo, r.number))) unknown.set(key(r.repo, r.number), r);
  const isPr = await checkPullRequests(token, Array.from(unknown.values())).catch(() => null);
  if (isPr) for (const p of prs) p.linked = p.linked.filter((r) => index.has(key(r.repo, r.number)) || isPr.has(key(r.repo, r.number)));
  for (const p of prs) {
    for (const ref of p.linked) {
      const target = index.get(key(ref.repo, ref.number));
      const back = { repo: `${p.owner}/${p.repo}`, number: p.number };
      if (target && !target.linked.some((l) => key(l.repo, l.number) === key(back.repo, back.number))) target.linked.push(back);
    }
  }
  return { prs, errors: Array.from(new Set(errors)) };
}

/** Which of these references are pull requests (rather than issues or missing), in batched queries. */
async function checkPullRequests(token: string, refs: Array<{ repo: string; number: number }>): Promise<Set<string>> {
  const out = new Set<string>();
  const list = refs.slice(0, 120);
  for (let i = 0; i < list.length; i += 30) {
    const chunk = list.slice(i, i + 30);
    const fields = chunk
      .map((r, k) => {
        const [owner, name] = r.repo.split('/');
        return `r${k}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { issueOrPullRequest(number: ${r.number}) { __typename } }`;
      })
      .join('\n');
    const res = await graphql<Record<string, { issueOrPullRequest: { __typename: string } | null } | null>>(token, `query { ${fields} }`, {});
    chunk.forEach((r, k) => {
      if (res.data?.[`r${k}`]?.issueOrPullRequest?.__typename === 'PullRequest') out.add(`${r.repo.toLowerCase()}#${r.number}`);
    });
  }
  return out;
}

const REPO_INFO = `
query($after: String) {
  viewer {
    repositories(first: 100, after: $after, affiliations: [OWNER, COLLABORATOR, ORGANIZATION_MEMBER], orderBy: { field: PUSHED_AT, direction: DESC }) {
      pageInfo { hasNextPage endCursor }
      nodes { nameWithOwner isArchived isPrivate pushedAt primaryLanguage { name } pullRequests(states: OPEN) { totalCount } }
    }
  }
}`;

/** Repositories the viewer can watch, most recently pushed first. */
export async function listRepoChoices(token: string, maxPages = 5) {
  const out: Array<{ name: string; language: string | null; pushedAt: string | null; openPrs: number; isPrivate: boolean }> = [];
  let after: string | null = null;
  for (let page = 0; page < maxPages; page++) {
    type Page = { viewer: { repositories: { pageInfo: { hasNextPage: boolean; endCursor: string }; nodes: Array<{ nameWithOwner: string; isArchived: boolean; isPrivate: boolean; pushedAt: string | null; primaryLanguage: { name: string } | null; pullRequests: { totalCount: number } }> } } };
    const res: Awaited<ReturnType<typeof graphql<Page>>> = await graphql<Page>(token, REPO_INFO, { after });
    const repos = res.data?.viewer.repositories;
    if (!repos) {
      if (res.errors.length) throw new Error(res.errors[0]);
      break;
    }
    for (const n of repos.nodes) {
      if (!n || n.isArchived) continue;
      out.push({ name: n.nameWithOwner, language: n.primaryLanguage?.name ?? null, pushedAt: n.pushedAt, openPrs: n.pullRequests.totalCount, isPrivate: n.isPrivate });
    }
    if (!repos.pageInfo.hasNextPage) break;
    after = repos.pageInfo.endCursor;
  }
  return out;
}

/** Default branch name and tip for each repository, in one query. */
export async function defaultBranches(token: string, repos: string[]): Promise<Map<string, { branch: string; sha: string }>> {
  const out = new Map<string, { branch: string; sha: string }>();
  for (let i = 0; i < repos.length; i += 40) {
    const chunk = repos.slice(i, i + 40);
    const fields = chunk
      .map((r, k) => {
        const [owner, name] = r.split('/');
        return `r${k}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { nameWithOwner defaultBranchRef { name target { oid } } }`;
      })
      .join('\n');
    const res = await graphql<Record<string, { nameWithOwner: string; defaultBranchRef: { name: string; target: { oid: string } } | null } | null>>(token, `query { ${fields} }`, {});
    chunk.forEach((r, k) => {
      const v = res.data?.[`r${k}`];
      if (v?.defaultBranchRef) out.set(r, { branch: v.defaultBranchRef.name, sha: v.defaultBranchRef.target.oid });
    });
  }
  return out;
}
