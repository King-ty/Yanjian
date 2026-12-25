# 研笺 · Yanjian（中文说明）

[![ci](https://github.com/King-ty/Yanjian/actions/workflows/ci.yml/badge.svg)](https://github.com/King-ty/Yanjian/actions/workflows/ci.yml)
[![License: MITNC-1.1](https://img.shields.io/badge/License-MITNC--1.1-red.svg)](LICENSE)

**研笺是 AI Agent 找资料与主力科研工具之间的「人工快速筛选中间层」。**

外部 Agent（ChatGPT 定时任务、Claude Code、Codex、Kimi、自建脚本等）负责搜集信息、写推荐理由并投递候选；人负责在手机上快速过目或在电脑上整理；审过的内容以 Markdown 保存在你自己的私有 GitHub 仓库里，并规划与 **Obsidian、Zotero** 打通——筛完即进入你真正使用的科研平台做深加工。

[English README](README.md) · [Agent 接入指南](agents/README.md) · [旧版 `/api/v1` API 文档](docs/api-v1.md) · [Agent HTTP API](docs/agent-api.md) · [外部库集成说明](docs/integrations.md) · [备份与恢复](docs/backup.md) · [维护约定](AGENTS.md)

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

## 当前线上架构：Local-first 网页端（V2，已部署在 GitHub Pages + 极简兼容网关）

研笺线上网页端现在是 **跑在 GitHub Pages 上的 Local-first 网页应用**（`https://king-ty.github.io/Yanjian/`，浏览与筛选完全不依赖业务后端），配一个跑在 Cloudflare Workers 上的**极简兼容网关**（`research-desk` 槽位运行 `gateway/cutover-entry.ts`，只负责 OAuth 换码和受限 Agent HTTP 接口）。旧版 Cloudflare Worker 与旧前端保留在 `legacy/` 仅供回滚参考：

- **本机优先（IndexedDB），私有 GitHub 仓库做唯一持久事实源**：点击瞬间生效、离线可用；后台把多次操作合并成少量批量 Git commit（GraphQL `createCommitOnBranch` + `expectedHeadOid` 原子 CAS，绝不强推）。外部 ChatGPT 定时任务继续按原格式写不可变 `inbox/*.json`，现有 Markdown 记录格式与 `library.mjs verify` 完全兼容。
- **三方合并与冲突审阅**：多设备无冲突改动自动合并（字段级与集合并集）；真冲突（删改冲突、正文并发冲突、收录与忽略冲突）进入持久「冲突」列表供你裁决，未裁决前绝不静默覆盖或推上远端。删除用墓碑（`data/tombstones.json`）防旧缓存复活已删记录。
- **登录方式并列二选一**：「设置」里同时提供 **GitHub 一键 OAuth 授权**（走极小兼容层 `/auth/oauth/exchange`，PKCE + 校验仅仓库 Owner 可取 token，`refresh_token` 不下发给浏览器）和 **自行粘贴 Fine-grained PAT**（内置图文教程；勾选记住才进 `localStorage`，不勾只在 `sessionStorage`/内存）。生产页面带严格 meta CSP（`script-src 'self'`，联网仅限 GitHub、Zotero 与指定网关域名）。
- **浏览器直连 Zotero 与 Obsidian**：Zotero API 的 CORS 允许网页直连（带 `Zotero-API-Key` 与幂等 `Zotero-Write-Token`）；Obsidian 推送走非强推提交、只覆盖含匹配 `yanjian_id` 的文件，并提供 `obsidian://` 一键拉起链接。Zotero Key 和 vault PAT 只存在你自己的浏览器里，不进 DO 也不进 Git。
- **Agent HTTP 兼容口**：`gateway/worker.ts` 保留 `/api/agent/v1/*` 受限 `agt:` Token（哈希存 Workers KV，**KV 里不再保存 GitHub 钥匙副本**），强制 `source` 绑定署名、只写不可变 `inbox/agent-*.json` 文件；白板默认只读当天报告（不拉全量 `desk.json`、不扫历史报告，单次轮询 GitHub 请求数远低于 50 子请求上限）。本地用 `node scripts/agt-token.mjs` 管理签发/吊销 Token。

常用命令：

```bash
npm run dev             # 本地 Vite 开发服务器
npm run verify          # 总闸：隐私扫描、架构门禁、lint、格式、5 套隔离 tsc、覆盖率门禁测试、构建冒烟、双 Worker dry-run
npm test                # 237 个测试（143 纯逻辑单测 + 22 jsdom 组件测试 + 72 旧 Worker 测试，node:test，无需 Vitest）
npm run test:component  # jsdom + React act 组件与 hook 交互测试（esbuild 处理 tsx）
npm run test:coverage   # 全量测试 V8 覆盖率汇总，强制行覆盖 >=96%、函数覆盖 >=96%
npm run test:e2e        # 12 套 Playwright：Chromium/WebKit 筛选收录、OAuth、Agent 口令、编辑与冲突裁决、Zotero/Obsidian 直连、深链分页与 320px 溢出、SW 离线、双标签并发、2000 条大库窗口渲染、无障碍与键盘、布局不变量（可用 E2E_ONLY 单跑或多选）
npm run bench           # 大库结构基准（解析/投影/合并/增量同步请求与文件预算，不卡易抖的毫秒硬阈值）
```


V2 基础上的最新补齐：
- **网页自助管理 Agent 口令**：设置页可直接生成/查看/吊销 `agt:` 口令（走网关 Owner 身份鉴权的 `/auth/agent-tokens` 接口，KV 只存哈希不存 GitHub 钥匙副本），并一键「复制完整接入说明发给 AI」（内含先读今日多 Agent 白板→查重→投递的完整规范与防注入红线）。
- **Zotero / Obsidian 体验追平并加固**：Zotero 收藏夹下拉选择、收录后自动推送（`autoPush`）真正生效、推送前查重提示与 `zotero://` 跳转；Obsidian 推送前强制核验私有仓库与数字 `repoId`。
- **内置 Obsidian 轻量插件**：`obsidian-plugin/`（支持桌面与手机版 Obsidian，已附带构建好的 `main.js` 可直接手动安装）在侧边栏刷收件箱、收录/忽略/恢复、打开本地笔记、把当前笔记投回研笺，与网页共用 `lib/` 核心代码。见 [`obsidian-plugin/README.md`](obsidian-plugin/README.md)。
- **持久化双保险与单一源码**：未同步改动双写一份到 `localStorage` 日志（即使 Safari 清掉 IndexedDB 也能找回）+ 申请持久化存储 + 离线 Service Worker 外壳与手动更新提示；旧 `legacy/src/` 纯模块已改为 `lib/domain` 的薄壳 re-export，规则只维护一份。

完整技术说明与**部署/切换及回滚手册**（KV 命名空间、Secret、GitHub App 回调地址、Pages 工作流 `pages.yml`、`wrangler rollback` 回滚）见 [`docs/architecture-v2.md`](docs/architecture-v2.md)。正式切槽已于 2026-12-25 由所有者执行完成。**部署注意**：仓库默认的 `wrangler.jsonc` 刻意保留指向 `legacy/src/entry.mjs`（Worker 名 `yanjian`）作为安全 dry-run 默认值——对线上 `research-desk` 部署必须显式传 `--config wrangler.cutover-prod.local.jsonc`，切勿用默认配置覆盖线上。许可证保持 **MITNC-1.1**。

## 当前版本（`v0.4.0`）已实现

研笺是 **「Agent 收集信息 ↔ 人工快速筛选 ↔ 进入 Obsidian / Zotero 主力科研平台」的中间层**。以下全部是已经落地并测试通过的功能（未完成部分见下方「剩余路线图」）。领域规则在 `lib/domain/` 跨端共用：下文中出现 `/api/v1` 端点或 Durable Object（`DO`）加密存储的条目属于冻结的旧 Worker 形态；当前线上 V2 网页在浏览器内用 IndexedDB 本地优先执行同一套领域逻辑，再通过浏览器直连 GitHub 非强推 CAS 提交同步。

- **手机优先的收件箱界面（V2 与旧版默认首页均为收件箱；V2 走本地 IndexedDB，旧版走 `/api/v1`）**：
  - V2 筛选直接在本地 IndexedDB 上即时完成（离线可用），改动批量合并提交到 GitHub；旧版 `/api/v1/inbox` 由服务端跨页筛选。
  - 打开默认进入「收件箱」Tab，定时任务卡片默认折叠在抽屉里；候选在首屏直接可见（320–430px 宽度无横向溢出）。
  - 「待确认 / 已收录 / 已忽略 / 全部」在服务端跨全部报告筛选；支持按任务、干净 Agent 来源、关键词筛选和「加载更多」条目游标分页。
  - 一键「忽略 / 恢复」立即消卡连续审；点「收录」在确认面板里可选 **4 种落点**（文献/研究问题/笔记/想法）、修改标题正文并在**可搜索列表**里勾选关联研究问题。
  - 弹窗顶栏/底栏固定不随长文滚走、支持点遮罩关闭；触屏设备不自动弹键盘；移动端输入框 16px 防 iOS 缩放。
- **跨天跨 Agent 的 URL / DOI 强去重**：
  - 规范化规则：去除 `utm_*` 等跟踪参数、统一 `www`/尾部斜杠、统一 **arXiv 的 `abs`/`pdf` 与版本号链接**（`v1`、`v2`、`.pdf` 视为同一篇）以及 **DOI**（小写、`doi:`/`doi.org` 形式）。
  - **去重感知的审核状态**：已经被收录的来源再被别的 Agent 换个链接形式推过来，会直接显示为「已收录」并指向**已有正式记录的 `recordId`**（点「查看收录条目」直接打开那条记录）；已被你忽略过的来源再次投递会自动显示为「已忽略」并带上之前的理由。重复来源不会出现在「待确认」里骚扰你，也不会在正式库里建成第二条重复记录（服务端拒绝重复入库）。
  - 按你拍板的规则严格执行：**只对强 URL/DOI 去重**——不同 URL 即使标题相近也不自动合并；无链接候选不做强拦截。Agent 投递前可用 `check` 工具或 `POST /api/agent/v1/check` 自查。
- **负反馈账本（`data/feedback.json`）与可选理由标签**：
  - 点忽略时，除了继续维护原 `dismissed` ID 数组（v1 完全兼容），还在**同一个非强推 Git commit** 中把可读负反馈写入 `data/feedback.json`（标题、URL、主题、来源任务、理由、时间、规范化 key）。
  - 手机上点忽略仍然是**一键完成、不弹窗**。在「已忽略」列表里卡片下方提供可选理由标签（`不相关`、`已看过`、`太浅`、`太旧`、`重复`），点一下记录、再点一下清除。「恢复」会同时撤销该来源的负反馈，让它重新变成待确认。文件损坏时拒绝覆盖（返回 502）。
  - Agent 可通过新的只读工具 **`yanjian_feedback`（MCP）/ `feedback`（CLI）**、HTTP `GET /api/agent/v1/feedback` 读取这些负反馈，避免反复推荐你不喜欢的内容；白板返回的状态本身也已包含去重与反馈结果。
- **多 Agent 机制完善**：
  - **共享白板**：后来的 Agent 可以读取今天所有来源的候选连同实时审核状态。
  - **同一 Agent 一天多次投递（多批次）**：投递支持可选 `batch`（1–8 位）和可选 `source` 字段。`task: 'agent-kimi', batch: 'am'` 生成不可变文件 `inbox/<date>-agent-kimi-am.json`（来源记为 `kimi`），下午再传 `batch: 'pm'` 生成另一个文件，**不再撞文件名**。相同内容重试幂等返回 `unchanged`，同路径不同内容被拒绝。旧 `inbox/<date>-<task>.json` 路径与 `aliases.json` 映射完全不变。
  - **干净的来源展示与筛选**：UI 上 Agent 卡片显示干净的「Agent · kimi」而不是批次后缀，顶部出现独立的 Agent 来源筛选下拉框（也可直接按 `source` 调接口过滤）。
  - **交叉评议与冲突提醒（`about` 字段）**：候选条目可带可选 `about`（关联一条已有正式记录或候选的 ID），由外部 Agent 用来投递「补充证据」「交叉审阅」或「跨论文结论冲突提醒」（研笺自身不调 LLM，保持零模型成本）。`about` 会在卡片上渲染成关联按钮，点击直接打开对应的正式记录。没有 `about` 的旧条目候选哈希公式逐字不变，有 `about` 时才追加进哈希，兼容 `aliases.json`。
- **Agent 接入方式齐全（本地 MCP/CLI、GitHub 直连、新增受限 HTTP Agent API）**：
  - 本地 MCP stdio / CLI（`agents/mcp.mjs`、`agents/cli.mjs`）与直连 GitHub 模式（`YANJIAN_REPO` + Token）继续可用，MCP 工具包括 `interests`、`list`、`search`、`get`、`inbox`、`feedback`、`check`、`validate` 和开启提交后的 `submit`。
  - **专用 `/api/agent/v1` HTTP API 与 Agent Token**（详见 [`docs/agent-api.md`](docs/agent-api.md)）：当前 V2 下在「设置」页的「Agent 接入与口令管理」卡片自助生成/查看/吊销（走网关 `/auth/agent-tokens`，每次调用都用你的 GitHub Token 实时核验 Owner 身份与私库写权限；也可本地用 `node scripts/agt-token.mjs`）。V2 网关的 `AGT_KV` 里**只存 `SHA-256` 哈希键与 `{agent, createdAt, expiresAt}` 元数据，不存明文也不存 GitHub Token 副本**（旧版冻结 Worker 才是 DO 内 AES-GCM 存储）。安全边界由网关强制保证：
    - Agent Token **只能访问网关 `/api/agent/v1/*`**（网关不提供 `/api/v1` 路由，访问 `/api/v1` 返回 `404`；拿 `agt:` 去调 `/auth/agent-tokens` 会因过不了 GitHub `/user` 或 Origin 检查被 `401`/`403` 拒绝）；
    - **只能读上下文/记录/白板/负反馈、查重和投递 `agent-` 候选**，没有任何写正式库或写 `daily`/`weekly` 的端点；
    - HTTP 投递时 `source` **强制绑定为 Token 的 Agent 标识**，不能伪造其他 Agent 来源；不能用来签发或吊销任何 Token。
  - **人用登录凭据与 Agent Token 分开**：V2 网页用你自己的 GitHub OAuth 用户 Token（经网关 PKCE 换码获得）或 Fine-grained PAT，存于浏览器 `CredentialPort`（不勾记住只在 `sessionStorage`/内存，绝不写 `localStorage`），浏览器直连 GitHub 同步。旧版人用 `api:` Bearer Token（加密存 legacy DO、配 `/api/v1` 使用）只存在于冻结旧 Worker。
- **Zotero 与 Obsidian Git 插件/集成**（详见 [`docs/integrations.md`](docs/integrations.md)）：
  - **Zotero**：在「设置」页 Zotero 区块填入数字 User ID 和 API Key（先经 Zotero API 验证有效才保存；V2 下 Key 留在浏览器 `CredentialPort`，绝不写入 Git 也不发给研笺网关，调用时只放在发往 `api.zotero.org` 的 `Zotero-API-Key` 请求头；旧版 Worker 则是加密存 DO）。收藏夹下拉**自动翻页拉取全部收藏夹**。在收录确认面板可勾选「收录后同步到 Zotero」（默认勾选状态取自 `autoPush` 配置），或在正式记录推送入口触发。**推送前会做标题短语召回 + 客户端精确 DOI / `Yanjian-ID` / URL 匹配查重**（云端 `q` 不搜 DOI 字段，因此先按标题召回再严格匹配）——已有则直接 `linked` 关联已有条目而不重复创建；更新带 `If-Unmodified-Since-Version`，每次写入带 `Zotero-Write-Token` 防重放。打开收录面板时若检测到该来源已在 Zotero 中会显示提示。推送成功后有 `zotero://` 一键跳转链接。
  - **Obsidian Git 私库直写**：支持你用 Obsidian Git 同步到 GitHub 私有仓库的 vault。配置时填写 vault 私库名、仓库数字 ID、分支、目录、Obsidian 库名，以及**一个只授权这一个 vault 仓库 `Contents` 读写的细粒度 GitHub PAT**（V2 存 `CredentialPort`，与工作台 GitHub App 只装在数据仓库的权限范围完全分开）。写入前浏览器直接核实仓库确实为私有（`private === true`）、未归档、数字 `repoId` 与 `full_name` 匹配。写入的 Markdown 是**干净的 YAML frontmatter + 正文 + `[[研究问题]]` 双链**，使用 GraphQL `createCommitOnBranch` 带 `expectedHeadOid` 的**非强推 CAS 提交**；**只覆盖带有相同 `yanjian_id` 的研笺笔记**——若撞上你自己手写的同名笔记会自动换文件名，绝不动你的原文。推送后有 `obsidian://` 一键跳转链接。
  - 非密钥配置和推送映射存放在数据仓库的 `data/integrations.json`（自动被 `backup.mjs` 备份覆盖）。外部推送失败绝不会回滚你在研笺已保存的记录。
- **正式库、轻量写入与底层稳定性**：四类记录（文献/研究问题/笔记/想法）支持星标、主题、关联问题与反链、跨类搜索和分页；星标/编辑走单条 `PUT /api/v1/records`，遇到外部任务并发写入导致的 409 自动刷新并无感重试一次，失败保留草稿。GitHub 只读非递归目录树（从不全仓 `recursive=1`），读写共用同一份 `lib/domain/candidates.ts` / `lib/domain/dedup.ts` 逻辑与非强推提交管线。接口细节见 [`docs/api-v1.md`](docs/api-v1.md)。

## 剩余路线图（`0.4.0` 之后）

- **原生手机 App（只做手机版）的封装与打包**：可直接复用 V2 网页核心（IndexedDB 本地优先 + OAuth/PAT 浏览器直连 GitHub CAS 同步）；若搭配旧 Worker 部署，`/api/v1` 与人用 `api:` Bearer Token 也可选。后续 App 重点补推送通知、系统分享菜单收链接等原生能力（iOS/Android 工程与签名上架流程不在 `0.4.0` 内；现阶段移动 Web 体验已完整可用）。
- **桌面重度整理打磨**：并排对照多个 Agent 推荐理由、批量整理操作（涉及一次改多条记录的问题拆分/合并需另做受控批量动作，不破坏单次单条安全约束）。
- **开放问题：能否扩展为更广泛的推荐机制**（例如超出当前兴趣画像 + 显式/隐式反馈的其他发现渠道）——作为产品设计问题持续讨论，不在 `0.4.0` 强加固定行为。

## 明确不做（Non-goals）

- **不做多租户 SaaS 或公共研究社区**：每个实例只服务一个 `OWNER_ID` 和一个私有数据仓库，代码主动拒绝公开数据仓库。
- **不内置 LLM、不调付费模型 API、不自己抓论文网页**：找资料、读网页、写摘要交给外部 Agent。
- **不做 PDF 阅读器、不在 Git 里存 PDF、不做 LaTeX 写作**：研笺管链接、结构化笔记、推荐理由和你的判断，深读与写作去 Zotero / Obsidian 或你的阅读器。
- **不内置定时调度器**：调度在外部平台运行，`config/tasks.json` 里的任务卡片只是展示快照。

## 架构与目录分工

当前线上运行的是 **GitHub Pages 上的 local-first 网页 + 极简兼容网关**（2026-12-25 起正式生效；架构与回滚手册见 [`docs/architecture-v2.md`](docs/architecture-v2.md)）：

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
   data/integrations.json、interests.md、data/state.json
```

| 位置 | 责任 |
| --- | --- |
| `lib/` | 单一事实源：`domain/` 纯领域规则、`app/` 无界面应用门面、`platform/` 端口与适配器（IndexedDB 等）、`sync/` 拉取/三方合并/非强推 CAS 提交、`usecases.ts` 与 `external-push.ts`（Zotero/Obsidian 浏览器直连） |
| `web/`、`components/`、`hooks/` | 手机优先的 React 19 + Vite 静态前端（hash 路由、严格 meta CSP、离线 Service Worker 外壳）。`web/main.tsx` 是唯一组合根；OAuth 登录成功后固定回到收件箱 `#inbox` |
| `gateway/` | 极简 Cloudflare Worker 兼容层（`worker.ts` 纯路由、`cutover-entry.ts` 供已含 `DeskVault` DO 槽位切槽使用的包装入口、KV 哈希 Agent Token、OAuth 换码与自助口令接口） |
| `obsidian-plugin/` | 复用 `lib/` 同步与领域代码的 Obsidian 轻量插件（构建到 `dist-obsidian/`） |
| `agents/` 与 `scripts/` | 直接复用 `lib/domain/*.ts` 的 CLI / MCP stdio（`agents/`）、离线维护（`scripts/library.mjs`）、校验和备份（`scripts/backup.mjs`） |
| 冻结旧代码 `legacy/`（仅供回滚参考） | `legacy/src/` 旧 Worker 与 `legacy/public/` 旧静态前端。默认 `wrangler.jsonc` 刻意保留指向它（Worker 名 `yanjian`）做安全 dry-run；线上 `research-desk` 切槽部署使用 `gateway/cutover-entry.ts` + gitignored 本地配置 |

<details>
<summary>展开历史旧 Worker 拓扑（已被 Pages + 极简网关取代，仅存档参考）</summary>

```text
 外部 Agent / 定时任务                                 你（手机或电脑浏览器）
           |                                                  |
 GitHub Git / Contents API                         HTTPS + GitHub OAuth（仅所有者）
 或本地 CLI / MCP stdio                                       |
           |                                                  v
           v                                 Cloudflare Worker（legacy/src/entry.mjs、worker.mjs）
 私有 GitHub 数据仓库 <--- 非强推 Git commit 写入 ---  |-- 静态资源（legacy/public/）
 （独立于代码库的仓库）                               |-- /api/desk、/api/records/:id、
   inbox/*.json（不可变候选原件）                     |   /api/inbox、/schedule.js
   records/*.md（正式 Markdown 记录）                 \-- Durable Object DeskVault：
   data/desk.json（v1 索引 + 预览）                        加密的会话与 App 凭据存储
   data/state.json、data/aliases.json
   interests.md、config/tasks.json
```

旧网页收件箱调用 `/api/v1/inbox`，审核与星标调用 `/api/v1/inbox/decisions` 与 `/api/v1/records`（每次单条变更，409 自动刷新重试一次并保留草稿）。V2 网页端则改为浏览器 IndexedDB 本地优先 + 三方合并 + GraphQL `createCommitOnBranch` CAS 非强推同步，与 `inbox/*.json` 和 `records/*.md` 数据格式完全兼容。

</details>

测试分层设计、覆盖率口径、踩坑清单与当前未测边界说明见 [`docs/testing.md`](docs/testing.md)。

## 三分钟离线本地试用

Node.js `^22.22.2` 或 `^24.15.0`（推荐 24）。在项目根目录运行，数据目录须为尚不存在的新路径。**离线可用，无需安装依赖、注册服务或部署**：

```sh
node scripts/library.mjs init ../demo-desk
export YANJIAN_DIR="$PWD/../demo-desk"
node agents/cli.mjs validate < agents/example.json
YANJIAN_ALLOW_SUBMIT=1 node agents/cli.mjs submit < agents/example.json
node scripts/library.mjs verify "$YANJIAN_DIR"
```

打开 `../demo-desk/inbox/` 可看到生成的候选文件。重复原样投递会返回 `unchanged`。支持 MCP 的客户端可把 `node agents/mcp.mjs` 配进 `mcpServers`（环境变量设 `YANJIAN_DIR`），也可直接用 CLI 读兴趣、搜索、取全文、校验候选。只在可信进程里按需开启写入。详见 [Agent 接入指南](agents/README.md)。

## 独立部署

推荐拓扑为 **V2：GitHub Pages 静态网页 + 极简 Cloudflare 网关**（与当前线上部署一致）。完整手册、GitHub App Manifest 创建与回滚步骤见 [`docs/architecture-v2.md`](docs/architecture-v2.md) §6。

### V2 自部署（GitHub Pages + 极简网关）

1. **建私有数据仓库**（可用 `node scripts/library.mjs init ../my-research-data` 初始化后推到本人账号下的新建**私有** GitHub 仓库；命令示例见下方折叠的旧部署第 1 步）。记下你的 GitHub 数字用户 ID、仓库规范全名 `owner/repo` 与仓库数字 ID。
2. **创建 Workers KV 命名空间**（存 Agent Token 哈希），并基于模板复制一份 **gitignored** 本地配置：
   ```sh
   npx wrangler kv namespace create AGT_KV
   cp wrangler.gateway.jsonc wrangler.gateway.local.jsonc
   ```
   修改 `wrangler.gateway.local.jsonc`：填入真实 `kv_namespaces[0].id`，在 `vars` 里填 `OWNER_ID`、`DATA_REPO`、`DATA_BRANCH`（`main`）、`ALLOWED_ORIGINS`（`https://<你的用户名>.github.io`）和 `GITHUB_CLIENT_ID`；不要设置 `ALLOW_LOCAL_HTTP`。**全新 Worker 名**（从未部署过 Durable Object）可直接用默认 `main: "gateway/worker.ts"`（不写 `durable_objects`/`migrations`）。若要切到**已有 legacy `DeskVault` DO** 的槽位，必须改用 `main: "gateway/cutover-entry.ts"`、保留 `VAULT` 绑定并去掉 `assets`/`migrations`（绝不用 `deleted_classes`）。
3. **创建私有 GitHub App**：通过 Manifest 流程创建（权限仅 `Contents: Read and write`，关闭 webhook），`callback_urls` 填你的 Pages 回调地址 `https://<你的用户名>.github.io/<你的代码仓库名>/auth/callback`（网关按精确列表校验回调地址）。**Install** 时选 *Only select repositories* → 只勾选你的私有数据仓库。把生成的 `client_secret` 和一把仅授权该数据仓库 `Contents` 读写的 fine-grained PAT 直接通过 stdin 管道写入 Worker secret（不落盘）：
   ```sh
   npx wrangler secret put GITHUB_CLIENT_SECRET --config wrangler.gateway.local.jsonc --name <你的Worker名>
   npx wrangler secret put GITHUB_VAULT_TOKEN --config wrangler.gateway.local.jsonc --name <你的Worker名>
   ```
4. **部署网关与 Pages 网页**：
   - 部署网关：`npx wrangler deploy --config wrangler.gateway.local.jsonc`（建议先用默认的 `yanjian-gateway-preview` 名称验证，别直接覆盖已有槽位）。
   - 在你的代码仓库 GitHub 页面：**Settings → Pages → Build and deployment → Source: GitHub Actions**。把 `.github/workflows/pages.yml` 里的 `VITE_GATEWAY_URL` 改成你的网关源（如 `https://<你的Worker>.<子域>.workers.dev`），`VITE_DEFAULT_REPO` 可选填 `owner/private-data`（留空则让用户在设置页填）。手动运行 **Actions → "Deploy static web app to GitHub Pages"**。
   - 打开 Pages 站点 → 底部「设置」→ 确认网关地址 → 点 **「使用 GitHub 一键登录」**（或粘贴 fine-grained PAT）。登录成功固定落回收件箱（`#inbox`）。

### 历史旧版部署（冻结的 `legacy/` Worker 拓扑，仅供参考）

<details>
<summary>展开旧版自部署步骤（仅在明确需要 v0.4.0 单体 Worker 拓扑时使用）</summary>

1. **建私有数据仓库**。用一个全新空目录初始化，提交到你本人 GitHub 账号下的新建**私有**仓库：

   ```sh
   node scripts/library.mjs init ../my-research-data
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

</details>

## 数据格式与容量细节

- **Markdown 头部格式**：`records/*.md` 在两条 `---` 之间每行一个固定字段，值为 JSON 表示（`id`、`kind`、`title`、`topic`、`url`、`starred`、`updatedAt`、`links`），随后是正文（上限 30,000 个 UTF-16 代码单元）。采用这种逐行 JSON 格式是为了严格无歧义往返；面向 Obsidian 属性面板的通用 YAML frontmatter 兼容在路线图中。
- **ID 与关联**：`id` 和 `kind` 创建后保持不变；`links` 只能指向 `question` 的 ID（最多 32 个）。候选 ID 由内容哈希加旧映射（`aliases.json`）生成，当前版本对同 URL 跨日期的去重见 Roadmap。
- **索引与报告上限**：索引文件上限 4 MiB、30,000 条；单份报告上限 24 KiB UTF-8、最多 8 条。定时任务的已落盘报告允许 `0` 条（例如当天没有值得推荐的候选），而 Agent `submit` 接口要求 **1–8 条**。每条候选字段为 `category`、`topic`、`title`、`url`、`body`，类别限 `论文`、`开源`、`研究`、`新闻`、`兴趣`、`博客`，标题 ≤240、主题 ≤80、正文 ≤12000、URL 为不带账号密码的 HTTPS 或空字符串。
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
