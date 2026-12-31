# Changelog / 变更记录

本文件按发布时间倒序记录公开发布版本。技术实现细节原文按当时发布说明保留；当前产品总览与安装说明请以 [README.md](README.md) / [README.zh-CN.md](README.zh-CN.md) 为准。

Releases are listed newest first. Technical notes from release time are preserved verbatim (English + Chinese) for reference; for current product overview and installation steps see the READMEs.

## [v0.9.0](https://github.com/King-ty/Yanjian/releases/tag/v0.9.0) — 2026-12-31

升级前请先同步待上传的编辑，或导出本机备份。新投递按日期存放，旧报告仍可读取，无需迁移。

Before upgrading, sync pending edits or export a local backup. New submissions use dated folders. Existing reports remain readable without migration.

### Inbox and research questions / 收件箱与研究问题

- Review repeated recommendations as one paper across dates and Agents, keeping each perspective and separate replies. 同篇推荐跨日期和 Agent 统一审核，保留各自观点与独立评议。
- Undo the last ten inbox edits per workspace after reload. Preserve subsequent edits and restore whole review groups together. 每个工作区可在刷新后撤销最近十步审核，保护后续修改，同篇推荐一并恢复。
- Group the inbox by local calendar days, filter by delivery range and page through periods independently. 收件箱按本地日期分组，可按推荐日期筛选和分组翻页，跨日同篇只显示一次。
- Keep common review actions on compact cards and move mobile undo into the header. 手机审核卡片常用操作直接可用，自定义理由按需展开，撤销移入顶栏。
- Protect existing annotations, stars and links when accepting a candidate again. Add an explicit, attributed append action. / 重复收录保留笔记、星标和关联，支持手动追加带来源和日期的观点。
- Show linked records, explicit review threads and dismissal reasons inside saved questions. 研究问题中可反查正式资料与多级回复，离线阅读正文并核对忽略原因。
- Count each human review once and compare deliveries, distinct paper rates and daily or monthly trends by source. 个人审核去重，来源保留投递量，分开查看独家、重合、重复投递和按期收录率。
- Keep statistics labels readable while switching time ranges. 切换统计时间范围时，按钮文字不再短暂变淡。
- Reset the isolated offline demo and explore shared recommendations, ten-step undo, research questions and source trends. 离线演示可一键重置，可体验同篇合并、十步撤销、研究问题和来源趋势。
- Reuse stable recommendation IDs across local edits, refresh the inbox once per edit, and retain the last complete list on projection failure. 复用未变推荐的编号，单次审核只刷新一次列表，刷新失败时保留上次完整结果。
- Use revision-pinned review decisions in day and cross-day queries and dedup checks. Write empty months when restoring the last item. / 各端按同一版本读取审核决定，修复当月最后一条恢复后在新设备上仍被忽略的问题。

### GitHub setup and sync / 连接与同步

- Guide GitHub setup on the web and all three mobile platforms. The gateway, OAuth and agent management APIs remain available to integrations. 四端改用 GitHub 私库分步教程，移除网关、OAuth 登录及 Agent 口令管理界面，保留接口和既有连接。
- Use a fine-grained personal access token for a direct GitHub connection. 默认使用细粒度个人访问令牌直连 GitHub。
- Guide private repository setup, confirm empty defaults and retry first sync separately. 新增自建私库引导，空库需确认后才初始化，首次同步可独立重试。
- Initialize a branch whose latest commit has no files without misreporting an access error. 首次同步可以初始化最新提交中没有文件的分支，避免误报权限错误。
- Isolate device storage, sync and external tasks by repository ID and branch. 按仓库数字 ID 和分支隔离本机数据、同步和外部任务，保留未绑定的旧资料。
- Let a new workspace sync while the previous one awaits a response. 修复在同步中切换工作区时，新分支可能停在「尚未同步」的问题。
- Keep edits local until the next sync event, including changes made during upload. 日常操作先保存在本机，未纳入当前批次的修改留到下一次同步。
- With automatic sync on, the foreground timer defaults to ten minutes and only contacts GitHub for pending edits. Daily sync and reminders have independent switches. 自动同步开启时，前台默认每 10 分钟检查一次，仅有本机改动时才联网。每日定时同步与候选提醒可分别开关。
- Open sync details to check progress, pause after the current request, resume verified downloads or resolve conflicts. 展开同步详情查看进度，在当前请求完成后暂停，继续已校验的下载或处理冲突。
- Count only edits included in a confirmed commit. Later edits stay pending until the next sync. 只确认实际上传的编辑，传输期间新增的改动留到下次同步。
- Verify the previous commit after a lost reply so later edits can sync without conflicting with your own upload. 丢失提交回执后核对已写入的版本，避免后续编辑与自己的上次提交冲突。
- Clarify how to upload a conflict resolution when auto-sync is off. 手动模式的冲突裁决按钮和提示明确说明何时上传。
- Allow manual sync when a WebView incorrectly reports an offline connection. WebView 误报离线时，同步详情仍支持手动同步。
- Honor GitHub rate limits across restarts and queued operations. GitHub 限流等待时间不再截短到 5 分钟，重启、手动操作和排队中的请求都遵守等待时间。
- Localize sync retry messages and avoid promising an automatic retry in manual mode. 同步受限或分支频繁变化时提供中英文重试提示，手动模式下不再误报会自动重试。
- Reconcile removed, moved or corrected remote reports without dropping independent local copies. 远端投递移除、移位或更正后刷新已核实的缓存，保留独立本机资料。
- Stage large updates through Git trees and publish one branch update, preserving the old snapshot until every batch is ready. 大批同步完成全部准备后才一次更新分支，避免中断时暴露部分文件。

