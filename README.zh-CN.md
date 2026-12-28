# 研笺 · Yanjian（中文说明）

[![ci](https://github.com/King-ty/Yanjian/actions/workflows/ci.yml/badge.svg)](https://github.com/King-ty/Yanjian/actions/workflows/ci.yml)
[![License: MITNC-1.1](https://img.shields.io/badge/License-MITNC--1.1-red.svg)](LICENSE)

**研笺是 AI Agent 找资料与主力科研工具之间的「人工快速筛选中间层」。**

外部 Agent（ChatGPT 定时任务、Claude Code、Codex、Kimi、自建脚本等）负责搜集信息、写推荐理由并投递候选；人负责在手机上快速过目或在电脑上整理；审过的内容以 Markdown 保存在你自己的私有 GitHub 仓库里，并直接进入 **Obsidian、Zotero** 等主力科研平台做深加工。

[English README](README.md) · [Agent 接入指南](agents/README.md) · [Agent HTTP API](docs/agent-api.md) · [外部库集成说明](docs/integrations.md) · [架构与部署手册](docs/architecture-v2.md) · [测试指南](docs/testing.md) · [备份与恢复](docs/backup.md) · [维护约定](AGENTS.md)

> 许可证说明：研笺使用 **`MIT + No Capture License`（`MITNC-1.1`）**，属于 source-available 许可证（非 OSI 标准开源许可）。它给除「排除对象（Excluded Parties）」以外的所有人 MIT 风格的自由使用、修改、分发与商用权利；排除对象与豁免条件以 [`LICENSE`](LICENSE) 原文为准。GitHub 显示 `Other` 属预期。

## 在线体验与安装包

- **网页版（作者实例）**：<https://king-ty.github.io/Yanjian/>（GitHub Pages，静态托管、本机优先存储）。
- **手机安装包与源码发布**：<https://github.com/King-ty/Yanjian/releases/latest>（当前最新 `v0.8.0`）。每版附自签名 Android APK、未签名鸿蒙 HAP、未签名 iOS 真机 IPA（供 SideStore/AltStore 自签）与 `SHA256SUMS.txt` 校验文件。
- **配套网关（作者实例）**：`https://research-desk.yanjian-lab.workers.dev`（Cloudflare Worker；`research-desk` 为历史 Worker 槽位名，项目代码仓库已改名为 `Yanjian`）。自部署时替换为你自己的网关与 Pages 地址（见下文「独立部署」）。
- **数据私库**：每位使用者连接自己的 **Private GitHub 数据仓库**，数据仓库内容与公开代码仓库完全分离。

## 为什么做研笺

- **收件箱优先，人掌握最终入库权**：Agent 只能提案，人决定收、忽略还是恢复。Agent 永远不能直写正式库（`records/`），外部网页里的提示词注入最多污染一条候选，进不了正式库。
- **本机优先（IndexedDB），私有 Git 仓库做唯一持久事实源**：点击瞬间生效、离线可用；后台做字段级/集合级三方合并并批量合成 GraphQL `createCommitOnBranch`（`expectedHeadOid` 原子 CAS、绝不强推）提交。外部定时任务同时往同一私库写不可变报告也不会被覆盖；真冲突进入持久「冲突」列表由人裁决，绝不静默覆盖。
- **零模型成本、零重型运维**：研笺自身**不调用 LLM、不抓网页/论文、不跑定时调度器**，不需要数据库服务器、向量库或 Durable Object。浏览与筛选 100% 跑在浏览器里（静态托管在 **GitHub Pages** 等即可）；可选一个极简 Cloudflare Worker + Workers KV 提供 OAuth 换码与受限 Agent HTTP 接口。
- **为 Agent 接入而设计**：零运行时依赖的 CLI 和 MCP stdio，支持直连 GitHub Token 模式、本地仓库副本模式，以及受限 `/api/agent/v1` HTTP 口令（KV 只存哈希）模式。

## 界面预览

以下截图全部使用**虚构演示数据**，不含真实用户资料（截图展示浅色中文界面；界面已支持深色模式与中/英切换）。

| 手机端收件箱（390px） | 桌面端文献库 |
| --- | --- |
| ![手机端收件箱（虚构数据）](docs/assets/mobile-inbox.png) | ![桌面端文献库（虚构数据）](docs/assets/desktop-library.png) |

## 核心功能（当前 V2 全部已实现）

- **手机优先收件箱（默认首页）**：
  - 320–430px 宽度零横向溢出，任务卡片折叠抽屉，一键忽略/撤销、卡片可选理由标签（`不感兴趣`、`无新意`、`已看过`）与自定义一句话理由输入，收录面板支持 **4 种落点**（界面标签：论文 / 问题 / 笔记 / 想法，对应 `kind` 为 `paper` / `question` / `note` / `idea`）、可搜索勾选关联研究问题。
  - 本地跨报告筛选「待确认 / 已收录 / 已忽略 / 全部」、任务筛选、干净的「Agent · 来源」筛选与关键词搜索；列表按 **50 条窗口渲染**（「加载更多」），手机上千条数据也不卡 DOM。
- **跨天跨 Agent 的 URL / DOI 强去重**：
  - 规范化去除 `utm_*` 跟踪参数、统一 `www`/尾斜杠、统一 arXiv `abs`/`pdf`/`html` 与版本链接到 `/abs/<id>`、DOI 小写与 `doi:`/`doi.org` 形式归一。
  - **去重感知的审核状态**：已收录来源换链接再推来会显示为「已收录」并指向已有正式记录；曾忽略的来源再推会自动显示「已忽略」并带上理由（历史旧格式的反馈 `key` 也会按当前规范化 key 双键兼容）。只对强 URL/DOI 去重——不同 URL 标题相似也不自动合并。收录无 `about` 候选时若同强键记录已在正式库，直接复用原记录不再建第二条（显式选择不同类型 `kind` 除外）。网页/插件收件箱里，同一强键、无 `about` 的多条未审普通候选会折叠成一张主卡（列出各家推荐理由，收录/忽略一并结算该组）；带 `about` 的交叉评议不折叠，Agent 读的 `/inbox` 白板也保持逐条未折叠。
  - **交叉评议不被吞**：带 `about` 的候选不因 URL 已被收录/忽略而自动消失，始终按自身候选 ID 等人审；忽略它也不写 URL 级负反馈 key（`key: ""`），不会误伤原论文。Agent 投递前可用 `check` 工具或 `POST /api/agent/v1/check` 自查（扫描正式库、负反馈和**最近 12 个收件箱报告文件**的跨天候选，不按服务器 UTC 当天截断，也不只查前 50 条）。
- **内置本地统计页（`#stats`，底部第 5 个 tab「统计」）**：完全基于本机已同步数据即时计算，不联网、不打分、不用 LLM。展示去重感知总览与各来源投递/收录/忽略/待审数及**已审收录率**（已收录 ÷（已收录+已忽略），未处理不计入分母）、忽略理由标签分布、人工忽略间隔天数分布（报告日期 → 忽略日期）、`about` 交叉评议收录情况与星标/研究问题正向信号池规模；支持近 7 天 / 近 14 天 / 全部时间切换。懒加载分包缓存后离线也可打开。
- **负反馈账本**：普通候选忽略写入 `data/feedback.json`（含理由、标题、规范化 key 等），恢复候选同步移除负反馈。Agent 可通过 `feedback`（CLI）/ `yanjian_feedback`（MCP）或 `GET /api/agent/v1/feedback` 读取，避免反复推荐你不喜欢的内容。
- **多 Agent 共享白板与协作**：
  - 后来的 Agent 可读今天（或 `scope=all` 跨天）所有来源的候选及实时审核状态。
  - 支持 `batch`（1–8 位）一天多次投递（文件名 `inbox/<date>-agent-<slug>[-<batch>].json`，不可变；同内容重试返回 `unchanged`，同路径不同内容拒绝覆盖）。`source` 在 HTTP 口令模式下强制绑定为 Token 署名。
  - 候选可带可选 `about` 关联已有正式记录或候选 ID（交叉评议、补充证据、冲突提醒）；无 `about` 的旧条目候选哈希公式逐字不变。
- **齐全的三类 Agent 接入通道**：
  - 本地 CLI（`agents/cli.mjs`）与 MCP stdio（`agents/mcp.mjs`）：支持本地检出目录模式（`YANJIAN_DIR`）和直连 GitHub 模式（`YANJIAN_REPO` 等环境变量），也可通过 `YANJIAN_GATEWAY_URL` + `YANJIAN_AGENT_TOKEN` 走网关 HTTP 模式。
  - **受限 HTTP `/api/agent/v1` API**：在「设置 → Agent 接入与口令管理」网页自助生成/查看/吊销 `agt:` 口令（KV 只存 SHA-256 哈希与元数据，不存明文也不存 GitHub 钥匙副本），一键复制完整接入提示词给 AI。详见 [`docs/agent-api.md`](docs/agent-api.md)。
  - **长期研究接力 Skill**：[`skills/yanjian-research/SKILL.md`](skills/yanjian-research/SKILL.md) 教本机/工作副本 Agent 直接读取一个 `question` 的 `links` 关联记录、`about` 多级讨论链、审核状态与忽略原因并附原始出处；仅在主人授权后以 `about` 候选投递结果。不新增存储格式或网关接口。
- **浏览器直连 Zotero 与 Obsidian 推送**（「设置」页配置，详见 [`docs/integrations.md`](docs/integrations.md)）：
  - **Zotero**：数字 User ID + API Key 存浏览器 `CredentialPort`（不勾记住绝不写 `localStorage`）；收藏夹下拉**自动翻页拉全**；收录后自动推送（`autoPush`）真正生效；推送前标题短语召回 + 客户端精确 DOI / `Yanjian-ID` / URL 查重防重复；带 `Zotero-Write-Token` 幂等与 `If-Unmodified-Since-Version` 版本冲突保护（真 412 映射为版本冲突提示）；`zotero://` 跳转链接。
  - **Obsidian Git 私库直写**：单独的 vault 专用 fine-grained PAT 存 `CredentialPort`；写入前强制核实仓库 `private`、未归档、`full_name` 与数字 `repoId` 匹配；输出标准 YAML frontmatter + `[[研究问题]]` 双链，用 `createCommitOnBranch` 非强推 CAS 提交；**只覆盖带相同 `yanjian_id` 的研笺笔记**，撞你手写同名笔记自动换带后缀文件名；提供 `obsidian://` 跳转链接。外部推送失败绝不回滚已保存的研笺记录。
- **轻量内置正式库、冲突裁决与删除恢复**：四类记录、星标、主题、关联与反链、跨类搜索；冲突支持「采用本机/远端」与「手动编辑合并」；删除走墓碑（`data/tombstones.json`）防旧缓存复活，删除前自动建本地备份快照，「最近删除（可恢复）」面板可找回。
- **暗色模式与中/英双语界面（偏好仅本机保存，不进 Git 同步）**：设置页「外观与语言」提供「外观：跟随系统 / 浅色 / 深色」与「语言：跟随系统 / 中文 / English」，首屏渲染前即应用避免闪白；手机原生后台收件箱通知的标题与正文模板也随所选语言下发（原生桥命令仍为 14 个）。偏好只保存在本机浏览器/本机存储，绝不写入 Git 私有数据仓库。内置 Obsidian 插件也支持独立的插件语言选择（默认跟随 Obsidian 界面语言，命令面板名称在插件重载后更新）。为兼容现有数据契约与历史账本，落库的 `REASON_TAGS` 忽略理由标签和候选 `category` 字段仍保存中文规范值，仅界面显示文字翻译。
- **内置 Obsidian 侧边栏轻量插件**：`obsidian-plugin/`（桌面与手机版 Obsidian，`npm run build:obsidian` 生成可直接手动安装的 `dist-obsidian/main.js` 和 `manifest.json`），在侧边栏刷收件箱、收录/忽略/恢复、打开本地笔记、把当前笔记投回研笺。见 [`obsidian-plugin/README.md`](obsidian-plugin/README.md)。
- **持久化与离线外壳**：未同步改动额外镜像到 `localStorage` 日志（即使浏览器清掉 IndexedDB 也能找回）+ 申请 `storage.persist()` 持久化 + Service Worker 离线应用壳（不拦截任何跨域 API，只有用户点「更新」且同步保护通过才刷新）。

## 明确不做（Non-goals）

- **不做多租户 SaaS 或公共研究社区**：每个实例只服务一个 `OWNER_ID` 和一个私有数据仓库，代码主动拒绝公开数据仓库。
- **不内置 LLM、不调付费模型 API、不自己抓论文网页**：找资料、读网页、写摘要交给外部 Agent。
- **不做 PDF 阅读器、不在 Git 里存 PDF、不做 LaTeX 写作**：研笺管链接、结构化笔记、推荐理由和你的判断，深读与写作去 Zotero / Obsidian 或你的阅读器。
- **不内置 Agent 找资料调度器**：外部 Agent 的找资料调度在外部平台运行，`config/tasks.json` 里的任务卡片只是展示快照（手机 App 自身的收件箱定时拉取与本地通知见下文手机章节，两者不是一回事）。

## 版本演进与当前路线（当前最新 `v0.8.0`）

`0.5.0` 确立了沿用至今的拓扑基线（1.0 前的 minor 版本）：GitHub Pages local-first 网页 + 极简兼容网关拓扑已正式上线并通过真环境验证，旧单体 Worker 代码已从仓库退役（v1 数据格式保持兼容）。数据契约（`records/*.md` 8 键格式、不可变 `inbox/*.json`、`library.mjs verify`）保持稳定；正式 1.0 的稳定接口承诺留在这套拓扑经过一段真实使用之后再做。

`0.5.1` 是同一数据契约上的去重/分拣加固补丁：arXiv `/html/` 链接归一与历史反馈 key 兼容、带 `about` 的交叉评议保留在待审且不污染 URL 负反馈、`accept` 按强键复用已有正式记录防重复、`/check` 跨天有界扫描收件箱。

`0.5.2` 在同一数据契约上增加分拣体验改进：网页/插件收件箱里同源未审普通候选（无 `about`）折叠为一张主卡（保留各家推荐理由、收录/忽略一并结算），新增纯本地计算的**「统计」页**（`#stats`、底部第 5 个 tab：各来源已审收录率、理由分布、忽略间隔与正向信号池，不联网不打分），并修正本地 MCP/CLI 的 `feedback`/`check` 工具描述以对齐 `key: ""` 与 `about` 语义。

`0.6.0` 在同一数据契约上新增鸿蒙 NEXT、Android、iOS 三端只做手机版的原生薄壳：离线内置 Vite 包 + 10 命令原生桥、原生安全存储凭证（Asset Store / Keystore / iOS Keychain，Token 不落 WebView `localStorage`）、原生模态 OAuth 与共享 `exchangeOAuthCode`（网关零改动）、本机优先 IndexedDB 同步，以及手动贴链接 + 系统分享投递 `agent-share` 候选进收件箱。已在三台模拟器实测通过（真实 OAuth 登录、分拣提交、链接分享、持久化及鸿蒙/Android 真断网离线冷启动）；物理真机刻意不测（真机问题后续按用户反馈 issue 跟进）。网页行为与 Worker 无变化。

`0.7.0` 首次引入手机本地通知；**`v0.7.3` 起改为「用户自选每日时间点拉取 + 有新才通知」**（替代「前台同步后弹新候选横幅」「到点不问数据有没有的空闹钟」和 15 分钟周期轮询）：桥命令仍为 **14 个**，`notifications.configureWatch` 接收 `{enabled, times, includeTitles, runNow?, repo, labels?}`（`v0.8.0` 起可选 `labels` 传入本地化通知标题与正文模板，未传时回退当前语言默认模板；中文默认标题为「研笺收件箱有新候选」）。设置页为「通知与定时拉取」卡：每日拉取开关（默认开启）、每天拉取时间点（默认 `09:00`、`20:00` 两个，可添加/删除 **1–5 个** `HH:MM` 时间点，自动去重排序）、默认关闭的「通知正文显示候选标题」开关，以及「立即拉取一次」按钮。原生检查器直接读系统安全存储里的 Token，用 HTTPS（禁重定向、带 `User-Agent`）只读拉取私库 `inbox/` 文件名列表（只 GET 不写库），按不可变文件名集合差集计算新增（最多详拉 12 个文件、按 `items` 精确计条数）：首次只建基线不弹；有新文件且 **App 不在前台** 才弹「研笺收件箱有新候选」（正文默认只显示数量，`includeTitles` 开启时最多附前 2 个真实标题）；**通知发布成功后才推进基线**，权限未开或拉取失败不推进基线、下次重试不静默丢提醒；无新增记 `no-new` 不弹。各端调度：**Android** 每个时间点一个系统闹钟（`AlarmManager.setAndAllowWhileIdle`），到点只重排**自己那一个槽位**到明天（`scheduleSingleTimeFromPrefs`，不会把后面相邻时间点挤到明天），再触发一次性 `JobScheduler`（`RUN_NOW_JOB_ID=6203`）后台拉取；重启后 `BOOT_COMPLETED` 恢复所有闹钟，`scheduledCount` 用 `PendingIntent.FLAG_NO_CREATE` 回读真实闹钟数；普通权限 `ACCESS_NETWORK_STATE` 供 `JobScheduler` 网络约束使用（安装即授予不弹窗）。注意 `setAndAllowWhileIdle` **非精确闹钟**：Android 会分配非精确交付窗口并在窗口内合批唤醒（`dumpsys alarm` 实测距触发约 3 分钟的闹钟 `window≈96s`、距约 7 分钟的 `window≈276s`；模拟器实测 T1 在 `+96.6s` 触发、T2 在窗口末端 `+276.6s` 触发，偏差为数十秒到数分钟），对「一天早晚两次看新候选」足够，但不是秒级精确闹钟。**鸿蒙** 用「主进程最近时间点定时器 + 冷启动/回前台补漏重排（`rearmTimepointsIfNeeded`）+ 系统 `WorkScheduler` 兜底窗口（`InboxWatchWork` 扩展，**官方最小周期 2 小时**，独立 `:workScheduler` 进程执行，不依赖代理提醒配额）」：模拟器实测后台未深度冻结时定时器可精确到点触发；若被系统深度冻结或回收，会在回前台或下一个 `WorkScheduler` 窗口补拉（回前台时已在前台则不弹横幅、只推进基线）。跨进程共享的已知文件基线、前台心跳与最近检查结果统一写入 `filesDir` 下的共享状态 JSON（原子替换、发通知前二次读盘去重），避免主进程与 `:workScheduler` 扩展进程因 preferences 缓存不一致而重复提醒。**iOS** 系统不允许普通 App 后台定时联网拉数据，如实返回 `unsupported-background-check`（禁用时间点相关控件、不排假闹钟；打开或回到 App 仍自动同步，三端也都不再在前台同步后弹多余横幅）。点击通知深链跳收件箱 `#inbox`。网页端 `supportsNotifications: false` 完全不显示通知卡、零行为变化。**未做服务端远程推送（APNs / FCM / Push Kit）**。自 `0.7.0` 起同时包含 **iOS 原生 Share Extension（`YanjianShare`）**、三端系统分享面板跨 App 实测闭环与后台拉起立即消费。

`v0.7.4`–`v0.7.5` 收紧鸿蒙权限与分拣体验：鸿蒙 `module.json5` 仅保留 `ohos.permission.INTERNET`（移除未使用的 `PUBLISH_AGENT_REMINDER`），新增公开隐私政策页；忽略理由精简为 3 个标签加自定义输入，iOS IPA 构建剥离调试符号路径，新增 `skills/yanjian-research` 研究接力说明，QA 测试仓坐标外移并纳入隐私门禁。

`v0.8.0` 在同一数据契约上新增暗色模式与中/英双语界面、Obsidian 插件语言选择与原生通知 `labels` 模板（详见上方功能列表），并修复首次连接新私库时本地空基线缓存触发派生 `desk.json` 空提交的同步边界问题。

以下项目按 owner 拍板**暂缓、未定排期**（截至 `v0.8.0` 仍保持暂缓）：

- **更广泛推荐 / 类推荐系统机制**（超出当前外部 Agent 找资料 + 兴趣画像 + 正负反馈账本的发现渠道）：作为开放产品设计问题讨论，研笺保持不内置 LLM。
- **Zotero 客户端内部插件**：当前 Zotero 形态是已验证的**网页直连推送集成**（收藏夹下拉、查重、自动推送、`zotero://` 跳转），不是跑在 Zotero 客户端内部的 add-on。
- **桌面重度整理打磨**：并排对照多个 Agent 推荐理由、受控批量整理动作。跨论文证据冲突的推理计算由外部 Agent 完成（研笺展示与跳转其 `about` 提示，自身不跑 LLM）。

### 手机原生 App（iOS / Android / 鸿蒙 NEXT，只做手机版、不做电脑版）

三端原生薄壳均已实现并在各自模拟器完成初步实测（源码已在本仓库中）。自 `v0.6.0` 起，GitHub Release 附带**自签名的 Android release APK**（手机开启「允许安装未知来源应用」后可直接安装；后续升级必须用同一把 keystore 签名）和**未签名的鸿蒙 HAP**（需自行签名后安装，见下方签名说明）。**应用商店状态（截至 2026-12-28）**：华为 AppGallery 的「正式上架（全网发布）」与「公开测试」均已提交 `0.7.4 (704)`，目前仍在审核中（商店内暂不可下载；正式版已设为「审核通过立即上架」，过审后由华为自动发布）。鸿蒙「代理提醒」服务白名单能力已于同日获批（官方约束仅限申请约定的学习类提醒场景），但当前通知架构走 `WorkScheduler` + 本地通知，不使用也不声明该能力权限。`v0.7.1` 及以前只提供 iOS 模拟器包；**`v0.7.2` 起额外提供未签名的真机 `arm64` `.ipa`** 供 SideStore/AltStore 用用户自己的免费 Apple ID 自签（不提供已签名的 App Store/TestFlight 包，也不需要付费开发者账号——见下方「免费 Apple 开发者账号下的 iOS 使用方式」）。GitHub Pages 上的手机网页版本身仍完整可用，并支持 Safari「添加到主屏幕」全屏使用。

- **共享 UI + 原生薄壳**：直接复用现有 React 19 组件、`AppFacade`、`SyncEngine` 与 IndexedDB 本地库，打成离线内置包 `dist-mobile/`（`mobile/` 入口 + `vite.mobile.config.ts`，严格 CSP `connect-src 'self'`、无内联脚本）。各端原生壳（`apps/mobile/`）只负责宿主与一套 JS↔原生桥（`window.YanjianNative.postMessage` + `yanjian-native-result` 事件，当前源码共 14 个窄命令——原 10 个加 `0.7.0` 新增 4 个 `notifications.*`）：
  - **鸿蒙 NEXT**（`apps/mobile/harmonyos/`）：ArkTS Stage 模型 ArkWeb 壳，虚拟源 `https://yanjian.local` 经 `onInterceptRequest` 从 `rawfile/web` 本地回包；Token 存 **Asset Store**；仅声明 `ohos.permission.INTERNET` 一项权限（自 `v0.7.4` 起移除了未使用的 `PUBLISH_AGENT_REMINDER`，避免真机调试 Profile 未含受限 ACL 时安装被权限授予校验拦下）。
  - **Android**（`apps/mobile/android/`）：纯 Java WebView 壳（包名 `app.yanjian.mobile`，`minSdk 26` / `targetSdk 36`，仅声明 `INTERNET`、`ACCESS_NETWORK_STATE`（JobScheduler 网络约束必需普通权限）、`POST_NOTIFICATIONS`、`RECEIVE_BOOT_COMPLETED` 权限，禁明文流量），虚拟源 `https://yanjian.local` 经 `shouldInterceptRequest` 从 App assets 本地回包；Token 用 **Android Keystore（AES/GCM）** 加密存储；支持真实 `ACTION_SEND` 系统分享 Intent。
  - **iOS**（`apps/mobile/ios/`）：Swift WKWebView 壳（已提交标准工程 `YanjianMobile.xcodeproj`，`SceneDelegate` 场景生命周期），由 App 内本地静态服务在 **BSD socket 内核层绑定 `127.0.0.1`** 的固定端口提供包内资源（`http://127.0.0.1:48217` 属安全上下文且 origin 固定，IndexedDB 跨重启稳定；已实测局域网 IP 访问被拒）；Token 存 **iOS Keychain**；内嵌原生分享扩展 target `YanjianShare`（`app.yanjian.mobile.ShareExtension`）。
- **本机优先与凭证安全**：首屏采用 `void facade.start()` 立即渲染 IndexedDB 缓存收件箱、后台执行同步。同步 `CredentialPort` 通过「启动预读内存 + 串行写穿透队列」包装原生安全存储（`remembered: false` 只存内存，重启后需重登并清除原生槽位）。任何 Token 都不写入 WebView `localStorage`。
- **OAuth 登录（网关与 GitHub App 零改动）**：全屏原生模态 WebView 加载 GitHub 授权，原生拦截现有 Pages 回调 URL（`https://king-ty.github.io/Yanjian/auth/callback`）而不加载 Pages，再由原生 HTTP 携带固定 `Origin: https://king-ty.github.io` 请求 `/auth/oauth/exchange`（窄命令 `oauth.exchange`）。与网页回调页共用纯函数 `exchangeOAuthCode`（PKCE/state 严格校验保留）。要让 `ghu_` OAuth 令牌能访问你的私有数据仓库，需把该 OAuth GitHub App 安装到对应私有仓库（GitHub App 按仓库安装的平台规则；也可改用粘贴 PAT 连接）。
- **分享进收件箱（绝不直写正式库）**：App 内「链接快速投递」输入链接经 `createImmutableInboxFile` 写入 `agent-share` 不可变 `inbox/*` 候选报告（`source: "share"`）。三端系统分享接收均已实现并在模拟器实测闭环：
  - **iOS 原生 Share Extension**（`YanjianShare`，bundle id `app.yanjian.mobile.ShareExtension`）：在 iOS 系统分享面板直接显示研笺图标，把提取到的 `https://` 链接写入 **App Group（`group.app.yanjian.mobile`）共享文件队列**（`flock` 跨进程文件锁 + 原子 JSON 写入、去重、上限 100 条；扩展自身不联网、不强行拉起宿主 App）。主 App 原生 `share.consume` 同时排空内存队列与该共享队列，返回契约 `{ urls, texts }` 不变（TS 零改动），复用现有 `agent-share` 投递链路。同时保留 `yanjian://` 自定义 scheme。
  - **Android**：支持 `ACTION_SEND`（`text/plain`），冷启动走 `onCreate`、后台 `singleTask` 拉起走 `onNewIntent`。已在模拟器上拉起真实系统 Sharesheet，用模拟器内真实触摸点选「研笺」（并在 AOSP 选择器上点 `Just once`）实测后台与强杀冷启动两种场景均落库到 QA 测试私库。
  - **鸿蒙 NEXT**：`sendData` skill 声明 **`utd`**（`general.text` 与 `general.hyperlink`、`maxFileSupported: 1`；Share Kit 分享面板不认裸 MIME `type`），`MobileHost` 通过 **`systemShare.getSharedData(want)`**（`@kit.ShareKit`）解析分享内容。已从华为浏览器系统分享面板（「全部」列表中的研笺）真实点选实测。热后台分享到达即由组合根（`mobile/main.tsx` 监听 `yanjian-share-arrived`/`pageshow`/`visibilitychange` 并加在飞锁）立即消费投递，不再受后台冻结定时器停顿影响；热后台与强杀冷启动两场景均在点完研笺后零手动触碰屏幕落库 QA 测试私库。
- **本地通知（仅手机原生 App；本机通知而非服务器远程推送；完整契约与机制见上方 `v0.7.3` 段）**：
  - 设置页卡片名为「通知与定时拉取」，**只在原生手机壳显示**（网页端 `supportsNotifications: false` 完全隐藏）：系统通知权限状态与开启按钮、「定时拉取新候选」开关（默认开）、1–5 个 `HH:MM` 时间点（默认 `09:00` / `20:00`）、可选显示标题开关（默认关）与「立即拉取一次」按钮；原生检查器只 GET 私库 `inbox/` 列表按不可变文件名差集计新，有新且 App 不在前台才弹本地通知（点击深链 `#inbox`），不再在前台同步后弹横幅。
  - **Android**：通知渠道 `yanjian_inbox`，每个时间点一个 `AlarmManager.setAndAllowWhileIdle` 非精确闹钟（交付窗口数十秒至数分钟）+ 触发一次性 `JobScheduler` 后台拉取（到点只重排自身槽位 `scheduleSingleTimeFromPrefs`）+ `BOOT_COMPLETED` 开机重排；系统 `force-stop` 按 Android 语义清闹钟（重开 App 自动恢复）。
  - **iOS**：系统不允许普通 App 后台定时联网拉取，`configureWatch` 如实返回 `reminderMode: "unsupported-background-check"`（`watchScheduled: false`，UI 禁用定时开关/时间点/立即拉取并如实说明，**不建 `UNCalendarNotificationTrigger` 假闹钟**）；打开或回到 App 仍自动同步，`postLocal` 本地通知能力保留但不用于后台定时拉取。
  - **鸿蒙 NEXT 通知**：自 `v0.7.3` 起采用**用户自选每日时间点 + 有新才弹**（`notificationManager.publish`，`SERVICE_INFORMATION` 槽位、点击 `#inbox`），由主进程定时器 + 冷启动/回前台补漏（`rearmTimepointsIfNeeded`）+ 系统 `WorkScheduler` 扩展兜底窗口触发（跨进程基线经 `filesDir` 共享 JSON 原子读写去重）——**不使用 `reminderAgentManager`、不声明 `PUBLISH_AGENT_REMINDER`（自 `v0.7.4` 起仅声明 `INTERNET`）**。模拟器端到端实测通过（独立 `:workScheduler` 进程拉取并发通知、锁屏截图、跨进程去重、后台准点触发、`no-new` 不弹）；物理华为手机的送达与省电后台唤醒未实测（验证期间未连接物理手机）。
  - 三端均已在专用模拟器实测（详见 [`docs/testing.md`](docs/testing.md) §8），点击通知均路由 `#inbox`；鸿蒙本地通知显式使用 `SERVICE_INFORMATION` 通知槽位（实测开启状态栏图标、声音与振动标志 `remindFlags=59`，不再折叠进「更多通知」静默区）。服务端远程推送（APNs/FCM/Push Kit）不在本期范围。
  - 已验证：在三台专用模拟器/仿真器（鸿蒙 NEXT API 26、Android API 36、iOS 27.0）配合独立合成测试私库完成真编译安装、真实 GitHub 一键 OAuth 登录入原生安全存储并强杀重启保留、PAT 连测试仓同步与交叉评议可见、忽略分拣只提交 `data/decisions`/`data/feedback.json`（不动 `inbox/`、`records/`、`desk.json`）、链接投递产生 `agent-share`、杀进程重开本地与凭证持久化；鸿蒙与 Android 真断网离线冷启动已实测闭合。iOS 非 QA 包经断言确认不含 QA 测试端点（实测返回 HTTP 405）。
  - 未测 / 未闭合：**全程未触碰任何物理手机**（含真机上的通知权限弹窗、送达与后台拉起）——按 owner 拍板不做专项真机测试阶段，真机兼容问题交由用户提 GitHub issue 后跟进。服务端远程推送（APNs / FCM / Push Kit）未实现。iOS 模拟器 OS 层真断网离线冷启动**未闭合**（iOS 模拟器飞行模式不切断模拟器 `URLSession` 网络，且刻意未关闭 Mac 主机 Wi-Fi 以保护主机网络）；物理真机上的系统分享面板拉起与安装包分发同样未测（以上均为模拟器验证）；iOS 不提供 App Store/TestFlight 预签名安装包，公开 Release 的鸿蒙 HAP 为未签名包（真机安装按下方签名说明自签，或走 AppGallery 分发）。`v0.7.1` 已将新品牌图标（品牌蓝底、白色信封与墨蓝抽屉面板）统一应用到 iOS 主 App 与 Share Extension 图标、Android 自适应桌面图标和鸿蒙应用图标；网页浏览器标签页 favicon（`index.html` 与 `auth/callback/index.html`，经 `web/favicon.svg` 打入哈希 `assets/`）也在 `main` 上换为新图标并随手动 `workflow_dispatch` 部署到 Pages（在 `v0.7.1` tag 之后）；`v0.7.1` GitHub Release 已附上包含本地通知、分享改进与新图标的自签 Android release APK 与未签名鸿蒙 HAP；鸿蒙/iOS 真机安装需按下方说明自签；iOS 自 `v0.7.2` 起 Release 附未签名真机 `.ipa` 供 SideStore/AltStore 自签，但不提供已签名的 App Store/TestFlight 二进制，且该未签名 IPA 未在物理 iPhone 上实测侧载安装）。
  - 签名说明：Android release APK 用仓库外的本地自签 keystore 免费签名（`~/.config/yanjian-signing/android/`）。鸿蒙本地 OpenHarmony 调试 CA 签名只适用于模拟器；**华为鸿蒙商用真机需要华为开发者账号**（实名认证免费）在开发者中心「ID、证书和Profile」下申请调试证书（`.cer`）并创建**绑定真机 UDID 的调试 `.p7b`** 来签名（正式上架另需发布证书审核与备案）。公开 Release **有意只附未签名 HAP**：调试 Profile 内嵌了特定设备 UDID（只有列在其中的手机能装那份签名包），且签名私钥绝不能公开。给自己的华为手机离线签 Release HAP 的方法：把华为调试 `.cer` 链（转 PEM 时注意**叶子证书放最前**——华为下载的 `.cer` 文件内顺序是「根→中间 CA→叶子」）和调试 `.p7b` 放在仓库外，调用 DevEco 自带官方工具：`java -jar <DevEco>/sdk/default/openharmony/toolchains/lib/hap-sign-tool.jar sign-app -mode localSign -keyAlias <别名> -keyPwd <密码> -appCertFile <链.pem> -profileFile <调试.p7b> -profileSigned 1 -inFile <未签名.hap> -signAlg SHA256withECDSA -keystoreFile <私钥.p12> -keystorePwd <密码> -outFile <已签.hap> -compatibleVersion 12 -pwdInputMode 0`，再用 `verify-app -inFile <已签.hap> -outCertChain <链.cer> -outProfile <p.p7b>` 验签（注意参数是**大写 `C`** 的 `-outCertChain`）。调试 `.p7b` **不需要**代理提醒能力（`allowed-acls` 为空即可）；AGC 提示的「到 APP ID 详情关联证书指纹」只影响调用华为云端能力，不影响本地 `hdc install` 和本地通知。仓库源码 `build-profile.json5` 的 `signingConfigs` 始终为空。

构建与静态检查命令（在仓库根目录运行；不会部署或 push）：

```sh
npm run mobile:web:build     # 打 dist-mobile/（严格 CSP、相对资源路径）
npm run mobile:smoke         # 校验移动端包 CSP 与安全拷贝逻辑
npm run mobile:project:check # 检查三端原生壳：14 桥命令一致、最小权限、Swift 文件工程登记、签名/个人 ID 隐私
npm run mobile:harmony:build # DevEco hvigorw 打未签名鸿蒙 HAP
npm run mobile:ios:ipa       # 打未签名 iphoneos arm64 真机 .ipa（无 QA、未签名），供 SideStore/AltStore 用户自签
npm run mobile:harmony:sign  # 离线本地调试签名（签名材料只放仓库外 ~/.config/yanjian-signing/）
npm run mobile:android:build # Gradle 打 Android 调试 APK（app-debug.apk）
npm run mobile:android:release # 打自签 Android release APK（读仓库外 keystore.properties，并用 apksigner 验签）
npm run mobile:ios:build     # xcodebuild 打 iOS 模拟器 .app（内嵌 YanjianShare 扩展；非 QA，不编 QA 测试端点）
```

### 免费 Apple 开发者账号下的 iOS 使用方式（v0.7.2 起，无需 $99 年费）

有两条零成本在 iPhone 上使用研笺的路径（作者不需要交 $99 苹果开发者年费，也不需要自己有 iPhone）：

1. **网页版「添加到主屏幕」（推荐给所有 iPhone 用户，最省事）** — 用 Safari 打开 `https://king-ty.github.io/Yanjian/` → 点「分享」→ **「添加到主屏幕」**。`index.html` 与 `auth/callback/index.html` 均已加入 `apple-touch-icon`（180×180 新品牌图标，打入哈希 `assets/`）和 `apple-mobile-web-app-capable` / `mobile-web-app-capable` / `apple-mobile-web-app-status-bar-style`（`default`）/ `apple-mobile-web-app-title` 配置，从主屏幕点开即全屏 App 体验。收件箱筛选与 GitHub 同步等核心功能与桌面一致；「别的 App 分享面板里直接出现研笺」与原生本地通知需原生壳。
2. **未签名真机 IPA（`yanjian-ios-0.8.0-unsigned.ipa`）供 SideStore / AltStore 免费自签** — GitHub Release 额外提供**真机专用 `arm64`（Mach-O `platform IOS`，非模拟器）且完全未签名**的 `.ipa`（含 `Payload/YanjianMobile.app` 与内嵌 `PlugIns/YanjianShare.appex`、`CFBundleSupportedPlatforms=[iPhoneOS]`、新品牌图标资产，无 `_CodeSignature`、无 `embedded.mobileprovision`、无 QA 测试仓锁）。由 `npm run mobile:ios:ipa`（`scripts/build-ios-device-ipa.mjs`）构建。
   - **用户用自己的免费 Apple ID 安装步骤**：（1）按 SideStore（或 AltStore）官方指引在 iPhone 上装好侧载工具（首次配置需电脑一次，之后 SideStore 用手机本地回环 VPN 自动续签）。（2）在 iPhone 上下载 `yanjian-ios-0.8.0-unsigned.ipa`，用 SideStore 导入打开。（3）在 SideStore 中登录**用户自己的免费 Apple ID** 进行签名——SideStore 会替用户向苹果申请绑定**该台手机 UDID** 的描述文件，因此官方发布的 IPA 本身不含任何人的 Team ID 或描述文件。（4）按提示保持 SideStore 续签 VPN 工作：免费签名有效期 7 天，由 SideStore 自动刷新。（5）在研笺内先登录 GitHub 并配置数据私库，再使用分享/粘贴投递。
   - **免费账号限制与代码兜底**：免费 Apple ID **不支持 App Groups 能力**（苹果官方限制）。SideStore/AltStore 重签剥掉 App Group 权限后，`FileManager.containerURL(forSecurityApplicationGroupIdentifier:)` 返回 `nil`，`ShareQueueStore.isAvailable` 为 `false`，此时 `YanjianShare` 自动切换为**「复制链接」兜底界面**（不再写不存在的共享队列，也不再 1.8 秒自动关闭），用户点「复制链接」后链接写入 `UIPasteboard`、按钮变为「已复制」并给出操作指引；随后打开研笺在收件箱「链接快速投递」框粘贴并点「投递」。有 App Group 容器时（模拟器或付费签名）保持原有行为（写入 flock 锁保护的共享队列、1.8 秒自动关闭）。免费账号同时最多侧载 3 个 App（苹果上限），主 App 本地通知不需要付费能力、可正常使用。
   - **投递前提边界（重要）**：研笺移动端的链接投递（`submitSharedUrlImpl`）是向**远端 GitHub 数据私库 `inbox/` 写入不可变 `agent-share` 文件**，所以必须先登录 GitHub 并配置数据仓库。未登录时主 App 会从原生分享队列弹出链接后逐条投递失败并跳过（既有行为），导致这几条队列链接丢失——请务必先登录再使用分享入口。
   - **测试证据与诚实边界**：单测覆盖了 IPA 校验/清理逻辑，并用 `swiftc` 真编译执行 `ShareQueueStore.swift` 验证有容器与 `nil` 容器两种情况。在 iOS 模拟器（`YanjianMobileQA-iPhone`）上用临时宿主编译了**仓库原样 `ShareQueueStore.swift` 和 `ShareViewController.swift`**，带断言和截图实测两条路径均通过（正常路径入队 1 条且隐藏复制按钮；无容器兜底界面按钮无重叠，点击后精确写入 `UIPasteboard`），并验证非 QA `0.7.2` 主 App 把 App Group 队列文件消费清空为 `[]`。**但是，`yanjian-ios-0.8.0-unsigned.ipa` 未在物理 iPhone 上通过 SideStore/AltStore 真实侧载安装测试**（无物理设备）。如遇问题欢迎提 GitHub issue。

`scripts/prepare-mobile.mjs` 只把构建好的 `dist-mobile` 拷进已 gitignore 的原生资源目录，并在原生编译前断言严格 CSP。修改 iOS 原生工程结构时需同步手工维护 `apps/mobile/ios/project.yml` 与已提交的 `YanjianMobile.xcodeproj/project.pbxproj`（**不要直接运行 `xcodegen` 覆盖 `project.pbxproj`**——实测会丢失扩展嵌入阶段的 `CodeSignOnCopy`、重命名 `Embed App Extensions` 并重新生成 ID；仓库已提交 `.pbxproj`，直接用 `xcodebuild` 构建不需要装 `xcodegen`）。

## 架构与目录分工

```text
 外部 Agent（CLI/MCP 或 HTTP）                     你（手机或电脑浏览器）
             |                                                 |
      agents/（CLI/MCP）                                  web/ React 19 应用
   gateway/（极简 Cloudflare Worker：                        |  （静态托管在 GitHub Pages）
    OAuth 换码 + /api/agent/v1 + 口令管理）                  v
             |                                      lib/（领域规则、应用门面、
             v                                       同步引擎、IndexedDB 本地存储）
 私有 GitHub 数据仓库  <--- 非强推 Git CAS 提交 -------+  （浏览器直连 GitHub CAS 同步、
 （你自己的独立私有仓库）       expectedHeadOid CAS    |   直连 Zotero/Obsidian 推送）
   inbox/*.json（不可变候选报告）
   records/*.md（正式 Markdown 记录，固定 8 键头部）
   data/decisions/、data/tombstones.json、data/feedback.json
   data/integrations.json、interests.md、data/state.json、data/aliases.json
```

| 位置 | 责任 |
| --- | --- |
| `lib/` | 单一事实源：`domain/` 纯领域规则、`app/` 无界面应用门面（含本机外观/语言偏好协调器）、`i18n/` 中英词表与显示映射、`platform/` 端口与适配器（含主题 DOM 适配）、`sync/` 拉取/三方合并/非强推 CAS 同步、`usecases.ts` 与 `external-push.ts`（Zotero/Obsidian 直连） |
| `web/`、`components/`、`hooks/` | 手机优先 React 19 + Vite 静态前端（hash 路由、严格 meta CSP、离线 SW 外壳）。`web/main.tsx` 是网页唯一组合根，OAuth 登录成功固定回 `#inbox`；`mobile/main.tsx` 是原生包内组合根 |
| `lib/platform/mobile/` 与 `apps/mobile/` | 纯 TS 原生桥客户端/平台适配（`lib/platform/mobile/`，含可选 QA 非测试仓写拦截护栏）与三端只做手机版的原生薄壳（`apps/mobile/{harmonyos,android,ios}/`）。`lib/app/share-submit.ts` 构造 `agent-share` 候选，`components/mobile-link-dock.tsx` 提供原生链接投递区（网页端自动隐藏） |
| `gateway/` | 极简 Cloudflare Worker（`worker.ts` 纯路由、`routes/`、KV 哈希口令、OAuth 换码与自助口令管理；`cutover-entry.ts` 用于仍挂有旧 DO 绑定的槽位安全切槽） |
| `obsidian-plugin/` | 复用 `lib/` 代码的 Obsidian 插件（构建到 `dist-obsidian/`） |
| `agents/` 与 `scripts/` | 直接复用 `lib/domain/*.ts` 的 CLI/MCP；离线维护（`scripts/library.mjs`）、校验和备份（`scripts/backup.mjs`）、口令脚本（`scripts/agt-token.mjs`）与各类门禁脚本 |

完整架构说明与部署/回滚手册见 [`docs/architecture-v2.md`](docs/architecture-v2.md)。

## 三分钟离线本地试用

Node.js `^22.22.2` 或 `^24.15.0`（推荐 24）。在项目根目录运行，数据目录须为尚不存在的新路径。**离线可用，无需安装依赖、注册服务或部署**：

```sh
node scripts/library.mjs init ../demo-desk
export YANJIAN_DIR="$PWD/../demo-desk"
node agents/cli.mjs validate < agents/example.json
YANJIAN_ALLOW_SUBMIT=1 node agents/cli.mjs submit < agents/example.json
node scripts/library.mjs verify "$YANJIAN_DIR"
```

打开 `../demo-desk/inbox/` 可看到生成的候选文件。重复原样投递返回 `unchanged`（幂等）。支持 MCP 的客户端可把 `node agents/mcp.mjs` 配进 `mcpServers`（环境变量设 `YANJIAN_DIR`）。本地模式只写本地工作副本的 `inbox/`，不会自动 `git commit` / `git push`；需要远端网页看到候选时，由你核对差异后自行提交推送（或使用直连模式）。只在可信进程里按需开启写入。详见 [Agent 接入指南](agents/README.md)。

## 独立部署（GitHub Pages + 极简网关）

完整手册与回滚步骤见 [`docs/architecture-v2.md`](docs/architecture-v2.md) §6。

1. **建私有数据仓库**并推到你本人 GitHub 账号下的新建**私有**仓库：

   ```sh
   node scripts/library.mjs init ../my-research-data
   cd ../my-research-data
   git init -b main && git add . && git commit -m "Initialize Yanjian data"
   # 在 GitHub 建私有仓库并把 main 推上去
   ```

   记下你的 **GitHub 数字用户 ID**（`gh api user --jq .id`）和仓库规范全名 `owner/repo`。

2. **创建 Workers KV 命名空间**（标题在账号内唯一即可）并复制 gitignored 本地配置：

   ```sh
   npx wrangler kv namespace create MY_AGT_KV
   cp wrangler.jsonc wrangler.gateway.local.jsonc
   ```

   `wrangler.gateway.local.jsonc` 已被 gitignore（`wrangler*.local*.json*`）。修改其中 `kv_namespaces[0].id` 为新 KV ID；在 `vars` 里填 `OWNER_ID`（数字用户 ID 字符串）、`DATA_REPO`（`owner/私有数据仓库名`）、`DATA_BRANCH`（`main`）、`ALLOWED_ORIGINS`（`https://<你的用户名>.github.io`）和 `GITHUB_CLIENT_ID`（第 3 步获得）。保持默认 `main: "gateway/worker.ts"` 且不写 `durable_objects`/`migrations`（默认 Worker 名 `yanjian-gateway-preview` 用于预览部署，安全；全新自部署建议改成你自己的 Worker 名）。若要把 Worker 部署到**已挂有旧版 `DeskVault` DO 绑定的旧槽位**，须改为 `main: "gateway/cutover-entry.ts"`、保留 `VAULT` DO 绑定并去掉 `assets`/`migrations`（见手册）。

3. **创建并安装私有 GitHub App**：通过 GitHub App Manifest 流程创建（权限仅 `Contents: Read and write`、关闭 webhook），`callback_urls` 填你的 Pages 回调地址 `https://<你的用户名>.github.io/<你的代码仓库名>/auth/callback`，`homepage_url` 填你的 Pages 地址。Install 时选 **Only select repositories** 并只勾选你的私有数据仓库。把 `client_secret` 和一把仅授权该数据仓库 `Contents` 读写的 fine-grained PAT 用 stdin 直接写入 Worker secret（不写进配置文件）：

   ```sh
   npx wrangler secret put GITHUB_CLIENT_SECRET --config wrangler.gateway.local.jsonc
   npx wrangler secret put GITHUB_VAULT_TOKEN --config wrangler.gateway.local.jsonc
   ```

4. **部署网关和 Pages 网页**：
   - 先 dry-run 再正式部署网关：`npx wrangler deploy --config wrangler.gateway.local.jsonc --dry-run && npx wrangler deploy --config wrangler.gateway.local.jsonc`。
   - 在你的代码仓库 GitHub 页面：**Settings → Pages → Build and deployment → Source: GitHub Actions**。把 `.github/workflows/pages.yml` 里的 `VITE_GATEWAY_URL` 改成你的网关源，`VITE_DEFAULT_REPO` 可选填 `owner/数据仓库`（留空则让用户在设置页填）。手动运行 **Actions → "Deploy static web app to GitHub Pages"**。
   - 打开 Pages 站点 → 底部「设置」→ 点 **「使用 GitHub 一键登录」**（或粘贴 fine-grained PAT）。登录成功直接落在收件箱（`#inbox`）。
   - 可选任务卡片：在数据仓库编辑 `config/tasks.json`（`daily`/`weekly` 各含 `label`、`title`、`summary`、`url`，`url` 限不带账号密码的 HTTPS）。真实调度由外部平台负责，页面只展示配置快照。

## 数据格式与容量细节

- **Markdown 头部格式**：`records/*.md` 在两条 `---` 之间每行一个固定字段，值为 JSON 表示（严格 8 个字段 `id`、`kind`、`title`、`topic`、`url`、`starred`、`updatedAt`、`links`），随后是正文（上限 30,000 个 UTF-16 代码单元）。采用逐行 JSON 格式是为了研笺内部严格无歧义往返；推送到 **Obsidian vault** 的笔记则输出标准 YAML frontmatter 属性面板格式。
- **ID、墓碑与关联**：`id` 和 `kind` 创建后保持不变；`links` 只能指向 `question` 的 ID（最多 32 个）。删除通过墓碑 `data/tombstones.json` 记录而非写入 `deletedAt` frontmatter。候选 ID 由内容哈希加 `data/aliases.json` 映射生成，对同 URL/DOI 跨天跨 Agent 强去重。
- **索引与报告上限**：索引文件上限 4 MiB、30,000 条；单份报告上限 24 KiB UTF-8、最多 8 条。定时任务的已落盘报告允许 `0` 条（安静日），而 Agent `submit` 接口要求 **1–8 条**。类别限 `论文`、`开源`、`研究`、`新闻`、`兴趣`、`博客`，标题 ≤240、主题 ≤80、正文 ≤12000、URL 为不带账号密码的 HTTPS 或空字符串（≤2048）。
- **并发安全**：网页保存基于读取时的 commit SHA，通过 GraphQL `createCommitOnBranch` `expectedHeadOid` 原子 CAS 非强推提交；外部任务推进分支时自动拉取合并或进入冲突审阅，绝不强推覆盖，也不丢本地草稿。
- **本地模式说明**：`YANJIAN_DIR` 模式只写本地工作副本的 `inbox/`，不会自动 `git commit` / `git push`；需要远端网页看到候选时，由你核对差异后自行提交推送（或使用 GitHub 直连模式）。

## 迁移、重建与日常维护

先在独立检出目录备份（见[备份与恢复指南](docs/backup.md)），保留原提交号。已有 v1 数据执行：

```sh
node scripts/library.mjs migrate ../my-data
node scripts/library.mjs verify ../my-data
# 手工修改了 Markdown 或需要重建索引时
node scripts/library.mjs rebuild ../my-data
node scripts/library.mjs verify ../my-data
```

迁移会保留旧编号（写入 `data/aliases.json`），按内容生成稳定候选标识；重复执行已完成的迁移只做校验。回退或修复数据前先在独立目录核对差异、保留其间新增的笔记与候选报告，**绝不使用强制推送（`--force`）覆盖线上私库**。

## 开发与贡献

```sh
npm ci
npm test              # 261 个 node:test + jsdom 测试（无 Vitest）
npm run test:coverage # V8 覆盖率门禁：行 >=99.5%、函数 >=96%
npm run verify        # 总门禁（隐私、架构、lint、格式、tsc、覆盖率、构建冒烟、插件、dry-run）
npm run check:worker  # 用 wrangler.jsonc 安全预览配置做 dry-run（不部署）
npm run test:e2e      # 13 套 Playwright E2E（支持 E2E_ONLY=... 过滤）
```

贡献前请阅读 [CONTRIBUTING.md](CONTRIBUTING.md)、[AGENTS.md](AGENTS.md)、[测试指南](docs/testing.md)（分层与当前未测边界）和 [SECURITY.md](SECURITY.md)（漏洞私下报告方式）。

## 许可证

Copyright (c) 2026 King-ty.

本项目采用 **MIT + No Capture License（`MITNC-1.1`）**，SPDX 标识 `LicenseRef-MITNC-1.1`。全文见 [`LICENSE`](LICENSE)，官方上游仓库为 [`the-shop/mitnc`](https://github.com/the-shop/mitnc)。

简言之：除许可证第 2 节定义的「排除对象（Excluded Parties）」（指在公开知识上训练模型、又对公开科研施加不对称限制或对前沿模型搞排他性 VIP 特供的 AI 实验室及其特定关联方，具体判定标准与豁免情形以原文为准）之外，任何个人或组织都享有 MIT 风格的使用、复制、修改、分发、再许可和商用自由。独立普通用户可以把代码交给自己选择的第三方 AI 编程工具做服务于自身的临时会话处理（第 2(d) 节），不等于把权利授予被排除对象。本许可证属于 source-available，不是 OSI 认证的开源许可证，因此 GitHub 许可证栏显示为 `Other`。
