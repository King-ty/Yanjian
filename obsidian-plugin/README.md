# Yanjian Inbox — Obsidian 插件

在 Obsidian 侧边栏直接刷研笺收件箱、点「收录 / 忽略（可带理由）/ 恢复」、一键打开本地已收录笔记，也可以把当前笔记一键投递回研笺候选池。**桌面和手机版 Obsidian 均支持（`isDesktopOnly: false`）。**

插件与网页版共用同一套 `lib/domain` 校验/序列化规则和 `lib/sync` 原子 CAS 提交器（GraphQL `createCommitOnBranch` + `expectedHeadOid`），通过 Obsidian 内置 `requestUrl` 发请求（避开浏览器 CORS 限制）。

## 功能

- **侧边栏收件箱**：拉取 `inbox/` 报告（按日期/状态/关键词筛选），展示候选标题、主题、摘要、来源与审核状态。
- **一键审阅**：点「收录」直接写正式记录 `records/<kind>/<id>.md` 并同步 `desk.json/state.json`（走非强推 CAS commit，不碰 `inbox/` 原件）；点「忽略」写决策与负反馈账本（只写小文件，不重写 `desk.json`）。乐观更新本地卡片，失败自动回退并提示。
- **打开笔记**：已收录候选点击「打开笔记」会在当前 vault 中按 `yanjian_id` / 记录 ID 查找并打开本地笔记；未找到时回退打开原文链接。
- **双向投递**：命令面板执行「把当前笔记投递到研笺收件箱」，将当前 Markdown 笔记作为 `agent-obsidian` 候选写入不可变 `inbox/<date>-agent-obsidian-b<随机>.json`（同内容幂等，绝不覆盖已有文件）。

## 安装（手动安装，无需自己编译）

本仓库已包含构建好的 `dist-obsidian/main.js` 和 `obsidian-plugin/manifest.json`（也可由 `npm run build:obsidian` 重新生成到 `dist-obsidian/`）：

1. 在你的 vault 下创建目录：`<你的 vault>/.obsidian/plugins/yanjian-inbox/`。
2. 把 `main.js` 和 `manifest.json` 两个文件复制进去。
3. 打开 Obsidian → **设置 → 第三方插件 / Community plugins**，关闭安全模式（如首次使用）或重新加载第三方插件，启用 **Yanjian Inbox 研笺收件箱**。
4. 进入 **设置 → Yanjian Inbox 研笺收件箱**，填写：
   - 私有数据仓库 `owner/repo`（必须是 Private 私有仓库）
   - 分支（默认 `main`）
   - **Fine-grained PAT**：只勾选这个仓库，`Contents: Read and write`
5. 点「测试并保存」，然后点左侧丝带栏的收件箱图标（或命令面板搜索「打开研笺收件箱」）即可使用。

## 令牌安全提醒（重要）

Obsidian 插件的令牌保存在 **`<你的 vault>/.obsidian/plugins/yanjian-inbox/data.json`** 中（Obsidian 插件标准本地存储方式）：

- 如果你的 vault 通过 Git 同步到**公开仓库**，请务必在 vault 的 `.gitignore` 中加入：
  ```gitignore
  .obsidian/plugins/yanjian-inbox/data.json
  ```
- 插件只接受 **Private 私有**的数据仓库，PAT 权限请限定为单个数据仓库的 `Contents: Read and write`。

## 开发

```bash
npm run build:obsidian            # esbuild 打包 main.js + 拷贝到 dist-obsidian/
npm test -- --test-name-pattern="Obsidian"   # 运行插件数据层单元测试（复用高保真 GitHub 模拟器）
```