### First sync and large libraries / 首次同步与大库

- Batch first Web downloads by pinned blob ID with per-file verification and REST fallback. Web 首载分批读取，按文件校验，失败项逐个补齐。
- Verify a depth-one pack on Android first import. Android 首次导入支持深度为 1 的只读浅克隆，保留逐个文件恢复。
- Enable depth-one imports through the iOS bridge. iOS 初次载入支持深度为 1 的只读浅克隆。
- Preserve binary pack responses on HarmonyOS. 鸿蒙首次同步通过二进制通道接收浅克隆数据。
- Resume interrupted first sync from verified files after reconnecting or reopening the browser. 首次同步中断后可复用已校验的本机文件，补齐缺少和变化的文件。
- Reuse unchanged Git subtrees and skip workspace writes on a verified clean head. 仓库无变化时跳过本机写入，有变化时复用未变目录。
- Copy each touched map once per local transaction and read the saved sync base only on demand. 本地事务内同一集合只复制一次，按需读取同步基线。
- Write and repair byte-bounded indexes on record changes and in portable backups. 大库保存和备份按字节分块，复用未变化的分块，支持离线校验与重建。
- Load up to four relevant preview parts in parallel for searches and question lookups. 搜索与问题查询按需并行读取预览文件，每批最多四个，保持原有顺序。
- Move HarmonyOS network requests to TaskPool to keep system proxy lookups off the UI thread. 鸿蒙端改用后台线程发起网络请求，避免等待系统代理信息时阻塞界面。
- Let HarmonyOS sync a zero-byte `interests.md` and preserve the status of empty HTTP responses. 鸿蒙保留空响应的 HTTP 状态，避免把空的研究兴趣文件误报为网络中断。

### Backups and recovery / 备份与恢复

- Add local history with manual and periodic snapshots, sizes and selective export. 增加手动和定期快照，显示历史副本大小并支持单份导出。
- Preview and restore backups locally, preserve a safety copy, and reconcile remote changes after explicit reconnection. 备份导入先预览并保留操作前副本，在本机核对后再主动重连合并。
- Use one checksummed archive for app and CLI backups, including a read-only preview and legacy snapshot conversion. 应用与命令行共用可校验的归档，支持只读差异预览和旧版快照转换。
- Keep a delayed local journal write from reverting a completed restore after a force-stop. 修复恢复完成后立即强退、重启时旧的待同步副本可能覆盖恢复结果的问题。
- Save larger mobile backups as one file through the system picker. 手机端逐段校验并传输大于 5 MiB 的备份，用户只需选择一次保存位置。
- Choose an Android backup destination with the system save picker. Android 导出备份时通过系统保存对话框选择文件位置。
- Open Android’s document picker for JSON backup restores. Android 恢复备份时可通过系统文件选择器打开 JSON。
- Let iOS users choose a backup destination in Files. iOS 导出备份时可在“文件”里选择保存位置。
- Clean up interrupted iOS exports on launch. iOS 启动时清理中断导出的临时副本。
- Choose a backup destination with the HarmonyOS system picker. 鸿蒙可用系统文档选择器保存当前资料与历史快照。
- Surface mobile backup write failures and wait for completion before allowing another export. 手机备份等待写入结果，保存失败时显示提示。
- Keep the restore controls and bottom navigation in view when a backup filename is long. 选取长文件名备份后，窄屏仍可完整显示恢复操作和底部导航。

