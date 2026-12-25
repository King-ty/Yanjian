# Yanjian V2 Architecture: Local-first Web on GitHub Pages + Slim Compatibility Gateway

Status: **implemented and tested in code; production deployment cutover is NOT performed automatically.**
Until the owner explicitly executes the cutover runbook below, the live Worker at `https://research-desk.yanjian-lab.workers.dev` continues to run the legacy Worker (`legacy/src/entry.mjs`); `wrangler.jsonc` `main` points to `legacy/src/entry.mjs` and assets to `./legacy/public`.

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
    github-transport.ts  GitHubTransport interface + REST non-recursive reads + GraphQL createCommitOnBranch writes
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
  check-architecture.mjs AST gate: layer boundaries, legacy-import ban, recursive=1 ban, <=550 line budget
  build-obsidian-plugin.mjs Bundles plugin once to dist-obsidian/{main.js,manifest.json}
  smoke-web.mjs      Static build verification (subpath, CSP meta, external scripts only, budgets, sw.js, .nojekyll)
  e2e-web.mjs        Playwright runner (12 suites, E2E_ONLY filter) under strict CSP
  e2e-journeys.mjs   Extended E2E: edit+conflict, Zotero/Obsidian push, deep link/320px, offline SW
  e2e-concurrency-scale.mjs Extended E2E: two-tab concurrency, 2,000-record windowed rendering
  e2e-quality.mjs    Extended E2E: WCAG contrast/naming/keyboard audit, visual layout invariants
  benchmark.mjs      Large-scale structural benchmark (npm run bench)
  agt-token.mjs      Mint / revoke / list agt: tokens in Workers KV via Wrangler CLI
  coverage-gate.mjs  V8 coverage merger (VLQ source-map anchors for TSX) + >=96% line/func threshold gate
  verify.mjs         Single gate: privacy -> arch:check -> lint -> format:check -> check -> test:coverage -> build -> smoke -> plugin -> dry-runs
tests/
  helpers/fake-github.mjs  Unified GitHub simulator (blobs/trees/commits/refs, GraphQL CAS + legacy REST writes, fault hooks)
  unit/                    Active unit, contract, concurrency/fuzz, facade, plugin & unified-mock tests (36 files, 139 tests)
  component/               jsdom + React act component/hook tests via tsx-hooks.mjs loader & mock-controller.mjs (7 files, 22 tests)
  legacy-worker/           Frozen legacy Worker + legacy UI jsdom tests (9 files, 72 tests; retire with legacy/ after cutover)
