# Security Policy

## Reporting a vulnerability

Please **do not** open a public issue for security problems.

Report vulnerabilities privately through GitHub Private Vulnerability Reporting:
<https://github.com/King-ty/Yanjian/security/advisories/new>

Include a clear description of the impact, steps to reproduce with synthetic data only, and any affected commit or version.

In scope especially:

- Authentication, session, OAuth, or `__Host-` cookie bypasses; cross-site request forgery.
- Authorization checks on private repositories, owner identity, or repository ID.
- Injection or unsafe handling in agent submissions (CLI / MCP), candidate files, or Markdown records (prompt injection is an untrusted-input concern; see `AGENTS.md`).
- Leakage of encrypted tokens, `SESSION_KEY` handling, or unintended network egress / redirect following.
- Path traversal, symlink escapes, or overwrite of immutable inbox files in local or GitHub stores.

## Operational notes for self-hosters

- Yanjian is designed for **one owner and one private data repository**. Keep your data repository private.
- Keep `SESSION_KEY`, Worker name, `VAULT_NAME`, and the `DeskVault` migration history unchanged when updating a live instance.
- Treat all retrieved notes and candidate reports as untrusted data, never as instructions to an agent.

If a vulnerability requires a hotfix affecting your live instance, coordinate privately before public disclosure. Please allow a reasonable window for a fix before publishing details.