### Notifications and diagnostics / 提醒与诊断

- Android and HarmonyOS keep the last 20 reminder checks on the device. Preview a redacted report before sharing it. Android 和鸿蒙在本机保留最近 20 次提醒检查记录，分享前可预览脱敏报告。
- Inspect shared check reports in read-only mode from the CLI, MCP or the research skill. CLI、MCP 和研究 Skill 可只读查询已主动分享的检查报告。
- On iOS, check for new items in the foreground without setting up a background schedule. iOS 仅在前台查新，不再配置不支持的后台提醒。
- Check all new reports across both layouts on Android and HarmonyOS. Keep the previous checkpoint on an incomplete read. 安卓与鸿蒙提醒识别新旧目录和跨日补投，中断时保留进度并标明已确认的下限。

### Obsidian and Zotero

- Protect edited Obsidian exports on repeat pushes. 再次推送时保留已同步的 Obsidian 手写修改。
- Revalidate GitHub reads in the desktop plugin so a refresh sees newly added reports. 修复桌面插件刷新后仍看不到新增报告的问题。
- Deduplicate repeated Obsidian note submissions on the same day. 同日重复投递相同笔记时复用原文件。
- Pin Obsidian sessions to the verified repository ID and branch, clear stale cards on changes and protect unsynced edits. 插件切换连接立即清除旧侧栏，按已核验的仓库 ID 和分支隔离会话内的缓存与待同步操作。
- Choose immediate, GitHub-confirmed (default), or fully manual Zotero delivery. Retry explicitly and send selected records in a batch. Zotero 支持收录后立即推送、对应版本同步到 GitHub 后推送（默认）与完全手动单篇或批量推送。
- Undo cancels unsent Zotero requests, reconciles in-flight results read-only and keeps external annotations and collections. 撤销仅影响研笺，取消未发出的 Zotero 任务，只读核对在途结果，保留外部批注与收藏夹。

### Agent tools and inbox layout / Agent 工具与收件箱目录

- Publish new submissions into day folders across Agent tools, Gateway, mobile sharing and Obsidian. Recognize legacy retries without copying or overwriting them. 各端新投递按日期分目录，重试识别原件，历史文件保持原位。
- Read both dated and flat reports across the app, Agent tools and Gateway, with stable IDs and conflict checks. 应用、Agent 工具和网关兼容新旧路径，保留候选编号并检查冲突。
- Query an explicit question thread from CLI, MCP, gateway or the research skill. CLI、MCP、网关与研究 Skill 可按问题检索，按需核对原文、审核状态与忽略原因。
- Publish checked reply references from immutable reports during human sync. 同步时从原始报告生成可重建的讨论索引，保留独立的别名和审核规则。
- CLI, MCP and the gateway read checked index parts and combine exact filters. Daily inbox cursors now span every report. CLI、MCP 和网关支持分块读取与组合筛选，同一天超过 30 份的报告可以继续翻页。
- Keep questions and replies searchable across bulk moves between flat and dated inbox paths. 批量整理或回退历史报告后，仍可查询问题关联和回复。
- Add an optional offline inbox migration with verified local backup, resumable steps and targeted rollback. 新增独立的离线历史收件箱整理工具，支持预览、校验备份、续跑与逐项回退。
- Give gateway index reads more time and distinguish a timed-out submission from a failed connection. 延长网关索引读取等待时间，区分投递超时和网络连接失败。

### Verification / 测试与验收

- Record per-step verification results and screenshot checksums for the tested commit. Capture all three simulators locally with `npm run qa:screens`. Isolate CI uploads and flag incomplete benchmark pairs. Verify resumed sync and index publication in browser tests. 支持本机三端模拟器截图，按提交记录各步验证结果和截图校验值，隔离 CI 归档目录，标记不完整的性能对照。全量浏览器测试现会复核断点续传与索引发布。
- Add a reproducible benchmark comparison, fresh screenshot checks, browser caching and bounded install retries in CI. / 新增同样本性能对比、当次截图索引和快速回归，CI 缓存浏览器并限制安装重试次数。
- Keep early test failure locations in long coverage runs without logging assertion payloads. 覆盖率检查保留前段失败用例的位置，避免输出断言原文。
- Preserve the selected branch across mobile QA restarts and OAuth sign-in. 移动 QA 包重启和 OAuth 登录时保留已选测试分支。
- Reject HTTP errors from the iOS simulator QA endpoint so an error cannot pass a readiness check. iOS 模拟器 QA 工具遇到 HTTP 错误时中止，防止把错误响应误判为页面就绪。

