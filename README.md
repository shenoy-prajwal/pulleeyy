<p align="center"><img src="docs/brand/mark.svg" width="88" height="88" alt=""></p>

<h1 align="center">pulleeyy</h1>

<p align="center">An eye on every pull request.</p>

Review your pull requests the UI way. pulleeyy runs on your machine, reads your GitHub pull requests, and draws each one as a **globe of components**: every file in the repository is a node, colour-graded by how much the PR changed it, linked to what it imports. Zoom in and changed components open into the **symbols** (methods, classes, config keys) that changed, with their diffs. Review comments become one-line **risks** pinned to the exact component and symbol they are about, the PR description's bullets become **footnotes** linked to what they describe, and other services the change reaches get **globes of their own**.

![Reviewing a pull request in pulleeyy](docs/screenshots/05-review.png)

- [Quick start](#quick-start)
- [Connecting GitHub](#connecting-github)
- [How to review a pull request with pulleeyy](#how-to-review-a-pull-request-with-pulleeyy)
- [How it works](#how-it-works)
- [Configuration](#configuration)
- [Security and privacy](#security-and-privacy)
- [Brand](#brand)
- [Development](#development)

## Quick start

Pick one of the two ways to run it. Both serve the app at **http://localhost:3800**.

### Without Docker

Needs Node.js 20.19 or newer (22 LTS recommended) and git.

```bash
git clone https://github.com/shenoy-prajwal/pulleeyy.git
```

```bash
cd pulleeyy && npm ci && npm run build && npm start
```

Open http://localhost:3800. If you are signed in to the [GitHub CLI](https://cli.github.com/) (`gh auth login`), **Continue with GitHub** uses that login. Otherwise paste a personal access token in the first setup step, or put `GITHUB_TOKEN=...` in a `.env` file (see [`.env.example`](.env.example)).

For a hot-reloading development server instead, run `npm run dev` and open http://localhost:5173.

### With Docker

Needs Docker with Compose v2.

```bash
git clone https://github.com/shenoy-prajwal/pulleeyy.git && cd pulleeyy
```

```bash
docker compose up --build
```

The container cannot see your GitHub CLI login, so either paste a personal access token in the first setup step, or hand the container a token when you start it:

```bash
GITHUB_TOKEN=$(gh auth token) docker compose up --build
```

Settings, cached repository snapshots and a token pasted in the UI live in the `pulleeyy-data` volume. `docker compose down -v` removes them.

### Just looking?

Click **Explore with sample data instead** on the first screen, or start it in sample mode. No GitHub access is needed and it shows six small services, their contracts and sixteen pull requests with review comments:

```bash
PULLEEYY_DEMO=1 npm start
```

```bash
PULLEEYY_DEMO=1 docker compose up --build
```

## Connecting GitHub

pulleeyy is read-only: it never writes to GitHub. The first-run setup has three steps.

| 1. Connect | 2. Choose repositories | 3. Sync preferences |
| --- | --- | --- |
| ![Connect GitHub](docs/screenshots/01-connect.png) | ![Choose repositories](docs/screenshots/02-repositories.png) | ![Sync preferences](docs/screenshots/03-sync.png) |

**1. Connect.** **Continue with GitHub** uses, in order: the `GITHUB_TOKEN` (or `GH_TOKEN`) the server was started with, then your GitHub CLI login on this machine, then GitHub's device sign-in if you set `GITHUB_CLIENT_ID` to an OAuth app with device flow enabled. **Use a personal access token instead** takes a token directly; pulleeyy checks it with GitHub and keeps it in its data folder (`~/.pulleeyy` by default), readable only by you.

A fine-grained token needs read access to **Pull requests**, **Contents** and **Metadata** on the repositories you want to watch. A classic token needs `repo` (or `public_repo` for public repositories only). For organisations with SAML single sign-on, authorise the token for the organisation, or pulleeyy will tell you where to.

**2. Choose repositories.** The left column lists your account, every organization you belong to and repositories shared with you; the right column lists that owner's repositories, newest activity first, loading page by page (large organizations fill in as you browse). Filter by name, tick what you want to watch, and use **Selected** to review your picks across owners. You can also type any `owner/name` you can read. Organizations that need single sign-on or the `read:org` permission say so in place. Two switches:

- **Discover cross-service links** reads each watched repository's default branch to find which services call which (see [How it works](#how-it-works)), and follows "Depends on owner/repo#123" references between pull requests.
- **Summarize review comments into risks** turns each review thread into one severity-rated line pinned to its component and symbol.

**3. Sync preferences.** How often to poll GitHub (every 1, 5 or 15 minutes, or manually), the default time window on the dashboard, and whether related-service globes show by default. Change any of it later from **Settings** on the dashboard.

## How to review a pull request with pulleeyy

### 1. Pick a pull request from the queue

![The review queue](docs/screenshots/04-dashboard.png)

The dashboard lists open pull requests in the repositories you watch. Narrow it by **repository** and **author** (your own PRs are listed first as "Me"), by when they were last **updated** (today, this week, last week, this month, last month, all time, or the last *N* days) and by review **status**. Every count and stat follows the filters, and they are kept while you open reviews and come back. The columns tell you where to start:

- **Risks**: open review threads and the highest severity among them.
- **Reach**: how many other watched repositories the change reaches through contracts, and how many linked pull requests it has. "This repo only" means nothing else is affected.
- **CI**, **Changes** (lines and components) and **Updated**.

The stat cards count the PRs in the current window that need review, carry high-severity risks, reach other repositories, or fail CI. **Sync now** refreshes immediately. To open a pull request that is not in the list, paste its URL or `owner/repo#123` into the box under the table.

### 2. Read the globe

Every node is a component (a file) of the repository at the PR's merge base, laid out on a sphere and grouped by layer (top-level package or folder). Lines are imports.

| Colour | Meaning |
| --- | --- |
| Pale yellow to deep pink | Lines changed: 1–19, 20–59, 60–149, 150–299, 300+ |
| Sky blue | Added by the PR |
| Violet, dashed ring | Removed by the PR |
| Grey | Unchanged |
| Grey, dashed blue ring | Unchanged, but imports a changed component (may need a look) |
| Orange, white ring | Its contract is used by another service |
| Small number badge | Open review risks; red high, orange medium, amber low, blue note |
| Superscript after a name (RefundService ¹) | The description footnotes that mention it |

- **Drag in any direction** to rotate it freely, like a trackball. **Pinch** (trackpad or touch) or **scroll** to zoom; the zoom follows your fingers. **Pause rotation** holds it still; **Reset view** puts it back.
- **All components / Changes + dependents / Changes only** trims the globe. *Changes + dependents* is the best place to start on a large repository: it shows what changed and what depends on it.
- The globe takes the full width of the page, and grows with the window so dense repositories have room. Below it, the **Changed components** list (sorted by risk, then by size), the component detail and its risks sit side by side, with the change set across the full width.
- **Click a component to focus on it.** Everything else collapses and fades into a blurred background; only that component, what it imports and what uses it stay sharp and labelled, and the globe turns it to face you. Click empty space, the component again, or **Clear selection** to see everything. In dense repositories, labels that would overlap are left out (hover any node for its name).

### 3. Zoom between layers, components and symbols

| Zoomed in: symbols | Zoomed out: layers |
| --- | --- |
| ![Symbol level](docs/screenshots/06-symbols.png) | ![Layer level](docs/screenshots/07-layers.png) |

Below 0.75× the globe collapses into one node per **layer**, sized and coloured by the change it holds, which shows the shape of a large PR at a glance. Above 1.7× every changed component opens into **satellites**: the methods, classes, functions or config keys whose lines changed, coloured on the same scale (a quarter of the thresholds). At normal zoom, selecting a changed component opens just that one.

### 4. Inspect a component, its risks and its change set

![Component detail, review risks and change set](docs/screenshots/10-risks.png)

Selecting a component shows its path, how many lines changed, what it **imports** and what **uses** it. Below that:

- **Review risks**: each review comment as one line with a severity, a category and where it points (a symbol, or the whole component). **Show symbol** filters everything to that symbol, **Original comment** shows the full text, **On GitHub** opens the thread. **Resolve** and **Reopen** are your own triage marks: they are saved on your machine and never sent to GitHub.
- **Change set**: the diff split by symbol, so a 300-line change reads as "these four methods changed". Selecting a satellite or a symbol header filters to it. **Open diff on GitHub** jumps to the file in the PR.

With nothing selected, the risks panel summarises the whole PR by severity.

### 5. Check the description against the diff

| Footnotes from the description | Highlighting footnote 1 |
| --- | --- |
| ![Footnotes from the description](docs/screenshots/11-footnotes.png) | ![A footnote highlighted on the globe](docs/screenshots/12-highlight.png) |

Each bullet in the PR description becomes a numbered **footnote**, matched to the components and symbols it names (backticked names always count; plain words count when they look like code or name something the PR changed). Each card says whether everything it mentions is actually in the diff. **Highlight on globe** fades everything else, and **Changed but not described** lists changed components the description never mentions: often the parts worth a closer look. Selecting a component shows which footnotes describe it.

### 6. Check what else the change reaches

![Related services and linked pull requests](docs/screenshots/08-related.png)

The **Related services and linked pull requests** section shows a globe for every other repository the PR touches:

- **Downstream**: services that consume a contract this PR changes, directly or through a changed component's dependents.
- **Upstream**: services that changed code in this PR calls.
- **Linked PR**: companion pull requests ("Depends on acme/web-storefront#236"), read in both directions. **Open its globe** reviews that PR; a **Back to …** button returns you here.

The chips toggle each globe; selecting a node in a related globe shows its detail, including the linked PR's changes and risks.

### 7. Make it yours

![Dark theme with the Ink globe background](docs/screenshots/09-dark.png)

**Appearance** in the header switches between Light, Dark and Warm themes and four globe backgrounds. The choice is remembered in your browser.

### A review routine that works

1. On the dashboard, start with PRs that have **high risks** or reach **other repos**.
2. Open the PR and switch to **Changes + dependents**. Dashed blue rings are untouched code that depends on what changed: check that their assumptions still hold.
3. Work down the **Changed components** list: read the risks first, then the change set symbol by symbol.
4. Read the **footnotes**: does the description match the diff, and what changed without being described?
5. Look for **orange** nodes and the **Related services** section before approving: a contract change needs its consumers to be ready, often in a linked PR.
6. Approve or request changes on GitHub (**View on GitHub** in the header).

## How it works

- **Pull requests** come from GitHub's GraphQL API: title, review decision, CI status, line counts, review threads and the PR description (for footnotes and linked PRs).
- **The base** of each repository is downloaded once, as a tarball of its default branch, when the dashboard first syncs (at start-up), and cached in memory and under `DATA_DIR/snapshots`. When new commits land, the cached copy is brought forward with GitHub's compare API, fetching only the changed files; a full download happens again only if the history cannot be followed. Every PR targeting that branch shares the same base, so opening a globe does not download the repository. The few files a PR changes are read at its head and at its merge base (for exact line numbers).
- **Imports** are resolved for Java, Kotlin, Scala and Groovy (packages, wildcards, same-package references), TypeScript and JavaScript (relative paths, `index` files, `@/` aliases), Python (absolute and relative), Go (module paths), Ruby (`require_relative`) and Rust (`mod`, `use crate::`). Other files still appear as nodes.
- **Symbols** come from a declaration scan of each changed file on both sides of the diff: classes and methods in brace languages, `def` and `class` in Python and Ruby, test blocks (`describe` / `it`), YAML and JSON keys, Markdown headings, TOML and INI sections, Dockerfile stages, SQL statements and Maven elements. Each changed line is assigned to the innermost declaration around it.
- **Cross-service links** are found on each watched repository's default branch: JVM classes and Avro or Protobuf schemas imported from another repository, npm packages and Go modules published by one repository and imported by another, and URL paths in one repository that match HTTP routes served by another (Spring, Express, NestJS, FastAPI, Flask, Django, Go routers, OpenAPI specs).
- **Footnotes** are the bullet lines of the PR description, matched against component names, file names and the changed symbols.
- **Risks** are GitHub review threads. Each thread's first comment is summarised to its first sentence; severity comes from explicit markers ("Critical", "[P1]", "nit:", "Severity: high") and then keywords; the line it is on is mapped to a symbol the same way as diff lines. Agents are recognised by GitHub's bot accounts and common review-bot names.

These are heuristics: they get most structure right without building the code, and they can miss an edge or mislabel a severity. The diff and the original comment are always one click away.

Repositories with more than `PULLEEYY_MAX_NODES` files (3,000 by default) are trimmed for the globe, always keeping every changed file and its direct neighbours.

## Configuration

Set these in the environment, in a `.env` file next to `package.json`, or in `docker-compose.yml`. All are optional.

| Variable | Default | What it does |
| --- | --- | --- |
| `GITHUB_TOKEN` / `GH_TOKEN` | none | Token for **Continue with GitHub**. |
| `PORT` | `3800` | Port to serve on. With Docker, set `PULLEEYY_PORT` to change the host port. |
| `HOST` | `127.0.0.1` | Interface to bind. The Docker image binds `0.0.0.0` inside the container and Compose publishes it on `127.0.0.1` only. |
| `DATA_DIR` | `~/.pulleeyy` | Settings, snapshot cache, local risk marks and a UI-entered token. |
| `GITHUB_API_URL` | `https://api.github.com` | GitHub Enterprise Server: `https://HOST/api/v3`. |
| `GITHUB_CLIENT_ID` | none | OAuth app (device flow enabled) for GitHub sign-in without the CLI. |
| `PULLEEYY_DEMO` | off | `1` serves the sample data only. |
| `PULLEEYY_MAX_NODES` | `3000` | Most files drawn on one globe. |
| `PULLEEYY_MAX_FILE_BYTES` | `524288` | Larger files are listed but not parsed. |
| `PULLEEYY_ALLOWED_HOSTS` | none | Extra host names allowed to reach the server (comma-separated), if you put it behind a proxy. |

## Security and privacy

- pulleeyy only calls GitHub. Nothing is sent anywhere else.
- It is read-only on GitHub. Resolve and Reopen on risks are stored locally.
- The server listens on `127.0.0.1` by default and refuses requests addressed to other host names, which blocks DNS-rebinding pages from reading it through your browser. Writes must be JSON, which other sites cannot send without a CORS preflight.
- A token pasted in the UI is stored in `DATA_DIR/credentials.json` with owner-only permissions. **Settings → Disconnect** deletes it.
- Do not expose the port to a network: anyone who can reach it can read what your token can read.

## Brand

The name is always **pulleeyy**: lowercase, one word. The mark, its small and monochrome versions, and the app icon are in [`docs/brand`](docs/brand), with the rules for using them.

## Development

```bash
npm run dev        # API on :3800 and the Vite dev server on :5173
npm test           # analysis unit tests (vitest)
npm run typecheck  # server and web
npm run build      # web to dist/web, server to dist/server
```

| Path | What lives there |
| --- | --- |
| `server/` | Express API: GitHub client, auth, sync, review builder, sample data |
| `server/analysis/` | File classification, layers, imports, symbols, diff mapping, contracts, risk summaries |
| `web/` | React app: onboarding, dashboard, review page and the canvas globe |
| `shared/types.ts` | Types shared by both sides |
| `test/` | Unit tests for the analysis code |

The UI follows the PR Review Dashboard design: its themes, globe backgrounds, colour scale, layout and copy are carried over, with the globe drawn on a canvas so repositories with thousands of files stay smooth.
