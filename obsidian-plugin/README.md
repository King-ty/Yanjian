# Yanjian Inbox — Obsidian 插件

在 Obsidian 侧边栏直接刷研笺收件箱、点「收录 / 忽略（可带理由）/ 恢复」、一键打开本地已收录笔记，也可以把当前笔记一键投递回研笺候选池。**桌面和手机版 Obsidian 均支持（`isDesktopOnly: false`）。**

插件与网页版共用同一套 `lib/domain` 校验/序列化规则和 `lib/sync` 原子 CAS 提交器（GraphQL `createCommitOnBranch` + `expectedHeadOid`），通过 Obsidian 内置 `requestUrl` 发请求（避开浏览器 CORS 限制）。

## 功能

- **侧边栏收件箱**：拉取 `inbox/` 报告（按日期/状态/关键词筛选），展示候选标题、主题、摘要、来源与审核状态。
- **一键审阅**：点「收录」直接写正式记录 `records/<kind>/<id>.md` 并同步 `desk.json/state.json`（走非强推 CAS commit，不碰 `inbox/` 原件）；点「忽略」写决策与负反馈账本（只写小文件，不重写 `desk.json`）。乐观更新本地卡片，失败自动回退并提示。
- **打开笔记**：已收录候选点击「打开笔记」会在当前 vault 中按 `yanjian_id` / 记录 ID 查找并打开本地笔记；未找到时回退打开原文链接。
- **双向投递**：命令面板执行「把当前笔记投递到研笺收件箱」，将当前 Markdown 笔记作为 `agent-obsidian` 候选写入不可变 `inbox/YYYY/MM/DD/agent-obsidian-b<内容摘要>.json`。同一天重复投递相同内容只保留一份，修改后再投递会生成新的候选。若文件名相同但内容不同则停止写入。旧版随机文件名不自动迁移。每次投递前重新检查私有仓库与写权限，同一会话会核对已验证的仓库数字 ID。
- **中/英双语界面（与网页版共享 `lib/i18n` 词表）**：设置页「插件语言」可选「跟随系统（跟随 Obsidian 界面语言）/ 中文 / English」，切换后侧边栏与设置项立即生效，提示与命令执行反馈随当前语言显示；忽略理由下拉显示翻译后的文字，但 `value` 仍是中文 `REASON_TAGS` 规范标签（写入私库的数据格式不变）。语言偏好只保存在插件自身 `data.json`（`saveData`），不写入研笺数据私库；丝带图标与命令面板名称在插件重载后更新。

## 安装（手动安装，无需自己编译）

先在仓库根目录运行 `npm run build:obsidian`，生成到 gitignored 的 `dist-obsidian/`（得到 `dist-obsidian/main.js` 与 `dist-obsidian/manifest.json`，不会生成或修改 `obsidian-plugin/main.js`）：

1. 在你的 vault 下创建目录：`<你的 vault>/.obsidian/plugins/yanjian-inbox/`。
2. 把 `main.js` 和 `manifest.json` 两个文件复制进去。
3. 打开 Obsidian → **设置 → 第三方插件 / Community plugins**，关闭安全模式（如首次使用）或重新加载第三方插件，启用 **Yanjian Inbox 研笺收件箱**。
4. 进入 **设置 → Yanjian Inbox 研笺收件箱**，填写：
   - 插件语言（默认跟随系统 / Obsidian 界面语言，也可手动选中文或 English）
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
- 切换仓库、分支或访问凭据会立即清空旧侧栏，需重新刷新。连接时以 GitHub 数字 ID 和分支隔离内存缓存。切回原仓库并验证身份后才能恢复同一会话的待同步编辑。关闭插件会释放内存，离线操作请在关闭前确认同步成功。
- 插件只接受 **Private 私有**的数据仓库，PAT 权限请限定为单个数据仓库的 `Contents: Read and write`。

## 开发

```bash
npm run build:obsidian            # esbuild 打包 main.js + 拷贝到 dist-obsidian/
npm test -- --test-name-pattern="Obsidian"   # 运行插件数据层单元测试（复用高保真 GitHub 模拟器）
```
