# 外部库集成：Zotero 与 Obsidian Git（`0.4.0`）

研笺的定位是「Agent 收集信息 ↔ 人工快速筛选 ↔ 进入主力科研平台」的中间层。从 `0.4.0` 起支持把筛过的记录推送到 **Zotero** 和 **Obsidian（Obsidian Git 私库）**。

入口：网页底部 **外部库集成** 按钮。配置管理接口 `/api/v1/integrations/*` **只允许浏览器 Cookie 登录会话**调用（人用的 Bearer Token 与 Agent Token 一律 `403`），写操作要求同源 `Origin`。

## 数据与安全边界

- **密钥只进加密 Durable Object**：
  - Zotero API Key 加密存于 `DeskVault` 的 `sec:zotero`（通过 `SESSION_KEY` AES-GCM 加密），只在服务端向 `https://api.zotero.org` 发送请求时放进 `Zotero-API-Key` 请求头（从不拼进 URL）。
  - Obsidian 写入用的 GitHub 令牌加密存于 `sec:obsidianToken`。保存或调用任何 API 时都不会返回密钥明文（只有 `configured` / `tokenSaved` 状态）。
- **非密钥设置与推送映射在 Git 数据仓库**：存放于 `data/integrations.json`（属于普通 JSON，会被 `scripts/backup.mjs` 自动纳入备份，且不触发凭据拦截规则）。内容包括 Zotero 的 `userId`/`collectionKey`/`autoPush`、Obsidian 的仓库/目录配置，以及 `links[recordId]` 到 `zotero.key` / `obsidian.path` 的映射，随数据一起版本化。
- **外部同步失败绝不影响研笺正式保存**：收录或详情编辑先把正式记录提交到研笺私库（非强推 commit）。Zotero 或 Obsidian 的推送是随后执行的外部副作用：推送失败只在界面给出可重试提示，绝不回滚已经入库的记录。`data/feedback.json` 的负反馈变更则与审核动作在**同一个非强推 Git commit** 中原子落盘（见 `docs/api-v1.md`）。

## Zotero 集成

1. 在 `https://www.zotero.org/settings/keys` 创建 API Key（需要文库读写权限以推送条目），记下你的数字 **User ID**（同一页面显示的数字 ID，不是用户名）。
2. 在「外部库集成」填入用户 ID 和 API Key：
   - 点「验证并载入收藏夹」或「保存 Zotero 设置」。服务端会先调用 Zotero API 验证凭据可用；验证失败不会覆盖原已保存的 Key。
   - 选择目标收藏夹（可不选，默认放进库根目录），可勾选「收录时默认勾选同步到 Zotero」。
3. 使用方式：
   - **收件箱收录面板**：配置了 Zotero 后会出现「收录后同步到 Zotero」勾选框（默认值取自 `autoPush`）。若候选有 URL，打开面板时会异步检查该来源是否已在你的 Zotero 文库中，若在则显示提示（`zotero://` 已有 Key），推送时直接关联不会重复建条目。
   - **正式记录详情弹窗**：底部有「推到 Zotero」按钮；推送成功后详情里会出现「在 Zotero 中打开 ↗」（`zotero://select/library/items/<key>`，兼容桌面客户端）。
   - **写入内容**：论文（`kind === 'paper'`）建为 `journalArticle`（有 DOI 时带 `DOI` 字段），其余类别建为 `webpage`；附带 `url`、`abstractNote`（推荐正文，截断至 2 万字符）、`date`、`tags`（主题）与目标 `collections`。推送前先按规范化 DOI / URL 搜索你的 Zotero 文库，已存在则直接返回已有条目 Key 并写入映射（实测第二次推送不会新增 Zotero 条目）。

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
3. 服务端保存前会用该 PAT 请求 GitHub 核实：**仓库存在且为私有、`id` 数字匹配、`full_name` 一致、未归档且目标分支存在**，全部通过才保存配置与 Token。
4. 写入与跳转行为：
   - 在正式记录详情弹窗点「写到 Obsidian」即可把该记录推入 vault。若同时已推送到 Zotero，Markdown 头部还会附上 `zotero_key`。
   - **文件格式（面向 Obsidian 原生属性面板与双链）**：干净的标准 YAML frontmatter（`title`、`kind`、`topic`、`tags`、`source_url`、`updated`、`yanjian_id`、可选 `zotero_key`），正文前附原文链接（若有），末尾自动把关联的 `links` 研究问题渲染成 `## 关联研究问题` 下的 `[[问题标题]]` 双链。
   - **绝不覆盖你自己的笔记**：文件名根据标题清理非法字符生成（去掉 `/\:*?"<>|#[]^` 等字符，避免破坏 Obsidian 双链），生成路径前会检查 vault 里是否已有同名文件——只有当该文件含有匹配的 `yanjian_id`（即为研笺自己写的笔记）时才允许原地更新；若是你手写的同名笔记，会自动改用带短 ID 后缀的文件名。已推送过的记录按映射中的原路径更新，避免重复建文件。
   - **Git 写入安全**：每次写入基于读取时的 vault 分支 commit 建立 tree 与非强推（`force: false`）提交；若 Obsidian Git 同时推送了本地改动导致 ref 冲突，本次写入安全返回 `409`（界面提示重试），绝不强推覆盖你的 vault。同步成功后详情页出现「在 Obsidian 中打开 ↗」（`obsidian://open?vault=...&file=...`）。
   - 点「清除配置」只会删除研笺侧的目标配置和加密 Token，**不会删除 vault 仓库里已经生成的 Markdown 文件**（它本身就是普通 Git 提交，可在 vault 里自由保留或整理）。