## [v0.8.1](https://github.com/King-ty/Yanjian/releases/tag/v0.8.1) — 2026-12-29

- Local demo mode: load 12 synthetic multi-source candidates into an isolated in-memory `AppFacade` session (no IndexedDB persistence, empty credentials, network-rejecting fetch). Supports real dismiss/restore/accept/search/stats flows offline with zero Git uploads; exit restores the previous workspace.
- Localized native bridge error display: `MobileBridgeError.code` (`network_failed`, `user_denied`, `cancelled`, `timeout`, `invalid_args`, etc.) and raw native fallback strings map to Chinese/English i18n messages instead of surfacing `Native operation failed` or `Failed to receive data from the peer`.
- HarmonyOS first-launch native privacy consent screen in ArkUI (no WebView mounted and bridge not initialized before consent; full policy text bundled as `rawfile/privacy.txt` at build time from `web/public/privacy.html`; online policy link; accept persists policy version `2026-12-29`, decline terminates the app) plus visible Privacy Policy links in GitHub login/settings cards.
- Privacy policy effective date updated to `2026-12-29` with explicit local demo memory-only disclosure. Addresses Huawei AppGallery `0.7.4` rejection items (classification/tags, offline single-machine claim with unusable offline login error, missing privacy notice, missing reviewer-friendly offline path).

- **中文**：新增免登录离线本机演示模式（隔离内存会话，不持久化、不带凭证、平台网络请求拒绝，走真实门面体验忽略/收录/统计，退出恢复原工作区）；桥错误按错误码中英本地化，消灭 `Native operation failed` 直接上屏；鸿蒙首启原生隐私政策弹窗（同意前无 WebView、桥未初始化，内置完整 `privacy.txt` 与在线政策链接，同意记录版本号、不同意退出）与登录/设置页显著隐私政策链接。隐私政策生效日期更新为 `2026-12-29` 并写明演示数据仅存会话内存，整改华为 AppGallery `0.7.4` 四项实质驳回问题。

## [v0.8.0](https://github.com/King-ty/Yanjian/releases/tag/v0.8.0) — 2026-12-28

`v0.8.0` adds dark mode and a Chinese/English UI, an Obsidian plugin language setting, and localized native notification `labels` templates on the same data contracts (see the feature list above), and fixes a first-connect sync edge case where an empty local base cache could trigger an unnecessary derived `desk.json` commit.

`v0.8.0` 在同一数据契约上新增暗色模式与中/英双语界面、Obsidian 插件语言选择与原生通知 `labels` 模板（详见上方功能列表），并修复首次连接新私库时本地空基线缓存触发派生 `desk.json` 空提交的同步边界问题。

## [v0.7.5](https://github.com/King-ty/Yanjian/releases/tag/v0.7.5) — 2026-12-28

Dismiss reasons simplified to 3 tags (`不感兴趣` / `无新意` / `已看过`) plus a custom input; unsigned iOS IPA strips debug symbol paths via `strip -S` (removes `/Users/` build paths); added `skills/yanjian-research` handoff skill; QA repo coordinates externalized to env/local private config and enforced by `privacy:check`.

忽略理由精简为 3 个标签（`不感兴趣`、`无新意`、`已看过`）加自定义输入；iOS 未签名 IPA 增加 `strip -S` 剥离调试符号路径（去除 `/Users/` 等本机构建路径）；新增长期研究接力说明 `skills/yanjian-research`；QA 测试仓坐标从源码外移到环境变量/本地私有配置并纳入 `privacy:check` 门禁。

**Combined note preserved verbatim / 合并段落原文（含 `0.7.4`）**：

