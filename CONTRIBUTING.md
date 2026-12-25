# Contributing to Yanjian

Thanks for helping maintain Yanjian. Please keep changes small, verifiable, and independent of any real user's private data.

## Development setup

- Node.js `^22.22.2` or `^24.15.0` (Node 24 recommended; see `package.json` `engines`).
- Install and verify:

  ```sh
  npm ci
  npm test
  npm run check:worker
  ```

`npm run check:worker` runs `wrangler deploy --dry-run` against the synthetic values in `wrangler.jsonc`; it does not deploy anything or require Cloudflare credentials.

Never run `wrangler deploy` without `--dry-run` unless you explicitly intend to update your own deployment, and never use the example values in `wrangler.jsonc` as a live target. Frontend code in `public/` must use external ES module scripts only (CSP blocks inline scripts) and go through `/api/v1` single-item mutations rather than uploading whole-library state. Personal deployment files (`wrangler.local*.json*`, `.dev.vars*`, `.env*`) are gitignored and must never be committed.

## Hard invariants (do not break in refactors)

1. **Code and data stay separate.** This repository must never contain real research records, personal interests, private repository names, tokens, or chat links. Use synthetic fixtures only.
2. **Shared validation and projection.** Web Worker and agent CLI/MCP must keep using the same validation rules in `src/records.mjs` and `src/reports.mjs` (plus `src/storage.mjs` for write coordination), and the same candidate view/pagination logic in `src/candidates.mjs` for both web inbox queries and agent inbox reads. Never call full-repo recursive Git trees (`recursive=1`); list immediate directories via `src/git-trees.mjs` so large `records/` cannot truncate reads. Worker Bearer API tokens are only for owner browser/mobile human clients (minted and revoked only from a browser session); never give them to agents and never allow tokens to mint tokens. Scoped Agent HTTP Tokens live under `agt:` keys and must only reach `/api/agent/v1` read/submit/check routes (never formal record writes, never minting tokens); keep submission normalization in `src/submissions.mjs` and dedup logic in `src/dedup.mjs` shared across CLI/MCP and HTTP. Store third-party secrets (Zotero API key, Obsidian vault PAT) only encrypted in the Durable Object (`sec:*`), never in `data/integrations.json` or API responses; write `data/feedback.json` and `data/integrations.json` via `applyChange` `extraFiles`. Never let Obsidian pushes overwrite files without a matching `yanjian_id`.
3. **Format compatibility.** Preserve:
   - the `version: 1` index (`data/desk.json`) and its `partial` preview convention;
   - `data/aliases.json` legacy candidate ID mappings and `data/state.json` order/dismissal state;
   - immutable `inbox/` files (append new files only, never overwrite an existing report with different content);
   - stable record IDs and immutable `kind` after creation (`records/<kind>/<id>.md`);
   - optimistic concurrency based on the Git commit SHA and **non-force** ref updates (`force: false`).
4. **Security boundaries.** Agents never write directly to accepted records (`records/`); they only read interest/index/full records and submit review-only candidates when explicitly enabled. Keep login checks (owner ID, repo ID, private repository flag, origin checks, non-redirecting GitHub calls) intact.
5. **License compatibility.** Yanjian is licensed under **MITNC-1.1** (see `LICENSE`). By submitting a pull request you agree your contribution is licensed under MITNC-1.1. Do not copy code from GPL/AGPL projects into this repository. Third-party license terms may apply to external services and libraries; keep `package.json` runtime dependency-free.

## Before opening a pull request

- Add or update tests for behavior changes (`test/*.test.mjs`, using `node:test` and local doubles for GitHub API calls).
- Update `README.md`, `README.zh-CN.md`, or `AGENTS.md` when behavior, configuration, or invariants change.
- Run `npm test` and `npm run check:worker` locally and confirm CI passes.
- Explain user-visible behavior changes and any data-format implications in the PR description.

For changes that affect a live data repository, rehearse migration and rebuild steps against a separate local checkout (and a verified backup via `bin/backup.mjs`) before touching production.
