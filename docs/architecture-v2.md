# Yanjian V2 Architecture: Local-first Web on GitHub Pages + Slim Compatibility Gateway

Status: **production cutover completed on 2026-12-25 under explicit owner authorization.**
- Live web app: **GitHub Pages** at `https://king-ty.github.io/Yanjian/` (built and deployed by `.github/workflows/pages.yml` with `VITE_GATEWAY_URL=https://research-desk.yanjian-lab.workers.dev`).
- Live `research-desk` Worker at `https://research-desk.yanjian-lab.workers.dev`: runs the **slim gateway** (`gateway/worker.ts` router wrapped by `gateway/cutover-entry.ts`) on the existing slot, keeping the `VAULT` Durable Object binding and DO data intact (never deleted).
- **Default `wrangler.jsonc`**: committed `wrangler.jsonc` is the slim gateway itself (`main: "gateway/worker.ts"`) with **preview Worker name `yanjian-gateway-preview`** and placeholder KV ID `0000...`. Running `npm run check:worker` (`wrangler deploy --dry-run --config wrangler.jsonc`) therefore dry-runs the **same gateway router as production**, and a bare `wrangler deploy` targets only the preview name `yanjian-gateway-preview`, never `research-desk`. **Production `research-desk` deploys must always pass the gitignored local cutover config** (`--config wrangler.cutover-prod.local.jsonc`, mirrored to gitignored `wrangler.local.jsonc`) because that slot still carries Durable Object bindings and needs `gateway/cutover-entry.ts`.

License remains **MITNC-1.1** (`LICENSE`).

## 1. Layers and directory layout

```
lib/
  domain/            Pure TypeScript domain logic (erasable TS only, runs in browser / Node / Workers)
    records.ts       8-key Markdown frontmatter + body format (same 8-key format as legacy records)
    reports.ts       Immutable inbox report schema, reportPath/marker, SHA-256 candidateId (unchanged tuples)
    dedup.ts         URL / DOI / arXiv canonicalization and strong-source dedup
    feedback.ts      data/feedback.json schema and helpers
    integrations.ts  Non-secret settings validation + Obsidian Markdown / path ownership helpers
    submissions.ts   Agent submission validation and buildSubmission (shared by gateway and tools)
    candidates.ts    Shared status projection, cursor pagination, blob decoding
    workspace.ts     Local WorkspaceState, parse/serialize canonical managed files, file diff helpers
    projection.ts    Local candidate feed projection from cached reports + decisions + records
    stats.ts         Pure local review statistics (funnel, per-source rates, reason tags, ignore latency)
  platform/
    types.ts         LocalStore / WorkspaceTx / SyncMeta / Platform port types (DOM-free)
    workspace-tx.ts  Shared table-driven draft session engine for LocalStore adapters
    web-store.ts     IndexedDB multi-store atomic transactions (writes only dirty keys), rolling backups
    memory-store.ts  In-memory LocalStore adapter (tests / Node)
    credentials.ts   Pure CredentialPort store logic (StorageLike-injected, generation guard)
    browser-credentials.ts Browser localStorage/sessionStorage CredentialPort adapter
    events.ts        BroadcastChannel cross-tab change notifications (no large payloads on channel)
    locks.ts         navigator.locks exclusive sync lock (LockBusyError if another tab is syncing)
    unsynced-journal.ts localStorage mirror journal for unsynced changes (Safari IndexedDB wipe recovery)
    index.ts         createWebPlatform() composition + Platform re-export
  sync/
    http-client.ts     AsyncLimiter, timeout, rate-limit/5xx error mapping, safe path helpers
    github-transport.ts  GitHubTransport interface + REST non-recursive reads + GraphQL small commits
    atomic-tree.ts       Git object staging for larger commits, one non-forced reference update
                         (expectedHeadOid CAS, Op-ID in commit body, create-only inbox writes)
    remote-state.ts      Incremental remote state assembly by git blob SHA + minimal outgoing change computation
    merge.ts             Three-way merge (base/local/remote), tombstones, pinConflictsForPush masking
    engine.ts            SyncEngine: pull-before-push, pre-merge local backup, CAS retry, AmbiguousCommitError verify
    auto-sync.ts         AutoSyncQueue: serial queue, generation guard, debounce, flushNow (manual) vs scheduled (auto)
    git-sha.ts           WebCrypto git blob SHA-1 (matches `git hash-object`)
  app/                 Headless application layer (zero window/document/import.meta/localStorage globals)
    app-facade.ts      createAppFacade(deps) dependency-injected UI facade (actions, state snapshot, start/stop)
    connection-config.ts localStorage-backed non-token connection settings
    oauth-flow.ts      PKCE start / exchange orchestration (all side effects injected)
    gateway-admin-client.ts Typed client for gateway token/config admin routes
    sync-coordinator.ts Sync engine + auto-sync queue lifecycle and manual syncNow (flushNow)
    external-services.ts Zotero / Obsidian / GitHub external actions using injected fetch + credentials
  usecases.ts        Human triage/accept/edit/star/delete (tombstone + link cleanup)/conflict resolution actions
  external-push.ts   Browser-direct Zotero push and Obsidian non-force CAS push (yanjian_id ownership check)
components/          React 19 workspaces (inbox, library, conflicts, settings/*), candidate-card, dialogs, ui/*
hooks/               controller-context.tsx, use-hash-route.ts (only module touching window.location.hash), use-paged-list.ts
web/                 Vite root (main.tsx sole composition root, index.html, auth/callback/, public/{sw.js,.nojekyll})
gateway/             Slim Cloudflare Worker (types.ts, http.ts, guards.ts, repo-io.ts, worker.ts router,
                     routes/{oauth,agent-tokens,agent-read,agent-write,agent-api}.ts)
scripts/
  library.mjs        Offline data repository init/rebuild/verify/migrate CLI
  backup.mjs         Checksummed offline backup / verify / restore CLI
  typecheck.mjs      Parallel 5-target env-isolated tsc --noEmit runner (core/worker/web/obsidian/tools)
  check-architecture.mjs AST gate: layer boundaries, retired-path import ban, recursive=1 ban, <=550 line budget
  build-obsidian-plugin.mjs Bundles plugin once to dist-obsidian/{main.js,manifest.json}
  smoke-web.mjs      Static build verification (subpath, CSP meta, external scripts only, budgets, sw.js, .nojekyll)
  e2e-web.mjs        Playwright runner (12 suites, E2E_ONLY filter) under strict CSP
  e2e-journeys.mjs   Extended E2E: edit+conflict, Zotero/Obsidian push, deep link/320px, offline SW
  e2e-concurrency-scale.mjs Extended E2E: two-tab concurrency, 2,000-record windowed rendering
  e2e-quality.mjs    Extended E2E: WCAG contrast/naming/keyboard audit, visual layout invariants
  benchmark.mjs      Large-scale structural benchmark (npm run bench)
  agt-token.mjs      Mint / revoke / list agt: tokens in Workers KV via Wrangler CLI
  coverage-gate.mjs  Per-record V8 coverage evaluation + cross-record line union + TSX VLQ anchors; >=99.5% line / >=96% func gate
  verify.mjs         Single gate: privacy -> arch:check -> lint -> format:check -> check -> test:coverage -> build -> smoke -> mobile web build/smoke/project check -> plugin -> gateway dry-run
tests/
  helpers/fake-github.mjs  Unified GitHub simulator (blobs/trees/commits/refs, GraphQL CAS + REST writes, fault hooks)
  unit/                    Pure Node unit, contract, concurrency/fuzz, facade, plugin & maintenance-script tests (45 files, 208 tests)
  component/               jsdom + React act component/hook tests via tsx-hooks.mjs loader & mock-controller.mjs (9 files, 38 tests)
```

