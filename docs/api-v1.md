# `/api/v1` JSON API (`v0.4.0`, frozen legacy Worker)

> **Where this API runs today**: `/api/v1` (and `api:` human bearer tokens) is served **only by the frozen legacy Cloudflare Worker** (`legacy/src/entry.mjs`, backed by `DeskVault` Durable Object and `ASSETS`). Since the 2026-12-25 production cutover, the live `research-desk` Worker slot runs the **slim gateway** (`/auth/*` + `/api/agent/v1/*` only; `/api/v1/*` returns `404`) and the live web UI is hosted on **GitHub Pages** using **browser-direct GitHub sync** (OAuth user token or fine-grained PAT stored in `CredentialPort`), never calling `/api/v1`. This document is kept as the reference for the legacy API, legacy deployments, and the rollback version.

`/api/v1` powered the legacy bundled web UI (inbox item feed, single-action decisions, single-record upserts) and is designed for owner-operated human clients such as a future mobile app on that topology. Scoped **Agent HTTP Tokens** use a separate namespace (`/api/agent/v1`), documented in [`docs/agent-api.md`](agent-api.md). It shares candidate projection logic with the agent `inbox` / `yanjian_inbox` tools (`lib/domain/candidates.ts`), and all writes go through the same non-force Git commit pipeline with commit-SHA optimistic locking (`changeSet` in `legacy/src/records.mjs`).

## Authentication

Two authentication methods are supported:

1. **Browser session cookie** (`__Host-yanjian`):
   - Mutating requests (`POST`, `PUT`, `DELETE`) must include `Origin: <DESK_ORIGIN>` and `Content-Type: application/json`.
2. **Bearer API token** (`Authorization: Bearer <token>`):
   - Intended for owner-operated human clients (e.g. a future mobile app). CSRF Origin checks do not apply to bearer requests because browsers never attach Authorization headers automatically (and CORS is not enabled).
   - If an `Authorization` header is present, only bearer auth is evaluated (never silently falls back to an ambient cookie).
   - **Bearer tokens cannot mint, list or revoke other tokens.** Token management endpoints always require a browser session cookie (and Origin check for writes).
   - **Agents never receive Worker bearer tokens.** Agents use local CLI/MCP (`agents/cli.mjs`, `agents/mcp.mjs`) or direct GitHub API tokens via `YANJIAN_GITHUB_TOKEN` — all of which are restricted to read-only operations plus create-only `agent-*` candidate submissions, and never write formal records.

### Minting a token

**Easiest:** open the workbench footer button **客户端 Token** in your browser to create, copy (shown once) and revoke tokens in a dialog.

Or via API from a logged-in browser's DevTools console:

```js
const {token, id, expiresAt} = await fetch('/api/v1/tokens', {
  method: 'POST',
  headers: {'Content-Type': 'application/json'},
  body: JSON.stringify({label: 'my-client', days: 30})
}).then(r => r.json());
// Save `token` immediately; it is never shown again. `id` is its SHA-256 hash for revocation.
```

Tokens are stored encrypted (AES-GCM) in `DeskVault` with an expiry alarm (`days` from 1 to 365, default 30). The owner's GitHub OAuth token is stored encrypted inside the token record so bearer requests can read/write the private data repository through the exact same GitHub storage path (the bearer token itself is never sent to GitHub). Expired tokens are rejected automatically on read and cleaned up by the Durable Object alarm.

## Endpoints

### `GET /api/v1/inbox`

Item-level candidate feed (flattens all matching inbox report files, sorted newest filename first). Items are filtered **server-side across pages** (not just within one page of reports).

Query parameters (all optional):

| Param | Values | Default | Notes |
| --- | --- | --- | --- |
| `status` | `all`, `pending`, `accepted`, `dismissed` | `all` | Computed dynamically from accepted record IDs and `dismissed` IDs |
| `date` | `YYYY-MM-DD` | `''` | Matches report date in filename (fast filename pre-filter) |
| `task` | `daily`, `weekly`, `start`, `agent-<slug>` | `''` | Matches report task in filename |
| `source` | agent source slug (`1–24` lowercase alnum/hyphens) | `''` | Filters items by clean `source` identity across batches |
| `q` | string (≤80 chars) | `''` | Case-insensitive substring over date, task, category, title, topic, url, body |
| `limit` | integer 1–50 | `20` | Maximum items per response |
| `cursor` | opaque cursor string from previous page | `''` | Encodes last report path and consumed matching count |

Response `200`:

```json
{
  "sha": "<40-hex branch commit SHA at which reports and index were read>",
  "items": [
    {
      "id": "AUTO-2026-12-25-daily-...",
      "status": "pending",
      "recordId": "AUTO-2026-12-25-daily-...",
      "reason": "",
      "dedupKey": "url:https://example.org/paper",
      "source": "",
      "date": "2026-12-25",
      "task": "daily",
      "category": "论文",
      "topic": "推理",
      "title": "...",
      "url": "https://...",
      "body": "..."
    }
  ],
  "nextCursor": null,
  "totalFiles": 3,
  "skipped": 0,
  "scanned": 1
}
```

