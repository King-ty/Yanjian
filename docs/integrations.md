# 外部库集成：Zotero 与 Obsidian Git

研笺的定位是「Agent 收集信息 ↔ 人工快速筛选 ↔ 进入主力科研平台」的中间层。支持把筛过的记录推送到 **Zotero** 和 **Obsidian（Obsidian Git 私库）**。

> **当前线上架构**：网页是 GitHub Pages 上的 local-first 应用，Zotero 与 Obsidian 推送都由**浏览器直连外部服务**完成，不经过研笺网关转发（网关不接触你的 Zotero Key 或 vault PAT）。

入口：网页底部 **「设置」** 页中的 **Zotero** 与 **Obsidian** 配置区块（`components/settings/zotero-section.tsx` 等）。Agent 可通过 [CLI 或 MCP](../agents/README.md) 独立接入。

## 数据与安全边界（当前 V2 网页）

- **密钥只留在你的浏览器 `CredentialPort` 中**：
  - 存储槽位为 `'zotero'`（Zotero API Key）和 `'obsidianVault'`（Obsidian vault 专用 fine-grained PAT）。
  - **勾选「记住」**：以 JSON 字符串形式保存在该浏览器的 `localStorage`（`{token, generation, expiresAt?}`）——这是**设备本地浏览器存储中的明文 token 字符串，未做 AES-GCM 加密**，请只在你自己的可信个人设备上勾选。
  - **不勾选「记住」**：token **绝不写入 `localStorage`**，只放在 `sessionStorage` 和当前标签页内存里（`localStorage` 中仅写入一个不含 token 的 `{sessionOnly: true, generation}` 标记用于跨标签通知清理）。
  - 密钥**绝不写入 `data/integrations.json`、绝不提交到 Git、绝不发送给研笺网关**。调用 Zotero 时 Key 只放进发往 `https://api.zotero.org` 请求的 `Zotero-API-Key` 请求头（从不拼进 URL）。
- **非密钥设置与推送映射在 Git 数据仓库**：存放于 `data/integrations.json`（属于普通 JSON，会被 `scripts/backup.mjs` 自动纳入备份）。内容包括 Zotero 的 `userId`/`collectionKey`/`autoPush`、Obsidian 的仓库/目录配置，以及记录 ID 到 `zotero.key` / `obsidian.path` 的映射，随数据一起版本化同步。
- **失败不回滚研笺。** 收录先在当前工作区完成本地事务。默认等 GitHub 核实对应记录的内容和编辑版本后再发送给 Zotero。选择立即或手动推送时不要求 GitHub 在线。外部失败不会删除已收录内容。

## Zotero 集成

撤销只影响研笺。发送前撤销会取消等待中的任务，包括尚在查重的任务。写入已发出时会提示正在核实，成功时保留 Zotero 条目。收到错误时只读查询一次，用研笺编号、DOI 或 URL 核实。无法确认时请在 Zotero 查看，研笺不会因撤销而删除、移入回收站、改写条目或批注。手动更新已关联的条目时保留原有收藏夹并加入新选的收藏夹。

1. 在 `https://www.zotero.org/settings/keys` 创建 API Key（需要文库读写权限以推送条目），记下你的数字 **User ID**（同一页面显示的数字 ID，不是用户名）。
2. 在「设置」页的 Zotero 区块填入用户 ID 和 API Key：
   - 点验证/保存时，浏览器直接调用 `listZoteroCollections` 拉取你的收藏夹列表（验证凭据可用后才写入 `CredentialPort` 与本地配置；验证失败不会覆盖原已保存的 Key）。收藏夹下拉支持**自动翻页拉全**（按每页 100 个 + `total-results` 头继续翻页，超过 100 个收藏夹的库也不会漏选项）。
   - 选择默认收藏夹，也可留空。推送方式保存在本机当前工作区，不影响 GitHub 自动同步。尚未在本机选择时，沿用显式旧设置 `autoPush: true` 的立即模式或 `false` 的完全手动模式。全新配置默认等待 GitHub 确认。