## 2. Data format compatibility (private data repository)

The data repository **does not need migration or renaming** and remains **Private**.

- Report readers accept both `inbox/YYYY-MM-DD-<task>.json` and `inbox/YYYY/MM/DD/<task>.json`. The complete task includes any batch suffix. A day and task identify one immutable delivery. Matching JSON in both layouts counts once. Conflicting copies stop the operation. A date query lists the original folder and only the requested day’s ancestors. Full sync follows changed tree IDs even for late deliveries. The local tree cache format changes once to discover previously invisible subfolders.
- Human triage and sync never overwrite or rewrite `inbox/` files. Readers preserve candidate IDs, date/task validation, source, cursor offsets and aliases across moves. New submissions use the dated path and compare both paths on every pinned retry. A matching legacy report returns its original location. Historical data moves only through the optional migration tool.
- On a complete, pinned pull, a removed or moved path is retired locally only if the stored previous repository and branch snapshot was verified and its content still matches the local copy. A replacement must validate before it can replace a cached copy. A protection snapshot is taken in the same transaction. Imports, divergent local reports and offline restores are preserved. A conflicting replacement stops sync. This refresh never emits remote edits to the inbox.
- `records/<kind>/<id>.md` — exact 8 frontmatter keys (`id, kind, title, topic, url, starred, updatedAt, links`) + body; `formatRecord`/`parseRecord` round-trip and golden fixtures are pinned in `tests/unit/domain-golden.test.mjs` and `tests/unit/library-script.test.mjs`. `candidateId` tuples without `about` remain byte-identical.
- `data/aliases.json`, `data/integrations.json`, `interests.md` — same paths and schemas. `integrations.json` stores non-secret settings and external links only.

New canonical managed files written by V2 sync (small files only):
- `data/decisions/YYYY-MM.json` — `{ "version": 1, "items": { "<candidateId>": { "status": "dismissed", "reason": "...", "at": "...", "deviceId": "..." } } }`, sharded by candidate month.
- `data/tombstones.json` — `{ "version": 1, "items": [{ id, kind, deletedAt, deviceId }] }` for deleted formal records (prevents resurrection from stale device caches).

