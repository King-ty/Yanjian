# 研笺 · Yanjian

[![ci](https://github.com/King-ty/Yanjian/actions/workflows/ci.yml/badge.svg)](https://github.com/King-ty/Yanjian/actions/workflows/ci.yml)
[![License: MITNC-1.1](https://img.shields.io/badge/License-MITNC--1.1-red.svg)](LICENSE)
[![Node](https://img.shields.io/badge/Node-%5E22.22.2%20%7C%20%5E24.15.0-43853d.svg)](package.json)

**The AI-native middle layer between agents that find information and the research library you actually use.**

Agents gather candidates. You quickly triage them. Accepted knowledge lives as Markdown in your own private Git repository, ready to flow into mature tools like **Obsidian** and **Zotero**.

[中文说明](README.zh-CN.md) · [Agent guide](agents/README.md) · [`/api/v1` API](docs/api-v1.md) · [Backup & restore](docs/backup.md) · [Contributing](CONTRIBUTING.md)

> License notice: Yanjian is source-available under the **MIT + No Capture License (`MITNC-1.1`)** — MIT-style permissions for everyone except Excluded Parties defined in [`LICENSE`](LICENSE). See [License](#license).

## Why Yanjian

- **Inbox first, human in charge.** Agents propose candidates with reasons and sources; only you decide what enters the formal library (`records/`). Agents never write directly to accepted records.
- **Your data is a private Git repository.** Records are plain Markdown files, candidates are immutable JSON files, and every web save is a normal Git commit using non-force ref updates — safe alongside external scheduled tasks pushing to the same repo.
- **Zero model cost, tiny footprint.** Yanjian calls **no LLM APIs**, runs **no crawler or scheduler of its own**, and needs **no database server or vector store**. One Cloudflare Worker, static assets, and one SQLite Durable Object (storing only encrypted sessions and GitHub App credentials) are enough.
- **Built for agent clients.** Zero-dependency CLI and MCP stdio server, or direct-to-GitHub API mode for hosted agents without a local checkout.

## Screenshots

Screenshots below use **synthetic demo data**, not a real user's library.

| Mobile inbox (390px) | Desktop library |
| --- | --- |
| ![Mobile inbox with synthetic demo candidates](docs/assets/mobile-inbox.png) | ![Desktop library with synthetic demo records](docs/assets/desktop-library.png) |

## What works today (`v0.3.0`)

- **Mobile-first review inbox (default landing page, on `/api/v1`)**:
  - Opens directly to the **Inbox** tab (`收件箱`); schedule cards are collapsed into a `<details>` drawer by default so candidates appear on the first screen.
  - Filters (`待确认` default, `已收录`, `已忽略`, `全部`) run **server-side across all report files** (`GET /api/v1/inbox?status=...`), not just within one page — plus a source filter (`task`) and cross-report search (`q`).
  - Item-level cursor pagination via **Load more** (`加载更多`) using opaque cursors.
  - **One-tap dismiss / restore** removes cards immediately from the current filter view so you can clear the queue continuously. Writes go to `POST /api/v1/inbox/decisions` (never uploading the library index); decisions are idempotent and a `409` branch conflict triggers one automatic snapshot refresh + retry while keeping modal drafts intact.
  - **Rich accept review sheet**: before saving, choose any of the four target kinds (`paper`, `question`, `note`, `idea`), edit title/topic/url/body, and link research questions via a **searchable** checkbox list (`links` to `question` IDs). Can also be customized or confirmed as-is in two taps.
- **Lightweight built-in library**: four record types — papers (`paper`), research questions (`question`), notes (`note`), ideas (`idea`) — plus stars, topics, links to research questions, cross-category substring search, sorting, and 20/50/100 pagination. Long bodies (>512 UTF-16 units) keep a preview in the index; opening details or toggling stars fetches the full record and saves via lightweight `PUT /api/v1/records` (single entry instead of whole-library `PUT /api/desk`).
- **Web UX & routing polish**: native ES modules (`public/app.js` + `public/js/*.js`, zero build step), clean hash routes (`#inbox`, `#paper`, `#question`, `#note`, `#idea`, `#stars`, `#item/<id>` deep links with browser Back/Forward support); dialogs use fixed flex header/footer bars so **Close, Edit and Save stay visible even on long records**; backdrop click closes dialogs; coarse-pointer devices do not auto-focus inputs on editor open; 16px mobile input font prevents iOS auto-zoom.
- **In-app client token manager**: footer button **客户端 Token** opens a settings dialog to generate, copy and two-click revoke Bearer API tokens (backed by `/api/v1/tokens`, still restricted to browser cookie sessions).
- **Shared candidate projection & non-recursive Git reads**: `src/candidates.mjs` is shared by the web API and the CLI/MCP agent tools. GitHub reads list only immediate directory trees (never full-repo `recursive=1` listings), so large `records/` directories cannot trigger tree truncation on inbox reads or saves. All web and `/api/v1` writes share one non-force Git commit pipeline with commit-SHA optimistic locking.
- **`/api/v1` JSON API for human clients** (see [`docs/api-v1.md`](docs/api-v1.md)):
  - `GET /api/v1/inbox`: item-level candidate feed with server-side filtering across pages (`status`, `date`, `task`, `q`), cursor pagination without empty trailing pages, and computed `status` per item pinned to one commit `sha`.
  - `POST /api/v1/inbox/decisions`: single-action `accept` (optional `kind` across all four types, `links` to existing questions, field overrides), `dismiss`, or `restore`. The server re-resolves the candidate from its immutable inbox file by ID rather than trusting client-supplied text; repeated decisions are idempotent (`unchanged: true`, no extra commits).
  - `PUT /api/v1/records`: single-record upsert without uploading the whole library index (rejects `kind` changes and stale SHAs).
  - Bearer API tokens (`/api/v1/tokens`) alongside cookie sessions for owner-operated human clients (such as a future mobile app). Tokens can only be minted, listed or revoked from a browser session — bearer tokens can never mint or revoke other tokens — and are stored AES-GCM encrypted in the Durable Object with TTL alarms.
- **Three ways for agents to connect, plus a read-only shared inbox whiteboard**:
  - **Local CLI / MCP stdio** against a local data checkout (`YANJIAN_DIR`), read-only by default. MCP tools: `yanjian_interests`, `yanjian_list`, `yanjian_search`, `yanjian_get`, `yanjian_inbox`, `yanjian_validate`, and (when enabled) `yanjian_submit`.
  - **Remote GitHub mode** for CLI/scripts (`YANJIAN_REPO`, `YANJIAN_REPO_ID`, `YANJIAN_GITHUB_TOKEN`) without cloning the repository.
  - **Scheduled jobs with repository write access** (e.g. scheduled tasks that commit JSON directly to `inbox/` in your data repo).
  - **Whiteboard read (`inbox` CLI / `yanjian_inbox` MCP)**: agents can read candidate items across all sources (`daily`, `weekly`, `start`, and `agent-*` reports) — e.g. everything submitted today — together with each item's current review status (`pending` / `accepted` / `dismissed`), with date, task, status and query filters and item cursor pagination. A later agent can therefore see what other agents already recommended today and what you have already accepted or dismissed before proposing more.
  - Write access is off unless `YANJIAN_ALLOW_SUBMIT=1`. Agent submissions can only **create new** `inbox/YYYY-MM-DD-agent-<slug>.json` files (1–8 items, ≤24 KiB). Existing files, `daily`, `weekly`, and formal records cannot be overwritten.
- **Owner-only authentication**: GitHub OAuth with PKCE and state/nonce verification; private GitHub App created via GitHub's manifest flow, scoped by you to one repository; numeric owner ID, repository ID, and private visibility verified on login and before saves. Sessions, API tokens and App secrets are encrypted with AES-GCM in a Durable Object (`__Host-`, HttpOnly, Secure, SameSite=Lax cookies; strict CSP and Origin checks for cookie requests).
- **Offline maintenance tools**: `bin/library.mjs` (`init`, `migrate`, `rebuild`, `verify`) and checksummed, offline `bin/backup.mjs` (`create`, `verify`, `restore`).

## Roadmap (not yet implemented in `v0.3.0`)

Product direction: a **fast human-filtering layer between multi-agent information gathering and your main research stack (Zotero / Obsidian)** — in the agreed build order below:

1. **Zotero integration (next stage)**: push accepted papers to a chosen collection via the Zotero API (credentials encrypted in the Durable Object), dedupe against items already in your Zotero library, and open items via `zotero://` deep links.
2. **Multi-batch agent protocol, source deduplication and negative feedback**:
   - **Source/batch separation**: split source identity (`agent`) from batch ID (`batch`) so the same agent can submit multiple times a day without filename collisions, while keeping all existing `inbox/` files immutable and v1 paths readable. *(In `0.3.0`, one `date + task` key still maps to one immutable file: identical retries return `unchanged`; different content on the same key is refused.)*
   - **Canonical URL / DOI deduplication**: strong dedup on normalized URL / DOI across days and agents (UI collapse/badges for already-accepted/dismissed sources, prevention of duplicate formal records, pre-submission checks for agents). Similar titles with different URLs only get a hint, never an automatic merge; URL-less items are only hinted.
   - **`data/feedback.json` negative feedback ledger**: record dismissed items' title, URL, topic, source agent, timestamp and optional reason tags (dismissing on mobile stays one tap; reason tags like `不相关` / `已读过` / `太浅` are strictly optional), exposed via a read-only agent tool. The `dismissed` ID array stays for compatibility.
3. **Obsidian integration (after protocol & feedback, via Obsidian Git)**: for vaults synced to a private GitHub repository via **Obsidian Git**, write accepted notes as clean Markdown directly into a configured vault repository directory (clean YAML frontmatter + `[[wikilinks]]` on export, plus `obsidian://` deep links), while preserving internal `records/` v1 compatibility.
4. **Later polish & native app**: desktop side-by-side comparison of multiple agents' rationales and batch organize actions; a native mobile app reusing `/api/v1` + Bearer tokens with push notifications and OS share-sheet capture.

## Non-goals

- **No multi-tenant SaaS or public research network.** Each deployment serves one owner (`OWNER_ID`) backed by one private repository. Public data repositories are rejected on purpose.
- **No built-in LLM, paid model APIs, or retrieval/crawling.** Finding papers, reading pages, and writing summaries is the job of your external agents.
- **No PDF reader, PDF storage, or LaTeX writing environment.** Yanjian stores links, structured notes, and your judgments; deep reading and writing belong in Zotero, Obsidian, or your reader of choice.
- **No built-in scheduler engine.** Schedules run on an external platform; task cards in the UI are display snapshots configured in `config/tasks.json`.

## Architecture

```text
 External agents & scheduled tasks                    You (phone or desktop browser)
             |                                                   |
   GitHub Contents / Git API                           HTTPS + GitHub OAuth (owner only)
   or local CLI / MCP stdio                                        |
             |                                                   v
             v                                    Cloudflare Worker (src/entry.mjs, worker.mjs)
   Private GitHub data repo  <--- non-force Git commits ---  |-- Static assets (public/)
   (your separate repository)                              |-- /api/desk, /api/records/:id,
     inbox/*.json   (immutable candidate reports)          |   /api/inbox, /schedule.js
     records/*.md   (accepted Markdown records)            \-- Durable Object DeskVault:
     data/desk.json (v1 index + previews)                       encrypted session & App secret store
     data/state.json, data/aliases.json
     interests.md, config/tasks.json
```

- **`public/`**: dependency-free native ES module client (`app.js` + `js/*.js`). Inbox candidates, filtering and review decisions go through `/api/v1` (item-level pagination, single-action writes, automatic 409 refresh/retry); the library reads the index snapshot (`GET /api/desk`) for fast local filtering and loads full Markdown bodies / single-record updates via `GET /api/records/:id` and `PUT /api/v1/records`.
- **`src/`**: Worker entry, GitHub OAuth + GitHub App setup (`auth.mjs`, `views.mjs`), Git data persistence with non-force commits (`storage.mjs`), inbox listing (`inbox.mjs`), validation and record/Markdown format (`records.mjs`, `reports.mjs`).
- **`bin/` and `agents/`**: offline library/backup CLI tools and agent CLI / MCP stdio adapters sharing `src/` validation.

## Three-minute offline trial

Requires Node.js `^22.22.2` or `^24.15.0` (Node 24 recommended). Runs offline with **no dependencies to install, no account, and no deployment**. Run in this repository root with a fresh data directory path:

```sh
node bin/library.mjs init ../demo-desk
export YANJIAN_DIR="$PWD/../demo-desk"
node agents/cli.mjs validate < agents/example.json
YANJIAN_ALLOW_SUBMIT=1 node agents/cli.mjs submit < agents/example.json
node bin/library.mjs verify "$YANJIAN_DIR"
```

Open `../demo-desk/inbox/` to see the candidate report file. Re-running `submit` with identical content returns `unchanged` (idempotent retry). To connect an MCP client, point it at `node agents/mcp.mjs` with `YANJIAN_DIR` set (see [agents/README.md](agents/README.md)). Writes are only enabled inside trusted processes.

## Deploy your own instance

1. **Create your private data repository.** Pick a fresh directory, initialize and push it to a new **private** GitHub repository on your own user account:

   ```sh
   node bin/library.mjs init ../my-research-data
   cd ../my-research-data
   git init -b main && git add . && git commit -m "Initialize Yanjian data"
   # create a private repo on GitHub and push main to it
   ```

   Record three numbers/names from GitHub: your **numeric user ID** (e.g. `gh api users/YOUR_LOGIN --jq .id`), the repo's canonical name (`your-login/my-research-data`), and its **numeric repository ID** (`gh api repos/your-login/my-research-data --jq .id`).

2. **Prepare local Wrangler config.** Back in this code repository, run `npm ci`, `npm test`, and `npm run check:worker`. Then:

   ```sh
   cp wrangler.jsonc wrangler.local.jsonc
   ```

   `wrangler.local.jsonc` is gitignored. Edit it: set `name` (your Worker name), and in `vars` set `DESK_ORIGIN` (your exact HTTPS origin, e.g. `https://my-desk.<subdomain>.workers.dev`, no trailing slash), `OWNER_ID` (string of your numeric user ID), `DATA_REPO`, `DATA_REPO_ID` (string of numeric ID), `DATA_BRANCH` (`main`), and `VAULT_NAME`. **Do not change `durable_objects` class names or the `migrations` block.**

3. **Set `SESSION_KEY` and deploy to Cloudflare.** Use a 64-character lowercase hex string (32 random bytes):

   ```sh
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   npx --no-install wrangler secret put SESSION_KEY -c wrangler.local.jsonc
   npx --no-install wrangler deploy -c wrangler.local.jsonc --dry-run
   npx --no-install wrangler deploy -c wrangler.local.jsonc
   ```

   Check your Cloudflare plan's free quotas for Workers, Static Assets, and SQLite Durable Objects before relying on them. **When updating an existing deployment later, keep the Worker `name`, `VAULT_NAME`, `DeskVault` class/migration history, and `SESSION_KEY` unchanged.**

4. **Create and install the private GitHub App.** In a browser logged into GitHub as your **owner user account** (the user matching `OWNER_ID`, not an organization), visit `https://<your-DESK_ORIGIN-host>/auth/setup`. Follow the GitHub manifest flow (default permission: Contents read/write; no webhook). On `/auth/install`, choose **Only select repositories** and select **only your data repository**, then log in from the home page.

   Anonymous requests to private assets, `/api/desk`, `/api/records/*`, `/api/inbox`, and `/schedule.js` return `401`. Before writes, the server re-verifies repository ID, name, and private visibility against GitHub.

5. **Optional task cards.** In the data repository, edit `config/tasks.json`: optional `period` string and `daily` / `weekly` objects, each with `label`, `title`, `summary`, and `url`. `url` may be any valid `https://` URL without embedded username/password (non-HTTPS or credentialed URLs are omitted). Real scheduling is managed by your external platform; cards only display a snapshot.

## Data layout and format notes

| Path in data repo | Purpose |
| --- | --- |
| `records/<kind>/<id>.md` | Full record body plus metadata header. `id` and `kind` never change after creation; `links` only point to `question` IDs (max 32). |
| `data/desk.json` | v1 index used by web and agents. Bodies longer than 512 UTF-16 units are previewed and listed in `partial`. |
| `data/state.json`, `data/aliases.json` | Order / dismissed ID state and legacy candidate ID mapping. Keep both backed up. |
| `interests.md` | Reading interests exposed to agents (`interests.md` content is read as untrusted Markdown). |
| `config/tasks.json` | Display snapshot for `daily` / `weekly` task cards. |
| `inbox/YYYY-MM-DD-<task>.json` | Immutable candidate reports. `<task>` is `daily`, `weekly`, `start` (historical import), or `agent-<slug>` (1–24 lowercase alphanumerics/hyphens). |

Format specifics:

- **Metadata header in `records/*.md`**: between `---` lines, one fixed key per line as `key: <JSON value>` (fields `id`, `kind`, `title`, `topic`, `url`, `starred`, `updatedAt`, `links`), followed by the body (max 30,000 UTF-16 units). This strict JSON-per-line header is intentional for deterministic round-trips; standard YAML-frontmatter interoperability for Obsidian is tracked on the roadmap.
- **Limits**: index file up to 4 MiB and 30,000 entries; candidate file up to 24 KiB UTF-8 and at most 8 items. Stored scheduled reports may contain `0` items (e.g. a quiet day with nothing worth recommending), whereas the agent `submit` API requires **1–8** items. Items must be one of categories `论文`, `开源`, `研究`, `新闻`, `兴趣`, `博客`, with non-empty `title` (≤240), `topic` (≤80), `body` (≤12,000), and `https://` (or empty) `url` (≤2048).
- **Concurrency**: browser edits base on the commit SHA they loaded. If an external task advances the branch meanwhile, saves fail safely with `409` and never force-push. Copy your draft from the editor before refreshing and retrying.

If you edit Markdown files by hand, run `node bin/library.mjs rebuild <data-dir>` and `node bin/library.mjs verify <data-dir>`, review the diff, and commit both Markdown and regenerated index files together. For migration and rollback procedures, see `docs/` and [backup guide](docs/backup.md).

## Development

```sh
npm ci
npm test              # unit + DOM tests (node:test + jsdom)
npm run check:worker  # wrangler deploy --dry-run with example config
```

See [CONTRIBUTING.md](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md) for data-safety invariants and maintenance rules. Report security issues privately per [SECURITY.md](SECURITY.md).

## License

Copyright (c) 2026 King-ty.

Licensed under the **MIT + No Capture License (`MITNC-1.1`)**, SPDX identifier `LicenseRef-MITNC-1.1`. Full text in [`LICENSE`](LICENSE); upstream project: [`the-shop/mitnc`](https://github.com/the-shop/mitnc).

In short: it grants MIT-style rights to use, copy, modify, distribute, and sell the software to everyone **except Excluded Parties** as defined in Section 2 of `LICENSE` (AI labs whose models trigger asymmetric research restrictions or VIP gating while training on public knowledge, subject to the exact criteria and safe harbors in the license text). It is a source-available license, not OSI-approved open source, so GitHub's license detector displays `Other`. Independent users may use the code with their own choice of AI coding tools for their own non-excluded purposes (Section 2(d)).
