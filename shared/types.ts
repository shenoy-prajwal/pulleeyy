// Shapes shared by the server and the web app.

export type PrStatus = 'needs' | 'changes' | 'approved' | 'draft';
export type CiState = 'pass' | 'fail' | 'pending' | 'none';

export interface PrSummary {
  /** "owner/repo#number" */
  id: string;
  owner: string;
  repo: string;
  number: number;
  title: string;
  url: string;
  author: string;
  branch: string;
  base: string;
  status: PrStatus;
  ci: CiState;
  additions: number;
  deletions: number;
  changedFiles: number;
  updatedAt: string;
  createdAt: string;
  headSha: string;
  /** Other watched services this PR reaches through contracts; null until computed. */
  reach: Array<{ repo: string; down: boolean; up: boolean }> | null;
  /** Companion pull requests in other repositories ("Depends on owner/repo#12"), read both ways. */
  linked: Array<{ repo: string; number: number }>;
  /** Severity of each review thread, for the Risks column; null when not loaded. */
  riskItems: Array<{ id: string; sev: Severity; done: boolean }> | null;
}

export type Severity = 'high' | 'medium' | 'low' | 'info';

/** One review comment (human or agent), summarised to a severity-rated line and pinned to a component. */
export interface Risk {
  id: string;
  /** Component (file path) the comment is on. */
  comp: string;
  /** Qualified symbol name inside the component, when known. */
  sym: string | null;
  by: 'agent' | 'human';
  who: string;
  sev: Severity;
  cat: string;
  summary: string;
  /** The original comment. */
  text: string;
  done: boolean;
  url?: string;
  replies: number;
}

/** A linked pull request as the review page shows it, with its changes. */
export interface LinkedPr {
  id: string;
  owner: string;
  repo: string;
  number: number;
  title: string;
  url: string;
  author: string;
  branch: string;
  status: PrStatus;
  additions: number;
  deletions: number;
  updatedAt: string;
  changes: Record<string, FileChange>;
  risks: Risk[];
}

export type AuthVia = 'env' | 'gh' | 'token' | 'device' | 'sample';
export type IntervalId = '1m' | '5m' | '15m' | 'manual';
export type WindowId = 'today' | 'week' | 'lastWeek' | 'month' | 'lastMonth' | 'all';

export interface Setup {
  user: string;
  via: AuthVia;
  repos: string[];
  discover: boolean;
  interval: IntervalId;
  window: WindowId;
  related: boolean;
  /** Summarise review comments into risks and badge them on the globes. */
  summarize: boolean;
  connectedAt: number;
}

export interface Session {
  /** A token is available and verified for `user`. */
  connected: boolean;
  user: string | null;
  via: AuthVia | null;
  /** Ways "Continue with GitHub" can sign in on this machine. */
  methods: { env: boolean; gh: boolean; device: boolean };
  setup: Setup | null;
  forcedSample: boolean;
  dataDir: string;
}

export interface DeviceStart {
  userCode: string;
  verificationUri: string;
  interval: number;
  expiresIn: number;
}

export interface RepoChoice {
  name: string;
  language: string | null;
  pushedAt: string | null;
  openPrs: number;
  isPrivate: boolean;
  /** Known only for sample repositories. */
  components?: number;
}

export interface RepoOwner {
  login: string;
  /** user: the viewer's own repositories; org: an organization; shared: repositories others shared with the viewer. */
  kind: 'user' | 'org' | 'shared';
  name: string | null;
  repos: number | null;
  /** Why this owner's repositories cannot be listed (SSO, missing permission). */
  error?: string;
}

export interface RepoPage {
  repos: RepoChoice[];
  next: string | null;
  total: number | null;
  error?: string;
}

export interface Dashboard {
  sample: boolean;
  user: string;
  repos: string[];
  prs: PrSummary[];
  syncing: boolean;
  syncStep: string | null;
  lastSync: number | null;
  errors: string[];
  links: number;
}

export type Via = 'HTTP' | 'events' | 'package';

/** A consumer component in one repository uses a provider component in another. */
export interface Link {
  c: [string, string];
  p: [string, string];
  via: Via;
  detail?: string;
}

export interface RelatedHit {
  /** Component in the related repository. */
  comp: string;
  /** Component in the PR's repository. */
  from: string;
  via: Via;
  indirect: boolean;
  detail?: string;
}

export interface Related {
  repo: string;
  dirs: { down: boolean; up: boolean; linked: boolean };
  hits: RelatedHit[];
  prs: LinkedPr[];
}

export interface RelatedGraph extends Related {
  nodes: GraphNode[];
  totalFiles: number;
}

export type ChangeKind = 'A' | 'M' | 'D';
export type LineType = 'add' | 'del' | 'ctx' | 'meta';

export interface DiffLine {
  t: LineType;
  s: string;
}

export interface SymbolChange {
  /** Short name shown on the globe, e.g. "refundPartial". */
  name: string;
  /** Qualified name, e.g. "RefundService.refundPartial". */
  qname: string;
  kind: ChangeKind;
  /** method, function, class, key, section, imports, file */
  type: string;
  add: number;
  del: number;
  lines: DiffLine[];
}

export interface FileChange {
  status: ChangeKind;
  add: number;
  del: number;
  previousPath?: string;
  renamed?: boolean;
  /** No patch from GitHub: binary file or a diff too large to show. */
  noPatch?: boolean;
  symbols: SymbolChange[];
  /** Link to this file in the PR's "Files changed" tab. */
  url?: string;
}

export interface GraphNode {
  /** Repository path of the file; unique. */
  id: string;
  name: string;
  layer: string;
  lang: string;
  test: boolean;
  /** Ids of the nodes this one imports. */
  deps: string[];
}

export interface Layer {
  id: string;
  label: string;
}

export interface ReviewData {
  pr: PrSummary & { headSha: string; baseSha: string; body: string };
  snapshot: {
    ref: string;
    sha: string;
    sample: boolean;
    totalFiles: number;
    shownFiles: number;
  };
  layers: Layer[];
  nodes: GraphNode[];
  changes: Record<string, FileChange>;
  related: RelatedGraph[];
  risks: Risk[];
  warnings: string[];
}

export type ReviewJob =
  | { status: 'pending'; step: string; detail?: string }
  | { status: 'error'; error: string }
  | { status: 'ready'; data: ReviewData };