Compatibility bridges:
- Review queries use the same revision for aliases, library metadata, feedback and each report's month. The in-memory decision map remains available offline. Restoring the last dismissal in a shard writes an empty `items` object alongside feedback. A missing tracked metadata file or invalid review payload aborts the sync before merge. Keep the local edits and repair the bad file before retrying.
- Legacy `data/state.json.dismissed`, `data/desk.json.dismissed`, and `data/feedback.json` entries are imported into `decisions` when read, so dismissals performed by the old v0.4.0 Worker during parallel run appear in V2 automatically.
- Sync derives `data/feedback.json` from `decisions`. It saves order in `data/state.json` and a matching view in `data/desk.json`, using [v1 or v2](library-index.md) by encoded byte size. Monthly decisions replace legacy embedded dismissals only after a successful import.
- For a healthy oversized v1 view with an older record order or an empty dismissal list, sync retains both files on metadata-only edits. It checks the existing order and the Git blob SHA against the exact derived bytes. Changed records, missing views, or actual embedded decisions still require publication.
- Pull tracks the SHA of `desk.json` and the `data/index` subtree without reading previews. Ordinary dismissals change monthly decisions and feedback only. A record update that changes the index stages missing or changed parts by blob ID. The old manifest can be read during publication to retire superseded parts, never during a routine review. Old commits remain readable.

## 3. Sync, conflict and token safety invariants

