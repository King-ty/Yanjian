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

Never run `wrangler deploy` without `--dry-run` unless you explicitly intend to update your own deployment, and never use the example values in `wrangler.jsonc` as a live target (`wrangler.jsonc` defaults to preview Worker name `yanjian-gateway-preview` and placeholder KV ID). Active web code lives in `web/`, `components/`, `hooks/` and `lib/` (composition root `web/main.tsx`, CSP allows external scripts only), gateway code in `gateway/`, domain rules in `lib/domain/`. Personal deployment files (`wrangler*.local*.json*`, `.dev.vars*`, `.env*`) are gitignored and must never be committed.

## Hard invariants (do not break in refactors)

1. **Code and data stay separate.** This repository must never contain real research records, personal interests, tokens, or chat links. Use synthetic fixtures only.
2. **Shared validation and projection.** Single-source domain logic lives in `lib/domain/*.ts` (`records.ts`, `reports.ts`, `candidates.ts`, `submissions.ts`, `dedup.ts`, `git-trees.ts`, `feedback.ts`, `integrations.ts`), shared directly by the web app (`lib/`, `components/`), slim `gateway/`, agent CLI/MCP (`agents/`) and Obsidian plugin (`obsidian-plugin/src/`). Never call full-repo recursive Git trees (`recursive=1`); list immediate directories via `listTreeDir` so large `records/` cannot truncate reads. Scoped Agent HTTP Tokens (`agt:`, SHA-256 hashes in Workers KV) must only reach `/api/agent/v1` read/submit/check routes (never formal record writes, never minting tokens); `/auth/agent-tokens` management routes require Owner GitHub auth and allowlisted Origin. Store third-party secrets (Zotero API key, Obsidian vault PAT, GitHub OAuth/PAT) only in browser `CredentialPort`, never in `data/integrations.json`, KV, `localStorage` (when unremembered), Git, URLs or API responses. Never let Obsidian pushes overwrite files without a matching `yanjian_id`.
3. **Format compatibility.** Preserve:
   - the `version: 1` index (`data/desk.json`) and its `partial` preview convention;
   - `data/aliases.json` legacy candidate ID mappings and `data/state.json` order/dismissal state;
   - immutable `inbox/` files (append new files only, never overwrite an existing report with different content);
   - stable record IDs and immutable `kind` after creation (`records/<kind>/<id>.md`);
   - optimistic concurrency based on the Git commit SHA and **non-force** ref updates (`force: false`).
4. **Security boundaries.** Agents never write directly to accepted records (`records/`); they only read interest/index/full records and submit review-only candidates when explicitly enabled. Keep login checks (owner ID, repo ID, private repository flag, origin checks, non-redirecting GitHub calls) intact.
5. **License compatibility.** Yanjian is licensed under **MITNC-1.1** (see `LICENSE`). By submitting a pull request you agree your contribution is licensed under MITNC-1.1. Do not copy code from GPL/AGPL projects into this repository. Third-party license terms may apply to external services and libraries; keep `package.json` runtime dependency-free.

## Before opening a pull request

See [`docs/testing.md`](docs/testing.md) for layer responsibilities, component test templates/pitfalls, coverage rules and the known untested boundaries.

- Add or update tests for behavior changes: pure logic and script checks in `tests/unit/*.test.mjs` (`node:test`, simulator in `tests/helpers/fake-github.mjs`, no jsdom globals) and React UI/hook interactions in `tests/component/*.test.mjs` (jsdom + React `act` via `tests/helpers/react-env.mjs`, `createMockController` in `tests/helpers/mock-controller.mjs`). Coverage gate requires overall **lines >= 99.5%** and **functions >= 96%** (`npm run test:coverage`). Keep files within the 550-line budget (`lib/`, `gateway/`, `components/`, `hooks/`) and respect layer boundaries — both are checked by `npm run arch:check`.
- Update `README.md`, `README.zh-CN.md`, or `AGENTS.md` when behavior, configuration, or invariants change.
- Use a separate branch and PR for each feature. Keep compatibility steps independently testable and reversible. Include the scope, tests, known limitations and rollback instructions. Recheck the integrated commit after merging.
- Iterate with `npm run test:quick` and focused browser suites. Before opening a PR, run `npm run verify` and `npm run test:e2e` with `E2E_ONLY` unset. Check the latest CI result, the staged diff and untracked files. Use synthetic data for tests and captures. Omit tokens, authorization headers, private content, machine-specific paths, signing material and personal identifiers.
- For performance, storage, indexing and sync changes, run `npm run bench` and `npm run bench:compare -- --base HEAD^ --samples 3 --web` on the verified commit. Use the appropriate base SHA for multi-commit branches. Record the results and explain any metrics marked for review. See [the testing guide](docs/testing.md) for mobile evidence and failure cases.
- Linux CI runs `node scripts/ci-browsers.mjs --system` to install OS libraries first, with a 15-minute step limit. It retries one failed command after it exits. The separate browser download step permits three attempts of up to three minutes each. A failure of either step blocks the PR. The full job has a 35-minute limit.
- Explain user-visible behavior changes and any data-format implications in the PR description.

For changes that affect a live data repository, rehearse migration and rebuild steps against a separate local checkout (and a verified backup via `scripts/backup.mjs`) before touching production.
