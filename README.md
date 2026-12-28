# 研笺 · Yanjian

[![ci](https://github.com/King-ty/Yanjian/actions/workflows/ci.yml/badge.svg)](https://github.com/King-ty/Yanjian/actions/workflows/ci.yml)
[![License: MITNC-1.1](https://img.shields.io/badge/License-MITNC--1.1-red.svg)](LICENSE)
[![Node](https://img.shields.io/badge/Node-%5E22.22.2%20%7C%20%5E24.15.0-43853d.svg)](package.json)

**The AI-native middle layer between agents that find information and the research library you actually use.**

Agents gather candidates. You quickly triage them on your phone or desktop. Accepted knowledge lives as Markdown in your own private Git repository, ready to flow into **Obsidian** and **Zotero**.

[中文说明](README.zh-CN.md) · [Agent guide](agents/README.md) · [Agent HTTP API](docs/agent-api.md) · [Integrations](docs/integrations.md) · [Architecture](docs/architecture-v2.md) · [Testing](docs/testing.md) · [Backup & restore](docs/backup.md) · [Contributing](CONTRIBUTING.md)

> License notice: Yanjian is source-available under the **MIT + No Capture License (`MITNC-1.1`)** — MIT-style permissions for everyone except Excluded Parties defined in [`LICENSE`](LICENSE). See [License](#license).

## Why Yanjian

- **Inbox first, human in charge.** Agents propose candidates with reasons and sources; only you decide what enters the formal library (`records/`). Agents never write directly to accepted records.
- **Local-first on IndexedDB, private Git repo as source of truth.** Taps respond instantly offline; edits queue locally, merge three-way with remote changes, and batch into non-force GitHub GraphQL CAS commits (`expectedHeadOid`). Real conflicts are kept in a persistent review list instead of silently overwriting anything.
- **Zero model cost, tiny footprint.** Yanjian calls **no LLM APIs**, runs **no crawler or scheduler of its own**, and needs **no database server, vector store or Durable Object**. Browsing and triage run 100% in the browser on **GitHub Pages** (or any static host); a tiny optional Cloudflare Worker + Workers KV handles GitHub OAuth code exchange and scoped Agent HTTP routes.
- **Built for agent clients.** Zero-dependency CLI and MCP stdio server, direct-to-GitHub mode for hosted agents, or scoped `/api/agent/v1` HTTP tokens (`agt:`) stored in KV as hashes only.

## Live demo topology (owner's deployment)

- **Web app**: `https://king-ty.github.io/Yanjian/` (GitHub Pages, strict meta CSP, offline Service Worker shell with user-triggered update prompt).
- **Mobile packages & releases**: <https://github.com/King-ty/Yanjian/releases/latest> (currently `v0.8.0`) — self-signed Android release APK, unsigned HarmonyOS HAP, unsigned iOS device IPA (for SideStore/AltStore) and `SHA256SUMS.txt`.
- **Slim gateway Worker**: `https://research-desk.yanjian-lab.workers.dev` (slim gateway router, OAuth PKCE exchange, `/auth/agent-tokens` self-service management, `/api/agent/v1/*`; `research-desk` is the historical Worker slot name — the code repo is now `King-ty/Yanjian`).
- **Private data repository**: owned by each individual deployer; never committed to this public repository. Yanjian requires data repositories to be **private**.

## Screenshots

Screenshots below use **synthetic demo data**, not a real user's library (shown in the light Chinese theme; dark mode and English UI are also supported).

| Mobile inbox (390px) | Desktop library |
| --- | --- |
| ![Mobile inbox with synthetic demo candidates](docs/assets/mobile-inbox.png) | ![Desktop library with synthetic demo records](docs/assets/desktop-library.png) |

## Features

- **Mobile-first review inbox (default landing tab)**:
  - 320–430px layout without horizontal overflow, collapsed task cards drawer, one-tap dismiss/restore with undo, reason chips (`不感兴趣`, `无新意`, `已看过`) plus a custom free-text reason input on cards, and review dialog to accept into 4 kinds (`paper` / `question` / `note` / `idea`) with question linking.
  - Local cross-page filter tabs (`待确认` / `已收录` / `已忽略` / `全部`), task & clean `Agent · <source>` filters, keyword search, and windowed rendering (50 items per page with "Load more") so large libraries stay fast on phones.
- **Cross-day, cross-agent URL/DOI strong deduplication**:
  - Canonical keys normalize tracking parameters (`utm_*`), `www`/trailing slashes, arXiv `abs`/`pdf`/`html` and version URLs (all mapped to `/abs/<id>`), and DOIs (`doi:` / `doi.org`, case-insensitive).
  - Deduplicated status projection: re-submissions of an already-accepted source resolve to `accepted` (pointing to the existing record), and re-submissions of a dismissed source resolve to `dismissed` with saved reason (legacy stored feedback keys are also bridged to the current canonical key). Only strong URL/DOI keys deduplicate — similar titles with different URLs are never auto-merged. Accepting a non-`about` candidate whose strong key already exists in the library reuses the existing record instead of creating a duplicate (unless an explicit different `kind` is chosen). In the web/plugin triage inbox, pending non-`about` candidates sharing the same strong key fold into one card listing each source's rationale (accept/dismiss settles the group together); `about` reviews never fold, and the agent-facing `/inbox` whiteboard stays un-folded.
  - Cross-review candidates carrying `about` are **not** auto-swallowed by URL-level dedup: they stay `pending` until reviewed by their own candidate ID, and dismissing one never writes URL-level negative feedback (`key: ""`) that would suppress the original source. Pre-submit dedup checks via `check` tool or `POST /api/agent/v1/check` (scans formal library, negative feedback, and the latest 12 inbox report files across days — not just UTC today or the first 50 items).
- **Built-in local statistics page (`#stats`, 5th bottom-nav tab)**: computed instantly from locally synced data (no network, no scoring, no LLM). Shows dedup-aware overview and per-source accepted/dismissed/pending counts with **decided accept rate** (`accepted / (accepted + dismissed)` — unreviewed items never count as negative feedback), dismissal reason tag distribution, ignore latency buckets (report date → dismissal date in days), `about` cross-review outcomes, and starred/question positive-signal pool size; switchable 7d / 14d / all-time windows. Hash `#stats` works offline once its lazy chunk has been cached.
- **Negative feedback ledger**: non-`about` dismissals write `data/feedback.json` (with optional reason tags and URL key) alongside `data/state.json` / decisions; restoring removes negative feedback. Agents read it via `feedback` CLI/MCP tool (`yanjian_feedback`) or `GET /api/agent/v1/feedback`.
- **Multi-agent whiteboard & collaboration hints**:
  - Later agents read today's (or cross-day `scope=all`) candidates across sources with live review status via `inbox` / `yanjian_inbox` or `/api/agent/v1/inbox`.
  - Optional `batch` (1–8 chars) lets the same agent submit multiple times a day without filename collisions; immutable files `inbox/<date>-agent-<slug>[-<batch>].json`; content-identical retry returns `unchanged`, different content at same path is refused (`409`).
  - Optional `about` field attaches cross-review / supplementary evidence / conflict flags pointing to an existing record or candidate ID (hash formula unchanged for items without `about`).
- **Three agent integration channels**:
  - Local CLI (`agents/cli.mjs`) & MCP stdio (`agents/mcp.mjs`) over a local checkout (`YANJIAN_DIR`) or direct GitHub mode (`YANJIAN_REPO`, `YANJIAN_REPO_ID`, `YANJIAN_GITHUB_TOKEN`), or **HTTP gateway mode** (`YANJIAN_GATEWAY_URL` + `YANJIAN_AGENT_TOKEN`) against `/api/agent/v1`.
  - Scoped HTTP `/api/agent/v1/*` with `agt:` tokens minted in **Settings → Agent 接入与口令管理** (or `node scripts/agt-token.mjs`), plus a one-click copyable AI onboarding prompt. Details: [`docs/agent-api.md`](docs/agent-api.md).
  - **Long-running research handoff skill**: [`skills/yanjian-research/SKILL.md`](skills/yanjian-research/SKILL.md) teaches local/checkout agents to read a `question` record's `links` records, chained `about` reviews, review statuses and dismissal reasons directly from the private data repo, and (only when authorized) submit `about` candidates back. Zero new storage format or gateway route.
- **Browser-direct Zotero & Obsidian integration** (Settings sections; details in [`docs/integrations.md`](docs/integrations.md)):
  - **Zotero**: numeric User ID + API Key stored in browser `CredentialPort`; auto-paginated collections dropdown; optional `autoPush` on accept; pre-push dedup via short-title recall + strict client-side DOI / `Yanjian-ID` / URL matching; idempotent `Zotero-Write-Token` and `If-Unmodified-Since-Version` conflict safety; `zotero://` links. Pushes never roll back saved Yanjian records on failure.
  - **Obsidian Git (GitHub private vault)**: dedicated vault fine-grained PAT in `CredentialPort`; enforced `private` + non-archived + exact `full_name` + numeric `repoId` checks; standard YAML frontmatter + `[[研究问题]]` wikilinks written via non-force `createCommitOnBranch`; only overwrites files containing matching `yanjian_id` (colliding user notes get a separate filename); `obsidian://` deep links.
- **Built-in lightweight library, conflict review & recoverable deletions**: 4 record types, stars, topics, question links/backlinks, search, manual merge editor on conflicts, tombstone deletions (`data/tombstones.json`) with「最近删除（可恢复）」panel and automatic pre-delete backup snapshot.
- **Dark mode & Chinese/English UI (local-only preferences, never synced to Git)**: Settings → Appearance & language offers Theme (System / Light / Dark) and Language (System / 中文 / English), applied before first render to avoid white flashes; native mobile background inbox notifications also localize their title and body templates (bridge command count stays 14). Preferences are stored only on the device and never written to your private Git data repo. The bundled Obsidian plugin also has its own language setting (defaults to following Obsidian’s interface language; command palette names update after plugin reload). For data-contract compatibility, stored `REASON_TAGS` values and candidate `category` fields remain canonical Chinese values — only displayed labels translate.
- **Built-in Obsidian sidebar plugin**: `obsidian-plugin/` (desktop & mobile Obsidian; `npm run build:obsidian` outputs ready-to-install `dist-obsidian/main.js` + `manifest.json`) for browsing inbox, accept/dismiss/restore, opening local notes and submitting current note to Yanjian. See [`obsidian-plugin/README.md`](obsidian-plugin/README.md).
- **Durability & offline shell**: unsynced edits mirrored in a `localStorage` journal (recovers if IndexedDB is wiped) + `navigator.storage.persist()` + static-shell Service Worker (`web/public/sw.js`) that never intercepts cross-origin API calls and only reloads on explicit user update action.

## Non-goals

- **No multi-tenant SaaS or public research network.** Each deployment serves one owner (`OWNER_ID`) backed by one private repository. Public data repositories are rejected on purpose.
- **No built-in LLM, paid model APIs, or retrieval/crawling.** Finding papers, reading pages, and writing summaries is the job of your external agents.
- **No PDF reader, PDF storage, or LaTeX writing environment.** Yanjian stores links, structured notes, and your judgments; deep reading and writing belong in Zotero, Obsidian, or your reader of choice.
- **No built-in external-agent retrieval scheduler.** Agents' collection schedules run on external platforms; task cards in `config/tasks.json` are display snapshots. (Phone-side inbox scheduled pulls and local notifications are a separate mechanism — see the mobile section below.)

## Release history and current roadmap (latest `v0.8.0`)

`0.5.0` established the baseline topology still in use (a pre-1.0 release): the **local-first web app on GitHub Pages + slim compatibility gateway** is live and verified in production, and legacy monolithic Worker code has been retired from the repo (v1 data format stays compatible). Data contracts (`records/*.md` 8-key format, immutable `inbox/*.json`, `library.mjs verify`) are kept stable; final 1.0 stable-API commitment is reserved for after real-world usage of this topology.

`0.5.1` is a dedup/triage hardening patch on the same data contracts: arXiv `/html/` canonicalization with legacy feedback-key bridging, `about` cross-review items kept visible in triage without polluting URL-level feedback, strong-key reuse on `accept` to avoid duplicate formal records, and bounded cross-day `/check` inbox scanning.

`0.5.2` adds triage ergonomics on the same data contracts: pending non-`about` candidates for the same canonical source fold into one card in the web/plugin inbox (per-source rationales preserved and settled together on accept/dismiss), a local-only **Statistics** page (`#stats`, fifth bottom-nav tab) computing per-source decided accept rates, dismissal reason distributions, dismissal latency and positive signals without network or LLM, plus aligned MCP/CLI `feedback`/`check` tool descriptions matching `key: ""` and `about` semantics.

`0.6.0` adds phone-only native shells for HarmonyOS NEXT, Android, and iOS on the same data contracts: packaged offline Vite bundle + 10-command native bridge, native secure credential storage (Asset Store / Keystore / iOS Keychain, tokens never in WebView `localStorage`), native modal OAuth with shared `exchangeOAuthCode` and zero gateway changes, local-first IndexedDB sync, and manual link + system share intake into `agent-share` inbox candidates. Verified on three simulators (real OAuth login, triage commits, link shares, persistence, and real offline cold start on HarmonyOS/Android); physical devices are intentionally untested (real-device issues are handled via user issue reports). Web behavior and Worker are unchanged.

`0.7.0` first introduced local phone notifications; **`v0.7.3` reworks them into user-chosen daily time points with notify-only-on-new** (replacing foreground-sync banners, blind daily alarms, and periodic polling): the bridge still has **14 commands** with `notifications.configureWatch` handling `{enabled, times, includeTitles, runNow?, repo, labels?}` (`labels` added in `v0.8.0` passes localized notification title and body templates; when omitted, native falls back to the current language's default template). Settings shows a **「通知与定时拉取」** card: a daily pull toggle (default on), editable daily time points (default `09:00` and `20:00`, **1–5** `HH:MM` points, add/remove/dedup/sort), an opt-in title switch (off by default so lock screen shows count-only), and a **立即拉取一次 (pull once now)** button. The native runner fetches only the private repo `inbox/` file listing over HTTPS (read-only GET, `User-Agent` set, no redirects), builds a baseline silently on first run, computes new items from immutable filename set differences (counting `items.length`, up to 12 files fetched in detail), and notifies **only when new candidates exist and the app is not in the foreground**; notification body defaults to count-only (`新增 N 条候选…`) with up to 2 titles if `includeTitles` is opted in; baseline advances **only after successful notification post** (or on `no-new` / `foreground-no-notify` where nothing needs reminding — never silently losing reminders when permission is off). Schedulers per platform: **Android** uses one system `AlarmManager.setAndAllowWhileIdle` alarm per time point (each firing reschedules **only its own slot** to tomorrow via `scheduleSingleTimeFromPrefs`, then triggers a one-shot `JobScheduler` background pull; `BOOT_COMPLETED` restores all alarms; `scheduledCount` is read back via `PendingIntent.FLAG_NO_CREATE`; normal permission `ACCESS_NETWORK_STATE` is required by `JobScheduler` network constraints; because `setAndAllowWhileIdle` is **inexact**: Android assigns a batching delivery window (measured via `dumpsys alarm`: `window≈96s` for an alarm ~3 min ahead and `window≈276s` for one ~7 min ahead; emulator pulls ran at `+96.6s` and at the window end `+276.6s`) and delivers within that window — minute-scale jitter of tens of seconds to several minutes, which is fine for twice-a-day digests but not a second-precise alarm); **HarmonyOS** combines an in-process timer to the next time point with catch-up on cold start / return-to-foreground (`rearmTimepointsIfNeeded` catches up any missed `nextTriggerAt` and realigns the timer) plus a system `WorkScheduler` fallback window (`InboxWatchWork` `WorkSchedulerExtensionAbility`, official minimum cycle **2 hours**, running in a separate `:workScheduler` process — does not depend on agent-reminder quota); on the emulator the timer fired on time while backgrounded (measured start at `T1 + 28ms`), though deep OS suspension/process kill can defer main-process JS timers until thaw or the next `WorkScheduler` window. Cross-process baseline (`knownInboxNames`), foreground heartbeat and last-check status live in an atomic shared JSON state file in `filesDir` (with a pre-notification re-read dedup pass) so the main and `:workScheduler` processes never double-notify due to stale `preferences` caches. **iOS** cannot run timed client-side pulls in background and reports `unsupported-background-check` (UI disables the schedule controls honestly and schedules no fake alarms; opening or returning to the app still auto-syncs without extra banners). Tapping a notification deep-links to `#inbox`. Web (`supportsNotifications: false`) never renders the notification card and has zero behavior change. **Server-side remote push (APNs / FCM / Push Kit) is still not implemented.** Also included since `0.7.0`: native **iOS Share Extension** (`YanjianShare`) and cross-app system share sheets on all three platforms.

`v0.7.4`–`v0.7.5` tightened HarmonyOS permissions and triage ergonomics: HarmonyOS `module.json5` keeps only `ohos.permission.INTERNET` (dropping unused `PUBLISH_AGENT_REMINDER`), a public privacy policy page was added, dismiss reasons were simplified to 3 tags plus custom input, iOS IPA builds strip debug symbol paths, the `skills/yanjian-research` handoff skill was added, and QA repository coordinates were externalized under the privacy gate.

`v0.8.0` adds dark mode and a Chinese/English UI, an Obsidian plugin language setting, and localized native notification `labels` templates on the same data contracts (see the feature list above), and fixes a first-connect sync edge case where an empty local base cache could trigger an unnecessary derived `desk.json` commit.

Deferred by owner decision (no scheduled milestone; still deferred as of `v0.8.0`):

- **Broader / recommender-style recommendation mechanisms**: whether to generalize discovery beyond external-agent sourcing + interest profile + feedback ledger. Yanjian remains an LLM-free middle layer.
- **Zotero desktop client internal plugin**: current Zotero integration is the verified **browser-direct push** (collections, dedup, autoPush, deep links), not an add-on running inside Zotero's UI.
- **Desktop power-user polish**: side-by-side rationale comparison across agents and explicitly controlled batch organization actions. Cross-paper evidence conflict computation itself runs in external agents (Yanjian surfaces their `about` hints and links).

### Phone native apps (iOS / Android / HarmonyOS NEXT — no desktop app)

Native phone shells are implemented and verified on simulators for all three platforms (source in repo). Since `v0.6.0`, GitHub Releases attach a **self-signed Android release APK** (installable directly on Android phones after allowing unknown-sources installs; future updates must be signed with the same keystore) and an **unsigned HarmonyOS HAP** (sign locally before installing — see signing notes below). **App store status (as of 2026-12-28)**: Huawei AppGallery formal release (full rollout) and public testing tracks were submitted for `0.7.4 (704)` and are still under review (not yet downloadable from the store; the formal release is configured to publish automatically upon approval). Huawei's agent-reminder service capability whitelist was approved on 2026-12-28 (restricted by the review decision to the agreed study-reminder use case), but current notifications use `WorkScheduler` plus local notifications and neither use nor declare that permission. iOS releases up to `v0.7.1` shipped simulator-only `.app` builds; **`v0.7.2` adds an unsigned device-only `arm64` `.ipa`** for SideStore/AltStore re-signing (no signed App Store/TestFlight binary is shipped, and no paid developer account is required — see the free iOS section below). The GitHub Pages mobile web app remains fully functional on its own and supports Safari Add to Home Screen.

- **Shared UI + native thin shells**: reuses the existing React 19 components, `AppFacade`, `SyncEngine` and IndexedDB store, packaged into an offline `dist-mobile/` bundle (`mobile/` entry + `vite.mobile.config.ts`, strict CSP `connect-src 'self'`, no inline scripts). Each native shell (`apps/mobile/`) is a small host + one JS↔native bridge (`window.YanjianNative.postMessage` + `yanjian-native-result` event, 14 narrow commands in current source — the original 10 plus 4 `notifications.*` commands added in `0.7.0`):
  - **HarmonyOS NEXT** (`apps/mobile/harmonyos/`): ArkTS Stage ArkWeb shell loading virtual `https://yanjian.local` via `onInterceptRequest` from `rawfile/web`; tokens in **Asset Store**; declares only `ohos.permission.INTERNET` (since `v0.7.4` — unused `PUBLISH_AGENT_REMINDER` was removed so a debug profile without restricted ACL permissions passes install-time permission grant checks on retail phones).
  - **Android** (`apps/mobile/android/`): pure Java WebView shell (`app.yanjian.mobile`, minSdk 26, targetSdk 36, declares `INTERNET`, `ACCESS_NETWORK_STATE` (required by JobScheduler network constraint), `POST_NOTIFICATIONS` and `RECEIVE_BOOT_COMPLETED` permissions, cleartext disabled) loading `https://yanjian.local` via `shouldInterceptRequest` from app assets; tokens encrypted with **Android Keystore (AES/GCM)**; supports real `ACTION_SEND` share intents.
  - **iOS** (`apps/mobile/ios/`): Swift WKWebView shell (Xcode project `YanjianMobile.xcodeproj` committed; `SceneDelegate` scene lifecycle) served by an in-app static HTTP server on a BSD socket bound to **`127.0.0.1`** (`http://127.0.0.1:48217`, secure loopback context with stable origin for IndexedDB; kernel-verified unreachable from LAN IPs). Tokens in **iOS Keychain**. Embeds native Share Extension target `YanjianShare` (`app.yanjian.mobile.ShareExtension`).
- **Local-first & credentials**: first render uses `void facade.start()` so cached IndexedDB inbox renders immediately while sync runs in background. Synchronous `CredentialPort` wraps native storage via preload-to-memory + serial write-through queue (`remembered: false` stays in memory only and clears the native slot). Tokens never land in WebView `localStorage`.
- **OAuth with zero gateway changes**: native full-screen modal WebView loads GitHub OAuth and intercepts the existing Pages callback URL (`https://king-ty.github.io/Yanjian/auth/callback`) without loading Pages, then native HTTP calls `/auth/oauth/exchange` with fixed `Origin: https://king-ty.github.io` (`oauth.exchange` narrow command). Shares pure `exchangeOAuthCode` with the web callback page; PKCE/state validation stays strict. Requires the OAuth GitHub App to be installed on your private data repository for `ghu_` OAuth tokens to access that repo (GitHub App installation scope rule — or connect via PAT).
- **Sharing into Inbox (never direct formal records)**: in-app link dock accepts pasted URLs and writes `agent-share` immutable `inbox/*` candidate reports (`source: "share"`) via `createImmutableInboxFile` (never direct formal records). System share intake is implemented and simulator-verified on all three shells:
  - **iOS native Share Extension** (`YanjianShare`, bundle id `app.yanjian.mobile.ShareExtension`): appears directly in the iOS system share sheet. It extracts `https://` links from URL/text attachments into an **App Group (`group.app.yanjian.mobile`) shared file queue** (`flock` cross-process lock + atomic JSON write, dedup, max 100 items — no extension network calls and never force-opens the host app). The main app's native `share.consume` drains that queue together with in-memory `sharedUrls` and returns the unchanged `{ urls, texts }` contract, so the existing `agent-share` pipeline consumes it with zero TS contract changes. `yanjian://` custom URL scheme also remains supported.
  - **Android**: `ACTION_SEND` (`text/plain`) handled in both `onCreate` (cold start) and `onNewIntent` (`singleTask` warm delivery). Verified on an emulator by opening the real system Sharesheet and tapping 研笺 (plus `Just once` on AOSP `ResolverActivity`) via in-emulator touch for both warm and force-stopped cold-start cases, landing `agent-share` in the QA repo.
  - **HarmonyOS NEXT**: `sendData` skill declares **`utd`** (`general.text` and `general.hyperlink` with `maxFileSupported: 1`; Share Kit does not match bare MIME `type`) and `MobileHost` parses via **`systemShare.getSharedData(want)`** (`@kit.ShareKit`). Verified from Huawei Browser's system Share Kit panel tapping 研笺 under 全部. Warm background shares auto-submit immediately on arrival (`mobile/main.tsx` drains on `yanjian-share-arrived`/`pageshow`/`visibilitychange` with an in-flight lock so a background-frozen `setInterval` never stalls delivery); both warm and force-stopped cold-start shares landed in the QA repo without touching the screen afterwards.
- **Local notifications (phone native shells only — local notifications, not remote push; full `v0.7.3` contract and mechanism detailed above)**:
  - Settings card **「通知与定时拉取」** renders only on native shells (`supportsNotifications: false` on web hides it): system notification permission status + request button, scheduled-pull toggle (`watchEnabled`, default on), 1–5 `HH:MM` time points (default `09:00` / `20:00`), optional title-display toggle (default off), and a **立即拉取一次 (pull once now)** button. The native runner performs read-only `inbox/` listing diffs and notifies only when new candidates exist and the app is not in the foreground (deep link `#inbox`); no post-sync foreground banners.
  - **Android**: NotificationChannel `yanjian_inbox`, one inexact `AlarmManager.setAndAllowWhileIdle` alarm per time point (delivery window of tens of seconds to minutes) triggering a one-shot `JobScheduler` background pull (rescheduling only its own slot via `scheduleSingleTimeFromPrefs`) + `BOOT_COMPLETED` restore; system `force-stop` clears alarms (OS behavior) and next app launch restores them.
  - **iOS**: iOS does not allow ordinary apps to run timed network pulls in background, so `configureWatch` honestly returns `reminderMode: "unsupported-background-check"` (`watchScheduled: false`; UI disables schedule/times/run-now controls with an explanation and **schedules no `UNCalendarNotificationTrigger` fake alarms**). Opening or returning to the app still auto-syncs; `postLocal` remains available but is not used for scheduled background pulls.
  - **HarmonyOS NEXT notifications**: since `v0.7.3` uses **user-chosen daily time points + new-only alerts** (`notificationManager.publish`, `SERVICE_INFORMATION` slot, deep link `#inbox`) via an in-process timer plus foreground/cold-start catch-up (`rearmTimepointsIfNeeded`) and a system `WorkScheduler` extension fallback window (cross-process baseline dedup via atomic shared JSON in `filesDir`) — **no `reminderAgentManager` and no `PUBLISH_AGENT_REMINDER` (since `v0.7.4` only `INTERNET` is declared)**. Emulator-verified end to end (`WorkScheduler` `:workScheduler` process pull + lock-screen screenshot, cross-process baseline dedup, on-time background time-point firing, `no-new` producing no notification). Physical Huawei phone delivery and background wake-up policy remain untested (no physical phone connected during verification).
  - All three were verified on dedicated emulators/simulators (details and pitfalls in [`docs/testing.md`](docs/testing.md) §8). Tapping notifications routes to `#inbox`. Remote APNs/FCM/Push Kit push is **not** part of this phase.
  - Verified on dedicated emulators/simulators against an isolated synthetic QA private repo: HarmonyOS NEXT API 26, Android API 36, iOS 27.0 — real compilation & install, real one-click GitHub OAuth login into native secure storage with persistence across force-stop restart, PAT repo sync & cross-review cards, dismiss commits touching only `data/decisions`/`data/feedback.json` (never `inbox/`, `records/`, `desk.json`), link-share `agent-share` creation, and offline cold start with real network cut on HarmonyOS and Android. Non-QA iOS `.app` is asserted to compile out and return HTTP 405 on the QA eval endpoint.
  - Not tested / not closed yet: **no physical phones were touched** (including notification delivery, permission prompts and background relaunch on physical hardware) — by owner decision there is no dedicated real-device QA phase; real-device compatibility issues are tracked via GitHub issues reported by users. Remote server push (APNs / FCM / Push Kit) is not implemented. iOS simulator true network-cut offline cold start is **not closed** (iOS Simulator Airplane Mode does not cut simulator `URLSession` traffic, and Mac host Wi-Fi was deliberately left untouched); Cross-app system share sheet intake on physical phones is likewise untested (simulator-only). iOS ships no App Store/TestFlight pre-signed binary; public-release HarmonyOS HAPs are unsigned and require self-signing per the instructions below (or AppGallery distribution). `v0.7.1` unifies the new brand icon (blue field, white letter envelope and ink drawer) across the iOS app icon and Share Extension, the Android adaptive launcher icon, and the HarmonyOS app icon; on `main` (deployed to Pages via manual `workflow_dispatch`, after the `v0.7.1` tag) the browser tab favicon on both `index.html` and `auth/callback/index.html` also uses this icon (`web/favicon.svg` bundled into hashed `assets/`). GitHub Release `v0.7.1` attaches the self-signed Android release APK and an unsigned HarmonyOS HAP (with local notifications, share improvements and the new icon); physical-device installation of HarmonyOS/iOS requires the owner signing described below (for iOS, `v0.7.2` and later ship an unsigned device `.ipa` for SideStore/AltStore self-signing, not a pre-signed App Store/TestFlight binary — and that unsigned IPA has not been tested on a physical iPhone via SideStore).
  - Signing notes: Android release APKs are signed for free with a local self-signed keystore kept outside the repo (`~/.config/yanjian-signing/android/`). HarmonyOS local OpenHarmony debug CA signing works for simulators; **retail Huawei phones require a Huawei developer account** to sign with a developer debug certificate (`.cer`) + a device-UDID-bound **debug `.p7b` profile** (free real-name developer account; AGC console → `ID、证书和Profile` → `证书` / `设备` / `Profile`). Public Releases ship an **unsigned HAP on purpose**: a debug `.p7b` embeds specific device UDIDs (only phones listed in it can install that signed build) and private signing keys must never be published. To sign the Release HAP offline for your own Huawei phone, put the Huawei debug `.cer` chain (PEM, **leaf first** — Huawei's downloaded `.cer` lists root→intermediate→leaf) and `.p7b` outside the repo and run DevEco's official tool: `java -jar <DevEco>/sdk/default/openharmony/toolchains/lib/hap-sign-tool.jar sign-app -mode localSign -keyAlias <alias> -keyPwd <pwd> -appCertFile <chain.pem> -profileFile <debug.p7b> -profileSigned 1 -inFile <unsigned.hap> -signAlg SHA256withECDSA -keystoreFile <key.p12> -keystorePwd <pwd> -outFile <signed.hap> -compatibleVersion 12 -pwdInputMode 0`, then verify with `verify-app -inFile <signed.hap> -outCertChain <chain.cer> -outProfile <profile.p7b>` (note the capital `C` in `-outCertChain`). Your debug `.p7b` does **not** need the agent-reminder capability (`allowed-acls` empty is fine); AGC's optional hint about binding a debug certificate fingerprint in APP ID details only matters for calling Huawei cloud APIs, not for local `hdc install` or local notifications. Source `signingConfigs` in `build-profile.json5` always stays `[]`.

Build and static check commands (run from repo root; none deploy or push):

```sh
npm run mobile:web:build     # build dist-mobile/ (strict CSP, relative assets)
npm run mobile:smoke         # smoke-check mobile bundle CSP & safe prepare
npm run mobile:project:check # check 3 native shells: 14 bridge commands, permissions, Swift file registration, signing/personal-ID privacy
npm run mobile:harmony:build # build unsigned HarmonyOS HAP via DevEco hvigorw
npm run mobile:harmony:sign  # offline local debug signing (signing materials stay outside repo in ~/.config/yanjian-signing/)
npm run mobile:android:build # build Android debug APK via Gradle (app-debug.apk)
npm run mobile:android:release # build signed Android release APK (external keystore.properties outside repo, apksigner verified)
npm run mobile:ios:build     # build iOS simulator .app (with YanjianShare Share Extension embedded) via xcodebuild (non-QA, no QA eval endpoint compiled in)
npm run mobile:ios:ipa      # build unsigned iphoneos arm64 device .ipa (no QA, unsigned) for SideStore/AltStore user self-signing
```

### Free iOS distribution without a paid developer account (v0.7.2+)

Two zero-cost ways to use Yanjian on iPhone (no $99 Apple Developer Program membership and no physical iPhone required by the maintainer):

1. **Web app on Home Screen (all iPhone users, easiest)** — Open `https://king-ty.github.io/Yanjian/` in Safari → Share → **Add to Home Screen**. Both `index.html` and `auth/callback/index.html` include `apple-touch-icon` (180×180 K1-L brand icon bundled into hashed `assets/`) and `apple-mobile-web-app-capable` / `mobile-web-app-capable` / `apple-mobile-web-app-status-bar-style` (`default`) / `apple-mobile-web-app-title` meta tags, so launching from the Home Screen opens a fullscreen web app. Core inbox triage and GitHub sync work as on desktop; native share-sheet target and native local notifications require the native shell.
2. **Unsigned device IPA (`yanjian-ios-0.8.0-unsigned.ipa`) for SideStore / AltStore re-signing** — The GitHub Release also ships a **device-only `arm64` (`platform IOS`, not simulator), completely unsigned** `.ipa` (`Payload/YanjianMobile.app` with embedded `PlugIns/YanjianShare.appex`, `CFBundleSupportedPlatforms=[iPhoneOS]`, brand icon assets, no `_CodeSignature`, no `embedded.mobileprovision`, no QA repo lock). It is built by `npm run mobile:ios:ipa` (`scripts/build-ios-device-ipa.mjs`).
   - **How a user installs with their own free Apple ID**: (1) Install SideStore (or AltStore) on the iPhone per its official guide (initial setup needs a computer once; SideStore then refreshes via its on-device VPN loopback). (2) Download `yanjian-ios-0.8.0-unsigned.ipa` on the iPhone and open/import it in SideStore. (3) Sign with the user's own free Apple ID — SideStore requests a provisioning profile from Apple for **that phone's UDID** automatically, so the release IPA never embeds anyone's profile or Team ID. (4) Keep SideStore's refresh VPN active as instructed; free signatures last 7 days and are refreshed by SideStore. (5) In Yanjian, sign in to GitHub and configure the private data repo before submitting shared links.
   - **Free-account limitations & graceful fallback**: Free Apple IDs do **not** support **App Groups** (Apple restriction). When SideStore/AltStore strips App Group entitlements and `FileManager.containerURL(forSecurityApplicationGroupIdentifier:)` returns `nil`, `ShareQueueStore.isAvailable` becomes `false` and `YanjianShare` automatically switches to a **「复制链接」 (Copy link)** screen instead of failing or writing to a missing queue: it does not auto-close, and tapping the button writes the link(s) to `UIPasteboard` with a 「已复制」 confirmation. The user then opens Yanjian and pastes into the inbox 「链接快速投递」 field and taps 「投递」. In the full App Group path (simulator / paid signing), behavior is unchanged (append to shared flock-locked queue, auto-close after 1.8s). Free accounts are limited to 3 sideloaded apps at a time (Apple limit), and local notifications work without paid entitlements.
   - **Important submission boundary**: Link submission in Yanjian mobile (`submitSharedUrlImpl`) writes an immutable `agent-share` file to the **remote GitHub data repo `inbox/`**, so GitHub login and data-repo configuration are required. On unauthenticated instances the main app drains the native share queue and then fails per item (dropping those queued URLs) — always sign in before using share intake.
   - **Verification & honest boundary**: Unit tests cover the IPA validator/cleanup logic and run `ShareQueueStore.swift` via `swiftc` for both container-available and `nil`-container cases. On our iOS simulator (`YanjianMobileQA-iPhone`), we executed the **exact repo `ShareQueueStore.swift` and `ShareViewController.swift`** in a temporary host app and verified both paths with assertions and screenshots (normal path queued 1 item with copy button hidden; `nil`-container fallback showed the copy UI without overlap and tapping copy wrote the exact URL to `UIPasteboard`), and verified the non-QA `0.7.2` main app drained the App Group queue file to `[]`. **However, `yanjian-ios-0.8.0-unsigned.ipa` has NOT been tested by actually installing through SideStore/AltStore on a physical iPhone** (no physical iPhone available). Issues are welcome via GitHub Issues.

`scripts/prepare-mobile.mjs` copies only built `dist-mobile` files into gitignored target resource dirs and asserts strict CSP before native builds. Editing iOS native structure: update both `apps/mobile/ios/project.yml` and the committed `YanjianMobile.xcodeproj/project.pbxproj` by hand in sync (**do NOT overwrite `project.pbxproj` by running `xcodegen`** — verified to drop `CodeSignOnCopy` on the extension embed phase, rename `Embed App Extensions` and regenerate IDs; `xcodebuild` works directly with the committed `.pbxproj` without `xcodegen`).

## Architecture

```text
 External agents (CLI/MCP or HTTP)                You (phone or desktop browser)
             |                                                 |
      agents/ (CLI/MCP)                                  web/ React 19 app
   gateway/ (slim CF Worker:                              |  (static on GitHub Pages)
    OAuth exchange + /api/agent/v1 + token admin)         v
             |                                      lib/ (domain, app facade,
             v                                       sync engine, IndexedDB store)
   Private GitHub data repo  <--- non-force Git commits ---+  (browser-direct GitHub CAS
   (your separate private repo)  with expectedHeadOid CAS   |   sync, Zotero/Obsidian push)
     inbox/*.json   (immutable candidate reports)
     records/*.md   (accepted Markdown records, 8 keys)
     data/decisions/, data/tombstones.json, data/feedback.json
     data/integrations.json, interests.md, data/state.json, data/aliases.json
```

Directory responsibilities:

- **`lib/`**: single-source domain rules (`domain/`), headless app facade (`app/`, incl. local-only appearance/language coordinator), Chinese/English dictionaries and display labels (`i18n/`), platform ports & adapters (`platform/`, incl. theme DOM adapter), sync/merge/transport (`sync/`), human actions (`usecases.ts`) and browser-direct pushes (`external-push.ts`).
- **`web/`, `components/`, `hooks/`**: mobile-first React 19 + Vite static app (hash routing, strict meta CSP, Service Worker in `web/public/sw.js`). `web/main.tsx` is the sole web composition root (OAuth lands back on `#inbox`). Mobile packaged entry is `mobile/main.tsx` (composition root for native bridge adapters).
- **`lib/platform/mobile/` and `apps/mobile/`**: pure-TS native bridge client/platform adapters (`lib/platform/mobile/`, also hosts QA non-test-repo write guard) and the three phone-only native shells (`apps/mobile/{harmonyos,android,ios}/`). `lib/app/share-submit.ts` builds `agent-share` candidates and `components/mobile-link-dock.tsx` renders the native link intake UI (hidden on web).
- **`gateway/`**: slim Cloudflare Worker (`worker.ts` router, `routes/`, KV-hashed Agent Tokens, OAuth exchange, owner-gated token management). `cutover-entry.ts` wraps `worker.ts` with an inert `DeskVault` export for deploying onto Worker slots that still carry legacy DO bindings (`research-desk` production uses it).
- **`obsidian-plugin/`**: Obsidian plugin sharing `lib/` code (built into `dist-obsidian/`).
- **`agents/` and `scripts/`**: CLI / MCP importing `lib/domain/*.ts` directly; offline maintenance (`scripts/library.mjs`), checksummed backup (`scripts/backup.mjs`), Agent Token helper (`scripts/agt-token.mjs`), verification and coverage gates in `scripts/`.

Full technical notes and deployment/cutover/rollback runbook: [`docs/architecture-v2.md`](docs/architecture-v2.md).

## Three-minute offline trial

Requires Node.js `^22.22.2` or `^24.15.0` (Node 24 recommended). Runs offline with **no dependencies to install, no account, and no deployment**. Run in this repository root with a fresh data directory path:

```sh
node scripts/library.mjs init ../demo-desk
export YANJIAN_DIR="$PWD/../demo-desk"
node agents/cli.mjs validate < agents/example.json
YANJIAN_ALLOW_SUBMIT=1 node agents/cli.mjs submit < agents/example.json
node scripts/library.mjs verify "$YANJIAN_DIR"
```

Open `../demo-desk/inbox/` to see the candidate report file. Re-running `submit` with identical content returns `unchanged` (idempotent retry). To connect an MCP client, point it at `node agents/mcp.mjs` with `YANJIAN_DIR` set (see [agents/README.md](agents/README.md)). Local `YANJIAN_DIR` mode writes only local `inbox/` files (never auto `git commit`/`git push`). Writes are only enabled inside trusted processes.

## Deploy your own instance

Recommended topology: **GitHub Pages static web app + slim Cloudflare gateway + private GitHub data repo**. Full runbook and rollback instructions: [`docs/architecture-v2.md`](docs/architecture-v2.md) §6.

1. **Create your private data repository** and push it to your personal GitHub account:

   ```sh
   node scripts/library.mjs init ../my-research-data
   cd ../my-research-data
   git init -b main && git add . && git commit -m "Initialize Yanjian data"
   # create a private repo on GitHub and push main to it
   ```

   Record your **numeric GitHub user ID** (`gh api user --jq .id`) and canonical `owner/repo` name.

2. **Create a Workers KV namespace** for Agent Token hashes and prepare a gitignored local deploy file from `wrangler.jsonc`:

   ```sh
   npx wrangler kv namespace create MY_AGT_KV   # namespace title must be unique in your account
   cp wrangler.jsonc wrangler.gateway.local.jsonc
   ```

   `wrangler.gateway.local.jsonc` is gitignored (`wrangler*.local*.json*`). Edit it: set `kv_namespaces[0].id` to the new KV ID; in `vars` set `OWNER_ID` (string of numeric user ID), `DATA_REPO` (`owner/private-data`), `DATA_BRANCH` (`main`), `ALLOWED_ORIGINS` (`https://<your-login>.github.io`), and `GITHUB_CLIENT_ID` (from step 3). Keep default `main: "gateway/worker.ts"` and omit `durable_objects`/`migrations` (use a **fresh** Worker name — the committed default name `yanjian-gateway-preview` is safe for preview deploys). If deploying onto a Worker slot that **already has `DeskVault` DO bindings from an old deployment**, use `main: "gateway/cutover-entry.ts"`, keep its `VAULT` DO binding and omit `assets`/`migrations` (see runbook).

3. **Create a private GitHub App** via Manifest flow (permissions only `Contents: Read and write`, webhooks disabled) with `callback_urls` including `https://<your-login>.github.io/<your-code-fork>/auth/callback` and `homepage_url` set to your Pages URL. **Install** it on *Only select repositories* → only your private data repo. Pipe secrets straight into Worker secrets via stdin (never write them to config files):

   ```sh
   npx wrangler secret put GITHUB_CLIENT_SECRET --config wrangler.gateway.local.jsonc
   npx wrangler secret put GITHUB_VAULT_TOKEN --config wrangler.gateway.local.jsonc   # fine-grained PAT scoped ONLY to the data repo (Contents: Read and write)
   ```

4. **Deploy gateway and Pages**:
   - Dry-run then deploy gateway: `npx wrangler deploy --config wrangler.gateway.local.jsonc --dry-run && npx wrangler deploy --config wrangler.gateway.local.jsonc`.
   - In your code fork on GitHub: **Settings → Pages → Build and deployment → Source: GitHub Actions**. Update `VITE_GATEWAY_URL` in `.github/workflows/pages.yml` to your gateway origin (e.g. `https://<your-worker>.<subdomain>.workers.dev`) and optionally `VITE_DEFAULT_REPO` to `owner/private-data` (or leave blank so users enter it in Settings). Run **Actions → "Deploy static web app to GitHub Pages"**.
   - Open your Pages URL → Settings → **使用 GitHub 一键登录** (or paste a fine-grained PAT). After login you land directly on **收件箱** (`#inbox`).
   - Optional task cards: edit `config/tasks.json` in the data repo (`daily`/`weekly` snapshots with `https://` `url` without credentials; scheduling itself runs externally).

## Data layout and format notes

| Path in data repo | Purpose |
| --- | --- |
| `records/<kind>/<id>.md` | Full record body plus metadata header. `id` and `kind` never change after creation; `links` only point to `question` IDs (max 32). |
| `data/desk.json` | v1-compatible derived index. Bodies longer than 512 UTF-16 units are previewed and listed in `partial`. Never rewritten on dismiss-only batches. |
| `data/state.json`, `data/aliases.json`, `data/decisions/`, `data/tombstones.json` | Order/legacy dismissed bridge & candidate ID aliases, sharded decisions, and deletion tombstones (avoid resurrection from stale caches). |
| `data/feedback.json`, `data/integrations.json` | Negative feedback ledger and non-secret integration settings + push mappings (backed up by `scripts/backup.mjs`). |
| `interests.md` | Reading interests exposed to agents (`interests.md` content is read as untrusted Markdown). |
| `config/tasks.json` | Display snapshot for `daily` / `weekly` task cards. |
| `inbox/YYYY-MM-DD-<task>.json` | Immutable candidate reports. `<task>` is `daily`, `weekly`, `start` (historical import), or `agent-<slug>[-<batch>]` (suffix total ≤24 chars after `agent-` per batch rule). |

Format specifics:

- **Metadata header in `records/*.md`**: between `---` lines, one fixed key per line as `key: <JSON value>` (exact 8 fields `id`, `kind`, `title`, `topic`, `url`, `starred`, `updatedAt`, `links`), followed by body (max 30,000 UTF-16 units). This strict JSON-per-line header gives deterministic round-trips inside Yanjian; notes pushed to an **Obsidian vault** use standard YAML frontmatter instead (`obsidianMarkdownFor`).
- **Limits**: index file up to 4 MiB and 30,000 entries; candidate file up to 24 KiB UTF-8 and at most 8 items. Stored scheduled reports may contain `0` items (a quiet day), whereas the agent `submit` API requires **1–8** items. Categories: `论文`, `开源`, `研究`, `新闻`, `兴趣`, `博客`; non-empty `title` (≤240), `topic` (≤80), `body` (≤12,000), and `https://` (or empty) `url` (≤2048, no embedded credentials).
- **Concurrency**: browser edits base on the commit SHA they loaded and commit via GraphQL `createCommitOnBranch` with `expectedHeadOid` (CAS, never force-push). Concurrent branch advances are retried or surfaced through the conflict review UI without losing drafts.

If you edit Markdown files by hand, run `node scripts/library.mjs rebuild <data-dir>` and `node scripts/library.mjs verify <data-dir>`, review the diff, and commit both Markdown and regenerated index files together. Back up before migrations with `scripts/backup.mjs` (see [backup guide](docs/backup.md)). Migration/rebuild commands:

```sh
node scripts/library.mjs migrate <data-dir>
node scripts/library.mjs verify <data-dir>
node scripts/library.mjs rebuild <data-dir>
node scripts/library.mjs verify <data-dir>
```

`migrate` preserves historical candidate IDs via `data/aliases.json` and is idempotent. Never use force pushes against live data repositories.

## Development

```sh
npm ci
npm test              # 261 unit + component tests (node:test + jsdom, no Vitest)
npm run test:coverage # V8 coverage gate: >=99.5% lines, >=96% functions
npm run verify        # full local gate (privacy, arch, lint, format, tsc, coverage, build, smoke, plugin, dry-run)
npm run check:worker  # wrangler deploy --dry-run against safe preview config in wrangler.jsonc
npm run test:e2e      # 13 Playwright suites (supports E2E_ONLY=... filter)
```

See [CONTRIBUTING.md](CONTRIBUTING.md), [`AGENTS.md`](AGENTS.md) and [`docs/testing.md`](docs/testing.md) for data-safety invariants, testing conventions and current test boundaries. Report security issues privately per [SECURITY.md](SECURITY.md).

## License

Copyright (c) 2026 King-ty.

Licensed under the **MIT + No Capture License (`MITNC-1.1`)**, SPDX identifier `LicenseRef-MITNC-1.1`. Full text in [`LICENSE`](LICENSE); upstream project: [`the-shop/mitnc`](https://github.com/the-shop/mitnc).

In short: it grants MIT-style rights to use, copy, modify, distribute, and sell the software to everyone **except Excluded Parties** as defined in Section 2 of `LICENSE` (AI labs whose models trigger asymmetric research restrictions or VIP gating while training on public knowledge, subject to the exact criteria and safe harbors in the license text). It is a source-available license, not OSI-approved open source, so GitHub's license detector displays `Other`. Independent users may use the code with their own choice of AI coding tools for their own non-excluded purposes (Section 2(d)).
