# 研笺 · Yanjian（中文说明）

[![ci](https://github.com/King-ty/Yanjian/actions/workflows/ci.yml/badge.svg)](https://github.com/King-ty/Yanjian/actions/workflows/ci.yml)
[![License: MITNC-1.1](https://img.shields.io/badge/License-MITNC--1.1-red.svg)](LICENSE)

**研笺是 AI Agent 找资料与主力科研工具之间的「人工快速筛选中间层」。**

外部 Agent（ChatGPT 定时任务、Claude Code、Codex、Kimi、自建脚本等）负责搜集信息、写推荐理由并投递候选；人负责在手机上快速过目或在电脑上整理；审过的内容以 Markdown 保存在你自己的私有 GitHub 仓库里，并规划与 **Obsidian、Zotero** 打通——筛完即进入你真正使用的科研平台做深加工。

[English README](README.md) · [Agent 接入指南](agents/README.md) · [`/api/v1` API 文档](docs/api-v1.md) · [备份与恢复](docs/backup.md) · [维护约定](AGENTS.md)

> 许可证说明：研笺使用 **`MIT + No Capture License`（`MITNC-1.1`）**，属于 source-available 许可证（非 OSI 标准开源许可）。它给除「排除对象（Excluded Parties）」以外的所有人 MIT 风格的自由使用、修改、分发与商用权利；排除对象与豁免条件以 [`LICENSE`](LICENSE) 原文为准。GitHub 显示 `Other` 属预期。

## 为什么做研笺

- **收件箱优先，人掌握最终入库权**：Agent 只能提案，人决定收、忽略还是恢复。Agent 永远不能直写正式库（`records/`），外部网页里的提示词注入最多污染一条候选，进不了正式库。
- **数据就是私库里的 Git 文件**：正式记录是纯 Markdown，候选是不可变 JSON 原件，网页每次保存都是普通非强推 Git commit（基于读取时的 commit SHA 乐观锁）。外部定时任务同时往同一私库写文件也不会被强推覆盖。
- **零模型成本、零重型运维**：研笺自身**不调用 LLM、不抓网页/论文、不跑定时调度器**，不需要 Postgres 或向量数据库。只需要一个 Cloudflare Worker、静态资源和一个 SQLite Durable Object（仅加密存放会话和 GitHub App 凭据）。
- **为 Agent 接入而设计**：零运行时依赖的 CLI 和 MCP stdio 服务，也支持托管 Agent 通过 GitHub API Token 直接读写私库候选。

## 界面预览

以下截图全部使用**虚构演示数据**，不含真实用户资料。

| 手机端收件箱（390px） | 桌面端文献库 |
| --- | --- |
| ![手机端收件箱（虚构数据）](docs/assets/mobile-inbox.png) | ![桌面端文献库（虚构数据）](docs/assets/desktop-library.png) |

## 当前版本（`v0.3.0`）已实现

- **手机优先的收件箱界面（默认首页，全面基于 `/api/v1`）**：
  - 打开默认直接进入「**收件箱**」Tab；定时任务卡片默认折叠在抽屉（`<details>`）里，首屏直接看到候选内容。
  - 「待确认」（默认）/「已收录」/「已忽略」/「全部」筛选全部在**服务端跨全部报告文件**生效（`GET /api/v1/inbox?status=...`），不再只筛当前页；另支持按来源（`task`）筛选和跨报告关键词搜索（`q`）。
  - 按**条目游标分页**，底部「加载更多」按不透明 cursor 连续加载。
  - **一键忽略 / 恢复**：处理后卡片立即从当前筛选列表消失，可以一口气连续审完整个队列。写入走 `POST /api/v1/inbox/decisions`（不上传整库索引）；动作幂等，遇到外部任务并发写入导致的 `409` 冲突会自动刷新快照并无感重试一次，编辑中的草稿不会丢。
  - **收录确认面板**：收录前可选全部 4 种目标类别（文献 / 研究问题 / 笔记 / 想法）、修改标题/主题/链接/正文，并在**可搜索**的列表里勾选关联研究问题（`links`）。保持默认时点「收录」再点「确认收录到私库」两步即可完成。
- **轻量内置图书馆**：四类正式记录 `paper`/`question`/`note`/`idea`，支持星标、主题筛选、关联问题、跨分类搜索、排序和 20/50/100 分页。长正文在索引中保留预览，打开详情或点星标时先取全文 Markdown，再用轻量 `PUT /api/v1/records` 单条写入（不再把整个资料库 JSON PUT 回服务器）。
- **模块化前端与交互细节**：原生 ES modules（入口 `public/app.js`，模块在 `public/js/`，零构建步骤）与清晰的 hash 路由（`#inbox`、`#paper`、`#item/<id>` 深链直达记录详情、支持浏览器前进后退）；弹窗采用固定顶栏/底栏 flex 布局，**长文滚动时「关闭」「编辑」「保存」始终可见**；支持点击遮罩关闭弹窗；触屏设备打开编辑器不会自动弹软键盘；移动端输入框/下拉统一 16px 字号避免 iOS 自动缩放；320px 窄屏无横向溢出。
- **网页内置 Token 管理面板**：底部「客户端 Token」按钮打开管理弹窗，可直接生成、复制（明文只显示一次）和二次点击吊销 Bearer Token（后端仍强制只能由浏览器登录会话操作），不用打开开发者工具控制台。
- **共享候选投影与非递归 Git 读取**：`src/candidates.mjs` 同时驱动网页 API 和 CLI/MCP Agent 工具。GitHub 读取只列直接子目录树（**从不调用全仓 `recursive=1` 递归树**），以后 `records/` 文件再多也不会因树截断拖垮收件箱读取或保存。网页与 `/api/v1` 的写入共用同一条非强推 Git 提交流水线（基于 commit SHA 乐观锁）。
- **面向人使用客户端的 `/api/v1` JSON API**（详见 [`docs/api-v1.md`](docs/api-v1.md)）：
  - `GET /api/v1/inbox`：按候选**条目**（而非报告文件）分页的候选流，支持服务端跨页过滤 `status` / `date` / `task` / `q`，游标分页不会产生空尾页，每条候选实时附带在当前 commit `sha` 下算出的审核状态。
  - `POST /api/v1/inbox/decisions`：单条审核动作 `accept`（可选四类 `kind` 任一、关联 `links` 问题、字段覆盖）、`dismiss`、`restore`。服务端按 ID 从不可变 `inbox` 原件中重新解析候选，不信任客户端传来的正文；重复操作幂等（返回 `unchanged: true`，不产生多余 commit）。
  - `PUT /api/v1/records`：单条记录更新，无需上传整库索引（禁止改 `kind`、禁止过期 SHA 提交）。
  - **Bearer API Token**（`/api/v1/tokens`）：供所有者自己的人用客户端（如未来手机 App）使用，与 Cookie 会话并存。Token **只能由浏览器登录会话签发、查看和吊销**——Bearer Token 永远不能用来签发或吊销其他 Token；在 Durable Object 中用 AES-GCM 加密存储并带过期自动清理。
- **三种 Agent 接入方式 + 只读共享白板读取**：
  - **本地 CLI / MCP stdio**：对本地数据副本（`YANJIAN_DIR`）默认只读。MCP 工具：`yanjian_interests`、`yanjian_list`、`yanjian_search`、`yanjian_get`、`yanjian_inbox`、`yanjian_validate`，显式开启后才有 `yanjian_submit`。
  - **GitHub 直连模式**：无需 clone 仓库，CLI / 脚本通过环境变量（`YANJIAN_REPO`、`YANJIAN_REPO_ID`、`YANJIAN_GITHUB_TOKEN`）直接读取与投递远端私库。
  - **外部定时任务直写私库**：拥有私库写权限的外部平台（例如 ChatGPT 定时任务）直接向 `inbox/` 提交 JSON 报告。
  - **白板读取（CLI `inbox` / MCP `yanjian_inbox`）**：Agent 能跨全部来源（`daily`、`weekly`、`start` 和所有 `agent-*` 报告）读取候选条目——例如读取今天全部推荐——并连同每条候选当前审核状态（`pending` / `accepted` / `dismissed`）一起看，支持按日期、来源任务、状态、关键词筛选和条目级游标分页。后来的 Agent 可以先看今天别的 Agent 推荐过什么、主人已收或已拒了什么，再决定补充什么。
  - 写入默认关闭，只有 `YANJIAN_ALLOW_SUBMIT=1` 才允许提交。Agent 提交**只能新建** `inbox/YYYY-MM-DD-agent-<slug>.json`（每份 1–8 条、UTF-8 不超过 24 KiB），**禁止覆盖**已有文件、`daily`、`weekly` 和正式记录。相同键与内容重试幂等返回 `unchanged`。
- **严格单人鉴权**：GitHub OAuth（PKCE + state/nonce 哈希校验），通过 GitHub manifest 流程创建私有 GitHub App，安装范围由用户手动限定到一个数据仓库；登录和写入前均核对数字 `OWNER_ID`、仓库 ID、规范全名和 `private` 属性。会话、API Token 和 App client secret 用 AES-GCM 加密存于 Durable Object；Cookie 为 `__Host-`、HttpOnly、Secure、SameSite=Lax，Cookie 写请求有严格 CSP 和 Origin 校验。
- **离线维护工具**：`bin/library.mjs`（`init` / `migrate` / `rebuild` / `verify`）与带哈希清单和凭据特征扫描的离线备份工具 `bin/backup.mjs`（`create` / `verify` / `restore`）。

## 路线图（`v0.3.0` 尚未实现）

研笺的产品方向是**「多 Agent 收集信息 ↔ 人工快速筛选 ↔ 进入 Obsidian / Zotero 主力科研平台」的中间层**，按已定施工顺序推进：

1. **Zotero 打通（下一阶段）**：收录后通过 Zotero API 推送文献到指定收藏夹（凭据加密存 Durable Object），让 Zotero 补全元数据；反向查你 Zotero 里已有的文献避免重复推荐；生成 `zotero://` 深链一键跳转。
2. **多批次投递协议、来源去重与负反馈**：
   - **来源与批次分离**：把来源身份（`agent`）与投递批次（`batch`）分开，让同一 Agent 一天多次投递不撞文件名，同时保持已有 inbox 文件不可变、旧 v1 路径可读。*（当前 `0.3.0` 中，同一个 `date + task` 键仍对应唯一不可变文件：内容相同的重试返回 `unchanged`，同键不同内容会被拒绝。）*
   - **规范化 URL / DOI 强去重**：按规范化 URL / DOI 跨天、跨 Agent 识别同一来源（网页折叠或提示「已收录/已忽略」、阻止重复建正式记录、给 Agent 提供投递前查重）。**不同 URL 即使标题相近也只提示、不自动合并**；无链接候选也只提示不拦截。
   - **`data/feedback.json` 负反馈账本**：记录被忽略项的标题、URL、主题、来源 Agent、时间与可选理由标签（手机上忽略仍是一键完成，`不相关` / `已读过` / `太浅` 等理由标签纯选填），通过只读工具开放给 Agent；原有 `dismissed` ID 数组保留兼容。
3. **Obsidian 打通（在协议与反馈之后，走 Obsidian Git）**：面向用 **Obsidian Git** 同步到 GitHub 私库的 vault，研笺直接把收录笔记以干净的 Markdown 提交到指定 vault 仓库目录（导出使用干净的 YAML frontmatter + `[[双链]]`，并提供 `obsidian://` 深链跳转），同时保持研笺内部 `records/` v1 格式兼容。
4. **后续体验打磨与原生 App**：大屏并排对照多个 Agent 推荐理由与批量整理操作；后续原生手机 App 复用 `/api/v1` + Bearer Token，加推送提醒与系统分享菜单收链接。

## 明确不做（Non-goals）

- **不做多租户 SaaS 或公共研究社区**：每个实例只服务一个 `OWNER_ID` 和一个私有数据仓库，代码主动拒绝公开数据仓库。
- **不内置 LLM、不调付费模型 API、不自己抓论文网页**：找资料、读网页、写摘要交给外部 Agent。
- **不做 PDF 阅读器、不在 Git 里存 PDF、不做 LaTeX 写作**：研笺管链接、结构化笔记、推荐理由和你的判断，深读与写作去 Zotero / Obsidian 或你的阅读器。
- **不内置定时调度器**：调度在外部平台运行，`config/tasks.json` 里的任务卡片只是展示快照。

## 架构与目录分工

```text
 外部 Agent / 定时任务                                 你（手机或电脑浏览器）
           |                                                  |
 GitHub Git / Contents API                         HTTPS + GitHub OAuth（仅所有者）
 或本地 CLI / MCP stdio                                       |
           |                                                  v
           v                                 Cloudflare Worker（src/entry.mjs、worker.mjs）
 私有 GitHub 数据仓库 <--- 非强推 Git commit 写入 ---  |-- 静态资源（public/）
 （独立于代码库的仓库）                               |-- /api/desk、/api/records/:id、
   inbox/*.json（不可变候选原件）                     |   /api/inbox、/schedule.js
   records/*.md（正式 Markdown 记录）                 \-- Durable Object DeskVault：
   data/desk.json（v1 索引 + 预览）                        加密的会话与 App 凭据存储
   data/state.json、data/aliases.json
   interests.md、config/tasks.json
```

| 位置 | 责任 |
| --- | --- |
| 代码库 `public/` | 零依赖原生前端：分类与跨分类搜索、分页、候选审核与历史翻页、弹窗编辑 |
| 代码库 `src/` | 登录与私有 GitHub App 授权、GitHub 非强推提交、候选与记录校验，入口 `src/entry.mjs` |
| 代码库 `bin/` 和 `agents/` | 本地数据维护、备份恢复、CLI 和 MCP stdio 适配器（与 Worker 共用 `src/` 校验规则） |

网页收件箱直接调用 `/api/v1/inbox`（按条目分页、服务端跨页筛选），审核动作和星标分别调用 `/api/v1/inbox/decisions` 与 `/api/v1/records`（每次只提交单条变更）。正式库索引在浏览器本地筛选，长文打开详情或编辑时按当前版本读取全文。所有写入仍以读取时的 Git commit SHA 乐观锁走非强推提交：若外部任务并发推进了分支导致 409，前端会自动重新拉取最新索引并无感重试一次（最多一次），仍失败则保留弹窗中的草稿供复制重试。旧的 `PUT /api/desk` 整库提交接口仍保留兼容，供旧客户端使用。

## 三分钟离线本地试用

Node.js `^22.22.2` 或 `^24.15.0`（推荐 24）。在项目根目录运行，数据目录须为尚不存在的新路径。**离线可用，无需安装依赖、注册服务或部署**：

```sh
node bin/library.mjs init ../demo-desk
export YANJIAN_DIR="$PWD/../demo-desk"
node agents/cli.mjs validate < agents/example.json
YANJIAN_ALLOW_SUBMIT=1 node agents/cli.mjs submit < agents/example.json
node bin/library.mjs verify "$YANJIAN_DIR"
```

打开 `../demo-desk/inbox/` 可看到生成的候选文件。重复原样投递会返回 `unchanged`。支持 MCP 的客户端可把 `node agents/mcp.mjs` 配进 `mcpServers`（环境变量设 `YANJIAN_DIR`），也可直接用 CLI 读兴趣、搜索、取全文、校验候选。只在可信进程里按需开启写入。详见 [Agent 接入指南](agents/README.md)。

## 独立部署

1. **建私有数据仓库**。用一个全新空目录初始化，提交到你本人 GitHub 账号下的新建**私有**仓库：

   ```sh
   node bin/library.mjs init ../my-research-data
   cd ../my-research-data
   git init -b main && git add . && git commit -m "Initialize Yanjian data"
   # 在 GitHub 建私有仓库并把 main 推上去
   ```

   记下三项值：你的 **GitHub 数字用户 ID**（`gh api users/你的用户名 --jq .id`）、仓库规范全名（如 `你的用户名/my-research-data`）、**仓库数字 ID**（`gh api repos/你的用户名/my-research-data --jq .id`）。

2. **生成个人 Wrangler 配置**。回到代码库目录执行 `npm ci`、`npm test`、`npm run check:worker`，然后：

   ```sh
   cp wrangler.jsonc wrangler.local.jsonc
   ```

   `wrangler.local.jsonc` 已被 gitignore。修改其中的 Worker `name`，并把 `vars` 改为：`DESK_ORIGIN`（实际 HTTPS 源，无末尾斜线，如 `https://my-desk.<子域>.workers.dev`）、`OWNER_ID`（数字用户 ID 字符串）、`DATA_REPO`、`DATA_REPO_ID`（数字仓库 ID 字符串）、`DATA_BRANCH`（默认 `main`，分支名不含 `/`）、`VAULT_NAME`（自定义名称）。**保持 `durable_objects` 类名 `DeskVault` 和 `migrations` 配置不变。**

3. **设置 `SESSION_KEY` 并部署**。`SESSION_KEY` 必须是 **64 个小写十六进制字符**（32 个随机字节的 hex 表示，少于或多于 64 位都会启动报错）：

   ```sh
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   npx --no-install wrangler secret put SESSION_KEY -c wrangler.local.jsonc
   npx --no-install wrangler deploy -c wrangler.local.jsonc --dry-run
   npx --no-install wrangler deploy -c wrangler.local.jsonc
   ```

   部署前先核对 Cloudflare 对 Workers、静态资源和 SQLite Durable Object 的免费额度。额度耗尽时服务可能暂时不可用。**以后更新已有实例时，必须保持 Worker `name`、`VAULT_NAME`、类名/迁移历史和 `SESSION_KEY` 不变**，否则 Durable Object 会指向一个全新的空实例。

4. **创建并安装私有 GitHub App**。在浏览器里**用所有者本人的 GitHub 用户账号登录**（即数字 ID 等于 `OWNER_ID` 的账号；不要建在组织名下，代码会校验 App owner 等于 `OWNER_ID`），访问 `https://<你的域名>/auth/setup`。按提示跳转 GitHub 创建私有 App（默认权限仅 Contents 读写、不开 webhook），随后在 `/auth/install` 选 **Only select repositories** 并只勾选你的数据仓库，完成后回首页登录。

   匿名访问私有静态脚本、正式库、详情、候选和 `/schedule.js` 均返回 401。每次写入前服务端还会再次向 GitHub 核对仓库私有性、ID 和全名。

5. **可选任务卡片**。在数据仓库里配置 `config/tasks.json`：可选 `period` 字符串，以及 `daily`、`weekly` 两个对象（各含 `label`、`title`、`summary`、`url`）。`url` 允许任意合法 HTTPS 链接（无用户名密码），非 HTTPS 或带账号密码的链接会被忽略。真实调度由外部平台负责，页面只展示配置快照。

## 数据格式与容量细节

- **Markdown 头部格式**：`records/*.md` 在两条 `---` 之间每行一个固定字段，值为 JSON 表示（`id`、`kind`、`title`、`topic`、`url`、`starred`、`updatedAt`、`links`），随后是正文（上限 30,000 个 UTF-16 代码单元）。采用这种逐行 JSON 格式是为了严格无歧义往返；面向 Obsidian 属性面板的通用 YAML frontmatter 兼容在路线图中。
- **ID 与关联**：`id` 和 `kind` 创建后保持不变；`links` 只能指向 `question` 的 ID（最多 32 个）。候选 ID 由内容哈希加旧映射（`aliases.json`）生成，当前版本对同 URL 跨日期的去重见 Roadmap。
- **索引与报告上限**：索引文件上限 4 MiB、30,000 条；单份报告上限 24 KiB UTF-8、最多 8 条。定时任务的已落盘报告允许 `0` 条（例如当天没有值得推荐的候选），而 Agent `submit` 接口要求 **1–8 条**。每条候选字段为 `category`、`topic`、`title`、`url`、`body`，类别限 `论文`、`开源`、`研究`、`新闻`、`兴趣`、`博客`，标题 ≤240、主题 ≤80、正文 ≤12000、URL 为不带账号密码的 HTTPS 或空字符串。
- **本地模式说明**：`YANJIAN_DIR` 模式只写本地工作副本的 `inbox/`，不会自动 `git commit` / `git push`；需要远端网页看到候选时，由你核对差异后自行提交推送（或使用 GitHub 直连模式）。

## 迁移、重建与日常维护

先在独立检出目录备份（见[备份与恢复指南](docs/backup.md)），保留原提交号。已有 v1 数据执行：

```sh
node bin/library.mjs migrate ../my-data
node bin/library.mjs verify ../my-data
# 手工修改了 Markdown 或需要重建索引时
node bin/library.mjs rebuild ../my-data
node bin/library.mjs verify ../my-data
```

迁移会保留旧编号（写入 `data/aliases.json`），按内容生成稳定候选标识；重复执行已完成的迁移只做校验。不要混用只写旧索引的网页版本和新数据格式。切换或恢复前先比对新提交，保留其间新增的笔记和候选，避免用强制推送覆盖线上数据。

## 开发与贡献

```sh
npm ci
npm test              # node:test + jsdom 测试（缺 jsdom 会直接失败，不静默跳过）
npm run check:worker  # wrangler deploy --dry-run（用仓库虚构示例配置，不部署）
```

贡献前请阅读 [CONTRIBUTING.md](CONTRIBUTING.md)、[AGENTS.md](AGENTS.md)（维护与安全约束）和 [SECURITY.md](SECURITY.md)（漏洞私下报告方式）。

## 许可证

Copyright (c) 2026 King-ty.

本项目采用 **MIT + No Capture License（`MITNC-1.1`）**，SPDX 标识 `LicenseRef-MITNC-1.1`。全文见 [`LICENSE`](LICENSE)，官方上游仓库为 [`the-shop/mitnc`](https://github.com/the-shop/mitnc)。

简言之：除许可证第 2 节定义的「排除对象（Excluded Parties）」（指在公开知识上训练模型、又对公开科研施加不对称限制或对前沿模型搞排他性 VIP 特供的 AI 实验室及其特定关联方，具体判定标准与豁免情形以原文为准）之外，任何个人或组织都享有 MIT 风格的使用、复制、修改、分发、再许可和商用自由。独立普通用户可以把代码交给自己选择的第三方 AI 编程工具做服务于自身的临时会话处理（第 2(d) 节），不等于把权利授予被排除对象。本许可证属于 source-available，不是 OSI 认证的开源许可证，因此 GitHub 许可证栏显示为 `Other`。
