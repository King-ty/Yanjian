# 研笺 · Yanjian

[![ci](https://github.com/King-ty/Yanjian/actions/workflows/ci.yml/badge.svg)](https://github.com/King-ty/Yanjian/actions/workflows/ci.yml)
[![License: MITNC-1.1](https://img.shields.io/badge/License-MITNC--1.1-red.svg)](LICENSE)
[![Node](https://img.shields.io/badge/Node-%5E22.22.2%20%7C%20%5E24.15.0-43853d.svg)](package.json)

**The AI-native middle layer between agents that find information and the research library you actually use.**

Agents gather candidates. You quickly triage them. Accepted knowledge lives as Markdown in your own private Git repository, ready to flow into mature tools like **Obsidian** and **Zotero**.

[中文说明](README.zh-CN.md) · [Agent guide](agents/README.md) · [Legacy `/api/v1` API](docs/api-v1.md) · [Agent HTTP API](docs/agent-api.md) · [Integrations](docs/integrations.md) · [Backup & restore](docs/backup.md) · [Contributing](CONTRIBUTING.md)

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

## Local-first architecture (V2 — live on GitHub Pages + slim gateway)

The deployed Yanjian web app is now a **Local-first web client running on GitHub Pages** (`https://king-ty.github.io/Yanjian/`, no business backend for browsing or triage) backed by a **slim compatibility gateway** on Cloudflare Workers (`research-desk` Worker slot, running `gateway/cutover-entry.ts`) for OAuth code exchange and scoped Agent HTTP access. The frozen legacy Worker and static client remain in `legacy/` for rollback only.

- **Local-first on IndexedDB, private GitHub repo as source of truth**: taps respond instantly offline; edits queue locally and merge into batched Git commits via GraphQL `createCommitOnBranch` (`expectedHeadOid` atomic CAS, non-force). External cron tasks keep writing immutable `inbox/*.json` files unchanged, and existing Markdown records and `library.mjs verify` stay compatible.
- **Three-way merge + conflict review**: multi-device edits merge automatically at field/set level; real conflicts (delete vs edit, concurrent body edits, dismiss vs restore) are kept in a persistent「冲突」review list and never silently overwrite or leak to GitHub while unresolved. Deletions use tombstones (`data/tombstones.json`) to prevent stale caches from resurrecting deleted records.
- **Two login choices in Settings**: **GitHub one-click OAuth** through the slim gateway (`/auth/oauth/exchange`, PKCE + Owner verification, `refresh_token` never sent to browser) **or paste a Fine-grained PAT** (with built-in guide; token stored in browser `localStorage` only if you tick "remember", otherwise `sessionStorage`/memory). Strict meta CSP allows scripts only from `'self'` and network calls only to GitHub, Zotero and the configured gateway.
- **Direct Zotero & Obsidian from browser**: Zotero API CORS allows browser calls with `Zotero-API-Key` and `Zotero-Write-Token` (idempotent pushes); Obsidian pushes commit non-force to your private vault repo and only overwrite files containing matching `yanjian_id`, with `obsidian://` deep links. Zotero keys and vault PATs stay in your browser, never in DO or Git.
- **Agent HTTP compatibility layer**: `gateway/worker.ts` keeps `/api/agent/v1/*` scoped `agt:` bearer tokens (hashes in Workers KV, **no GitHub token copies stored per token**), forces `source`, writes only immutable `inbox/agent-*.json` files, and serves today's candidate board with bounded subrequests (default day inbox never downloads `desk.json` or scans historical reports). Manage tokens locally via `node scripts/agt-token.mjs`.

Commands:

```bash
npm run dev             # local Vite dev server
npm run verify          # full gate: privacy, arch:check, lint, format, 5-target tsc, coverage-gated tests, build, smoke, Worker dry-runs
npm test                # 237 unit + jsdom component + legacy tests via node:test (no Vitest needed)
npm run test:component  # jsdom + React act component & hook tests (tsx loader via esbuild)
npm run test:coverage   # V8 coverage across all test suites, enforcing >=96% lines and >=96% functions
npm run test:e2e        # 12 Playwright suites: Chromium/WebKit triage, OAuth, agent tokens, edit/conflict, Zotero/Obsidian push, deep-link/pagination/320px, offline SW, two-tab concurrency, 2k-record windowing, a11y/keyboard, layout invariants (E2E_ONLY=offline or comma-separated keys)
npm run bench           # Large-scale structural benchmark (parse/project/merge/sync request & file budgets, no flaky wall-clock gates)
```


Update on top of the V2 baseline:
- **Web Agent Token manager**: Settings mints/revokes scoped `agt:` tokens via Owner-verified gateway routes (`/auth/agent-tokens`, KV stores hashes only, no GitHub token copies) and copies a ready-to-paste AI instruction prompt (read today's board first -> dedup check -> submit).
- **Zotero / Obsidian parity**: collections dropdown, real `autoPush` on accept, pre-push dedup hint and `zotero://` links; Obsidian vault pushes enforce private repo + matching `repoId`.
- **Obsidian plugin included**: `obsidian-plugin/` (desktop & mobile Obsidian; `npm run build:obsidian` outputs ready-to-install `dist-obsidian/main.js` + `manifest.json`) puts the inbox in your sidebar with accept/dismiss/open-note and current-note submission, sharing `lib/` domain/sync code. See [`obsidian-plugin/README.md`](obsidian-plugin/README.md).
- **Durability & single source**: unsynced edits are mirrored in a `localStorage` journal (recovers even if Safari wipes IndexedDB) + `storage.persist()` + Service Worker offline shell with manual update prompt; legacy `legacy/src/` pure modules are thin shells re-exporting `lib/domain` (one source of truth).

Full technical notes and the **owner-authorized deployment / cutover runbook** (KV namespace, secrets, GitHub App callback URL, Pages workflow `pages.yml`, rollback via `wrangler rollback`) are in [`docs/architecture-v2.md`](docs/architecture-v2.md). Production cutover was executed by the owner on 2026-12-25. **Deploy note**: committed `wrangler.jsonc` still targets `legacy/src/entry.mjs` (worker name `yanjian`) for safe dry-runs — always pass the gitignored cutover config (`--config wrangler.cutover-prod.local.jsonc`) when deploying `research-desk`. License remains **MITNC-1.1**.

## What works today (`v0.4.0`)

Yanjian is the **AI-native middle layer between agents that gather information and your main research library (Zotero / Obsidian)**. Everything below is implemented and tested; `Roadmap` below lists only what is still pending. Domain rules are shared (`lib/domain/`) across stacks; bullets that mention `/api/v1` endpoints or Durable Object (`DO`) storage refer to the frozen legacy Worker topology, while the live V2 web app performs the same domain operations locally (IndexedDB) and syncs via browser-direct non-force GitHub CAS commits.

- **Mobile-first review inbox (default landing tab on both V2 and legacy; legacy feed via `/api/v1`, V2 via local-first IndexedDB)**:
  - V2 filtering happens locally over the synced inbox immediately (offline-capable) with batched commits to GitHub; the legacy worker filters `/api/v1/inbox` server-side per page.
  - Lands directly on **收件箱** (Inbox) with schedule cards collapsed in a `<details>` drawer; candidates appear on the first phone screen (320px–430px without horizontal overflow).
  - **Server-side cross-page filtering**: `待确认` (default) / `已收录` / `已忽略` / `全部`, task filter, clean Agent `source` filter, and cross-report keyword search — with item-level **Load more** cursor pagination.
  - **One-tap dismiss / restore** removes cards immediately for continuous triage; **1-tap review with 4 target kinds**: choose `paper` / `question` / `note` / `idea`, edit title/topic/url/body, and link questions through a searchable checkbox list.
  - Fixed header/footer modal action bars (Close / Edit / Save stay on screen on long records), backdrop tap to close, no auto-keyboard on touch devices, 16px mobile input font to avoid iOS zoom.
- **URL / DOI source deduplication (cross-day, cross-agent)**:
  - Canonical keys normalize tracking parameters (`utm_*` etc.), host/`www`, trailing slashes, **arXiv `abs`/`pdf`/version URLs** (`v1`, `v2`, `.pdf`) and **DOIs** (lowercased, `doi:` / `doi.org` forms).
  - Candidate `status` is **dedup-aware**: re-submissions of an already-accepted source resolve to `accepted` with `recordId` pointing to the existing formal record (UI「查看收录条目」opens that record), and re-submissions of a previously dismissed source resolve to `dismissed` (showing saved `reason`). Duplicates never clutter `status=pending` or create duplicate formal records (`POST /api/v1/inbox/decisions` refuses to add a second record for the same canonical source).
  - Strict rule per product contract: **only strong URL/DOI keys dedupe** — different URLs with similar titles are never auto-merged, and URL-less items are only weak hints. Pre-submission checks are available to agents via `check` (CLI/MCP) and `POST /api/agent/v1/check`.
- **Negative feedback ledger (`data/feedback.json`) & optional reason tags**:
  - Dismissing a candidate writes both the existing `dismissed` ID array (v1 compatible) and a readable `data/feedback.json` entry (`id, url, title, topic, category, task, key, reason, at`) in the **same non-force Git commit**.
  - Dismissing on mobile stays **one tap** (no popup). On dismissed cards you can optionally tap reason chips (`不相关`, `已看过`, `太浅`, `太旧`, `重复`); tapping again clears the tag. Restoring an item removes its negative feedback so the source becomes pending again. Corrupt feedback files fail closed (`502`) rather than being overwritten.
  - Agents read feedback via the **`yanjian_feedback` MCP tool / `feedback` CLI command**, `GET /api/agent/v1/feedback`, and feedback is also reflected in whiteboard statuses.
- **Multi-Agent mechanisms**:
  - **Shared whiteboard (`0.2.0`+)**: later agents read today's candidates across all sources (`daily`, `weekly`, `start`, `agent-*`) together with live dedup-aware review status (`yanjian_inbox` / CLI `inbox` with `date`, `status`, `task`, `source`, `query` filters).
  - **Multiple submissions per day from the same Agent (multi-batch)**: submissions accept optional `batch` (1–8 chars) and optional `source` identity. `task: 'agent-kimi', batch: 'am'` writes an immutable file `inbox/<date>-agent-kimi-am.json` with `source: 'kimi'`; `batch: 'pm'` creates a second distinct file without collision. Retries with identical content return `unchanged`; same path with different content is refused (`409`/overwrite error). Files remain immutable; v1 legacy paths (`inbox/<date>-<task>.json`) and `aliases.json` ID mappings stay unchanged.
  - **Clean source labels in UI**: Agent cards show `Agent · <source>` instead of exposing batch suffixes, plus a dedicated Agent source filter dropdown when agents are present.
  - **Cross-review & conflict hints (`about` field)**: candidate items may carry optional `about` (an existing record ID or candidate ID, ≤64 safe chars) to submit cross-reviews, supplementary evidence or contradiction/conflict flags computed by external agents (Yanjian itself runs no LLM). `candidateId` hash stays byte-identical for items *without* `about` (so legacy IDs/aliases never change); items *with* `about` include it in the hash tuple. The UI renders `about` as a card chip that opens the linked formal record when present.
- **Three Agent integration channels + dedicated Agent HTTP API**:
  - **Local CLI / MCP stdio** (`agents/cli.mjs`, `agents/mcp.mjs`) against a local data checkout (`YANJIAN_DIR`), default read-only. MCP tools: `interests`, `list`, `search`, `get`, `inbox`, `feedback`, `check`, `validate`, and `submit` (when `YANJIAN_ALLOW_SUBMIT=1`).
  - **Direct GitHub mode** for CLI/scripts (`YANJIAN_REPO`, `YANJIAN_REPO_ID`, `YANJIAN_GITHUB_TOKEN`) without cloning the repository.
  - **Scoped Agent HTTP API (`/api/agent/v1/*`)** with **Agent Tokens** (`agt:` 43-char base64url strings; see [`docs/agent-api.md`](docs/agent-api.md)). On V2 gateway, `AGT_KV` stores only `agt:<sha256 base64url>` hash keys and `{agent, createdAt, expiresAt}` metadata (no GitHub token copies); mint/list/revoke via Settings「Agent 接入与口令管理」(`/auth/agent-tokens`, owner GitHub token verified on each call) or `node scripts/agt-token.mjs`. Agent Tokens are strictly confined to `/api/agent/v1` on gateway (`agt:` calling `/auth/agent-tokens` gets 401/403, and gateway has no `/api/v1` routes -> 404), can read interests/index/full records/whiteboard/feedback and run dedup checks, and can submit candidates — **they can never write formal records or `daily`/`weekly` files and never mint other tokens**. `source` is forced to the token's bound agent identity on HTTP submissions.
  - **Human login tokens**: on V2 web, your own GitHub OAuth user token (via gateway PKCE exchange) or fine-grained PAT is stored in browser `CredentialPort` (`localStorage` only when "remember" is ticked, otherwise `sessionStorage`/memory) and used browser-direct against `api.github.com`. Legacy `api:` human bearer tokens (`api:` keys encrypted in legacy DO for `/api/v1` routes, minted via legacy 客户端 Token dialog with cookie session) exist only on the frozen legacy Worker.
- **Zotero & Obsidian Git integrations** (see [`docs/integrations.md`](docs/integrations.md)):
  - **Zotero**: enter numeric User ID and API Key in Settings' Zotero section (verified against Zotero API before saving; on V2 stored in browser `CredentialPort`, never in Git and never sent to the Yanjian gateway, sent only in `Zotero-API-Key` header to `api.zotero.org`; on legacy Worker stored AES-GCM in DO `sec:zotero`). Load collections into a dropdown (auto-paginated to fetch all pages). Push accepted records via review dialog's「收录后同步到 Zotero」checkbox (`autoPush`) or record push action. Pre-push dedup uses short-title recall (`q` searches title/creator on cloud, not DOI) + strict client-side exact DOI / `Yanjian-ID` / URL matching so pushing twice links the existing item instead of creating duplicates. Review dialog shows a「已在你的 Zotero 文库中」hint and `zotero://` deep links are provided.
  - **Obsidian Git (GitHub private vault)**: configure a private vault repository, target directory, vault name, and a **dedicated fine-grained GitHub PAT** scoped only to that vault repo (`Contents: Read and write`; on V2 in `CredentialPort`, on legacy in DO `sec:obsidianToken` — not mixing with the workbench GitHub App installation scope). Before writing, verifies `private === true`, non-archived, exact `full_name` and numeric `repoId`. Pushing writes clean YAML frontmatter + body + `[[问题标题]]` wikilinks via **non-force CAS commits** (V2 GraphQL `createCommitOnBranch` with `expectedHeadOid`), only ever overwriting files that contain the matching `yanjian_id` (colliding user notes get a separate filename), and provides `obsidian://open?...` deep links.
  - Non-secret settings and push mappings are stored in Git-versioned `data/integrations.json` (automatically included in `backup.mjs` backups). External push failures never roll back a saved record in Yanjian.
- **Lightweight built-in library & versioned API**: four record types (`paper`, `question`, `note`, `idea`), stars, topics, question links & backlinks, cross-category search, 20/50/100 pagination. Star and edit actions use `PUT /api/v1/records` (single-record payload, not whole-library upload) and decisions use `/api/v1/inbox/decisions`, with automatic one-time `409` refresh-and-retry preserving drafts. Full endpoint details: [`docs/api-v1.md`](docs/api-v1.md).
- **Scale & storage foundation**: non-recursive directory Git tree reads (`lib/domain/git-trees.ts`, never full-repo `recursive=1`), shared candidate projection (`lib/domain/candidates.ts` + `lib/domain/dedup.ts`), one non-force commit pipeline in `lib/sync/engine.ts` + legacy `legacy/src/storage.mjs` with commit-SHA optimistic locking, owner-only GitHub OAuth (PKCE) + private GitHub App setup, AES-GCM encrypted `DeskVault` DO store (`SESSION_KEY` protected, no DO migration needed since `0.1.0`), offline maintenance (`scripts/library.mjs`) and checksummed backup (`scripts/backup.mjs`).

## Roadmap (remaining after `v0.4.0`)

- **Native mobile App (mobile-only packaging)**: wrap the V2 web core (local-first store + browser-direct GitHub OAuth/PAT CAS sync). Legacy `/api/v1` + `api:` human Bearer Token remains an option only when paired with a legacy Worker deployment. Planned App-specific value is push notifications and OS share-sheet link capture (plus installable home-screen polish on mobile web first). Native iOS/Android build and signing pipelines are not part of `0.4.0`.
- **Desktop power-user polish**: side-by-side comparison of multiple agents' rationales on the same topic/candidate and batch organize actions (multi-record merges such as question split/merge would be dedicated, explicitly controlled server actions rather than bypassing the single-record rule).
- **Open product question**: whether and how to generalize recommendation beyond the current interest profile + explicit/implicit feedback (for example cross-source discovery channels). Tracked as an open design question, not committed behavior.

## Non-goals

- **No multi-tenant SaaS or public research network.** Each deployment serves one owner (`OWNER_ID`) backed by one private repository. Public data repositories are rejected on purpose.
- **No built-in LLM, paid model APIs, or retrieval/crawling.** Finding papers, reading pages, and writing summaries is the job of your external agents.
- **No PDF reader, PDF storage, or LaTeX writing environment.** Yanjian stores links, structured notes, and your judgments; deep reading and writing belong in Zotero, Obsidian, or your reader of choice.
- **No built-in scheduler engine.** Schedules run on an external platform; task cards in the UI are display snapshots configured in `config/tasks.json`.

## Architecture

Yanjian runs as a **local-first web app on GitHub Pages + slim compatibility gateway** (live in production since 2026-12-25; architecture and rollback runbook in [`docs/architecture-v2.md`](docs/architecture-v2.md)):

```text
 External agents (CLI/MCP or HTTP)                You (phone or desktop browser)
             |                                                 |
      agents/ (CLI/MCP)                                  web/ React 19 app
   gateway/worker.ts (slim CF Worker:                       |  (static on GitHub Pages)
    OAuth + /api/agent/v1 + token admin)                    v
             |                                      lib/ (domain, app facade,
             v                                       sync engine, IndexedDB store)
   Private GitHub data repo  <--- non-force Git commits ---+  (browser-direct GitHub CAS
   (your separate repository)    with expectedHeadOid CAS   |   sync, Zotero/Obsidian push)
     inbox/*.json   (immutable candidate reports)
     records/*.md   (accepted Markdown records, 8 keys)
     data/decisions/, data/tombstones.json, data/feedback.json
     data/integrations.json, interests.md, data/state.json
```

- **`lib/`**: single-source domain rules (`domain/`), pure headless application facade (`app/`), platform ports & adapters (`platform/`), sync/merge/transport (`sync/`), human actions (`usecases.ts`) and external pushes (`external-push.ts`).
- **`web/`, `components/`, `hooks/`**: mobile-first React 19 + Vite static app (hash routing, strict CSP meta, offline shell Service Worker in `web/public/sw.js`). `web/main.tsx` is the composition root.
- **`gateway/`**: slim Cloudflare Worker compatibility layer (`worker.ts` router, `routes/`, KV-hashed Agent Tokens, OAuth exchange, repo reads via `lib/domain`).
- **`obsidian-plugin/`**: Obsidian plugin sharing `lib/` sync/domain code (built into `dist-obsidian/`).
- **`agents/` and `scripts/`**: agent CLI / MCP stdio adapters importing `lib/domain` directly; maintenance (`scripts/library.mjs`), backup (`scripts/backup.mjs`) and verification scripts in `scripts/`.
- **`legacy/` (frozen, rollback reference only)**: `legacy/src/` legacy Cloudflare Worker (entry `legacy/src/entry.mjs`, OAuth, human `/api/v1`, `/api/agent/v1`, DO `DeskVault`) and `legacy/public/` legacy static client. Committed `wrangler.jsonc` intentionally still targets `legacy/src/entry.mjs` + `./legacy/public` (name `yanjian`) for dry-run safety; live `research-desk` cutover deploys use `gateway/cutover-entry.ts` via gitignored local config.

<details>
<summary>Legacy Worker topology (historical reference — superseded on production by Pages + slim gateway)</summary>

```text
 External agents & scheduled tasks                    You (phone or desktop browser)
             |                                                   |
   GitHub Contents / Git API                           HTTPS + GitHub OAuth (owner only)
   or local CLI / MCP stdio                                        |
             |                                                   v
             v                                    Cloudflare Worker (legacy/src/entry.mjs)
   Private GitHub data repo  <--- non-force Git commits ---  |-- Static assets (legacy/public/)
   (your separate repository)                              |-- /api/desk, /api/records/:id,
     inbox/*.json, records/*.md, data/*.json, interests.md   |   /api/v1/*, /api/agent/v1/*
                                                           \-- Durable Object DeskVault
```

</details>

Detailed test architecture, coverage semantics and known untested boundaries: [`docs/testing.md`](docs/testing.md).

## Three-minute offline trial

Requires Node.js `^22.22.2` or `^24.15.0` (Node 24 recommended). Runs offline with **no dependencies to install, no account, and no deployment**. Run in this repository root with a fresh data directory path:

```sh
node scripts/library.mjs init ../demo-desk
export YANJIAN_DIR="$PWD/../demo-desk"
node agents/cli.mjs validate < agents/example.json
YANJIAN_ALLOW_SUBMIT=1 node agents/cli.mjs submit < agents/example.json
node scripts/library.mjs verify "$YANJIAN_DIR"
```

Open `../demo-desk/inbox/` to see the candidate report file. Re-running `submit` with identical content returns `unchanged` (idempotent retry). To connect an MCP client, point it at `node agents/mcp.mjs` with `YANJIAN_DIR` set (see [agents/README.md](agents/README.md)). Writes are only enabled inside trusted processes.

## Deploy your own instance

The recommended topology is **V2: GitHub Pages static web app + slim Cloudflare gateway** (the same topology running in production here). Full runbook, GitHub App Manifest setup and rollback steps are in [`docs/architecture-v2.md`](docs/architecture-v2.md) (§6).

### V2 self-host (GitHub Pages + slim gateway)

1. **Create and push a private data repository** (`scripts/library.mjs init` below, or follow step 1 in the legacy steps to push it). Keep it **private** on your personal GitHub account; record your numeric user ID, canonical `owner/repo` name and numeric repo ID.
2. **Create a Workers KV namespace** for Agent Token hashes and bind it as `AGT_KV` in a **gitignored** local config copied from `wrangler.gateway.jsonc`:
   ```sh
   npx wrangler kv namespace create AGT_KV
   cp wrangler.gateway.jsonc wrangler.gateway.local.jsonc
   ```
   Edit `wrangler.gateway.local.jsonc`: fill `kv_namespaces[0].id`, and in `vars` set `OWNER_ID`, `DATA_REPO` (`owner/private-data`), `DATA_BRANCH` (`main`), `ALLOWED_ORIGINS` (`https://<your-login>.github.io`), and `GITHUB_CLIENT_ID`. Leave `ALLOW_LOCAL_HTTP` unset. For a **brand-new** Worker name that never hosted Durable Objects, `main: "gateway/worker.ts"` works as-is (omit `durable_objects` and `migrations`). If deploying onto a slot that **already hosts legacy `DeskVault` DOs**, set `main: "gateway/cutover-entry.ts"`, keep the existing `VAULT` DO binding and omit `assets`/`migrations` (never use `deleted_classes`) — see §6 Step D of `docs/architecture-v2.md`.
3. **Create a private GitHub App** (Manifest flow; permissions: `Contents: Read and write`, webhooks disabled) with callback URL `https://<your-login>.github.io/<your-yanjian-fork>/auth/callback` (include trailing-slash variant too if you like; gateway allowlists exact callback URLs) and `homepage_url` pointing to your Pages URL. **Install** it on *Only select repositories* → only your private data repo. Pipe the generated `client_secret` and a fine-grained PAT (`Contents: Read and write` on only that data repo) straight into Worker secrets without saving them to disk:
   ```sh
   npx wrangler secret put GITHUB_CLIENT_SECRET --config wrangler.gateway.local.jsonc --name <your-worker-name>
   npx wrangler secret put GITHUB_VAULT_TOKEN --config wrangler.gateway.local.jsonc --name <your-worker-name>
   ```
4. **Deploy the gateway and Pages**:
   - Deploy gateway: `npx wrangler deploy --config wrangler.gateway.local.jsonc` (first test with the default `yanjian-gateway-preview` name before pointing your Pages build at it).
   - In your fork on GitHub: **Settings → Pages → Build and deployment → Source: GitHub Actions**. Update `VITE_GATEWAY_URL` in `.github/workflows/pages.yml` to your gateway origin (e.g. `https://<your-worker>.<subdomain>.workers.dev`) and optionally `VITE_DEFAULT_REPO` to `owner/private-data` (or leave blank so users enter it in Settings). Run **Actions → "Deploy static web app to GitHub Pages"**.
   - Open your Pages URL → Settings → enter gateway URL → **使用 GitHub 一键登录** (or paste a fine-grained PAT). Landing after login goes straight to **收件箱** (`#inbox`).

### Legacy self-host topology (frozen `legacy/` Worker — historical reference)

<details>
<summary>Expand legacy self-host steps (only if you intentionally want the frozen v0.4.0 Worker topology)</summary>

1. **Create your private data repository.** Pick a fresh directory, initialize and push it to a new **private** GitHub repository on your own user account:

   ```sh
   node scripts/library.mjs init ../my-research-data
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

</details>

## Data layout and format notes

| Path in data repo | Purpose |
| --- | --- |
| `records/<kind>/<id>.md` | Full record body plus metadata header. `id` and `kind` never change after creation; `links` only point to `question` IDs (max 32). |
| `data/desk.json` | v1 index used by web and agents. Bodies longer than 512 UTF-16 units are previewed and listed in `partial`. |
| `data/state.json`, `data/aliases.json`, `data/feedback.json`, `data/integrations.json` | Order / dismissed ID state and legacy candidate ID mapping. Keep both backed up. |
| `interests.md` | Reading interests exposed to agents (`interests.md` content is read as untrusted Markdown). |
| `config/tasks.json` | Display snapshot for `daily` / `weekly` task cards. |
| `inbox/YYYY-MM-DD-<task>.json` | Immutable candidate reports. `<task>` is `daily`, `weekly`, `start` (historical import), or `agent-<slug>` (1–24 lowercase alphanumerics/hyphens). |

Format specifics:

- **Metadata header in `records/*.md`**: between `---` lines, one fixed key per line as `key: <JSON value>` (fields `id`, `kind`, `title`, `topic`, `url`, `starred`, `updatedAt`, `links`), followed by the body (max 30,000 UTF-16 units). This strict JSON-per-line header is intentional for deterministic round-trips; standard YAML-frontmatter interoperability for Obsidian is tracked on the roadmap.
- **Limits**: index file up to 4 MiB and 30,000 entries; candidate file up to 24 KiB UTF-8 and at most 8 items. Stored scheduled reports may contain `0` items (e.g. a quiet day with nothing worth recommending), whereas the agent `submit` API requires **1–8** items. Items must be one of categories `论文`, `开源`, `研究`, `新闻`, `兴趣`, `博客`, with non-empty `title` (≤240), `topic` (≤80), `body` (≤12,000), and `https://` (or empty) `url` (≤2048).
- **Concurrency**: browser edits base on the commit SHA they loaded. If an external task advances the branch meanwhile, saves fail safely with `409` and never force-push. Copy your draft from the editor before refreshing and retrying.

If you edit Markdown files by hand, run `node scripts/library.mjs rebuild <data-dir>` and `node scripts/library.mjs verify <data-dir>`, review the diff, and commit both Markdown and regenerated index files together. For migration and rollback procedures, see `docs/` and [backup guide](docs/backup.md).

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