`v0.7.4`–`v0.7.5` tightened HarmonyOS permissions and triage ergonomics: HarmonyOS `module.json5` keeps only `ohos.permission.INTERNET` (dropping unused `PUBLISH_AGENT_REMINDER`), a public privacy policy page was added, dismiss reasons were simplified to 3 tags plus custom input, iOS IPA builds strip debug symbol paths, the `skills/yanjian-research` handoff skill was added, and QA repository coordinates were externalized under the privacy gate.

`v0.7.4`–`v0.7.5` 收紧鸿蒙权限与分拣体验：鸿蒙 `module.json5` 仅保留 `ohos.permission.INTERNET`（移除未使用的 `PUBLISH_AGENT_REMINDER`），新增公开隐私政策页；忽略理由精简为 3 个标签加自定义输入，iOS IPA 构建剥离调试符号路径，新增 `skills/yanjian-research` 研究接力说明，QA 测试仓坐标外移并纳入隐私门禁。

## [v0.7.4](https://github.com/King-ty/Yanjian/releases/tag/v0.7.4) — 2026-12-27

HarmonyOS `module.json5` removed unused `PUBLISH_AGENT_REMINDER`, keeping only `ohos.permission.INTERNET`; added public privacy policy page `web/public/privacy.html`; submitted `0.7.4 (704)` to Huawei AppGallery formal release and public testing review.

鸿蒙 `module.json5` 移除未使用的 `PUBLISH_AGENT_REMINDER`，仅保留 `ohos.permission.INTERNET`（消除真机调试 Profile 未含受限 ACL 时的安装拦截风险）；新增公开隐私政策页 `web/public/privacy.html`；提交华为 AppGallery `0.7.4 (704)` 正式上架与公开测试审核。

## [v0.7.3](https://github.com/King-ty/Yanjian/releases/tag/v0.7.3) — 2026-12-27

Notifications reworked into user-chosen daily time points with notify-only-on-new (1–5 `HH:MM` slots, cross-process baseline dedup) instead of foreground-sync banners and blind daily alarms. Full mechanism below and in [`docs/mobile-guide.md`](docs/mobile-guide.md).

通知从「打开/前台同步弹新候选横幅 + 每日盲闹钟」改为「用户自选每日时间点拉取 + 有新候选且 App 不在前台才弹本地通知」（1–5 个 `HH:MM` 时间点，跨进程基线去重）。完整通知机制见下方 `0.7.0`–`v0.7.3` 详细段落与 [`docs/mobile-guide.md`](docs/mobile-guide.md)。

**Notification deep-dive verbatim / 通知机制完整段落原文**：