- Local click writes to IndexedDB in a single `readwrite` transaction updating only dirty keys + `meta` + revision. UI updates immediately with **zero network calls**.
- Transactions copy a touched entity map on its first write and reuse that private map. Each changed key produces one final value or deletion in storage and the recovery journal. Web startup reads only a key and a head hint for the sync base. A deferred base has `loaded === false`, even for a legacy row with no hint. Call `store.ensureBase?.()` before reading its content. The store checks the local revision in the same read transaction and reloads the pair if another tab has advanced it.
- `AutoSyncQueue` is only `request()`ed by explicit user edits or foreground/online events — never by sync's own store writes.
- A complete, verified base in the same repository and branch with no local edits, conflicts, or pending receipts uses one branch-ref GET on an unchanged HEAD. This path downloads no content and performs no workspace write. It cannot authorize pulls of changed content or pushes. Both require a current repository check. The base includes a versioned digest over scope, tree IDs, file SHAs, cached metadata and parsed entities. An old, incomplete or inconsistent cache falls back to a full tracked-path check.
- For a changed HEAD, list immediate children with `listTreeDir`. Reuse only subtrees whose SHA still matches the new parent and download changed bodies at the pinned commit. Missing paths are absent from the resulting manifest. A push invalidates just the ancestor tree IDs of written paths. Existing tombstone and immutable inbox rules continue to control deletion.
- On first sync, the web store saves verified text and blob IDs in a separate local key range. These rows stay out of the visible workspace, backups, revisions and recovery journal. A restart obtains a fresh pinned manifest, verifies scope, path, SHA and stored bytes, then requests only missing or changed files. The store clears checkpoints after committing the new baseline. A failed download leaves the previous workspace intact.
- Push computes minimal semantic diff (JSON compared with sorted-key canonical equality, arrays deterministically ordered). Only `records/<kind>/<id>.md` files with an explicit tombstone are ever deleted, and only if present on remote (satisfying GraphQL `FileChanges.deletions` rule).
- Small commits use GraphQL `createCommitOnBranch` with `expectedHeadOid`. Larger changes (over 50 paths or a 2 MiB content and path budget) stage [Git trees](https://docs.github.com/en/rest/git/trees) in batches of at most 50 entries and 3 MiB against the previous tree, write [one commit](https://docs.github.com/en/rest/git/commits) with the original head as sole parent, recheck the head and request one [non-forced reference update](https://docs.github.com/en/rest/git/refs). Unpublished objects are not read through the branch. Interrupted staging leaves the prior branch intact. Branch protections still apply, including any signature requirements. The client never bypasses them.
- On a concurrent head advance the engine rereads and merges, up to four attempts. If the final response is lost, the next sync checks the operation ID and the committed files. A denied update with the original head unchanged remains a visible error.
- On network timeout / 5xx during write (`AmbiguousCommitError`), Op-ID is recorded in `meta.unverifiedOps`; next sync verifies via commit history and content diff so **re-applied changes produce an empty diff (no duplicate commit)**.
- Unresolved conflicts are sticky in IndexedDB and masked from push (`pinConflictsForPush`): non-conflicted edits sync normally; conflicted fields stay at remote values on GitHub until the user explicitly resolves them in「冲突」. Merges or large pulls create local rolling backups (`backups` store, capped at 30) and users can export a token-free JSON backup from Settings.
- Data repo writes verify `meta.private === true` (refuse public repos), expected `full_name` and `expectedRepoId` (saved from verified repo metadata at PAT connect time).

## 4. Login & credential storage

Web Settings offers **both options side by side** (user's choice):
The default path connects directly with a fine-grained PAT. Only Settings → Advanced can write the confirmed gateway URL. A legacy v1 URL is an unconfirmed suggestion. A build-time URL only affects CSP. Changing the PAT or disconnecting clears the grant. An open tab checks current storage before every management request.

1. GitHub one-click OAuth via slim gateway (`startGitHubOAuthLogin`):
   - Frontend fetches `${gatewayUrl}/auth/config` → `clientId`; generates PKCE `code_verifier` (stored in `sessionStorage`), `code_challenge`, and random `state`.
   - Redirects to `https://github.com/login/oauth/authorize` with `redirect_uri = <Pages origin>/<repo>/auth/callback`.
   - GitHub redirects to the real static file `dist-web/auth/callback/index.html` (no hash needed, no Pages 404).
   - `callback.ts` validates `state` against `sessionStorage`, POSTs `{code, code_verifier, redirect_uri}` to `${gatewayUrl}/auth/oauth/exchange`.
   - Gateway enforces `Origin` allowlist, strict `redirect_uri` allowlist, PKCE verifier length (43–128 chars), exchanges with `GITHUB_CLIENT_SECRET`, verifies `GET /user` id equals `OWNER_ID`, and returns `{access_token, token_type, expires_in}` — **never forwards `refresh_token`** and never stores tokens on the server.
   - Callback saves token into `CredentialPort` and redirects back to the app.
   - Note: GitHub App user access tokens expire (`expires_in`, typically 8 hours). When expired, user can click OAuth login again (one tap) or use a Fine-grained PAT. Expiry timestamp is stored on `Credential` (`expiresAt`).
2. Fine-grained PAT paste (with built-in tutorial):
   - `remembered: true` → `localStorage`; `remembered: false` → `sessionStorage` + memory (token never written to `localStorage`).
   - Every save/clear rotates a `generation` revision so in-flight syncs abort safely when credentials change (`CredentialPort.isCurrent`).

Security:
- Zero cookie-based auth on GitHub/Zotero (explicit Bearer / `Zotero-API-Key` headers) → no CSRF surface.
- Production HTML gets a strict `<meta http-equiv="Content-Security-Policy">` injected by Vite build: `script-src 'self'` (no inline/eval), `connect-src` limited to `'self'`, `https://api.github.com`, `https://api.zotero.org`, and the configured gateway origin(s).
- All external text rendered via React escaping; callback DOM updates use `textContent` only.

## 5. Slim compatibility gateway (`gateway/worker.ts`)

Routes:
- `GET /auth/config` → `{ clientId }` (public).
- `POST /auth/oauth/exchange` → OAuth token exchange (CORS allowlist + redirect_uri allowlist + PKCE + owner ID check).
- `GET /api/agent/v1/inbox` returns each recommendation with its own attribution and review status. Human triage in the web, mobile and plugin clients groups all ordinary recommendations with the same normalized DOI or URL. `foldRecommendations` retains each source. Group membership comes from the active workspace and alias map. A single edit writes or clears all affected monthly decisions. Only the user creates a formal record. The reports remain immutable.
- `POST /api/agent/v1/submissions` (`buildSubmission` with `forcedSource` = token's `agent`; writes ONLY `inbox/YYYY/MM/DD/agent-<slug>[-<batch>].json` via `createImmutableInboxFile` with CAS retry and content-level idempotency; returns 201 `created` / 200 `unchanged` / 409 on content conflict — legacy-compatible response contract).
- `POST /api/agent/v1/check` scans formal records, negative feedback, and the latest `CHECK_INBOX_REPORT_LIMIT` (12) inbox report files across days (~23 GitHub subrequests, safely below Workers' 50 cap), independent of server UTC date.
- `GET /api/agent/v1/interests`, `GET /api/agent/v1/feedback`, `GET /api/agent/v1/records`, `GET /api/agent/v1/records/:id` — compatible routes, bounded reads.
- Everything else (`/api/v1/*`, token minting routes, arbitrary paths) returns 404 for agent tokens.

KV schema (no Durable Object, no SQLite):
- Key: `agt:<base64url(SHA-256(token))>` (same 43-char token and hash scheme as legacy).
- Value JSON: `{ "agent": "<slug>", "createdAt": <ms>, "expiresAt": <ms> }` — **never contains `githubToken`**.
- GitHub access uses Worker Secret `GITHUB_VAULT_TOKEN` (dedicated fine-grained PAT scoped only to the private data repo, `Contents: Read and write`). Rotating GitHub credentials is a single secret update.

Secrets (via `wrangler secret put`, never in Git or `vars`):
- `GITHUB_CLIENT_SECRET` — existing private GitHub App's client secret (used only for `/auth/oauth/exchange`).
- `GITHUB_VAULT_TOKEN` — fine-grained PAT scoped only to data repo (`Contents: Read and write`).
`GITHUB_CLIENT_ID` and `OWNER_ID` may be `vars` (non-secret identifiers).

`scripts/agt-token.mjs` uses your existing `wrangler` OAuth login to write/delete KV keys:
```bash
node scripts/agt-token.mjs mint --agent radar --days 90 --dry-run   # inspect command without executing
node scripts/agt-token.mjs mint --agent radar --days 90 --remote   # prints token ONCE; stores hash in KV
node scripts/agt-token.mjs revoke --token <43-char-token> --remote
node scripts/agt-token.mjs list --remote
```
Migration note for existing DO `agt:` tokens: hashes are identical (`SHA-256(token)` base64url) but KV values do not carry `githubToken` and legacy DO rows store `{agent, githubToken, ...}`; mint fresh KV tokens with `scripts/agt-token.mjs mint` and update each agent's environment variable during cutover (recommended and cleanest).

---

## 6. Owner-authorized cutover runbook (executed on production 2026-12-25 — kept as reference and rollback guide)

All commands below require **owner approval**. Rehearse on a temporary test data repo first; never rotate secrets during routine updates.

> **Deploy `research-desk` only with the cutover config**: committed default `wrangler.jsonc` points `main: "gateway/worker.ts"` at preview name `yanjian-gateway-preview` (placeholder KV ID). Never point default `wrangler.jsonc` at `--name research-desk` (that slot carries DO bindings and must use `gateway/cutover-entry.ts`); always pass `--config wrangler.cutover-prod.local.jsonc` (or the synced gitignored `wrangler.local.jsonc`) for live slot deploys.

### Step A. Pre-checks (local, safe)
```bash
npm ci
npm run verify          # privacy, arch:check, lint, format, 5-target tsc, coverage-gated tests, build, smoke, plugin, gateway dry-run
npm test                # 246 unit + jsdom component tests (node:test, no Vitest)
npm run test:coverage    # V8 coverage gate: >=99.5% lines, >=96% functions (scripts/coverage-gate.mjs)
npm run test:e2e        # 12 Playwright suites incl offline SW, concurrency, scale, a11y & layout (E2E_ONLY filter supported)
```

### Step B. Create KV namespace and configure slim gateway local deploy file
1. Create KV namespace with an **account-unique title** (binding name inside config is `AGT_KV`; title `AGT_KV` is already used by production):
   ```bash
   npx wrangler kv namespace create MY_AGT_KV
   # copy printed namespace id
   ```
2. Create a **gitignored** local deploy override file from `wrangler.jsonc`:
   ```bash
   cp wrangler.jsonc wrangler.gateway.local.jsonc
   ```
   Edit `wrangler.gateway.local.jsonc`: fill `kv_namespaces[0].id` with the real KV ID, and in `vars` set `OWNER_ID`, `DATA_REPO`, `DATA_BRANCH`, and `ALLOWED_ORIGINS: "https://king-ty.github.io"`.
   - **Brand-new Worker slot (never hosted `DeskVault`)**: keep `main: "gateway/worker.ts"` from `wrangler.jsonc` and omit `durable_objects`, `assets` and `migrations` — a clean slot with no prior DO classes accepts the pure slim Worker directly.
   - **Existing slot that already hosts `DeskVault` DOs (like `research-desk`)**: you must set `main: "gateway/cutover-entry.ts"`, keep the existing `durable_objects` `VAULT` binding, and omit `assets` and `migrations` (see Step D below).
3. Put secrets via stdin:
   ```bash
   npx wrangler secret put GITHUB_CLIENT_SECRET --config wrangler.gateway.local.jsonc
   # Dedicated fine-grained PAT scoped ONLY to the private data repo (Contents: Read and write):
   npx wrangler secret put GITHUB_VAULT_TOKEN --config wrangler.gateway.local.jsonc
   ```
   Also ensure `GITHUB_CLIENT_ID` is set in `vars` (or via secret).
4. Deploy to a **preview worker name first** (committed `wrangler.jsonc` already uses `yanjian-gateway-preview` — do NOT use `research-desk` yet):
   ```bash
   npx wrangler deploy --config wrangler.gateway.local.jsonc
   ```
5. Mint 1–2 `agt:` KV tokens bound to the preview KV namespace and test `/api/agent/v1/inbox` and `/api/agent/v1/submissions` against a test repo. Verify preview CPU time and subrequests in Cloudflare dashboard.

#### Local loopback OAuth rehearsal (optional, before Pages setup)
You can rehearse the real GitHub OAuth round-trip on `http://127.0.0.1:<port>` without deploying Pages first:
- Set preview gateway `vars.ALLOW_LOCAL_HTTP` to `'1'` and add `http://127.0.0.1:<port>` to `ALLOWED_ORIGINS` (the gateway's `oauth.ts` accepts `<origin>/auth/callback` for loopback HTTP only when `ALLOW_LOCAL_HTTP === '1'`). Never set `ALLOW_LOCAL_HTTP` on production.
- Build the web bundle with `YANJIAN_WEB_BASE=/` and `VITE_GATEWAY_URL=https://<preview-worker>.<subdomain>.workers.dev` so Vite injects that gateway origin into the strict CSP `connect-src`, and serve `dist-web` locally mapping both `/auth/callback` and `/auth/callback/` to `auth/callback/index.html`. Keep these test builds in a separate directory from `dist-web` so E2E builds do not overwrite them.
- Point `DATA_REPO` at a **throwaway private test repository** (seed with `scripts/library.mjs init` into a new path + `verify` + push), and set `OWNER_ID` to the owner's numeric GitHub user ID. OAuth exchange returns `ownerRepo` from the gateway so the browser syncs only the test repo. Use a dedicated test GitHub App (or GitHub App Manifest flow; pipe `client_secret` straight to `wrangler secret put` stdin without writing it to disk) with `callback_urls` containing `http://127.0.0.1:<port>/auth/callback` and install it only on the test repo.

### Step C. Configure GitHub App callback URLs and GitHub Pages
1. Open the existing private GitHub App settings page (`https://github.com/settings/apps/<slug>`) → add Callback URL:
   `https://king-ty.github.io/Yanjian/auth/callback` (GitHub Apps allow multiple `callback_urls`; keep a Worker callback URL only if you intentionally run a legacy Worker in parallel — note the production cutover used a separate dedicated Pages OAuth App so the legacy App was not modified).
2. In GitHub repo `King-ty/Yanjian`: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. Optionally add repository **variable** `VITE_GATEWAY_URL` (or rely on `pages.yml` env) and `VITE_DEFAULT_REPO` (`owner/your-data-repo` or leave blank so users enter their own repo) for Pages build.
4. Trigger **Actions → "Deploy static web app to GitHub Pages" → Run workflow** (manual dispatch only). Verify `https://king-ty.github.io/Yanjian/` loads, and `https://king-ty.github.io/Yanjian/auth/callback` returns the static callback page (not 404).
5. In Pages Settings, configure gateway URL + repo and test with a fine-grained PAT first (read-only / test repo first, then real private data repo once confident). Old Worker remains untouched and usable as fallback.

### Step D. Verify OAuth one-click login on preview gateway, then cut over `research-desk` slot
1. Test one-click OAuth against the preview gateway URL from Settings on `https://king-ty.github.io/Yanjian/` (or deploy Pages once final `VITE_GATEWAY_URL` is known so CSP `connect-src` already contains the final gateway origin). Confirm `https://king-ty.github.io/Yanjian/auth/callback` exchange succeeds and token works on `research-desk`.
2. **Final cutover of the `research-desk` Worker slot** (owner-approved):
   - Backup current deployment info: `npx wrangler deployments list --name research-desk` (record the current 100% Version ID for `wrangler rollback`).
   - Do **not** delete `DeskVault` via `deleted_classes` migrations (that deletes stored DO data). Use `gateway/cutover-entry.ts` on existing DO slots as verified below.
   - Set `name: "research-desk"`, `main: "gateway/cutover-entry.ts"`, `AGT_KV` namespace ID and `vars` in your gitignored `wrangler.cutover-prod.local.jsonc` (and sync `wrangler.local.jsonc` to the same content so a later local deploy using `wrangler.local.jsonc` does not silently revert to legacy). Verify with `wrangler deploy --dry-run` then deploy with `npx wrangler deploy --config wrangler.cutover-prod.local.jsonc --message "<label>"` (note: `wrangler deploy` supports `--message`, **not** `-m`).
   - Rollback if anything fails: `npx wrangler rollback <previous-version-id> --name research-desk -y` (restores legacy Worker immediately; Pages V2 pages with local data remain usable during rollback).
3. Post-cutover cleanup status: legacy monolithic Worker code and its dedicated tests have been retired from the repository working tree (retrievable in git history and owner backups outside the repo). Cloudflare-side old DO data and bindings were intentionally left intact (no `deleted_classes`) so they are never destroyed. The private data repository and external scheduled cron tasks require **zero changes** throughout.

#### Verified staging rehearsal and production cutover facts (2026-12-25)

- **Cloudflare `code: 10064` guard**: deploying a Worker without the `DeskVault` class export over a slot with existing `DeskVault` DOs fails with Cloudflare code `10064` (`does not export class 'DeskVault'`). Therefore cutover configs on existing slots use `main: "gateway/cutover-entry.ts"` (default export = slim router from `gateway/worker.ts` + inert `export class DeskVault extends DurableObject {}` that routes never call), **keep** the legacy `durable_objects` `VAULT` binding, and omit `assets` and `migrations` (never `deleted_classes`). `gateway/worker.ts` itself stays free of `cloudflare:workers` imports so Node unit tests can import it directly.
- **Staging rehearsal result**: on an isolated staging Worker slot, legacy+DO+assets → slim `cutover-entry` (`/auth/config` 200) → `npx wrangler rollback <preCutoverVersionId> --name <slot> -y` restored legacy login/pending page and DO `SESSION_KEY` decryption in **~12 seconds**. Staging Worker and staging KV were deleted after rehearsal.
- **Why rollback keeps pre-cutover GitHub login working**: `wrangler rollback` promotes the previously uploaded **Cloudflare deployment version snapshot** from the cloud (it does not rebuild or depend on source files in the local git checkout). The pre-cutover monolithic Worker's login reads `app.clientId`/`app.clientSecret` from the encrypted DO `app` record rather than Worker `GITHUB_CLIENT_SECRET` env. Production cutover left the old GitHub App, DO `app` record, `SESSION_KEY` and `OWNER_EMAIL` untouched in Cloudflare, so `wrangler rollback c0d1817e-fc21-4d27-b05c-77092d29f49a --name research-desk -y` restores the pre-cutover login cleanly even after legacy source files were removed from the repository working tree.
- **Secrets on production cutover slot** (all 4 verified present via `wrangler secret list`):
  - `GITHUB_CLIENT_SECRET`: client secret of a **dedicated new GitHub App** created via official Manifest flow for Pages OAuth (permissions only `contents: write`, `callback_urls` for `https://king-ty.github.io/Yanjian/auth/callback` and trailing slash). Manifest flow avoids hunting for the Client secrets UI on the old App and avoids touching the old App's credentials; `client_secret` was piped in memory straight to `wrangler secret put` stdin (never written to disk, printed or sent to chat). Its `client_id` is set in `vars.GITHUB_CLIENT_ID` and served by `/auth/config`.
  - `GITHUB_VAULT_TOKEN`: GitHub token with `Contents` read/write on `DATA_REPO` used by the gateway to serve `/api/agent/v1/*` and read repo data. Recommended for self-hosters: a fine-grained PAT scoped to **only** the private data repo (`Contents: Read and write`), set via `wrangler secret put GITHUB_VAULT_TOKEN` stdin. (On this owner's deployment it was set from the locally logged-in `gh` CLI OAuth token with `repo` scope, verified for private-repo read and push permission before piping into `wrangler secret put` stdin without printing or persisting it; can be narrowed anytime by piping a fine-grained PAT into `npx wrangler secret put GITHUB_VAULT_TOKEN --config wrangler.cutover-prod.local.jsonc`.)
  - `SESSION_KEY` and `OWNER_EMAIL` were already on the slot and preserved (both `wrangler secret put` and `wrangler deploy` keep existing secrets).
  - `vars` on production cutover config: `OWNER_ID`, `DATA_REPO`, `DATA_BRANCH`, `ALLOWED_ORIGINS: "https://king-ty.github.io"`, `GITHUB_CLIENT_ID`; `ALLOW_LOCAL_HTTP` left unset on production. `compatibility_date` and `workers_dev` preserved from legacy local config.
- **Agent Token KV and migration**: production `AGT_KV` namespace bound to `AGT_KV`. Legacy DO `agt:<sha256 base64url>` keys and `{agent, createdAt, expiresAt(ms)}` map 1:1 to `AGT_KV` (`0` = non-expiring). Use `node scripts/migrate-agent-tokens.mjs <legacy-tokens.json> --namespace-id <KV_ID>` (dry-run default; `--remote` KV list/get verification, `wrangler kv bulk put` for writes — note plain `wrangler kv key put/get/list` default to `--local` and need `--remote`, whereas `kv bulk put` is remote by default and must never be given `--local`). Conversion whitelists only `agent`, `createdAt`, `expiresAt` (never copies legacy `githubToken`). On the owner's live slot, the exported legacy token JSON contained **0 tokens** (`skippedExpired: 0`), so 0 keys needed migration.
- **Pages OAuth callback**: `https://king-ty.github.io/Yanjian/auth/callback` (no trailing slash) returns HTTP **301** to `/auth/callback/` and preserves `code` and `state` query params; `/auth/callback/` returns the static callback page (200). Pages bundle has strict meta CSP with `connect-src` limited to `'self'`, `https://api.github.com`, `https://api.zotero.org` and `https://research-desk.yanjian-lab.workers.dev`, and `web/main.tsx` `returnHash` is fixed to `'#inbox'` so OAuth login lands in the inbox.

---

## 7. Gap-closing update (2026-12-25, all four owner decisions applied)

Owner decisions:
1. Agent Token management: **Web self-service** (option A).
2. Plugins: **Obsidian lightweight plugin MVP + polished Web Zotero push** (option A).
3. Public web URL: default **https://king-ty.github.io/Yanjian/** (option A).
4. Release cadence: **code close-out -> test-repo & preview-gateway real verification -> Pages gray rollout for 1–2 days -> production slot cutover & public release** (option A). Production slot cutover and Pages deployment were executed on 2026-12-25.

What was completed in this pass:
- OAuth first-sync breakpoint fixed: gateway `/auth/oauth/exchange` returns non-secret `ownerRepo` and `branch`; static `auth/callback/index.html` script stores them into `localStorage['yanjian.connection.v1']` so the app syncs immediately on landing. Verified end-to-end in `scripts/e2e-web.mjs`.
- Owner-only web Agent Token management:
  - New gateway routes `GET/POST/DELETE /auth/agent-tokens`. Caller must send Owner's GitHub Bearer token (Authorization header); gateway verifies `GET /user` id === `OWNER_ID` and repo write/private access on every call. `agt:` tokens cannot pass GitHub `/user` and are always rejected here (401). `POST` returns `token` only once in the 201 response; KV rows store only `{agent, createdAt, expiresAt}`.
  - Web Settings ->「Agent 接入与口令管理」(`components/agent-tokens-panel.tsx`) mints/lists/revokes tokens in browser and offers「复制完整接入说明发给 AI」(`lib/agent-prompt.ts` builds a ready-to-paste workflow prompt: read interests -> read today's multi-agent board -> read negative feedback -> dedup check -> immutable submit, plus prompt-injection and token-hygiene rules).
  - E2E verified in Chromium: browser mint -> token reads board & submits -> browser revoke -> token immediately gets 401.
- Obsidian safety & Zotero parity:
  - Obsidian vault push now verifies `private === true`, non-archived, exact `full_name` and numeric `repoId` before any write.
  - The Zotero mode and delivery jobs live in per-workspace device metadata. A new acceptance can enqueue a job in its local transaction. The default worker checks the acknowledged edit version and the exact base record. Manual mode never enqueues work. No credentials or job IDs are synced.
  - Gateway `/api/agent/v1/inbox` restored strong URL/DOI dedup status via bounded (<= 2 MiB) read of `desk.json` (`recordKeys` populated); historical inbox files are never fetched; total GitHub calls per poll stay < 35.
- Single source of truth: all domain modules live only in `lib/domain/*.ts` and are imported **directly** by the browser app, `gateway/`, CLI/MCP (`agents/`), Obsidian plugin (`obsidian-plugin/`) and offline maintenance scripts (`scripts/library.mjs`). The temporary compatibility re-export shells and monolithic Worker were retired after cutover; golden-value contract tests (`tests/unit/domain-golden.test.mjs`) pin exact domain tuples and formats.
- iOS Local-first durability & offline shell:
  - `lib/platform/unsynced-journal.ts` mirrors unsynced entity deltas into `localStorage` with the revision of the committed IndexedDB transaction. A clean sync or restore clears the mirror. On startup, the app ignores a mirror at or behind the durable revision and rejects a legacy mirror after a restore. Recovery checks the revision again under the transaction lock before applying changes. Unit test simulates wiping IndexedDB entirely and verifies unsynced decisions/records are recovered and marked dirty for upload.
  - Requests `navigator.storage.persist()`; top bar shows「待同步」pill when local edits are unsynced; best-effort sync flush when page goes hidden.
  - Static shell Service Worker (`web/public/sw.js`) caches same-origin HTML shell and `/assets/*` only, never intercepts cross-origin API calls or `/auth/`, and uses explicit user-triggered「更新」with sync-before-reload guard (`lib/platform/web-updates.ts`). Verified offline cold reload in real Chromium (SW allowed). Playwright network-mocked E2E contexts use `serviceWorkers: 'block'` because Playwright WebKit's `page.route` cannot intercept fetches from SW-controlled pages (real lesson verified in testing).
- Obsidian plugin MVP (`obsidian-plugin/`):
  - `manifest.json` with `isDesktopOnly: false` (works on desktop and mobile Obsidian).
  - `obsidian-plugin/src/github-store.ts` is pure TS (no `obsidian` imports) reusing `GitHubTransport`, `assembleRemoteState`, `computeOutgoingChanges`, `serializeWorkspaceFiles`, `projectFeed`, and `buildSubmission`; non-force CAS commits, private-repo check, dedup-safe triage, and bidirectional `agent-obsidian-<batch>` note submission.
  - `obsidian-plugin/src/main.ts` provides sidebar ItemView (filter/search/refresh, optimistic accept/dismiss/restore with rollback on failure, open local note via `yanjian_id` frontmatter or fallback URL) + setting tab +「把当前笔记投递到研笺收件箱」command, using Obsidian's native `requestUrl` (avoids CORS).
  - Built bundle `dist-obsidian/main.js` (~45.8 KB minified CJS) is generated alongside `manifest.json` for direct manual install (see `obsidian-plugin/README.md`). Plugin data layer tests pass and output passes untouched `scripts/library.mjs verify`.

## 8. Remaining functional gap close-out (2026-12-25, second pass)

- **CLI / MCP gateway mode**: `agents/gateway-client.mjs` + `gatewayConfigFromEnv` in `agents/service.mjs` implement `YANJIAN_GATEWAY_URL` + `YANJIAN_AGENT_TOKEN` HTTP mode for all CLI/MCP tools (`interests`, `inbox` defaulting to today, `feedback`, `check`, `list`, `search`, `get`, `validate` offline, `submit` gated by `YANJIAN_ALLOW_SUBMIT=1` with offline pre-validation). Errors never echo tokens. Tested end-to-end against `handleGateway` + fake GitHub in `tests/unit/gateway-cli-mode.test.mjs`.
- **List batching & sync progress**: Inbox and Library render 50 items at a time with「加载更多（已显示 x / 共 y 条）」(filter change resets window without effects); prevents DOM bloat on mobile with thousands of items. `SyncEngine` now accepts `onProgress` and downloads changed files in chunks of 20; Web header shows live sync progress bar (`label done/total`).
- **Deleted-record recovery**: `deleteRecord` forces a local backup snapshot before deletion; `listDeletedRecords` pairs live tombstones with their latest backed-up `RecordEntry` content; `restoreDeletedRecord` clears the tombstone, restores content (filtering links to live questions), and next sync pushes `records/...md` back. Library UI exposes「最近删除（可恢复）」`<details>` panel. Unit test + mobile E2E verify delete -> restore -> remote restoration.
- **Manual conflict merge editor**: Conflict page adds「手动编辑合并」textarea (+ title input for records) calling `resolveConflict(id, {record}/{decision})` with `validRecord` and question-link safety checks; rollback on invalid input is automatic. Unit test verifies merged combined body reaches remote and other device.
- **Dismissed reason tags editable**: On dismissed cards, reason chips can be toggled on/off (multi-tag join `、`, <=40 chars) keeping status dismissed — restoring v0.4.0 parity. Verified in Chromium and WebKit E2E.
- **`about` clickable navigation**: `about` renders as a chip button; if target is a formal record navigates to `#library?record=<id>` which auto-opens that record's editor dialog (via lazy initializer + `hashchange` listener); if target is another candidate opens its detail modal; otherwise searches inbox. Verified in E2E on both browsers.
- **Obsidian plugin kind selector**: Sidebar cards include a target-kind dropdown (论文/问题/笔记/想法) so accept can write to any `kind`; unit-tested `idea` path creation.
- Real-environment verification status update (2026-12-25): real GitHub App OAuth against live GitHub (preview loopback environment and production GitHub Pages site, with post-login browser-direct CAS sync commit verified on the live private repo), real `createCommitOnBranch` against a live GitHub private repo, real Cloudflare KV/Worker deployment and production slot cutover, real Zotero cloud API write/dedup/update/412/write-token with exact restore, and loading plugin inside the real Obsidian app (against a local fake GitHub server) have all been executed — details in `docs/testing.md` §5.3. Still not executed in real environments: pushing to a real GitHub Obsidian vault repo from inside the live Obsidian UI, physical phone hardware OS boundaries (PWA install container, iOS Safari eviction, custom scheme system dialogs), and native mobile App packaging /「更广泛推荐机制」(both intentionally deferred per owner decision).
