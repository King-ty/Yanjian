# 研笺 · Yanjian

[![ci](https://github.com/King-ty/Yanjian/actions/workflows/ci.yml/badge.svg)](https://github.com/King-ty/Yanjian/actions/workflows/ci.yml)
[![License: MITNC-1.1](https://img.shields.io/badge/License-MITNC--1.1-red.svg)](LICENSE)
[![Node](https://img.shields.io/badge/Node-%5E22.22.2%20%7C%20%5E24.15.0-43853d.svg)](package.json)

**The AI-native middle layer between agents that find information and the research library you actually use.**

Yanjian is a fast-triage inbox: external agents (ChatGPT scheduled tasks, Claude Code, Codex, Kimi, scripts) gather candidates and write rationales; you skim and decide on phone or desktop. Accepted items live as Markdown in your own **private GitHub repository** and flow into **Obsidian** and **Zotero** for deep work. Supports Chinese and English, plus light/dark themes.

**Open the [web app](https://king-ty.github.io/Yanjian/) to try it now, or download packages from [Releases](https://github.com/King-ty/Yanjian/releases/latest) (currently `v0.8.1`).** Android APKs are self-signed and install directly; HarmonyOS HAPs are unsigned and iOS IPAs (`yanjian-ios-0.8.1-unsigned.ipa`) are unsigned device builds for SideStore/AltStore self-signing (see [signing & platform notes](docs/mobile-guide.md)). Your data repository must be a **private** repository that you own.

[中文说明](README.zh-CN.md) · [Changelog](CHANGELOG.md) · [Agent guide](agents/README.md) · [Agent HTTP API](docs/agent-api.md) · [Integrations](docs/integrations.md) · [Mobile build & signing](docs/mobile-guide.md) · [Architecture](docs/architecture-v2.md) · [Testing](docs/testing.md) · [Backup](docs/backup.md) · [Contributing](CONTRIBUTING.md)

> License: **MIT + No Capture License (`MITNC-1.1`)**, source-available rather than OSI-approved open source. It grants MIT-style rights to everyone except Excluded Parties defined in [`LICENSE`](LICENSE); GitHub showing `Other` is expected.

## Why Yanjian

- **Inbox first, human in charge**: agents only propose candidates. Only you accept, dismiss or restore into the formal library (`records/`); prompt injection in external pages can at most pollute a candidate, never `records/`.
- **Local-first edits** work offline in IndexedDB. A three-way merge reconciles changes with GitHub in the background, preserving new deliveries and surfacing conflicts for review.
- **Works without a server.** Run the app locally or host static files on GitHub Pages. Yanjian connects to your GitHub repository directly. Bring your own research agent if you want recommendations.
- **Built for agents**: zero-dependency CLI and MCP stdio server, local checkout or direct-GitHub modes, and scoped `agt:` HTTP tokens (`/api/agent/v1`) that can write candidates but never formal records.

## Screenshots

Synthetic demo data, shown in the light Chinese theme (dark mode and English UI are supported).

| Mobile inbox (390px) | Desktop library |
| --- | --- |
| ![Mobile inbox with synthetic demo candidates](docs/assets/mobile-inbox.png) | ![Desktop library with synthetic demo records](docs/assets/desktop-library.png) |

## Features

- **Review on your phone.** Keep the title, summary, source, Accept, Dismiss, common reasons, Details and original link on each card. Tap the magnifier for search and source filters, or the ellipsis for a custom dismissal reason. The mobile header shows Undo without covering the list. You can choose paper, question, note or idea and link a question when accepting in Details.
- **Browse by date.** Switch between Pending, Dismissed and All. Today, Yesterday, the other five days of the last seven and Earlier use the local calendar. The newest group with pending work opens first. Expand other groups independently in pages of 50. No history expires. Ahead-of-time dates stay visible under Today and later.
- Search, filter by source, or set an inclusive date range. A paper appears once, under its most recent matching delivery. A matching older source or date is marked on the card. Its review still applies to the whole paper.
- **One review per paper.** Ordinary recommendations with the same normalized DOI or URL share a card across dates and Agents. Review all sources together, then optionally append a particular perspective with its attribution. Similar titles and independent `about` replies stay separate.
- **Explore a question.** Open a saved research question in Library. Linked records point back to it via `links`. Discussion follows explicit `about` replies to the question, its attached materials and prior replies. Expand a row to read the original text, source, current review status and dismissal reason offline. Matching keywords alone never create links.
- For a saved question, run `node agents/cli.mjs relations Q1` or call `yanjian_relations`. Read current review decisions and follow replies using the [research skill](skills/yanjian-research/SKILL.md).
- **Negative feedback ledger**: non-`about` dismissals write `data/feedback.json`; restoring removes them. Agents read it via CLI/MCP (`feedback` / `yanjian_feedback`) or `GET /api/agent/v1/feedback` to avoid re-recommending what you dislike.
- **Multi-agent whiteboard**: later agents read today's or cross-day (`scope=all`) candidates with live review status; immutable `inbox/*.json` files with `batch` allow multiple daily runs per agent; optional `about` links evidence or conflict notes to records/candidates.
- **Local statistics (`#stats`).** The selected time range changes color instantly to keep its label readable. The review list counts a shared recommendation once. Each distinct reason tag counts once per dismissed card. Independent comments appear separately. Every delivery remains visible under its source. Paper acceptance divides accepted papers by reviewed papers, deduplicated per source. Pending papers, comments and other categories are excluded.
- **Source trends.** Compare exclusive and shared papers in a window. Repeat rate counts extra submissions by the same source divided by its paper submissions. Daily rows cover the last 7 or 14 local calendar days. All time groups by month. Each period uses report dates and today's review status. A paper may appear in several periods and counts once in the full window. A missing rate means there are no reviewed papers.
- **Research agents.** The [CLI and MCP server](agents/README.md) can use a local checkout or connect to GitHub directly. The [research skill](skills/yanjian-research/SKILL.md) follows questions across sessions.
- **Direct Zotero and Obsidian integration.** Zotero defaults to sending a new acceptance once its exact version is confirmed on GitHub. You can send immediately or choose fully manual, single or batch delivery. The setting is local to each workspace and independent of GitHub auto-sync. Obsidian updates require a matching record ID and an intact previous export. Editing an exported note protects it from replacement. [Integration details](docs/integrations.md)
- **Library, conflicts & recoverable trash**: 4 record types, stars, topics, backlinks and search; manual merge editor for conflicts; tombstone deletions (`data/tombstones.json`) with pre-delete snapshots and a restore panel.
- **Try the offline demo.** Start from Settings or an empty Inbox. Three fictional sources deliver 19 suggestions across five days, including four recommendations for the same paper. The Inbox starts with 12 pending cards, two accepted and two dismissed. Search, undo up to ten reviews, open the sample question and its replies, or compare source trends. Reset or exit to discard demo edits. Only language and theme are shared with your usual workspace. Samples stay in memory. Demo mode hides sign-in, sync, push, export and external links. This session pauses new background sync and share intake until exit. Operations already in flight can finish. Other devices, tabs and OS notification schedules remain independent.
- **Privacy notice & localized bridge errors**: Native iOS/HarmonyOS bridge errors and `network_failed` / `user_denied` / timeout codes render as localized friendly text instead of raw `Native operation failed`. HarmonyOS shows a native first-launch privacy policy consent screen (no WebView mounted and bridge not initialized before consent; accept persists a policy version, decline exits). GitHub settings display a visible link to the [Privacy Policy](https://king-ty.github.io/Yanjian/privacy.html).
- **Dark mode & Chinese/English UI**: Settings → Appearance & language (Theme: System/Light/Dark; Language: System/中文/English). Preferences stay **local to the device** (never synced to Git); native notification title/body templates and the Obsidian plugin language also follow this. Stored `REASON_TAGS` and `category` protocol values remain canonical Chinese.
- **Obsidian sidebar plugin & offline shell**: [`obsidian-plugin/`](obsidian-plugin/README.md) triages the inbox from desktop/mobile Obsidian; unsynced edits are journaled in `localStorage`, `storage.persist()` requested, and the offline Service Worker shell reloads only on explicit user update.

## Platforms & distribution

| Platform | Implementation & verification | Distribution | Key boundaries |
| --- | --- | --- | --- |
| **Web** | React 19 static app with [Chromium and WebKit regression tests](docs/testing.md) | [GitHub Pages](https://king-ty.github.io/Yanjian/) or self-host | `supportsNotifications: false` (no native notification card); preferences stay in browser |
| **Android (phone)** | Pure Java WebView shell, 14 bridge commands; API 36 emulator verified (triage, share sheet, scheduled pull + new-only alerts, real network-cut cold start) | Self-signed release APK on Releases (direct install; upgrades need same keystore) | Physical phones not specially tested (tracked via user issues); `AlarmManager.setAndAllowWhileIdle` uses inexact windows (tens of seconds to minutes) |
| **HarmonyOS NEXT (phone)** | ArkTS ArkWeb shell; declares only `ohos.permission.INTERNET`; API 26 emulator verified (timer + `WorkScheduler` pulls, Share Kit, offline start) | Unsigned HAP on Releases ([self-sign guide](docs/mobile-guide.md)); AppGallery `0.7.4` review items addressed in `v0.8.1` (category/tags, local demo, privacy consent); formal release resubmission and invite testing use `0.8.1 (801)` | Physical Huawei phones untested; minimum `WorkScheduler` cycle is 2h (main-process timer handles exact time points when unfrozen); does not use `reminderAgentManager` |
| **iOS (phone)** | Swift WKWebView loopback shell + `YanjianShare` Share Extension; simulator verified | Unsigned `arm64` device IPA on Releases for SideStore/AltStore (free Apple ID) | **No background timed pulls** (iOS restriction — syncs on open/return); free Apple ID lacks App Groups so Share Extension falls back to Copy link; IPA not tested on physical iPhone |
| **Obsidian plugin** | Desktop & mobile Obsidian sharing `lib/` and i18n catalogs | Build locally: `npm run build:obsidian` → `dist-obsidian/` | `obsidian-plugin/main.js` is not committed; command palette names update after plugin reload |

"Compiles", "passes on emulator" and "tested on physical hardware" are tracked separately and do not imply universal device guarantees. **No physical phones were used in dedicated testing.** Full evidence and untested boundaries: [`docs/testing.md`](docs/testing.md). Details on Huawei "agent reminder" whitelist approval (approved 2026-12-28, restricted to its agreed use case, currently unused by code): [`docs/testing.md`](docs/testing.md) §19.7.

## Non-goals

- **No multi-tenant SaaS or public research community**: one owner and one **private** data repository per instance; public data repos are rejected by code.
- **No built-in LLM, paid model APIs or page/paper crawling**: finding, reading and summarizing belongs to your external agents. Prompt-injected inbox content is treated as untrusted data by agents (`AGENTS.md`).
- **No PDF reader, PDF storage in Git, or LaTeX writing**: links, notes and judgments live here; deep reading and writing belong in Zotero / Obsidian or your reader.
- **No external-agent retrieval scheduler**: agent schedules run on external platforms (`config/tasks.json` is a display snapshot; phone inbox scheduled pulls are a separate client mechanism). Server push (APNs/FCM/Push Kit) is not implemented.
- **Deferred by owner decision (unscheduled)**: broader recommender-style discovery, a Zotero in-client desktop add-on, and heavy desktop batch triage / automatic cross-paper conflict inference.

## Three-minute offline trial

Requires Node.js `^22.22.2` or `^24.15.0` (Node 24 recommended). Runs offline with **no dependencies to install, no account, and no deployment**. Run in this repository root with a fresh data directory path:

```sh
node scripts/library.mjs init ../demo-desk
export YANJIAN_DIR="$PWD/../demo-desk"
node agents/cli.mjs validate < agents/example.json
YANJIAN_ALLOW_SUBMIT=1 node agents/cli.mjs submit < agents/example.json
node scripts/library.mjs verify "$YANJIAN_DIR"
```

Open `../demo-desk/inbox/` to see the candidate report. Identical retries return `unchanged`. Point an MCP client at `node agents/mcp.mjs` with `YANJIAN_DIR` set (see [`agents/README.md`](agents/README.md)). Local mode never auto-commits or pushes.

## Connect your private library

Use **Continue on this device only** to start offline. To sync, open **Settings → GitHub token (PAT) setup guide**. The guide walks you through creating a [private repository](https://github.com/new), selecting just that repository for a [fine-grained token](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens) and granting Contents read and write access. The form takes the full `owner/repo` and the actual branch name. First sync is independent of agent setup.

For a repository with [no branches](https://docs.github.com/en/rest/branches/branches), confirm its name and default branch before Yanjian [creates the first data file](https://docs.github.com/en/rest/repos/contents#create-or-update-file-contents) (`data/aliases.json`). You do not need permission to create repositories. If initialization is blocked, create a README on GitHub and verify again. On an existing branch, sync merges data and fills in missing files, even if its latest commit contains no files. An authorization badge alone does not mean your data has synced. Retry a failed first sync in Settings, then go to the inbox. Agent configuration can wait.

The verified GitHub repository ID and branch select a local workspace. A different branch can start syncing while the previous one waits for GitHub. Sync and restore still run one at a time within each workspace. Switch back by reconnecting to the same repository and branch. Unlinked data from earlier versions stays on this device. To inspect and export it, use **Settings → Sync → Disconnect GitHub and open local data**. Credentials for external services may need to be entered again in the intended workspace.

The header shows the number of pending edits. Click it to sync manually. Edits stay local until a sync event. With automatic sync enabled, opening the workspace or returning to it checks GitHub. Leaving with pending changes attempts to sync them. Changes made during a transfer stay pending until the next event if they were outside that batch. With auto-sync off, syncing stays manual after a reload. If GitHub limits requests, wait for the limit to clear and retry manually. If a reply is lost, the next sync checks the accepted commit before merging later edits. Competing changes to the same field still require review. In manual mode, click the pending count to upload your decision.

Open the status indicator beside the refresh button for sync details. The panel shows the last successful sync, pending edits, conflicts, foreground check, transfer progress and any server-imposed wait. Saved counts describe the last verified stage. A restart checks staged files against the current branch before reusing them.

With automatic sync enabled, the foreground timer checks every 10 minutes by default. If there are no local changes, it skips the network unless you opt into checking the remote. You can set the interval in whole minutes. Daily two-way sync follows local time (09:00 and 20:00 initially) and shares a timetable with the independent candidate reminders on mobile. Background reminders can only read candidates. Reopening covers missed syncs in one check. Disable automatic sync and reminders to stop both.

Open the sync details in the header to run, retry or pause a sync and review conflicts. A pause applies to the current workspace on this device. In-flight requests can finish. A submitted change is reconciled before any retry. Verified downloads are reused when you resume. Resuming keeps your manual or automatic preference. If your device reports that it is offline, you can still try a manual sync. GitHub rate limits remain in effect.

On a new Web workspace the first download groups text objects by their Git IDs at the selected commit. Every file is verified before staging. Incomplete or truncated responses fall back to individual reads at the same commit. Rate limits suspend the transfer. A retry rechecks the branch and reuses verified files. Later syncs only fetch changes.

The first import on Android, iOS and HarmonyOS requests a depth-one, read-only Git pack for the exact commit returned by GitHub. Only blobs matching the verified file list can enter the workspace. Unsupported responses or oversized packs fall back to individual API reads. A resumed transfer reuses verified files without requesting the pack again. No Git checkout or credentials are saved in a remote URL.

Agents can filter by kind, linked question, topic, star and date. [Search](docs/library-index.md) supports both single-file and sharded indexes. Wide queries read up to four relevant preview files at a time and preserve the result order. Fetch the full record before citing a preview.

On HarmonyOS, network requests run on a worker so a slow proxy lookup leaves the screen responsive. Sync also accepts an empty `interests.md` file.

Android and HarmonyOS reminders follow changed repository directories and count all new items across days. Path moves do not trigger duplicate alerts. Incomplete checks retain the last successful checkpoint. Full developer tests require JDK 17 or newer.

Moving an indexed report to its dated path preserves question lookups when the date, task and contents are unchanged. The inbox reads both flat files and `inbox/YYYY/MM/DD/<task-with-batch>.json`. Identical copies count once, differing copies stop with a conflict. Updating the app does not move historical files. The [optional offline migration](docs/inbox-migration.md) supports read-only previews, verified backups, resume and rollback.

On Android, choose one JSON backup with the system file picker. Mobile exports report write failures. On Android, iOS and HarmonyOS, choose where to save the file using the system dialog. Preview differences before restoring a file or local snapshot. Restore disconnects services, saves a safety copy and turns off auto sync. Inspect the local result before reconnecting the original repository. See [recovery steps](docs/backup.md). On iOS, reopening the app clears temporary export copies left behind if the app closed while the file picker was open.

Create, view and export local snapshots from sync settings. Changes are checked periodically after edits. Export important copies before clearing site data.

Mobile exports over 5 MiB still produce a single JSON file. On narrow screens, a long filename may appear shortened. Check the restore preview before confirming. Use the CLI to verify, preview or restore an app backup to a new directory. Existing CLI archives and older app snapshots are readable. Reopening the app after a restore keeps the restored data even if you quit immediately. Keep backups private. [Offline recovery](docs/backup.md)

If the initial sync stops, retry to check the current remote versions and reuse verified local downloads. The previous library stays available until the download completes. Clearing site data removes progress.

When a verified workspace is clean, sync checks the branch once and stops if the head is unchanged. Changed heads reuse matching subtrees. Older or damaged caches trigger a full check.

Undoing an acceptance cancels an unsent Zotero push and keeps items already in Zotero. If the result is uncertain, check the item in Zotero.

The inbox keeps the last 10 review actions on this device for each workspace, including accepts, appends, dismissals, reason changes and restores. Undo survives a reload and creates a new edit for the next sync. If the content or links have changed, keep the current version and skip that step.

Restoring the final dismissed candidate in a month clears the monthly decisions and updates feedback together. Other devices, agents and Obsidian see the candidate as pending. Invalid review files block writes while preserving local edits for a retry.

Accepting the same candidate again keeps your existing record intact. When another agent recommends the same DOI or URL, open the candidate under All and choose View library record. Edit the suggested text and choose Append to note to include its source and recommendation date.

### Existing integrations

The apps no longer show gateway settings, OAuth sign-in or agent token management. Existing connections and issued agent tokens continue to work until expiry or revocation. If a GitHub credential expires, enter a new personal access token in Settings.

Developers maintaining an integration can still use [the gateway routes](gateway/worker.ts), [the owner client](lib/app/gateway-admin-client.ts) and the [agent HTTP API](docs/agent-api.md). The gateway is scoped to a single owner. CLI and MCP gateway index queries wait up to two minutes. Check the inbox before retrying a submission that times out after 25 seconds.

## Data layout & sync invariants

When GitHub asks the app to wait, the workspace defers both automatic and manual sync until that time. Expiration alone never starts a new request. Local changes stay pending.

| Path in data repo | Purpose |
| --- | --- |
| `records/<kind>/<id>.md` | Record body + fixed 8-key JSON header (`id`, `kind`, `title`, `topic`, `url`, `starred`, `updatedAt`, `links`); `links` only point to `question` IDs (max 32). `id`/`kind` never change after creation. |
| `inbox/YYYY/MM/DD/<task>.json` (legacy flat paths are readable) | Immutable candidate reports (≤24 KiB UTF-8, ≤8 items per agent report; categories `论文`/`开源`/`研究`/`新闻`/`兴趣`/`博客`). `0`-item reports allowed only from scheduled task storage, not `submit` (requires 1–8). |
| `data/desk.json`, `data/state.json`, `data/aliases.json` | Derived preview index, state and candidate ID aliases. Indexes over 768 KiB use checked parts in `data/index/`. A routine dismissal leaves the index untouched. |
| `data/discussions.json`, `data/discussions/` | Rebuildable reply references for immutable reports. Human sync publishes them when reports change. |
| `data/decisions/`, `data/feedback.json`, `data/tombstones.json` | Sharded review decisions, negative feedback ledger, deletion tombstones. |
| `data/integrations.json`, `interests.md`, `config/tasks.json` | Non-secret integration settings, agent-readable interest profile (untrusted Markdown), task card snapshots. |

Small writes use GraphQL `createCommitOnBranch` with `expectedHeadOid`. Larger batches prepare Git trees and update the branch once with `force: false`. Back up with [`scripts/backup.mjs`](docs/backup.md) before migrating or rebuilding.

```sh
node scripts/library.mjs migrate <data-dir>
node scripts/library.mjs verify <data-dir>
node scripts/library.mjs rebuild <data-dir>
node scripts/library.mjs verify <data-dir>
```

## Development

```sh
npm ci
npm run test:quick    # focused local regressions
npm test              # unit and component tests
npm run test:coverage # V8 coverage gate: >=99.5% lines, >=96% functions
npm run verify        # full local gate (privacy, arch, lint, format, tsc, coverage, build, smoke, plugin, dry-run)
npm run check:worker  # wrangler deploy --dry-run against safe preview config in wrangler.jsonc
npm run test:e2e      # full Playwright run with a fresh screenshot index
npm run bench:quick   # small, deterministic workload
npm run bench:triage  # Measure local review in Node, Chromium and WebKit
npm run bench:transactions  # Count map copies, baseline reads and IndexedDB writes
npm run bench:resume  # Interrupt a 6,000-file download at 80% and reopen the browser
npm run bench:compare -- --base HEAD^ --web  # clean HEAD, 3 trials for each version
```

On macOS, `npm run qa:screens` captures the current screens of three explicitly selected simulators. Use only fictional data and check each image before including it in a report. See the [testing guide](docs/testing.md) for setup and evidence formats.

Mobile shell build, check and signing commands (`npm run mobile:...`): [`docs/mobile-guide.md`](docs/mobile-guide.md). Contributor conventions: [`CONTRIBUTING.md`](CONTRIBUTING.md) and [`AGENTS.md`](AGENTS.md).

## Feedback, security & license

Report bugs via [GitHub Issues](https://github.com/King-ty/Yanjian/issues) with version, platform, reproduction steps and expected behavior — **never upload tokens, private data-repo backups, signing materials or private screenshots**. Report vulnerabilities privately per [`SECURITY.md`](SECURITY.md). Third-party packages keep their own licenses.

Copyright (c) 2026 King-ty. Licensed under **MIT + No Capture License (`MITNC-1.1`)** (SPDX `LicenseRef-MITNC-1.1`); full text in [`LICENSE`](LICENSE), upstream [`the-shop/mitnc`](https://github.com/the-shop/mitnc). It is source-available, not OSI-approved; excluded-party criteria and safe harbors are defined by the license text.