`0.7.0` first introduced local phone notifications; **`v0.7.3` reworks them into user-chosen daily time points with notify-only-on-new** (replacing foreground-sync banners, blind daily alarms, and periodic polling): the bridge still has **14 commands** with `notifications.configureWatch` handling `{enabled, times, includeTitles, runNow?, repo, labels?}` (`labels` added in `v0.8.0` passes localized notification title and body templates; when omitted, native falls back to the current language's default template). Settings shows a **「通知与定时拉取」** card: a daily pull toggle (default on), editable daily time points (default `09:00` and `20:00`, **1–5** `HH:MM` points, add/remove/dedup/sort), an opt-in title switch (off by default so lock screen shows count-only), and a **立即拉取一次 (pull once now)** button. The native runner fetches only the private repo `inbox/` file listing over HTTPS (read-only GET, `User-Agent` set, no redirects), builds a baseline silently on first run, computes new items from immutable filename set differences (counting `items.length`, up to 12 files fetched in detail), and notifies **only when new candidates exist and the app is not in the foreground**; notification body defaults to count-only (`新增 N 条候选…`) with up to 2 titles if `includeTitles` is opted in; baseline advances **only after successful notification post** (or on `no-new` / `foreground-no-notify` where nothing needs reminding — never silently losing reminders when permission is off). Schedulers per platform: **Android** uses one system `AlarmManager.setAndAllowWhileIdle` alarm per time point (each firing reschedules **only its own slot** to tomorrow via `scheduleSingleTimeFromPrefs`, then triggers a one-shot `JobScheduler` background pull; `BOOT_COMPLETED` restores all alarms; `scheduledCount` is read back via `PendingIntent.FLAG_NO_CREATE`; normal permission `ACCESS_NETWORK_STATE` is required by `JobScheduler` network constraints; because `setAndAllowWhileIdle` is **inexact**: Android assigns a batching delivery window (measured via `dumpsys alarm`: `window≈96s` for an alarm ~3 min ahead and `window≈276s` for one ~7 min ahead; emulator pulls ran at `+96.6s` and at the window end `+276.6s`) and delivers within that window — minute-scale jitter of tens of seconds to several minutes, which is fine for twice-a-day digests but not a second-precise alarm); **HarmonyOS** combines an in-process timer to the next time point with catch-up on cold start / return-to-foreground (`rearmTimepointsIfNeeded` catches up any missed `nextTriggerAt` and realigns the timer) plus a system `WorkScheduler` fallback window (`InboxWatchWork` `WorkSchedulerExtensionAbility`, official minimum cycle **2 hours**, running in a separate `:workScheduler` process — does not depend on agent-reminder quota); on the emulator the timer fired on time while backgrounded (measured start at `T1 + 28ms`), though deep OS suspension/process kill can defer main-process JS timers until thaw or the next `WorkScheduler` window. Cross-process baseline (`knownInboxNames`), foreground heartbeat and last-check status live in an atomic shared JSON state file in `filesDir` (with a pre-notification re-read dedup pass) so the main and `:workScheduler` processes never double-notify due to stale `preferences` caches. **iOS** cannot run timed client-side pulls in background and reports `unsupported-background-check` (UI disables the schedule controls honestly and schedules no fake alarms; opening or returning to the app still auto-syncs without extra banners). Tapping a notification deep-links to `#inbox`. Web (`supportsNotifications: false`) never renders the notification card and has zero behavior change. **Server-side remote push (APNs / FCM / Push Kit) is still not implemented.** Also included since `0.7.0`: native **iOS Share Extension** (`YanjianShare`) and cross-app system share sheets on all three platforms.

`0.7.0` 首次引入手机本地通知；**`v0.7.3` 起改为「用户自选每日时间点拉取 + 有新才通知」**（替代「前台同步后弹新候选横幅」「到点不问数据有没有的空闹钟」和 15 分钟周期轮询）：桥命令仍为 **14 个**，`notifications.configureWatch` 接收 `{enabled, times, includeTitles, runNow?, repo, labels?}`（`v0.8.0` 起可选 `labels` 传入本地化通知标题与正文模板，未传时回退当前语言默认模板；中文默认标题为「研笺收件箱有新候选」）。设置页为「通知与定时拉取」卡：每日拉取开关（默认开启）、每天拉取时间点（默认 `09:00`、`20:00` 两个，可添加/删除 **1–5 个** `HH:MM` 时间点，自动去重排序）、默认关闭的「通知正文显示候选标题」开关，以及「立即拉取一次」按钮。原生检查器直接读系统安全存储里的 Token，用 HTTPS（禁重定向、带 `User-Agent`）只读拉取私库 `inbox/` 文件名列表（只 GET 不写库），按不可变文件名集合差集计算新增（最多详拉 12 个文件、按 `items` 精确计条数）：首次只建基线不弹；有新文件且 **App 不在前台** 才弹「研笺收件箱有新候选」（正文默认只显示数量，`includeTitles` 开启时最多附前 2 个真实标题）；**通知发布成功后才推进基线**，权限未开或拉取失败不推进基线、下次重试不静默丢提醒；无新增记 `no-new` 不弹。各端调度：**Android** 每个时间点一个系统闹钟（`AlarmManager.setAndAllowWhileIdle`），到点只重排**自己那一个槽位**到明天（`scheduleSingleTimeFromPrefs`，不会把后面相邻时间点挤到明天），再触发一次性 `JobScheduler`（`RUN_NOW_JOB_ID=6203`）后台拉取；重启后 `BOOT_COMPLETED` 恢复所有闹钟，`scheduledCount` 用 `PendingIntent.FLAG_NO_CREATE` 回读真实闹钟数；普通权限 `ACCESS_NETWORK_STATE` 供 `JobScheduler` 网络约束使用（安装即授予不弹窗）。注意 `setAndAllowWhileIdle` **非精确闹钟**：Android 会分配非精确交付窗口并在窗口内合批唤醒（`dumpsys alarm` 实测距触发约 3 分钟的闹钟 `window≈96s`、距约 7 分钟的 `window≈276s`；模拟器实测 T1 在 `+96.6s` 触发、T2 在窗口末端 `+276.6s` 触发，偏差为数十秒到数分钟），对「一天早晚两次看新候选」足够，但不是秒级精确闹钟。**鸿蒙** 用「主进程最近时间点定时器 + 冷启动/回前台补漏重排（`rearmTimepointsIfNeeded`）+ 系统 `WorkScheduler` 兜底窗口（`InboxWatchWork` 扩展，**官方最小周期 2 小时**，独立 `:workScheduler` 进程执行，不依赖代理提醒配额）」：模拟器实测后台未深度冻结时定时器可精确到点触发；若被系统深度冻结或回收，会在回前台或下一个 `WorkScheduler` 窗口补拉（回前台时已在前台则不弹横幅、只推进基线）。跨进程共享的已知文件基线、前台心跳与最近检查结果统一写入 `filesDir` 下的共享状态 JSON（原子替换、发通知前二次读盘去重），避免主进程与 `:workScheduler` 扩展进程因 preferences 缓存不一致而重复提醒。**iOS** 系统不允许普通 App 后台定时联网拉数据，如实返回 `unsupported-background-check`（禁用时间点相关控件、不排假闹钟；打开或回到 App 仍自动同步，三端也都不再在前台同步后弹多余横幅）。点击通知深链跳收件箱 `#inbox`。网页端 `supportsNotifications: false` 完全不显示通知卡、零行为变化。**未做服务端远程推送（APNs / FCM / Push Kit）**。自 `0.7.0` 起同时包含 **iOS 原生 Share Extension（`YanjianShare`）**、三端系统分享面板跨 App 实测闭环与后台拉起立即消费。

## [v0.7.2](https://github.com/King-ty/Yanjian/releases/tag/v0.7.2) — 2026-12-27

Added unsigned `iphoneos` `arm64` device IPA (`npm run mobile:ios:ipa`) for SideStore/AltStore re-signing with a user free Apple ID; Share Extension falls back to a Copy link screen when App Group container is unavailable. Not tested on physical iPhone.

新增未签名 `iphoneos` `arm64` 真机 IPA（`npm run mobile:ios:ipa`），供 SideStore/AltStore 用用户自己的免费 Apple ID 自签；无 App Group 容器时 Share Extension 回退为「复制链接」界面；未签名 IPA 未在物理 iPhone 上实测。

## [v0.7.1](https://github.com/King-ty/Yanjian/releases/tag/v0.7.1) — 2026-12-26

Unified new brand icon across iOS app, Share Extension, Android adaptive launcher icon and HarmonyOS app icon; web favicon and `apple-touch-icon` followed on Pages.

新品牌图标（品牌蓝底、白色信封与墨蓝抽屉面板）统一应用到 iOS 主 App 与 Share Extension、Android 自适应图标与鸿蒙应用图标；随后网页标签页 favicon 与主屏幕 `apple-touch-icon` 也切换为同一品牌图标并部署 Pages。

## [v0.7.0](https://github.com/King-ty/Yanjian/releases/tag/v0.7.0) — 2026-12-26

First introduced phone local notifications and initial daily reminders; added native iOS Share Extension (`YanjianShare`) with App Group queue, simulator-verified cross-app share intake into `agent-share` candidates and immediate warm-share consumption. Note: `0.7.0`'s initial `notifications.setDailyReminder` was superseded by `v0.7.3`'s `notifications.configureWatch` (bridge count grew from 10 to 14 in `0.7.0` and remains 14).

首次引入手机本地通知与第一阶段定时提醒；新增 iOS 原生 Share Extension（`YanjianShare`）与 App Group 共享队列，三端系统分享面板跨 App 点选落库（`agent-share` 候选）与后台拉起立即消费在模拟器实测闭环。注意：`0.7.0` 初版的 `notifications.setDailyReminder` 后续已被 `v0.7.3` 的 `notifications.configureWatch` 取代（桥命令总数从 10 增至 14 后保持 14 个不变）。

## [v0.6.0](https://github.com/King-ty/Yanjian/releases/tag/v0.6.0) — 2026-12-26

`0.6.0` adds phone-only native shells for HarmonyOS NEXT, Android, and iOS on the same data contracts: packaged offline Vite bundle + 10-command native bridge, native secure credential storage (Asset Store / Keystore / iOS Keychain, tokens never in WebView `localStorage`), native modal OAuth with shared `exchangeOAuthCode` and zero gateway changes, local-first IndexedDB sync, and manual link + system share intake into `agent-share` inbox candidates. Verified on three simulators (real OAuth login, triage commits, link shares, persistence, and real offline cold start on HarmonyOS/Android); physical devices are intentionally untested (real-device issues are handled via user issue reports). Web behavior and Worker are unchanged.

`0.6.0` 在同一数据契约上新增鸿蒙 NEXT、Android、iOS 三端只做手机版的原生薄壳：离线内置 Vite 包 + 10 命令原生桥、原生安全存储凭证（Asset Store / Keystore / iOS Keychain，Token 不落 WebView `localStorage`）、原生模态 OAuth 与共享 `exchangeOAuthCode`（网关零改动）、本机优先 IndexedDB 同步，以及手动贴链接 + 系统分享投递 `agent-share` 候选进收件箱。已在三台模拟器实测通过（真实 OAuth 登录、分拣提交、链接分享、持久化及鸿蒙/Android 真断网离线冷启动）；物理真机刻意不测（真机问题后续按用户反馈 issue 跟进）。网页行为与 Worker 无变化。

## [v0.5.2](https://github.com/King-ty/Yanjian/releases/tag/v0.5.2) — 2026-12-25

`0.5.2` adds triage ergonomics on the same data contracts: pending non-`about` candidates for the same canonical source fold into one card in the web/plugin inbox (per-source rationales preserved and settled together on accept/dismiss), a local-only **Statistics** page (`#stats`, fifth bottom-nav tab) computing per-source decided accept rates, dismissal reason distributions, dismissal latency and positive signals without network or LLM, plus aligned MCP/CLI `feedback`/`check` tool descriptions matching `key: ""` and `about` semantics.

`0.5.2` 在同一数据契约上增加分拣体验改进：网页/插件收件箱里同源未审普通候选（无 `about`）折叠为一张主卡（保留各家推荐理由、收录/忽略一并结算），新增纯本地计算的**「统计」页**（`#stats`、底部第 5 个 tab：各来源已审收录率、理由分布、忽略间隔与正向信号池，不联网不打分），并修正本地 MCP/CLI 的 `feedback`/`check` 工具描述以对齐 `key: ""` 与 `about` 语义。

## [v0.5.1](https://github.com/King-ty/Yanjian/releases/tag/v0.5.1) — 2026-12-25

`0.5.1` is a dedup/triage hardening patch on the same data contracts: arXiv `/html/` canonicalization with legacy feedback-key bridging, `about` cross-review items kept visible in triage without polluting URL-level feedback, strong-key reuse on `accept` to avoid duplicate formal records, and bounded cross-day `/check` inbox scanning.

`0.5.1` 是同一数据契约上的去重/分拣加固补丁：arXiv `/html/` 链接归一与历史反馈 key 兼容、带 `about` 的交叉评议保留在待审且不污染 URL 负反馈、`accept` 按强键复用已有正式记录防重复、`/check` 跨天有界扫描收件箱。

## [v0.5.0](https://github.com/King-ty/Yanjian/releases/tag/v0.5.0) — 2026-12-25

`0.5.0` established the baseline topology still in use (a pre-1.0 release): the **local-first web app on GitHub Pages + slim compatibility gateway** is live and verified in production, and legacy monolithic Worker code has been retired from the repo (v1 data format stays compatible). Data contracts (`records/*.md` 8-key format, immutable `inbox/*.json`, `library.mjs verify`) are kept stable; final 1.0 stable-API commitment is reserved for after real-world usage of this topology.

`0.5.0` 确立了沿用至今的拓扑基线（1.0 前的 minor 版本）：GitHub Pages local-first 网页 + 极简兼容网关拓扑已正式上线并通过真环境验证，旧单体 Worker 代码已从仓库退役（v1 数据格式保持兼容）。数据契约（`records/*.md` 8 键格式、不可变 `inbox/*.json`、`library.mjs verify`）保持稳定；正式 1.0 的稳定接口承诺留在这套拓扑经过一段真实使用之后再做。

## Early tags v0.1.0 – v0.4.0 — 2026-12-25

Early public release series (`v0.1.0`–`v0.4.0`, all tagged 2026-12-25): GitHub Pages static frontend, local-first IndexedDB sync and private Git data format. See per-tag commit history for file-level changes.

首个公开早期版本序列（`v0.1.0`–`v0.4.0` 均发布于 2026-12-25）：包含 Pages 静态前端、本机优先 IndexedDB 同步与私有 Git 数据仓格式。更细粒度提交记录见对应 tag 的 Git 历史。