- `nextCursor` is `null` only when no more matching items/pages remain (never emits an empty trailing page). If the per-request scan budget (60 report files) is reached before filling `limit`, `nextCursor` points to the next unscanned file so paging continues losslessly without hanging.
- Candidates from different agents on the same date are all returned together — an agent or client reading `date=<today>` sees what other agents already proposed along with what the owner has already accepted or dismissed.
- Invalid parameters are rejected with `400` **before any GitHub request**.

### `POST /api/v1/inbox/decisions`

Apply a single review decision to a candidate already stored in `inbox/`. The server re-resolves the candidate by `id` from its immutable inbox file at the current commit (verifying report format, candidate ID hash and `aliases.json` scope) rather than trusting client-supplied body text.

Body (`Content-Type: application/json`):

| Action | Required fields | Optional fields | Effect |
| --- | --- | --- | --- |
| `accept` | `sha`, `id`, `action` | `kind` (`paper`/`question`/`note`/`idea`), `links` (question IDs, ≤32), `title`, `topic`, `body`, `url` | Appends 1 formal record; if item was in `dismissed`, also removes it from `dismissed` in the same commit. If already accepted, returns `unchanged: true` without overwriting edits or committing. |
| `dismiss` | `sha`, `id`, `action` | `reason` (string ≤40, optional) | Adds `id` to `dismissed` **and upserts a readable entry in `data/feedback.json`** in the same non-force commit. Repeating `dismiss` with a different `reason` on an already-dismissed item updates its reason tag without creating records. `restore` removes both the ID from `dismissed` and matching source feedback entries so the source becomes pending again. |
| `restore` | `sha`, `id`, `action` | none | Removes `id` from `dismissed`. Idempotent. |

Notes:

- Optional `kind` defaults to `paper` when candidate `category === '论文'`, otherwise `note` (matches current behavior). `links` must reference existing `question` records.
- `accept` on a candidate whose canonical URL/DOI already exists in formal records never creates a duplicate record: it returns `status: 'accepted'` with `recordId` of the existing entry (`unchanged: true` when nothing needed cleaning).
- Default `kind` for `accept` is `paper` when candidate `category === '论文'`, otherwise `note` unless `kind` is explicitly specified.

Response `200`:

```json
{
  "sha": "<new or current commit SHA>",
  "id": "...",
  "status": "accepted",
  "recordId": "<formal record ID (same as id for normal accept, or existing record ID on URL dedup)>",
  "unchanged": false,
  "data": { "version": 1, "entries": [] },
  "partial": []
}
```

Errors: `400` invalid fields/links/record; `401` unauthenticated; `403` CSRF (cookie requests missing/mismatching `Origin`); `404` candidate not found in its report file; `409` branch HEAD moved since `sha` (non-force ref race) — reload and retry, nothing is force-pushed.

### `PUT /api/v1/records`

Lightweight upsert of a **single** record without uploading the whole library JSON.

Body: `{ "sha": "<40-hex current HEAD>", "entry": { ...validRecord } }`

- If `entry.id` exists, replaces it at its index (rejects changing `kind` with `400`; `sameEntry` no-op returns `unchanged: true` with no commit). Partial preview bodies (`partial` list) cannot be saved as full records — fetch the full record first via `GET /api/records/<id>?rev=<sha>` (works with both cookie and bearer auth).
- If `entry.id` is new, appends it (`links` must reference existing questions).
- Uses the same non-force `changeSet` commit path (`records/<kind>/<id>.md` + `data/desk.json` + `data/state.json`).

Response `200`: `{ "sha", "entry", "unchanged", "data", "partial" }`.

### `/api/v1/tokens`

Browser-session-only token management (Bearer tokens always receive `403`):

- `POST /api/v1/tokens`: body `{label?: string (≤60), days?: 1..365 (default 30)}` -> `201 {token, id, label, expiresAt}`. Requires cookie session + matching `Origin`.
- `GET /api/v1/tokens`: -> `{tokens: [{id, label, createdAt, expiresAt}]}` (never includes plaintext tokens or GitHub tokens). Requires cookie session.
- `DELETE /api/v1/tokens`: body `{id}` -> `{ok: true, id}`. Requires cookie session + matching `Origin`.

### Agent tokens for HTTP (`/api/v1/agent-tokens`) and feedback listing

- `GET /api/v1/agent-tokens` (browser session only): `{tokens: [{id, agent, createdAt, expiresAt}]}` — plaintext tokens and GitHub tokens are never listed.
- `POST /api/v1/agent-tokens` (browser session + Origin): `{agent: '<slug>', days?: 1..365 (default 90)}` -> `201 {token, id, agent, expiresAt}` (plaintext returned once). Agent tokens can only access `/api/agent/v1/*`; see [`docs/agent-api.md`](agent-api.md).
- `DELETE /api/v1/agent-tokens` (browser session + Origin): `{id}` -> `{ok: true, id}` (immediate revocation).

### Integration endpoints (`/api/v1/integrations/*`)

All `/api/v1/integrations/*` endpoints require **browser cookie sessions** (any Bearer or Agent token receives `403`) and matching `Origin` on writes. See [`docs/integrations.md`](integrations.md) for Zotero and Obsidian Git setup, fields and behavior.

## Error format

Errors use the standard Worker JSON error envelope (`{"error": "<message>"}`) with security headers (`Cache-Control: private, no-store`, CSP, etc.). Upstream GitHub error bodies and tokens are never echoed.