3. 使用方式：
   - **对应版本同步到 GitHub 后推送**。收录与本机待发送任务同时保存。对应版本已确认且内容仍与远端一致时才发送。其他记录的回执不会触发后续批次，新旧版本有差异时等下次同步。
   - **收录后立即推送**。本地保存成功即可尝试发送。不开启 GitHub 自动同步也可用。
   - **完全手动**。在正式库点击单条推送，或选择「批量推送到 Zotero」并勾选要发送的记录。打开候选详情、重启、联网或同步不触发查询与补推。手动操作仍会先查重。
   - 切换模式时取消未启动的自动任务。不会补推历史资料。推送失败可手动重试，使用原任务的写入标识。成功后可通过 `zotero://select/library/items/<key>` 在 Zotero 中打开。
   - **写入内容（与 `lib/external-push.ts` 完全一致）**：
     - `itemType`：`kind === 'paper'` 时为 `journalArticle`（若 `url` 是 `arxiv.org` 链接则为 `preprint`）；非 `paper`（笔记/问题/想法等）为 `webpage`。
     - 字段：`title`、`url`、`abstractNote`（推荐/记录正文）、`extra`（固定写入 `Yanjian-ID: <记录ID>` 标记）、可提取到 DOI 时的 `DOI` 字段，以及目标 `collections: [<8位收藏夹key>]`（如配置）。注意 V2 浏览器直推不额外写 `date`/`tags` 字段（旧服务端实现字段见文末存档说明）。
     - **幂等与并发安全**：每次 POST/PUT 都带 `Zotero-Write-Token`（同一次推送任务跨重试保持稳定，重放写令牌会被 Zotero 拒绝为 `412`，防止网络重试建重复条目）；更新已有条目（`existingKey`）先 `GET` 合并原条目数据再带 `If-Unmodified-Since-Version` 发 `PUT`，若期间他人改动过该条目，Zotero 返回真实 **HTTP 412**，前端映射为 `ExternalPushError` status `409`（「版本冲突，请重新推送」）且不覆盖对方修改。
   - **查重防重复机制（已按真云端 API 行为修正）**：推送前用**标题前 4 个词**（无空格 CJK 标题取前 24 字）作为 `q` 短语查询拉取最多 25 条候选，然后**在客户端严格按以下三者之一精确匹配**（绝不按标题相似度模糊链接）：① 精确 `DOI`（忽略大小写）；② `extra` 包含 `Yanjian-ID: <id>`；③ 精确相等 `url`。命中则返回 `{key: 已有key, status: 'linked'}` 并复用已有条目，否则才 `POST` 新建（`created`）。
     - 为什么不用 `q=<DOI>` 或 `qmode=everything` 查 DOI：Zotero **云端 Web API 的 `q` 只搜标题/作者**（`qmode=everything` 只是额外搜附件全文，仍**不搜 DOI、`extra` 或 `url` 字段**——已在 `api.zotero.org` 真账号写入探针实测 `q=<完整DOI>` 返回 `total-results: 0`，而 `q=<标题前4词>` 立即命中 `1`；本地 Zotero Local API 的 `qmode` 行为与云端不同）。详细实测记录见 `docs/testing.md` 5.3.I 与缺陷 #11。

## Obsidian 集成（Obsidian Git on GitHub）

适用前提：你的 Obsidian vault 通过 **Obsidian Git** 同步到 **GitHub 私有仓库**。

**为什么用单独的 vault Token 而不是网页登录会话？** 研笺工作台使用自己的私有 GitHub App 登录，按安全设计该 App 只安装在数据仓库上，其用户令牌不能（也不应）直接写另一个仓库。因此这里使用**单独的细粒度 GitHub Personal Access Token（fine-grained PAT）**：

