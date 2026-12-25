# 研笺 · Yanjian

一个单人科研工作台。文献、笔记、想法和研究问题以 Markdown 保存，可以关联、搜索、星标。任意研究助手都能投递带有理由和来源的候选，用户决定收录、忽略或恢复。网页使用 GitHub App 登录。所有文档和候选保存在独立私库，登录配置与会话存放在加密的 Cloudflare Durable Object 中。

[Agent 接入指南](agents/README.md) · [候选示例](agents/example.json) · [备份与恢复](docs/backup.md) · [维护约定](AGENTS.md)

## 三分钟本地试用

Node.js 22.13+，推荐 24。在项目根目录运行以下命令，数据目录须为新路径。这组命令离线可用，无需部署、安装依赖或注册服务。

```sh
node bin/library.mjs init ../demo-desk
export YANJIAN_DIR="$PWD/../demo-desk"
node agents/cli.mjs validate < agents/example.json
YANJIAN_ALLOW_SUBMIT=1 node agents/cli.mjs submit < agents/example.json
node bin/library.mjs verify "$YANJIAN_DIR"
```

打开演示目录的 `inbox/` 即可看到一份候选。重复投递原样返回 unchanged。支持 MCP 的客户端可启动 `node agents/mcp.mjs`，或直接调用 CLI 读兴趣、搜索记录、取全文并校验候选。只在可信服务进程中按需开启写入。参见[配置和权限说明](agents/README.md)。研笺自身不调用付费模型，不启动定时任务。

## 目录与协议

| 位置 | 责任 |
| --- | --- |
| 代码库 `public/` | 界面、分类与跨分类搜索、20/50/100 条分页、候选历史 |
| 代码库 `src/` | 网页登录与授权、GitHub 提交、记录和报告校验，入口为 entry.mjs |
| 代码库 `bin/` 和 `agents/` | 本地数据维护、CLI 和 MCP stdio |
| 数据仓库 `records/<kind>/<id>.md` | 全文和 YAML 元数据。每行一个固定字段，值采用 JSON 表示。id 和 kind 在创建后保持稳定，链接指向问题编号 |
| 数据仓库 `data/state.json`、`data/aliases.json` | 顺序和忽略状态、历史候选编号兼容映射。两者均需备份 |
| 数据仓库 `data/desk.json` | v1 兼容索引。长正文预览至多 512 个 UTF-16 代码单元，顶层 partial 列出须按编号加载全文的记录 |
| 数据仓库 `interests.md`、`config/tasks.json` | 阅读偏好、定时卡片展示信息。真实调度由外部任务平台管理 |
| 数据仓库 `inbox/YYYY-MM-DD-<task>.json` | 候选原件。daily 和 weekly 供现有任务使用，start 用于历史资料，第三方 Agent 使用 agent- 前缀 |

网页读索引后在浏览器筛选。长文仅检索预览，点击详情、编辑和星标时读取对应提交的全文。历史候选每次读取 8 份报告，搜索在当前批次过滤，可以继续翻页。保存以读取时的 Git 提交为基准，一次提交更新一条 Markdown、索引和状态，或只更新忽略状态及索引。若用户或定时任务已推进分支，先复制草稿、刷新并合并。网页不会强制覆盖。

单条正文上限 30,000 个 UTF-16 代码单元。网页索引保护上限 4 MiB 和 30,000 条，实际容量还取决于运行环境预算。报告上限 24 KiB 和 8 项。保留历史文件，避免用路径游标重命名已发布的报告。备份完整数据请用 [backup.mjs](docs/backup.md)，网页导出的索引可能仅含预览。

## 独立部署

1. 在独立的私有 GitHub 仓库中提交 `node bin/library.mjs init` 生成的数据。使用空白目录初始化，勿把私人数据放进本代码库。记录 GitHub 数字用户 ID、仓库规范全名及数字 ID。
2. 运行 `npm ci`、`npm test` 和 `npm run check:worker`。仅开发测试与部署需要这些依赖。用 `cp wrangler.jsonc wrangler.local.jsonc` 生成已忽略的个人配置，替换 Worker 名称、DESK_ORIGIN（实际 HTTPS 源，无末尾斜线）、OWNER_ID、DATA_REPO、DATA_REPO_ID、DATA_BRANCH 与 VAULT_NAME。公开样例使用虚构值。
3. 核对 Cloudflare 账户和免费方案。在可信终端登录 Wrangler，运行 `npx --no-install wrangler deploy -c wrangler.local.jsonc --dry-run`。核对目标、绑定及私库后移除 `--dry-run` 部署。只使用 Workers、静态资源和一个 SQLite Durable Object。未配置额外订阅、定时计算或付费 API。免费额度耗尽可能暂时不可用。
4. 全新实例须用 Worker Secret 设置 SESSION_KEY，值为 32 个随机字节的小写十六进制表示，通过安全的密钥工具生成并妥善保管。可运行 `npx --no-install wrangler secret put SESSION_KEY -c wrangler.local.jsonc`，通过隐藏输入传值。**更新已有实例时保持原密钥、Worker 名称、VAULT_NAME、类名和迁移历史不变。**
5. 首次使用访问站点的 `/auth/setup`，用设定的所有者创建私有 GitHub App，只安装到数据仓库并确认 Contents 读写及 Metadata 只读。之后直接使用首页登录。匿名访问私有脚本、正式库和候选 API 应返回 401。登录检查所有者和仓库身份，写入前再次核对私有属性。
6. 需要任务卡片时，在数据仓库配置 config/tasks.json。可选 period 字符串和 daily、weekly 两个对象，每个对象含 label、title、summary、url。仅允许指向 chatgpt.com 的任务链接。其他客户端直接投递同一收件箱即可。

## 迁移与日常维护

先在独立检出目录备份，保留原提交号。已有 v1 数据执行下列操作。工具只操作本地数据副本，提交前须人工核对差异。

```sh
node bin/library.mjs migrate ../my-data
node bin/library.mjs verify ../my-data
# 手动修改了 Markdown 或需要重建索引时
node bin/library.mjs rebuild ../my-data
node bin/library.mjs verify ../my-data
```

迁移会保留旧编号，按内容生成新候选标识。重复执行已完成的迁移只做校验。不要混用只写旧索引的网页版本和新数据格式。切换前确认旧版最后一次保存已完成，保留任务的仓库、分支和读写路径。部署或数据恢复时，先比对新提交，保留其间新增的笔记和候选。
