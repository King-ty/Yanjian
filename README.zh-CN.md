# 研笺 · Yanjian（中文说明）

[![ci](https://github.com/King-ty/Yanjian/actions/workflows/ci.yml/badge.svg)](https://github.com/King-ty/Yanjian/actions/workflows/ci.yml)
[![License: MITNC-1.1](https://img.shields.io/badge/License-MITNC--1.1-red.svg)](LICENSE)
[![Node](https://img.shields.io/badge/Node-%5E22.22.2%20%7C%20%5E24.15.0-43853d.svg)](package.json)

**研笺是 AI Agent 找资料与主力科研工具之间的「人工快速筛选中间层」。**

外部 Agent（ChatGPT 定时任务、Claude Code、Codex、Kimi、自建脚本等）负责找资料、写推荐理由并投递候选；你在手机上快速过目或在电脑上整理。审过的内容以 Markdown 保存在你自己的 **Private GitHub 数据仓库**，直接进入 **Obsidian、Zotero** 等主力科研平台深加工。支持中/英双语与浅色/深色界面。

**可直接打开[网页版](https://king-ty.github.io/Yanjian/)试用，或从 [Releases](https://github.com/King-ty/Yanjian/releases/latest) 下载安装包（当前 `v0.8.1`）。** Android APK 已自签可直接安装；鸿蒙 HAP 为未签名包、iOS IPA（`yanjian-ios-0.8.1-unsigned.ipa`）为供 SideStore/AltStore 自签的未签名真机包（自签方法见[构建与签名指南](docs/mobile-guide.md)）。数据仓库必须是**你自己的私有仓库**。

[English README](README.md) · [变更记录](CHANGELOG.md) · [Agent 接入指南](agents/README.md) · [Agent HTTP API](docs/agent-api.md) · [外部库集成说明](docs/integrations.md) · [手机构建与签名](docs/mobile-guide.md) · [架构与部署手册](docs/architecture-v2.md) · [测试指南](docs/testing.md) · [备份与恢复](docs/backup.md) · [维护约定](AGENTS.md)

> 许可证说明：研笺使用 **`MIT + No Capture License`（`MITNC-1.1`）**，属于 source-available 许可证（非 OSI 标准开源许可）。它给除「排除对象（Excluded Parties）」以外的所有人 MIT 风格的使用、修改、分发与商用权利；排除对象与豁免条件以 [`LICENSE`](LICENSE) 原文为准。GitHub 显示 `Other` 属预期。

## 为什么做研笺

- **收件箱优先，人掌握最终入库权**：Agent 只能提案，人决定收、忽略还是恢复。Agent 永远不能直写正式库（`records/`），外部网页里的提示词注入最多污染一条候选，进不了正式库。
- **本机优先**。编辑立即存入 IndexedDB，支持离线使用。后台通过三方合并同步到 GitHub，保留并发投递，冲突由用户处理。
- **零模型成本、零重型运维**：研笺**不调用 LLM、不抓论文网页、不跑找资料调度器**，不需要数据库服务器或向量库。静态托管在 **GitHub Pages** 即可，另可选一个极简 Cloudflare Worker + KV 提供 OAuth 换码与受限 Agent 接口。
- **为 Agent 接入而设计**：零依赖 CLI 与 MCP stdio，支持本地副本与直连 GitHub 模式，以及受限 `agt:` HTTP 口令（只能写候选收件箱，永远不能写正式库）。

## 界面预览

以下截图使用**虚构演示数据**（展示浅色中文界面；界面已支持深色模式与中/英切换）。

| 手机端收件箱（390px） | 桌面端文献库 |
| --- | --- |
| ![手机端收件箱（虚构数据）](docs/assets/mobile-inbox.png) | ![桌面端文献库（虚构数据）](docs/assets/desktop-library.png) |

## 核心功能

- **手机审核。** 卡片常驻标题、摘要、来源、收录、忽略、常用理由、详情和原文链接。点放大镜展开搜索和来源筛选，点省略号填写自定义忽略理由。撤销常驻手机顶栏，避免挡住下一张卡片。详情中可以选择收录为论文、问题、笔记或想法，并关联研究问题。
- **按日期浏览。** 可切换待确认、已忽略或全部。按本地日历划分今天、昨天、近 7 天的其余 5 天和更早，默认展开最近有待审内容的一组。各组独立展开，每次加载 50 条，保留全部历史。来源日期超前时，首组显示为「今天及以后」。
- 可按关键词、来源和起止日期筛选，包含首尾两天。同一篇只显示一次，归到匹配条件的最新推荐日期。筛选命中较早投递时，卡片会标注匹配的日期和来源。审核仍对整篇生效。
- **同篇只审一次。** 规范化 DOI 或 URL 相同的普通推荐跨日期、跨 Agent 合为一张卡。收录、忽略、修改理由和恢复适用于整组，仍可查看每份观点并选择来源手动追加。仅标题相似的推荐与带 `about` 的独立评议分别审核。
- **从研究问题追溯资料。** 在正式库打开已保存的问题，展开「关联资料 · 讨论」。正式关联按 `links` 反查，讨论按 `about` 追踪问题、关联资料和多级回复。点开条目即可离线读正文，核对来源、当前审核状态和忽略原因。关键词命中不会自动成为关联。
- 在已授权的环境运行 `node agents/cli.mjs relations Q1` 或调用 `yanjian_relations`。用[研究 Skill](skills/yanjian-research/SKILL.md)追踪多级回复和当前决定，按需读取原文。
- **负反馈账本**：普通候选忽略写入 `data/feedback.json`（恢复即移除）；Agent 可通过 `feedback`（CLI/MCP `yanjian_feedback`）或 `GET /api/agent/v1/feedback` 读取，避免反复推你不喜欢的内容。
- **多 Agent 共享白板**：后来的 Agent 可读今天或跨天（`scope=all`）所有候选与实时审核状态；不可变 `inbox/*.json` 支持 `batch` 一天多次投递；`about` 可挂交叉评议、补充证据或冲突提醒。
- **本地统计（`#stats`）。** 切换时间范围时，按钮的文字和底色立即更新，保持清晰可读。 同篇推荐在个人审核列表只算一篇，每张卡片的同一条忽略理由只计一次。独立评议单列，各来源保留每次投递。收录率按来源计算，用已收录论文数除以已审核论文数，两者都按篇去重。待审、评议和其他类型不进入分母，无已审样本时显示暂无数据。
- **来源趋势。** 每个窗口区分独家和多来源论文。重复率等于同一来源对同篇多投的次数除以其论文投递次数。近 7 天、14 天按本地日历按日展示，全部时间按月展示。每期按推荐日期和当前结果独立去重，同篇可在不同日期出现，整个窗口仍只计一篇。
- **三类 Agent 接入 + 研究接力**：本地 CLI（`agents/cli.mjs`）与 MCP stdio（`agents/mcp.mjs`）、受限 HTTP `/api/agent/v1`（设置页生成 `agt:` 口令，KV 只存 SHA-256 哈希），以及跨会话研究接力 [`yanjian-research` skill](skills/yanjian-research/SKILL.md)。
- **直连 Zotero 与 Obsidian。** 新配置默认在对应版本同步到 GitHub 后推送到 Zotero，也可选收录后立即推送或完全手动单篇、批量推送。模式按本机工作区保存，与 GitHub 自动同步开关独立。Obsidian 使用非强推提交，仅覆盖 `yanjian_id` 相同的笔记。详见[外部库集成](docs/integrations.md)。
- **轻量正式库、冲突裁决与删除恢复**：四类记录、星标、主题、反链与搜索；冲突支持手动编辑合并；删除走墓碑（`data/tombstones.json`）并保留删前快照与恢复面板。
- **免登录体验离线演示。** 从设置或空收件箱进入。三个虚构来源分五天投递 19 条，其中四份推荐合并为一篇。初始有 12 条待确认、2 条已收录、2 条已忽略。试试搜索、连续撤销 10 步、查看示例问题的关联资料和回复、比较各来源趋势。重置或退出后清除演示改动。只有语言和主题与日常使用共用。示例只存在内存中，演示期间不提供登录、同步、外部推送、备份导出或外链入口。当前会话暂停自动同步、接收新分享和启动新的后台推送，退出后恢复原设置。已发出的操作仍可完成，其他标签页、其他设备和系统通知计划独立运行。
- **隐私政策提示与桥错误本地化**：原生桥错误及 `network_failed` / `user_denied` / 超时错误码按当前语言显示友好提示，不再直接出现 `Native operation failed`。鸿蒙首启提供原生隐私政策同意页（同意前不挂载 WebView、不初始化桥；同意后持久化版本号，不同意退出）；登录与设置页显著展示[隐私政策](https://king-ty.github.io/Yanjian/privacy.html)链接。
- **暗色模式与中/英双语界面**：「设置 → 外观与语言」可选外观（跟随系统/浅色/深色）与语言（跟随系统/中文/English）。偏好**只存本机、不进 Git 同步**；手机原生通知标题正文模板和内置 Obsidian 插件语言同步支持（落库 `REASON_TAGS` 与 `category` 协议值仍为中文规范值）。
- **内置 Obsidian 侧边栏插件与离线持久化**：[`obsidian-plugin/`](obsidian-plugin/README.md) 支持在桌面/手机 Obsidian 刷收件箱、分拣并投回当前笔记；未同步改动镜像到 `localStorage` 日志，申请 `storage.persist()`，离线 Service Worker 外壳只在用户确认更新后刷新。

## 平台与分发说明

| 平台 | 当前工程与验证 | 分发方式 | 主要边界 |
| --- | --- | --- | --- |
| **Web** | React 19 静态应用，提供 [Chromium 和 WebKit 回归测试](docs/testing.md) | [GitHub Pages](https://king-ty.github.io/Yanjian/) 或自部署 | 网页端无原生通知卡（`supportsNotifications: false`）；偏好仅存当前浏览器 |
| **Android（仅手机）** | 纯 Java WebView 壳、14 个桥命令；API 36 模拟器实测（OAuth、分拣、分享面板、定时拉取有新才弹、真断网冷启） | Release 自签名 APK（开启未知来源安装即可直装；升级需同一 keystore） | 物理真机未专项测试（靠用户 issue 跟进）；`setAndAllowWhileIdle` 非精确闹钟，有数十秒至数分钟窗口 |
| **HarmonyOS NEXT（仅手机）** | ArkTS ArkWeb 壳；仅声明 `ohos.permission.INTERNET`；API 26 模拟器实测（主进程定时器 + `WorkScheduler` 拉取、Share Kit、断网冷启） | Release 未签名 HAP（[自签方法](docs/mobile-guide.md)）；华为 AppGallery `0.7.4` 驳回项已在 `v0.8.1` 整改（分类/主标签、本机演示、隐私同意），随 `0.8.1 (801)` 重提正式上架并新建邀请测试 | 物理华为真机未测；`WorkScheduler` 最小周期 2 小时（前台未深度冻结时主进程定时器准点）；不使用 `reminderAgentManager` |
| **iOS（仅手机）** | Swift WKWebView 回环壳 + `YanjianShare` 分享扩展；模拟器实测 | Release 未签名 `arm64` 真机 IPA（SideStore/AltStore 免费 Apple ID 自签） | **不支持后台定时拉取**（iOS 限制，打开或回前台自动同步）；免费账号无 App Group，分享扩展回退「复制链接」兜底；未在物理 iPhone 实测 |
| **Obsidian 插件** | 桌面与手机 Obsidian，复用 `lib/` 与中英词表 | 本地构建 `npm run build:obsidian` → `dist-obsidian/` | `obsidian-plugin/main.js` 不入库，需自行构建；命令面板名称重载插件后更新 |

「编译通过」「模拟器通过」和「真机实测」分别记录，不等同于所有设备上的保证；**本项目未做物理手机专项验收**。完整实测证据与未测边界见 [`docs/testing.md`](docs/testing.md)。鸿蒙「代理提醒」白名单已于 2026-12-28 获批（官方限定申请约定的学习类提醒场景，当前代码未使用），详见 [`docs/testing.md`](docs/testing.md) §19.7。

## 明确不做（Non-goals）

- **不做多租户 SaaS 或公共研究社区**：每个实例只服务一个 owner 和一个 **Private** 数据仓库，代码主动拒绝公开数据仓库。
- **不内置 LLM、不调付费模型 API、不抓网页/论文**：找资料、读网页、写摘要交给外部 Agent。收件箱与外部网页内容对 Agent 一律视为不可信参考材料（见 `AGENTS.md`）。
- **不做 PDF 阅读器、不在 Git 存 PDF、不做 LaTeX 写作**：这里管链接、笔记和判断，深读与写作去 Zotero / Obsidian 或你的阅读器。
- **不内置 Agent 找资料调度器**：外部 Agent 的调度在外部平台运行，`config/tasks.json` 只是展示快照（手机 App 收件箱定时拉取是另一套客户端机制）；服务端远程推送（APNs/FCM/Push Kit）未实现。
- **owner 拍板暂缓（未定排期）**：更广泛的类推荐系统机制、Zotero 客户端内部插件、桌面重度并排/批量整理与自动跨论文证据冲突推理。

## 三分钟离线本地试用

Node.js `^22.22.2` 或 `^24.15.0`（推荐 24）。在项目根目录运行，数据目录须为尚不存在的新路径。**离线可用，无需安装依赖、注册服务或部署**：

```sh
node scripts/library.mjs init ../demo-desk
export YANJIAN_DIR="$PWD/../demo-desk"
node agents/cli.mjs validate < agents/example.json
YANJIAN_ALLOW_SUBMIT=1 node agents/cli.mjs submit < agents/example.json
node scripts/library.mjs verify "$YANJIAN_DIR"
```

打开 `../demo-desk/inbox/` 可看到生成的候选文件。重复原样投递返回 `unchanged`（幂等）。支持 MCP 的客户端可把 `node agents/mcp.mjs` 配进 `mcpServers`（环境变量设 `YANJIAN_DIR`，详见 [`agents/README.md`](agents/README.md)）。本地模式只写本地 `inbox/`，不会自动 `git commit` / `git push`。

## 连接自己的资料库

可以先选「继续仅在本机使用」。需要同步时，自己[新建 GitHub 私有仓库](https://github.com/new)，可选添加 README。在「设置」填写仓库名（owner/repo）、分支和仅授权该库 Contents 读写的细粒度个人令牌。更换个人令牌后需要重新确认网关地址。

若[分支列表](https://docs.github.com/en/rest/branches/branches)为空，请核对仓库和默认分支，确认后研笺才会[创建首个资料文件](https://docs.github.com/en/rest/repos/contents#create-or-update-file-contents)（`data/aliases.json`）。无需授予建库权限。若初始化受阻，可先在 GitHub 新建 README 后重新验证。已有分支走常规合并并补齐缺少的文件，即使最新提交里一个文件也没有。看到「已保存授权」后还要核对首次同步结果。失败时可以在原处重试，成功后直接进入收件箱，稍后再配 Agent。

研笺按已核验的仓库数字 ID 和分支保存工作区。切换分支时，即使上一个分支还在等待 GitHub 回执，新分支也能开始同步。同一工作区的同步和恢复仍然依次执行。重新连接同一仓库和分支即可切回。旧版未绑定的资料留在本机，在「设置 → 同步与本地数据 → 断开 GitHub 并打开本机资料」中可查看和导出。外部服务凭据可能需要在目标工作区重新填写。

顶部显示待同步的编辑次数，点击即可手动同步。开启自动同步时，首次上传等停顿 1 秒，最长等 10 秒。上传过程中新增的编辑会在上批成功后立即合成下一批。关掉自动同步后，重新打开也会等你手动操作。如果提交回执丢失，下次同步会先核实上次提交，再合并后续编辑。不同设备对同一字段的冲突仍需手动处理。手动模式下，裁决后点击顶部的“待同步”才会上传。

Agent 可按类型、关联问题、专题、星标和日期组合筛选正式记录。[搜索与索引](docs/library-index.md)兼容单文件和分块格式。查询涉及多个预览文件时，最多同时读取四个，结果顺序不变。关键词匹配预览，引用前请取全文。

鸿蒙端在后台线程发起网络请求，等待系统返回代理设置时仍能操作界面。

Android 和鸿蒙提醒逐层读取私库目录。跨日补投按报告计数，改路径不会重复提醒。读取不完整会保留已查进度。运行全套开发测试需安装 JDK 17 或以上。

整理已建索引的报告时，只要日期、任务和内容不变，仍可查询问题讨论。收件箱可同时读取旧文件和 `inbox/YYYY/MM/DD/<任务及批次>.json`。同一报告只显示一次，内容不同会提示冲突。更新应用不会移动历史资料。可使用[独立整理工具](docs/inbox-migration.md)只读预览、校验备份、续跑或回退。

Android 可通过系统文件选择器打开一个 JSON 备份。手机端导出写入失败时会提示。Android、iOS 和鸿蒙导出时可在系统对话框选择保存位置。从本机快照或备份文件恢复前可核对差异。恢复时断开服务并保存保护副本，关闭自动同步。检查本机结果后再主动连接原私库。参阅[恢复步骤](docs/backup.md)。

在同步设置可随时创建、查看和导出本机快照。编辑后定期检查内容是否发生变化。清理站点数据前请把重要副本导出。

手机导出超过 5 MiB 的备份仍只生成一个 JSON 文件。命令行可校验、预览并恢复到新目录。两端支持原有命令行归档及旧版应用快照。恢复后即使立即退出，重新打开也会保留已恢复的资料。备份包含私人资料，请妥善保存。[备份与恢复](docs/backup.md)

首次同步中断后，再次同步会先核对远端文件版本，复用本机已校验的部分。下载未完成时仍可使用原有资料，清除本机站点数据会丢失下载进度。

工作区已核验、没有待办且远端版本未变时，同步只检查一次分支版本。远端有变化时复用未变目录，旧缓存或校验失败时重新检查。

撤销收录只撤回研笺的记录。尚未发送的 Zotero 任务会取消，已经写入的条目会保留。遇到回执丢失，请根据提示在 Zotero 核对。

收件箱可以撤销最近 10 步收录、追加、忽略、理由调整或恢复。每个工作区在本机单独保存，刷新后仍可用。撤销已同步的操作会产生一次新编辑。内容或关联后来改过时，可以保留现状并跳过该步。

恢复某月最后一条忽略后，研笺同步清空该月的决定并更新反馈。新设备、Agent 和 Obsidian 会看到对应的待审状态。遇到损坏的审核文件，研笺会保留本机编辑并停止写入，修复文件后可重试。

同一候选重复收录时保留已有记录。另一位 Agent 推荐相同 DOI 或网址时，在收件箱「全部」打开候选，点「查看正式记录」核对内容。要保留新观点，编辑推荐理由后点「确认追加」。笔记末尾会注明来源和推荐日期。

### 可选的自部署网关

CLI 与 MCP 通过网关查询索引时最多等待两分钟。投递仍在 25 秒后超时。重试前先查收件箱并沿用同一批次标识。

需要 OAuth 或 Agent HTTP 口令管理时再部署。完整手册与回滚步骤见 [`docs/architecture-v2.md`](docs/architecture-v2.md) §6。

1. **建私有数据仓库**并推送 `main`：在新私有仓库内运行 `node scripts/library.mjs init ../my-research-data` 后初始化 git 并推送。记下你的 **GitHub 数字用户 ID**（`gh api user --jq .id`）和 `owner/repo`。
2. **创建 Workers KV 命名空间**（`npx wrangler kv namespace create MY_AGT_KV`），执行 `cp wrangler.jsonc wrangler.gateway.local.jsonc`（已 gitignore）。填入 KV `id` 与 `vars`：`OWNER_ID`（数字用户 ID 字符串）、`DATA_REPO`（`owner/私有数据仓库名`）、`DATA_BRANCH`（`main`）、`ALLOWED_ORIGINS`（`https://<你的用户名>.github.io`）、`GITHUB_CLIENT_ID`（第 3 步获得）。保持 `main: "gateway/worker.ts"` 且不写 `durable_objects`/`migrations`，改用你自己的新 Worker 名（已挂旧 `DeskVault` DO 绑定的旧槽位才改用 `gateway/cutover-entry.ts`，见手册）。
3. **创建并安装私有 GitHub App**（Manifest 流程，权限仅 `Contents: Read and write`、关闭 webhook），回调填 `https://<你的用户名>.github.io/<代码仓库名>/auth/callback`，安装范围选 **Only select repositories** 只勾数据仓库。把 secret 用 stdin 写入：
   ```sh
   npx wrangler secret put GITHUB_CLIENT_SECRET --config wrangler.gateway.local.jsonc
   npx wrangler secret put GITHUB_VAULT_TOKEN --config wrangler.gateway.local.jsonc
   ```
   （`GITHUB_VAULT_TOKEN` 为仅授权该数据仓库 `Contents: Read and write` 的 fine-grained PAT。）
4. **部署网关与 Pages**：先 `npx wrangler deploy --config wrangler.gateway.local.jsonc --dry-run` 再正式 deploy。代码仓库 **Settings → Pages → Source: GitHub Actions**，改 `.github/workflows/pages.yml` 里 `VITE_GATEWAY_URL`（可选 `VITE_DEFAULT_REPO`），手动运行 **Deploy static web app to GitHub Pages**。
5. 在「设置 → 高级设置」核对你自己部署的网关地址并确认启用，随后可使用 GitHub 一键登录或管理 Agent 口令。管理请求会把 GitHub 令牌发到该网关。构建时的地址只用于浏览器连接白名单。升级后旧地址需要重新确认，已有登录和已签发口令保留。停用网关不会吊销口令。

## 数据格式与同步约定

| 数据仓库内路径 | 作用 |
| --- | --- |
| `records/<kind>/<id>.md` | 正文 + 固定 8 键 JSON 头部（`id`、`kind`、`title`、`topic`、`url`、`starred`、`updatedAt`、`links`）；`links` 仅指向 `question`（最多 32 个），`id` 与 `kind` 创建后不变。 |
| `inbox/YYYY/MM/DD/<task>.json`（兼容旧平铺路径） | 不可变候选报告（≤24 KiB、每份 ≤8 条；类别限 `论文`/`开源`/`研究`/`新闻`/`兴趣`/`博客`）。Agent `submit` 要求 1–8 条；0 条安静日报告仅允许定时任务落盘存储。 |
| `data/desk.json`、`data/state.json`、`data/aliases.json` | 预览索引、状态与候选 ID 别名。索引超过 768 KiB 后在 `data/index/` 分块校验，日常忽略无需改写索引。 |
| `data/discussions.json`、`data/discussions/` | 从不可变报告重建的讨论关联。首次同步有报告的资料库时生成，报告变化后更新。 |
| `data/decisions/`、`data/feedback.json`、`data/tombstones.json` | 分片审核决定、负反馈账本与删除墓碑。 |
| `data/integrations.json`、`interests.md`、`config/tasks.json` | 非密集成配置、Agent 可读兴趣画像（按不可信 Markdown 处理）、任务卡片快照。 |

小批写入通过 GraphQL `createCommitOnBranch` 校验 `expectedHeadOid`。大批写入先准备 Git 树，再以 `force: false` 一次更新分支。迁移或重建前请使用 [`scripts/backup.mjs`](docs/backup.md) 备份。

```sh
node scripts/library.mjs migrate <data-dir>
node scripts/library.mjs verify <data-dir>
node scripts/library.mjs rebuild <data-dir>
node scripts/library.mjs verify <data-dir>
```

## 开发与贡献

```sh
npm ci
npm run test:quick    # 日常改动快速回归
npm test              # 全部单元与组件测试
npm run test:coverage # V8 覆盖率门禁：行 >=99.5%、函数 >=96%
npm run verify        # 总门禁（隐私、架构、lint、格式、tsc、覆盖率、构建冒烟、插件、dry-run）
npm run check:worker  # 用 wrangler.jsonc 安全预览配置做 dry-run（不部署）
npm run test:e2e      # 全量浏览器测试并生成当次截图索引
npm run bench:quick   # 小规模固定样本
npm run bench:triage  # 测量 Node、Chromium 和 WebKit 的本地审核开销
npm run bench:transactions  # 核对单次事务的集合复制、基线读取和实际入库数量
npm run bench:resume  # 模拟 6,000 个文件下载 80% 时断网、限流和退出
npm run bench:compare -- --base HEAD^ --web  # 干净工作树下对比两个版本，各运行 3 次
```

在 macOS 上运行 `npm run qa:screens` 可采集三台指定模拟器的当前画面。只用虚构资料，逐张检查后再加入报告。配置方法和报告格式见[测试指南](docs/testing.md)。

三端构建、检查与签名命令（`npm run mobile:...`）见 [`docs/mobile-guide.md`](docs/mobile-guide.md)。贡献前请阅读 [`CONTRIBUTING.md`](CONTRIBUTING.md) 与 [`AGENTS.md`](AGENTS.md)。

## 反馈、安全与许可证

使用中遇到问题欢迎提交 [GitHub Issues](https://github.com/King-ty/Yanjian/issues)，写明版本、系统、复现步骤和预期结果。**请勿在公开 Issue 上传访问令牌、私有数据仓库备份、签名材料或带隐私的截图。** 漏洞请按 [`SECURITY.md`](SECURITY.md) 私下报告。第三方依赖遵循各自许可证。

Copyright (c) 2026 King-ty. 本项目采用 **MIT + No Capture License（`MITNC-1.1`）**（SPDX `LicenseRef-MITNC-1.1`），全文见 [`LICENSE`](LICENSE)，上游项目为 [`the-shop/mitnc`](https://github.com/the-shop/mitnc)。本许可证属于 source-available，不是 OSI 认证的开源许可证；排除对象判定标准与豁免情形以许可证原文为准。