1. 在 GitHub `Settings -> Developer settings -> Personal access tokens -> Fine-grained tokens` 创建 Token：
   - **Repository access** 选 **Only select repositories**，只勾选你的 Obsidian vault 私库；
   - **Permissions -> Repository permissions -> Contents** 设为 **Read and write**（Metadata 会自动附带只读）。
2. 在「外部库集成」的 Obsidian 部分填写：
   - `Vault 私有仓库 (owner/repo)`、仓库数字 ID（在 GitHub 仓库页面或 `gh api repos/<owner>/<repo> --jq .id` 查询）；
   - 分支（默认 `main`）、目标目录（默认 `Yanjian`）、Obsidian Vault 名称（用于 `obsidian://` 跳转链接，须与本机 Obsidian 中显示的库名一致）；
   - 粘贴刚才的 fine-grained PAT，保存。
3. 浏览器保存或推送前会用该 PAT 请求 GitHub 核实：**仓库存在且 `private === true`、`id`（数字 `repoId`）完全匹配、`full_name` 大小写无关一致、未归档（`archived === false`）**，并能读取目标分支 HEAD，全部通过才写入。以上任一门禁失败都会直接抛错拒绝写入（不会退化成写公开库或写错仓库）。
4. 写入与跳转行为（V2 浏览器直连 `pushRecordToObsidian`）：
   - 在设置/记录推送入口点推送即可把该记录推入 vault。
   - **文件格式（面向 Obsidian 原生属性面板与双链）**：干净的标准 YAML frontmatter（`title`、`kind`、`topic`、`tags`、`source_url`、`updated`、`yanjian_id`；`tags` 由 `topic` 生成），正文前附原文引用链接（若有），末尾把关联的 `links` 研究问题渲染成 `## 关联研究问题` 下的 `- [[问题标题]]` 双链。（`zotero_key` 仅在传入记录带 `_zoteroKey` 字段时输出，当前 V2 直推路径不带该字段。）
   - **保留手写修改。** 新导出的 Markdown 在文件头保存 `yanjian_export_sha256`，校验范围为除该行之外的整份原始导出。用 Obsidian 修改正文或属性并同步到仓库后，再次推送会保留整篇笔记并提示先核对。原样重复推送不会新增提交。即使写入期间分支有变化，也会重新检查远端版本。此校验用来识别编辑，不用于身份认证。
   - **同名和旧版文件。** 同名手写笔记会改用带记录 ID 的新文件名。已有映射优先沿用原路径。只有匹配记录编号且上次导出仍完整时才自动更新。旧版文件缺少校验信息时，内容相同则无需写入，内容不同则停止更新。请先备份并对比两份内容。如需重新导出，先将原笔记另存到导出目录以外并确认已同步，再从研笺推送。未同步到 GitHub 的本地修改无法由研笺检测。
   - **Git 写入安全（非强推 CAS）**：使用 GitHub GraphQL `createCommitOnBranch` 携带 `expectedHeadOid`（等于本次读取到的分支 HEAD）提交——分支 HEAD 被外部（如 Obsidian Git 自动同步）推进时 GitHub 原子拒绝并抛 `HeadMovedError`，代码自动重读最新 HEAD 重试（最多 3 次），绝不强推覆盖你的 vault；内容未变化时直接返回 `unchanged` 不产生空提交。同步成功后提供 `obsidian://open?vault=...&file=...` 跳转链接。
   - 清除/修改配置只影响研笺浏览器本地配置与 `CredentialPort` 中的 token，**不会删除 vault 仓库里已经生成的 Markdown 文件**（它本身就是普通 Git 提交，可在 vault 里自由保留或整理）。

## 历史形态说明（已退役）

在 2026-12-25 正式切槽前，旧单体 Cloudflare Worker 采用服务端代理模式保存密钥并调用外部服务。切槽到 GitHub Pages + 浏览器直连后，上述 `CredentialPort` 直连模式成为唯一网页形态；旧版实现仅保留在 git 历史与所有者备份中，不再出现在当前工作区。