legacy/              Frozen legacy Worker (legacy/src/) and legacy static client (legacy/public/) until cutover
```

## 2. Data format compatibility (private repo `research-desk`)

The data repository **does not need migration or renaming** and remains **Private**.

Unchanged:
- `inbox/<date>-<task>.json` — immutable report files; external ChatGPT cron tasks continue writing them **unchanged**. Yanjian never overwrites or rewrites `inbox/` files during human triage/sync.
- `records/<kind>/<id>.md` — exact 8 frontmatter keys (`id, kind, title, topic, url, starred, updatedAt, links`) + body; `parseRecord` compatibility is tested against legacy parser on every run. `candidateId` tuples without `about` remain byte-identical.
- `data/aliases.json`, `data/integrations.json`, `interests.md` — same paths and schemas. `integrations.json` stores non-secret settings and external links only.

New canonical managed files written by V2 sync (small files only):
- `data/decisions/YYYY-MM.json` — `{ "version": 1, "items": { "<candidateId>": { "status": "dismissed", "reason": "...", "at": "...", "deviceId": "..." } } }`, sharded by candidate month.
- `data/tombstones.json` — `{ "version": 1, "items": [{ id, kind, deletedAt, deviceId }] }` for deleted formal records (prevents resurrection from stale device caches).

Compatibility bridges:
- Legacy `data/state.json.dismissed`, `data/desk.json.dismissed`, and `data/feedback.json` entries are imported into `decisions` when read, so dismissals performed by the old v0.4.0 Worker during parallel run appear in V2 automatically.
- V2 derives `data/feedback.json` from `decisions` and writes `data/state.json` (`{version:1, order}`) and `data/desk.json` (`{version:1, entries, partial?}`) **without** `dismissed`, keeping `state.order === desk.entries.map(e => e.id)` and both `dismissed === undefined` — satisfying legacy `storage.mjs` (`state.dismissed === desk.dismissed`) and passing untouched `scripts/library.mjs verify` (verified in tests via real subprocess).
- `desk.json` is **never downloaded** during pull (`listTrackedPaths` tracks its blob SHA only) and is **only rewritten when formal `records` change** (or missing on remote). Dismissing candidates only updates small decision/feedback/state files in **one commit**.

## 3. Sync, conflict and token safety invariants

- Local click writes to IndexedDB in a single `readwrite` transaction updating only dirty keys + `meta` + revision. UI updates immediately with **zero network calls**.
- `AutoSyncQueue` is only `request()`ed by explicit user edits or foreground/online events — never by sync's own store writes.
- Pull compares non-recursive tree blob SHAs (`listTrackedPaths`, **never `recursive=1`**) with `base.fileShas` and downloads only changed files. If remote HEAD equals `base.headOid`, pull costs just 1 branch-ref GET.
- Push computes minimal semantic diff (JSON compared with sorted-key canonical equality, arrays deterministically ordered). Only `records/<kind>/<id>.md` files with an explicit tombstone are ever deleted, and only if present on remote (satisfying GraphQL `FileChanges.deletions` rule).
- Commits use GraphQL `createCommitOnBranch` with `expectedHeadOid` atomic CAS (plus Verified GitHub signature). On CAS conflict (`HeadMovedError`), engine re-pulls and re-merges up to 4 times.
- On network timeout / 5xx during write (`AmbiguousCommitError`), Op-ID is recorded in `meta.unverifiedOps`; next sync verifies via commit history and content diff so **re-applied changes produce an empty diff (no duplicate commit)**.
- Unresolved conflicts are sticky in IndexedDB and masked from push (`pinConflictsForPush`): non-conflicted edits sync normally; conflicted fields stay at remote values on GitHub until the user explicitly resolves them in「冲突」. Merges or large pulls create local rolling backups (`backups` store, capped at 30) and users can export a token-free JSON backup from Settings.
- Data repo writes verify `meta.private === true` (refuse public repos), expected `full_name` and `expectedRepoId` (saved from verified repo metadata at PAT connect time).

## 4. Login & credential storage

Web Settings offers **both options side by side** (user's choice):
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
- `GET /api/agent/v1/inbox` (scoped `agt:` token; `date` defaults to today UTC, bounded to that date's `inbox/<date>-*` files, max 30/day, never fetches `desk.json`, total GitHub calls per poll < 30).
- `POST /api/agent/v1/submissions` (`buildSubmission` with `forcedSource` = token's `agent`; writes ONLY `inbox/<date>-agent-<slug>.json` via `createImmutableInboxFile` with CAS retry and content-level idempotency; returns 201 `created` / 200 `unchanged` / 409 on content conflict — legacy-compatible response contract).
- `GET /api/agent/v1/interests`, `GET /api/agent/v1/feedback`, `GET /api/agent/v1/records`, `GET /api/agent/v1/records/:id`, `POST /api/agent/v1/check` — compatible routes, bounded reads.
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

## 6. Owner-authorized cutover runbook (NOT executed yet)

All commands below require **owner approval**. Rehearse on a temporary test data repo first; never rotate secrets during routine updates.

### Step A. Pre-checks (local, safe)
```bash
npm ci
npm run verify          # privacy, arch:check, lint, format, 5-target tsc, coverage-gated tests, build, smoke, plugin, dry-runs
npm test                # 233 unit + jsdom component + legacy tests (node:test, no Vitest)
npm run test:coverage    # V8 coverage gate: >=96% lines, >=96% functions (scripts/coverage-gate.mjs)
npm run test:e2e        # 12 Playwright suites incl offline SW, concurrency, scale, a11y & layout (E2E_ONLY filter supported)
```

### Step B. Create KV namespace and configure slim gateway local deploy file
1. Create KV namespace (preview worker uses `AGT_KV`):
   ```bash
   npx wrangler kv namespace create AGT_KV
   # copy printed namespace id
   ```
2. Create a **gitignored** local deploy override file `wrangler.gateway.local.jsonc` (or edit `wrangler.gateway.jsonc` `kv_namespaces[0].id` and `vars` locally without committing real values). Use `wrangler.local.jsonc` values for `OWNER_ID`, `DATA_REPO`, `DATA_BRANCH`, and `ALLOWED_ORIGINS: "https://king-ty.github.io"`.
3. Put secrets (interactive prompt):
   ```bash
   # Reuse the existing private GitHub App's client secret (from DO `app` record or GitHub App settings):
   npx wrangler secret put GITHUB_CLIENT_SECRET --config wrangler.gateway.jsonc --name <target-worker-name>
   # Dedicated fine-grained PAT scoped ONLY to the private data repo (Contents: Read and write):
   npx wrangler secret put GITHUB_VAULT_TOKEN --config wrangler.gateway.jsonc --name <target-worker-name>
   ```
   Also ensure `GITHUB_CLIENT_ID` is set (in `vars` or secret).
4. Deploy to a **preview worker name first** (default `wrangler.gateway.jsonc` already uses `yanjian-gateway-preview` — do NOT use `research-desk` yet):
   ```bash
   npx wrangler deploy --config wrangler.gateway.jsonc
   ```
5. Mint 1–2 `agt:` KV tokens bound to the preview KV namespace and test `/api/agent/v1/inbox` and `/api/agent/v1/submissions` against a test repo. Verify preview CPU time and subrequests in Cloudflare dashboard.

#### Local loopback OAuth rehearsal (optional, before Pages setup)
You can rehearse the real GitHub OAuth round-trip on `http://127.0.0.1:<port>` without deploying Pages first:
- Set preview gateway `vars.ALLOW_LOCAL_HTTP` to `'1'` and add `http://127.0.0.1:<port>` to `ALLOWED_ORIGINS` (the gateway's `oauth.ts` accepts `<origin>/auth/callback` for loopback HTTP only when `ALLOW_LOCAL_HTTP === '1'`). Never set `ALLOW_LOCAL_HTTP` on production.
- Build the web bundle with `YANJIAN_WEB_BASE=/` and `VITE_GATEWAY_URL=https://<preview-worker>.<subdomain>.workers.dev` so Vite injects that gateway origin into the strict CSP `connect-src`, and serve `dist-web` locally mapping both `/auth/callback` and `/auth/callback/` to `auth/callback/index.html`. Keep these test builds in a separate directory from `dist-web` so E2E builds do not overwrite them.
- Point `DATA_REPO` at a **throwaway private test repository** (seed with `scripts/library.mjs init` into a new path + `verify` + push), and set `OWNER_ID` to the owner's numeric GitHub user ID. OAuth exchange returns `ownerRepo` from the gateway so the browser syncs only the test repo. Use a dedicated test GitHub App (or GitHub App Manifest flow; pipe `client_secret` straight to `wrangler secret put` stdin without writing it to disk) with `callback_urls` containing `http://127.0.0.1:<port>/auth/callback` and install it only on the test repo.

### Step C. Configure GitHub App callback URLs and GitHub Pages
1. Open the existing private GitHub App settings page (`https://github.com/settings/apps/<slug>`) → add Callback URL:
   `https://king-ty.github.io/Yanjian/auth/callback` (GitHub Apps allow multiple `callback_urls`; keep existing Worker callback if old Worker still runs in parallel).
2. In GitHub repo `King-ty/Yanjian`: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. Optionally add repository **variable** `VITE_GATEWAY_URL` (or rely on `pages.yml` env) and `VITE_DEFAULT_REPO` (`owner/private-data-repo` or leave blank so users enter their own repo) for Pages build.
4. Trigger **Actions → "Deploy static web app to GitHub Pages" → Run workflow** (manual dispatch only). Verify `https://king-ty.github.io/Yanjian/` loads, and `https://king-ty.github.io/Yanjian/auth/callback` returns the static callback page (not 404).
5. In Pages Settings, configure gateway URL + repo and test with a fine-grained PAT first (read-only / test repo first, then real `research-desk` once confident). Old Worker remains untouched and usable as fallback.

### Step D. Verify OAuth one-click login on preview gateway, then cut over `research-desk` slot
1. Test one-click OAuth against the preview gateway URL from Settings on `https://king-ty.github.io/Yanjian/` (temporarily allow preview URL in CSP via `VITE_GATEWAY_URL` build env when deploying Pages, or deploy after final gateway URL is known). Confirm `https://king-ty.github.io/Yanjian/auth/callback` exchange succeeds and token works on `research-desk`.
2. **Final cutover of the `research-desk` Worker slot** (owner-approved, prepared as its own dedicated tested PR):
   - Backup current deployment info: `npx wrangler deployments list --name research-desk` (record the current Version ID for `wrangler rollback`).
   - Do **not** delete `DeskVault` via `deleted_classes` migrations (that deletes stored DO data). The cutover PR must explicitly verify on a staging slot how `VAULT` binding/class exports and `ASSETS` are handled so `gateway/worker.ts` deploys cleanly and `wrangler rollback` restores the exact v0.4.0 bundle with `DeskVault` intact. This cutover config will be tested with `wrangler deploy --dry-run` and a staging deployment before touching the live slot.
   - Update KV namespace ID in the final deploy config (`AGT_KV` same KV namespace as preview so minted tokens carry over), set `name: "research-desk"` via owner-approved local config (`wrangler.gateway.local.jsonc`), and deploy:
     ```bash
     npx wrangler deploy --config wrangler.gateway.local.jsonc
     ```
   - Rollback if anything fails: `npx wrangler rollback <previous-version-id> --name research-desk` (restores v0.4.0 Worker immediately; Web V2 pages with PAT or local data remain usable during rollback).
- **Staging rehearsal result (verified on real Cloudflare)**:
  - Deploying a Worker without the `DeskVault` class export over a slot with existing `DeskVault` DOs **fails with Cloudflare code 10064** (`New version of script does not export class 'DeskVault'...`). Therefore cutover configs on existing slots must use `main: "gateway/cutover-entry.ts"` (exports default slim router + inert `DeskVault extends DurableObject` shell, routes never touch `VAULT`) and **keep** the legacy `durable_objects` `VAULT` binding, omit `assets` and omit `migrations` (never `deleted_classes`). `gateway/worker.ts` stays pure (no `cloudflare:workers` import) so Node unit tests can import it.
  - Rehearsed on isolated staging Worker: legacy+DO+assets -> slim cutover-entry (root 404 gateway, `/auth/config` 200) -> `npx wrangler rollback <preCutoverVersionId> --name <slot> -y` restored legacy login/pending page and DO decrypt in ~12s. Staging Worker and KV deleted after rehearsal.
  - Agent Tokens: legacy DO keys `agt:<sha256 base64url>` and `{agent, createdAt, expiresAt(ms)}` map 1:1 to `AGT_KV` keys/values (`0` = non-expiring). Use `node scripts/migrate-agent-tokens.mjs <legacy-tokens.json> --namespace-id <KV_ID>` (dry-run default) then add `--apply` (uses remote `wrangler kv bulk put`, never `--local`, then verifies keys via `--remote` list/get). Conversion whitelists only `agent`, `createdAt`, `expiresAt` — legacy DO's embedded `githubToken` is never copied.
  - Secrets on cutover slot: `GITHUB_CLIENT_SECRET` (generate a **new** client secret on the existing GitHub App — GitHub Apps allow multiple active secrets simultaneously so the legacy DO's old secret stays valid for `wrangler rollback`), `GITHUB_VAULT_TOKEN` (fine-grained PAT scoped only to `DATA_REPO` with Contents read/write, set via `wrangler secret put` stdin). Both `wrangler secret put` on legacy and later `wrangler deploy` preserve existing secrets (`SESSION_KEY`, `OWNER_EMAIL`), verified on staging.
  - Cutover config `vars` must include `OWNER_ID`, `DATA_REPO`, `DATA_BRANCH`, `ALLOWED_ORIGINS: "https://king-ty.github.io"`, `GITHUB_CLIENT_ID`; leave `ALLOW_LOCAL_HTTP` unset (not `'1'`) on production. Keep `compatibility_date` and `workers_dev` from legacy local config.
3. After 1–2 weeks of stable parallel operation, owner may decide whether to retire legacy assets/DO routes. `research-desk` repository and external ChatGPT cron tasks require **zero changes** throughout.

---

## 7. Gap-closing update (2026-12-25, all four owner decisions applied)

Owner decisions:
1. Agent Token management: **Web self-service** (option A).
2. Plugins: **Obsidian lightweight plugin MVP + polished Web Zotero push** (option A).
3. Public web URL: default **https://king-ty.github.io/Yanjian/** (option A).
4. Release cadence: **code close-out -> test-repo & preview-gateway real verification -> Pages gray rollout for 1–2 days -> production slot cutover & public release** (option A). Production cutover has still not been executed.

What was completed in this pass:
- OAuth first-sync breakpoint fixed: gateway `/auth/oauth/exchange` returns non-secret `ownerRepo` and `branch`; static `auth/callback/index.html` script stores them into `localStorage['yanjian.connection.v1']` so the app syncs immediately on landing. Verified end-to-end in `scripts/e2e-web.mjs`.
- Owner-only web Agent Token management:
  - New gateway routes `GET/POST/DELETE /auth/agent-tokens`. Caller must send Owner's GitHub Bearer token (Authorization header); gateway verifies `GET /user` id === `OWNER_ID` and repo write/private access on every call. `agt:` tokens cannot pass GitHub `/user` and are always rejected here (401). `POST` returns `token` only once in the 201 response; KV rows store only `{agent, createdAt, expiresAt}`.
  - Web Settings ->「Agent 接入与口令管理」(`components/agent-tokens-panel.tsx`) mints/lists/revokes tokens in browser and offers「复制完整接入说明发给 AI」(`lib/agent-prompt.ts` builds a ready-to-paste workflow prompt: read interests -> read today's multi-agent board -> read negative feedback -> dedup check -> immutable submit, plus prompt-injection and token-hygiene rules).
  - E2E verified in Chromium: browser mint -> token reads board & submits -> browser revoke -> token immediately gets 401.
- Obsidian safety & Zotero parity:
  - Obsidian vault push now verifies `private === true`, non-archived, exact `full_name` and numeric `repoId` before any write.
  - Zotero Settings: collections dropdown (no manual 8-char key typing), `autoPush` toggle actually triggers Zotero push after accept (`controller.acceptCandidate`), pre-push dedup link lookup and「已在你的 Zotero 文库中」hint + `zotero://select/library/items/<key>` links.
  - Gateway `/api/agent/v1/inbox` restored strong URL/DOI dedup status via bounded (<= 2 MiB) read of `desk.json` (`recordKeys` populated); historical inbox files are never fetched; total GitHub calls per poll stay < 35.
- Single source of truth: `legacy/src/{records,reports,dedup,feedback,submissions,integrations,git-trees,candidates}.mjs` are thin re-export shells over `lib/domain/*.ts` (`legacy/src/records.mjs` only keeps legacy `changeSet` wrapper). Browser, legacy Worker, CLI/MCP, gateway, and Obsidian plugin now share one domain implementation. This consolidation surfaced and fixed a `sed`-introduced `batch` source slug bug caught by legacy tests. Golden-value contract tests (`tests/unit/domain-golden.test.mjs`) replace self-comparison parity tests.
- iOS Local-first durability & offline shell:
  - `lib/platform/unsynced-journal.ts` mirrors unsynced entity deltas into `localStorage` (cleared once sync marks `dirtySince` clean; idempotent diff-apply on startup). Unit test simulates wiping IndexedDB entirely and verifies unsynced decisions/records are recovered and marked dirty for upload.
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
- Remaining items NOT done by code alone (still real-environment verification): real GitHub App OAuth against live GitHub, real `createCommitOnBranch` against live GitHub, real Cloudflare KV/Worker deployment, real Zotero API key push, loading plugin inside the real Obsidian app, and testing on a physical phone. Also native mobile App and「更广泛推荐机制」remain intentionally deferred per owner decision.
