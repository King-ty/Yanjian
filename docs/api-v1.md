# `/api/v1` JSON API (`v0.3.0`)

`/api/v1` powers the bundled web UI since `v0.3.0` (inbox item feed, single-action decisions, single-record upserts) and is also designed for owner-operated human clients such as a future mobile app. It shares candidate projection logic with the agent `inbox` / `yanjian_inbox` tools (`src/candidates.mjs`), and all writes go through the same non-force Git commit pipeline with commit-SHA optimistic locking (`changeSet` in `src/records.mjs`).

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
| `task` | `daily`, `weekly`, `start`, `agent-<slug>` | `''` | Matches report task/source in filename |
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
| `dismiss` | `sha`, `id`, `action` | none | Adds `id` to `dismissed` (updates `data/desk.json` + `data/state.json` only). Idempotent (`unchanged: true` if already dismissed). |
| `restore` | `sha`, `id`, `action` | none | Removes `id` from `dismissed`. Idempotent. |

Notes:

- Optional `kind` defaults to `paper` when candidate `category === '论文'`, otherwise `note` (matches current behavior). `links` must reference existing `question` records.
- `data/feedback.json` and dismiss `reason` tags are **roadmap** — passing `reason` or other unexpected keys returns `400` in `0.2.0`.
- Default non-paper candidates still map to `note` unless `kind` is specified.

Response `200`:

```json
{
  "sha": "<new or current commit SHA>",
  "id": "...",
  "status": "accepted",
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

## Error format

Errors use the standard Worker JSON error envelope (`{"error": "<message>"}`) with security headers (`Cache-Control: private, no-store`, CSP, etc.). Upstream GitHub error bodies and tokens are never echoed.
