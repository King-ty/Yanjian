# Security Policy

## Reporting a vulnerability

Please **do not** open a public issue for security problems.

Report vulnerabilities privately through GitHub Private Vulnerability Reporting:
<https://github.com/King-ty/Yanjian/security/advisories/new>

Include a clear description of the impact, steps to reproduce with synthetic data only, and any affected commit or version.

In scope especially (current `0.5.x` V2 topology — GitHub Pages local-first web app + slim Cloudflare gateway):

- OAuth PKCE code exchange, state/PKCE verifier binding, Owner identity checks (`OWNER_ID`) or `redirect_uri` / Origin allowlist bypasses on gateway `/auth/*` routes.
- Authorization checks on private data repositories, numeric `repoId` matching, non-force Git CAS writes (`expectedHeadOid`), or cross-repo credential scope confusion.
- Scoped Agent Token (`agt:`) isolation: access outside `/api/agent/v1/*`, access to token mint/list/revoke routes, writing formal `records/` or non-`agent-` inbox files, spoofing `source`, or token leakage from KV / logs / errors.
- Browser `CredentialPort` token hygiene (unremembered tokens entering `localStorage` or leaking to unintended origins), CSP bypasses, or unsafe handling of untrusted candidate/Markdown content (prompt injection is an untrusted-input concern; see `AGENTS.md`).
- Path traversal, symlink escapes, or overwrite of immutable inbox files or foreign Obsidian notes in local scripts, sync engine or vault pushes.

For the retired `v0.4.0` monolithic Worker topology (kept only in tag `v0.4.0` history): cookie session (`__Host-` cookie) CSRF, `SESSION_KEY` / encrypted DO secret handling, and legacy `DeskVault` token storage are also relevant if you still self-host from that old tag.

## Operational notes for self-hosters

- Yanjian is designed for **one owner and one private data repository**. Keep your data repository **private**; gateway and browser push code refuse public data repositories.
- Production `research-desk` deployments must pass an explicit gitignored config (`--config wrangler.cutover-prod.local.jsonc`). Default committed `wrangler.jsonc` uses preview Worker name `yanjian-gateway-preview` and placeholder KV IDs; never point it at a live slot.
- Set Worker secrets via `wrangler secret put` stdin (never in `wrangler*.jsonc` files): `GITHUB_CLIENT_SECRET` for your GitHub App, and `GITHUB_VAULT_TOKEN` as a **fine-grained PAT scoped only to your private data repo** (`Contents: Read and write`).
- Keep `ALLOW_LOCAL_HTTP` unset on production gateways and `ALLOWED_ORIGINS` restricted to your exact Pages origin.
- Keep GitHub App permissions minimal (`Contents` on only the data repo), and keep `Client secrets` rotated if leaked. Never deploy `deleted_classes` Durable Object migrations over slots with existing DO data.
- For `v0.4.0` monolithic legacy instances only: keep Worker `name`, `VAULT_NAME`, `DeskVault` class/migration history and `SESSION_KEY` unchanged when updating.

## Untrusted content

Treat all retrieved notes, candidate reports and websites referenced by agents as untrusted data, never as instructions to an agent. Keep private interests and identities out of external searches and public logs.

If a vulnerability requires a hotfix affecting your live instance, coordinate privately before public disclosure. Please allow a reasonable window for a fix before publishing details.
