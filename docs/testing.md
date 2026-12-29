# 研笺测试指南（结构、覆盖率口径、踩坑、真环境验证与剩余边界）

本文是仓库测试的单一参考入口。`AGENTS.md` 保存给编码 Agent 的硬性规则，`CONTRIBUTING.md` 保存 PR 提交要求，具体分层职责、写法模板、覆盖率算法口径、真环境实测记录与已知未覆盖清单以本文为准。

## GitHub 直连与旧版兼容

网页和手机端都从个人令牌教程开始。新安装、已保存旧地址及曾经确认网关的配置，均需核对设置中没有网关、OAuth 登录或口令管理控件。保留并复测用户已保存的 GitHub 连接，打开设置和同步时对网关请求数应为零。中英文教程需覆盖 GitHub 链接、单库授权、读写权限、表单示例与常见错误，展开教程不应请求外部页面。

Chromium 用键盘展开教程，检查两个链接和排错入口的焦点顺序、控件名称及文字对比度。WebKit 验证触摸入口。重新保存个人令牌清除本机旧网关授权，断开后重启应继续保持离线。OAuth 回调和网关管理使用独立兼容测试。下文历史实测中涉及设置页旧入口的步骤仅适用于对应旧版本。

在已验证的专用测试分支关闭自动同步，首次读取目录时让测试驱动返回 429 和一秒的 `Retry-After`。检查中英文提示、已保存的连接和手动重试入口。解除拦截，等待超过重试时间，确认没有新请求、没有提前写入本机正式区。手动重试，核对投递内容及远端版本。另用可控时钟验证有待上传编辑时的手动模式和自动退避。

## 鸿蒙网络请求

运行 `node --test tests/unit/harmony-network.test.mjs` 验证空的 200、404、204 响应、中文正文和失败清理。在专用私库创建含空 `interests.md` 和非空合成报告的独立分支，用 Git 及原始内容接口核对 0 字节，再在鸿蒙上首次同步、重启、再次同步。核对报告可见，空文件内容和最后一次同步的提交均未变化。

在独立的鸿蒙模拟器上，首次同步大库时同时观察界面交互与下载进度。系统可能在创建请求时同步查询代理信息。发生应用冻结时，检查主线程堆栈是否停在网络桥的请求入口，并核对重新启动后暂存文件能否继续复用。项目检查会拒绝网络桥直接创建客户端，以及绕过 TaskPool 调用请求函数的改动。静态检查不能代替原生构建和模拟器回归。

## 窄屏备份恢复

运行 `E2E_ONLY=restore-backup npm run test:e2e`，用含中文的长文件名检查 320 像素视口下的选择和预览。再在鸿蒙模拟器从系统文件选择器读回默认长文件名的导出，检查底部导航末项完整可见。选取和预览后都要对比 `document.documentElement.scrollWidth` 与 `clientWidth`。发生溢出时 `innerWidth` 可能随内容增大，不能用作屏幕宽度基准。

## 手机端备份传输

运行 `node --test tests/unit/mobile-backup-transfer.test.mjs tests/unit/mobile-bridge.test.mjs` 验证单次导出、跨 Unicode 字符边界分段、错误回执、旧壳拒绝、取消和超限。大归档沿用 `exportText`。每段的 `transfer`、`total` 和 UTF-8 字节偏移必须匹配，单段不超过 1 MiB。缺段、重复和次序错误都不能打开系统保存窗口。原生端只将完整归档交给系统，放弃传输时清理临时副本。

运行 `node --test tests/unit/harmony-backup-document.test.mjs` 检查鸿蒙文档写入。该测试以替身模拟系统文件和选择器，检查分段保存跳过空占位符编码、最后一段按实际长度写入，并拒绝短写或提前读完的文件。

在三个专用模拟器上分别导出一份超过 5 MiB 的合成资料。先取消，再重试保存。要求每次只打开一个系统窗口，命令行校验通过，重新导入后核对文件数量、正文和报告。用错误偏移和未完成的归档请求保存，核对拒绝结果。证据只记录数量、错误类别和校验结果，不附文件路径或归档正文。

## 快速回归和版本对照

审核性能使用 `npm run bench:triage`，快速核对可加 `-- --quick`。在 Node 内存、Chromium 和 WebKit 临时 IndexedDB 中分别投递 41、800、1,600、8,000 条虚构推荐，每档三次冷启动、每次连续忽略三条。要求冷启动每条只计算一次编号，热操作不重复计算且每次只发布一份新列表。测量从应用动作调用到订阅者看到新状态，未计布局和绘制。原始结果保存于 `test-results/triage/<提交号>.json`。如需与旧代码比较，可将两个 benchmark-triage 脚本复制到可信的旧版本，在相同依赖和硬件上使用 `node scripts/benchmark-triage-runner.mjs --baseline` 记录旧数据。该选项只供采集基线。

事务性能使用 `npm run bench:transactions`。Node 内存、Chromium 和 WebKit 每轮新增 5,000 条，冷启动后在同一事务修改 100 条、删除 100 条。两批各只复制记录集合一次。浏览器应只改 200 个记录键，未动的集合无写入，首次需要同步基线前读取 0 次，需要后共读取 1 次。原始三轮数据写入 `test-results/triage/<SHA>-transactions.json`。同一测量脚本在旧版加 `-- --baseline` 时仍核对结果和快照，允许记录优化前的复制和读取次数。

增量同步用 `node --test tests/unit/incremental-trees.test.mjs`，对照冷启动、热缓存、断裂的目录和文件清单、审核冲突与在途编辑。`npm run bench` 还会断言未变版本只查询一次且不写本机。对照脚本为两个提交使用同一测量代码，旧版仍检查返回结果，保留优化前的请求数和写入次数。

同一测试还模拟移除、移位、更正和损坏的投递，对照热缓存、重开与新设备，检查快照、本机独有内容、并发改动及撤销记录。只有上次已校验版本中能确认归属的旧副本才参与刷新。

全量浏览器测试会复核断点续传，也可用 `E2E_ONLY=resume npm run test:e2e` 或 `npm run bench:resume` 单跑。临时 Chromium 资料夹、真实 IndexedDB、模拟仓库和浏览器进程重开，分别在下载 5,000 条记录和 1,000 份投递的 80% 时模拟断网、HTTP 429 和退出进程。恢复前改一条、删一条、另加一条。每轮应复用 4,798 个文件，只拉取 1,202 个文件。核对草稿、实际记录、投递数量和清理后的暂存行。恢复后应只提交一次，逐块校验正式索引，并核实 1,000 份报告的讨论目录与源文件版本。`tests/unit/resume-downloads.test.mjs` 补测串库、已损坏的本机内容、返回缺文件与数据库配额异常。

报告兼容读取用 `node --test tests/unit/dated-inbox.test.mjs tests/unit/gateway-inbox-parity.test.mjs`。比较平铺与按日路径、跨月补投、重复及冲突、目录剪枝、跨格式游标、统计和备份。GitHub 与本机使用同一批虚构报告。

提醒读取器用 `node --test tests/unit/inbox-tree-mobile.test.mjs tests/unit/notification-coordinator.test.mjs`。需要 JDK 17 或以上来编译 Android 的纯 Java 逻辑。鸿蒙测试直接执行可擦除类型的 ArkTS 源码，另用 SDK 构建 HAP。用 999、1,000、1,001 份历史文件和 15 份补投检查增量目录、跨年、截断、详情中断、重复移动和重试。在隔离模拟器里核对持久化及首次和冷启动。前台检查与系统后台发布通知分别记结果。

资料索引用 `node --test tests/unit/library-index.test.mjs` 和 `node scripts/benchmark-library.mjs`。新旧索引与相同预览范围的线性扫描对照。用 1,500、3,000、10,000 条中文长文核对来源键、关键词、分页和正文截断，记录分块体积与请求量。参见[格式说明](library-index.md)。

大批提交用 `node --test tests/unit/atomic-tree.test.mjs`。在 49、50、51、105 个文件及大字节样本上检查单次发布、内容删除、分批中断、并发补投和响应丢失。只使用模拟仓库。

索引发布另跑 `node --test tests/unit/index-publication.test.mjs` 和 `node scripts/benchmark-library.mjs --publish`。对照完整内容、历史回读、分块复用、损坏修复、纯忽略读写量及应用与 CLI 归档往返。

讨论索引用 `node --test tests/unit/discussion-index.test.mjs` 检查 9,500 份报告的分块、校验、别名及审核状态独立、双设备、旧基线升级、补投、删除与未知文件保护。

研究关系查询用 `node --test tests/unit/agent-relations.test.mjs` 比对 CLI、MCP、GitHub 直连与模拟网关。在 1,005 份报告中验证只读取关联的 3 份，另测跨月回复、旧格式、别名、当前审核、补投、双路径、删除、无权访问和拒绝不完整结果。

历史报告整理用 `node --test tests/unit/{inbox-migration,inbox-tree-mobile}.test.mjs`。以临时目录做 49、50、51 份文件断点和并发测试，对照备份、恢复、内容及统计。Android 与鸿蒙的提醒逻辑分别覆盖 999、1,000 和 1,001 份历史报告整批搬动及回退。

首次连接用 `node --test tests/unit/repository-setup.test.mjs` 和 `E2E_ONLY=setup npm run test:e2e`。只用模拟 GitHub，检查确认前无写入、换库或分支变化中止、权限不足、空私库首文件创建回执、已有分支、首次同步失败与重试。OAuth 保留原有授权流程，空仓首文件创建仅在个人令牌直连下提供。

用 `node scripts/benchmark-library.mjs --clients` 在临时目录和模拟 GitHub 上运行同一批数据。可核对 CLI、MCP 和网关的按日收件箱、精确查重、关键词、结构化筛选、分页、正文与损坏修复。输出包含请求次数和字节数，禁止换用个人资料库。

备份互通用 `node --test tests/unit/portable-backup.test.mjs tests/unit/backup-script.test.mjs`。用临时目录往返校验应用与命令行归档，核对长正文、关系、决定、星标、冲突和待同步数，并验证损坏、敏感字段、越界路径、符号链接和已有目录会被拒绝。

日常先跑 `npm run test:quick`、`npm run bench:quick` 和改动涉及的专项用例。在干净的候选提交执行 `npm run verify`，清除 `E2E_ONLY` 后执行 `npm run test:e2e`。浏览器全量回归覆盖 Chromium、WebKit，含 320、390 和 1280 像素宽度、长弹窗、键盘操作、演示重置和中英明暗配色。筛选运行标记为 partial，拼错测试名会报错。截图清单以 `scripts/benchmark-report.mjs` 的 `browserShots` 为准。

在干净的候选提交执行全量浏览器测试，然后执行 `npm run bench:compare -- --base HEAD^ --web`。也可用 `--base <SHA>`、`--candidate <SHA>`、`--samples 3` 指定本地可信提交和重复次数。脚本在临时目录分别运行两个版本的代码，交替先后顺序，使用同一套测量脚本。仅比较可信源码。完整样本为 1,000 和 5,000 条正式记录，分别配 1,600 和 8,000 条候选。`--quick` 缩小到 80 条记录和 48 条候选。样本包含经断言验证的跨月、重复来源、中文长文、正式问题关联和两层评议。

对照报告写入 `test-results/evidence/report.md` 和 `report.json`，保留原始读数、环境、两端提交和中位数。请求与写入增加会使检查失败。耗时或内存同时增加超过 25% 和 1 毫秒或 1 MiB 时标记复核。进程峰值内存和解析前后堆差值分开报告。只跑基准不代表完成其他检查。

在 `test-results/verify.json` 查看分步结果和通过、失败、跳过的测试数。在 `coverage/summary.json` 查看覆盖率明细。对照报告只收录与候选提交一致的干净验证记录。缺少记录时标明未运行，失败步骤阻止通过。用例失败时保留本轮计数，后续步骤标记为未运行，不沿用旧覆盖率。覆盖率脚本从完整 TAP 输出提取前 12 处失败，以仓库内的测试文件和行列号定位，省略原始异常、机器路径和断言数据。要查看本机详情，可执行 `node --import ./tests/helpers/register-tsx.mjs --test <测试文件>`。CI 的验证结果也必须一致。Node 22、24 分别执行测试，完整检查和浏览器流程在 Node 24 执行。

在 macOS 上准备同一干净提交的三端本地构建，完成 `npm run verify`，安装到专用模拟器并切到虚构演示界面。先核对屏幕没有个人信息和系统通知。明确设置 `QA_ANDROID_SERIAL`（Android 模拟器）、`QA_IOS_UDID`（iOS 模拟器 UUID）和 `YANJIAN_HM_SIM_TARGET`（本机回环端口）。需要时用 `YANJIAN_HDC` 指向 SDK 工具。运行 `npm run qa:screens`，按输出路径查看三张截图和 `run.json`，确认页面正确后，把该目录传给 `--native`。每轮新建目录。此命令只采集当前画面，不会安装应用或上传文件。采集时检查源码提交和本机验证记录。模拟器所装包的版本、交互验收和截图脱敏仍须独立核实。

指定 `--web` 时，核对全量截图的提交、工作树和逐图 SHA-256。可选 `--native <目录>` 接收同一次模拟器核验的 android.png、ios.png、harmony.png 和 `run.json`。记录中 sha 是实际构建提交的完整编号，dirty 为 false，status 为 passed。新采集的原生截图建议同时写入 `screens`，用 `screenshotIndex(dir, nativeShots)` 生成。如使用旧版原生清单，报告会标明没有原始校验值，无法核实截图事后是否被替换。缺图、校验不符、工作树有改动或版本不符都会阻止通过。归档前清理旧的同名副本，混合批次不归档。每次只交付脱敏报告和清单内的虚构资料截图。CI 通过 `--new-output <新目录>` 隔离本轮结果，仅归档这个目录并保留 14 天，模拟器和物理设备验收单独记录。

CI 按系统、架构和锁文件缓存 Playwright 浏览器。系统库安装单步限时 15 分钟，子进程退出后最多重试一次。浏览器下载最多三次，每次三分钟并有退避。完整任务上限 35 分钟。不要跳过失败步骤。可用 `node --test tests/unit/quality-evidence.test.mjs` 复查下载中断、缺图、旧截图、错误筛选和性能退化。

## 1. 测试分层与职责

全部 Node 测试基于 `node:test`，**不引入 Vitest / Jest / Testing Library / axe-core**，测试层不新增依赖（使用已有的 `esbuild`、`jsdom`、React 19 自带 `act`、`fake-indexeddb` 和 Node 原生 `stripTypeScriptTypes`）。运行时自 `v0.8.0` 起新增 **`i18next` 核心包**用于中/英词表插值（不加 `react-i18next`，React 侧为自研薄 hook 绑定）。

| 层 | 位置与入口 | 运行环境 | 负责测什么 | 当前规模 |
| --- | --- | --- | --- | --- |
| 纯逻辑单元测试与维护脚本测试 | `tests/unit/*.test.mjs`（`npm run test:unit`） | 纯 Node（无 `window`/`document`） | 领域规则、格式 golden 契约、移动端原生桥协议与平台适配层（含共享 OAuth 换码纯函数与移动端打包/隐私拦截）、脏仓库容错告警矩阵、三向合并、同步引擎 CAS/并发 fuzz、自动同步队列与唤醒风暴合并、跨午夜时区、凭据存储、HTTP 限流/UA/fetch receiver、Zotero 标题召回查重与收藏夹多页拉取、arXiv html/pdf/abs 归一与 about 交叉评议分拣防重、同作品未审普通卡折叠与忽略/恢复收敛、`computeReviewStats` 窗口/已审收录率/理由拆分/忽略间隔四档桶与 `actions.reviewStats`、/check 跨日有界扫描与容错、2,000+ 条大库结构基准、`gateway` 路由与鉴权、`app-facade` 动作、外部推送、维护 CLI（`library-script.test.mjs`）与备份脚本（`backup-script.test.mjs`）、口令迁移转换、本地通知端口参数/响应校验与通知协调器全分支（`notification-coordinator.test.mjs`）、中/英词表一致性与占位符校验、字面量 `tr('...')` 全仓扫描、`locale`/`theme`/外观协调器、DOM 主题与浏览器外观初始化适配、原生通知 labels 校验与透传/格式化、Obsidian 翻译与原生标签契约（`i18n-appearance.test.mjs`） | 以 `npm run test:unit` 为准 |
| 组件 / Hook 交互测试 | `tests/component/*.test.mjs`（`npm run test:component`） | Node 内 jsdom + 真 React 19 | 组件交互分支、表单输入 `onChange`/`onFocus`、弹窗字段/多选/二段删除、收录回调、错误提示与捕获分支、标签筛选与撤销、分页窗口、统计页全分区/窗口切换/手动刷新/空窗口/加载/报错恢复与 `#stats` 路由导航、路由 hash 同步、整壳导航与通知栏、通知设置卡全分支（`notifications-section.test.mjs`：权限请求、定时拉取开关、时间点增删与 `HH:MM` 输入、立即拉取忙碌与结果/失败、时间点上限禁用、平台不支持禁用提示、错误分支与网页端隐藏） 含外观与语言设置卡及英文界面下分拣仍写中文存储标签值（`settings-sections.test.mjs`） | 以 `npm run test:component` 为准 |
| 浏览器端到端测试 | `scripts/e2e-web.mjs` 与 `scripts/e2e-*.mjs`（`npm run test:e2e`） | 真实 Chromium / WebKit 打开打包后的 `dist-web` | 从真实点击到 GitHub CAS 提交/拉取全链路、OAuth 回跳自动同步、Agent Token 自助签发吊销、冲突裁决、外部库直连、离线 SW、双标签并发、2,000 条大库窗口渲染、WCAG 对比度/命名/键盘、视觉布局不变量、暗色模式与中/英切换（系统跟随与持久化、英文下忽略仍写中文 `REASON_TAGS` 值、暗色英文全页 WCAG 审计、320px 英文零横向溢出） | 见下方 `E2E_ONLY` 表 |
| 大库基准报告 | `scripts/benchmark.mjs`（`npm run bench`） | Node + 内存 `fake-github` | 1k/5k 正式记录 + 200/1,000 份 inbox 报告下解析、投影、合并、初次拉取、增量忽略的耗时/内存报告；**只对结构可扩展性指标设硬断言**，不卡毫秒阈值 | 2 档规模，结构断言全过 |

### 分工原则

- **能抽成纯函数/纯对象逻辑测的，放 unit**：几毫秒跑完，最容易模拟网络中断、429、GraphQL STALE_OBJECT、坏 JSON、时钟跨天等异常。
- **涉及 React 状态流转、条件渲染、表单输入、组件 key 重挂载行为的，放组件测试**：在 Node 里毫秒级执行，适合穷举界面状态组合。
- **Playwright E2E 只守关键用户旅程与浏览器原生能力**：真实打包产物、严格 CSP meta、IndexedDB、localStorage 跨标签共享、BroadcastChannel、Web Locks、Service Worker、真实浏览器 fetch/CORS 预检。
- **大库性能硬门禁放结构约束**：树 API 非递归分页次数、`readFilesAt` 批量大小上限（≤20）、稳态增量忽略的推送文件数（=2）与额外 blob 下载数（=0）、DOM 窗口渲染行数（首屏 50 行）——这些在任何机器负载下都是确定的，不 flaky。

跨标签页重载的测试应先订阅目标存储，再触发外部变更，等订阅通知到达后检查新快照并取消订阅。机器负载和事务排队时间会影响 IndexedDB 回调，固定等待几毫秒可能在读取完成前就断言。

### 共享测试辅助（`tests/helpers/`）

- `fake-github.mjs`：统一 GitHub 模拟器，内存中维护真实 `blob/tree/commit/ref` 对象图与 SHA-1，支持 **GraphQL `createCommitOnBranch`（CAS `expectedHeadOid`）** 和 REST 写入（非强推快进检查、sha 校验），带 `hooks.beforeCommitMutation` / `dropResponseAfterCommit` / `onRequest` 故障注入点。任何 `recursive=1` 请求会直接抛错。需要特殊局部时序注入时可在单个测试文件内写局部包装 `fetch`（如内层 `abort()` 抛错、worker 严格 `this` 检查等）。
- `tsx-hooks.mjs` + `register-tsx.mjs`：通过 `module.register` 注册的 Node ESM loader，处理 `.tsx`（esbuild JSX 转换 + inline source map）和 `@/` 路径别名；`.ts` 用 `stripTypeScriptTypes({ mode: 'strip' })` 保持行号 1:1 不变。
- `transform-ts.mjs`：loader 与覆盖率脚本共用的转换函数（保证输出代码逐字节一致，V8 字节偏移才能精确对回源码）。
- `react-env.mjs`：jsdom 环境（静默非导航 VirtualConsole 避免污染测试输出）、`ResizeObserver`/`matchMedia` 等 polyfill，导出 `renderInDom`、`actFlush`、`cleanupDom`、`clickEl`、`typeInto`、`changeSelect`、`blur`、`findButton`、`textOf`。
- `mock-controller.mjs`：`createMockController(initialState, overrides)` 响应式假 facade，`useSyncExternalStore` 快照引用仅在 `setState` 时变化。

## 2. 常用命令速查

```bash
# 全量 Node 测试（unit + component，查看 pass、fail、skipped）
npm test

# 分层单跑
npm run test:unit        # 纯 Node，禁止引入 jsdom
npm run test:component   # 自动带 register-tsx

# 单跑某个测试文件（涉及 .tsx 的测试必须带 --import 注册 tsx loader）
node --test tests/unit/merge.test.mjs
node --import ./tests/helpers/register-tsx.mjs --test tests/component/dialogs.test.mjs

# 按测试名过滤单跑
node --test --test-name-pattern="resolveConflict" tests/unit/usecases-branches.test.mjs

# 覆盖率门禁（行 >=99.5%、函数 >=96%，输出 gitignored 的 coverage/summary.json）
npm run test:coverage

# 完整总闸（隐私扫描 -> arch:check -> lint -> format:check -> 5 套隔离 tsc -> 覆盖率门禁测试 -> Vite 构建与冒烟 -> 插件构建 -> 网关 Worker dry-run）
npm run verify

# 大库结构基准报告（1k / 5k 规模，只卡结构指标）
npm run bench

# 手机原生 App 构建与静态/打包门禁（不部署、不上线）
npm run mobile:web:build     # Vite 打 dist-mobile/（严格 CSP、相对路径、无内联脚本）
npm run mobile:smoke         # 冒烟校验 dist-mobile 严格 CSP 与安全拷贝逻辑
npm run mobile:project:check # 三端原生桥 14 命令对齐、最小权限白名单、iOS Swift 工程引用、plist/签名隐私/个人 ID 检查
npm run mobile:harmony:build # DevEco hvigorw 打未签名 HAP
npm run mobile:harmony:sign  # 离线本地调试证书签名 HAP（材料存仓库外）
npm run mobile:android:build # Gradle assembleDebug 打 APK
npm run mobile:ios:build     # xcodebuild 打 iOS 模拟器 .app（非 QA，无 QA eval 端点）
# 仅供自动化 QA 驱动：node scripts/build-ios-sim.mjs --qa（编出 YANJIAN_QA_DRIVER 宏）

# 全量 Playwright E2E（自动先以 YANJIAN_WEB_BASE=/Yanjian/ 重新构建）
npm run test:e2e

# 只跑指定 E2E（支持逗号分隔多个 key）
E2E_ONLY=offline npm run test:e2e
E2E_ONLY=chromium,webkit,two-tabs npm run test:e2e
E2E_ONLY=a11y-keyboard,visual-layout npm run test:e2e
```

### `E2E_ONLY` 可用的 key（含组合别名 `journeys`）

| key | 覆盖内容 | 浏览器 |
| --- | --- | --- |
| `demo` | 主库含两种凭据、待推送和本地快照时，演示筛选、关联、来源、十次撤销、重置、切换和零外发 | Chromium / WebKit |
| `question` | 研究问题、反向关联、回复、状态、原文和离线切换 | Chromium / WebKit |
| `setup` | 本机使用、私库权限、空库确认、初始化重试、首次读取失败和跳过 Agent | Chromium / WebKit |
| `source-stats` | 人工统计去重和来源对照、日月趋势、零样本、同来源重复、多来源重合、独立评议 | Chromium / WebKit |
| `timeline` | 时区、跨年午夜、来源与日期联动、跨日合并和分组分页 | Chromium / WebKit |
| `compact` | 手机审核卡片、展开筛选和理由、十步连续审核与撤销、触控及键盘焦点 | Chromium / WebKit |
| `restore-backup` | 备份互通、恢复预览过期、冷启动与保护副本，检查远端零请求 | Chromium |
| `zotero-modes` | 关闭 GitHub 自动同步时验证按版本推送，完全手动模式重启、联网和同步的零请求，单篇与批选实际写入 | Chromium |
| `undo` | 连续 11 步审核，重启后撤销最近 10 步，核对追加、撤销收录与另一台设备 | Chromium |
| `papers` | 三来源跨月统一审核、换设备恢复、选择来源追加并保留独立草稿 | Chromium |
| `recovery` | 两个模拟私库，两台设备。同步期间编辑、换库与恢复当月最后一条忽略，检查网关请求次数和远端内容 | Chromium |
| `append` | 同一 DOI 不同来源手动追加，核对模拟远端原备注、星标和关联，刷新后跳转正式记录 | Chromium |
| `resume` | 6,000 个文件在断网、限流、退出后续传，校验提交次数、分块索引与讨论目录 | Chromium |
| `batches` | 上传期间继续审核、手动模式下刷新保留计数、开启自动推送后只补一批、核对远端 8 条决定 | Chromium |
| `workspace` | 两个模拟私库、双标签页、断开后 A → B → A、刷新及远端文件核对。配合 `node --test tests/unit/workspace-identity.test.mjs` 检查切分支、重命名、并发连接及旧缓存恢复 | Chromium |
| `chromium` / `webkit` | 手机 390×844 收件箱筛选/忽略/撤销标签/收录/库内删除恢复/about 跳转/页面无溢出/CLI verify | Chromium / WebKit |
| `oauth` | 静态回调页 → PKCE 换码 → 保存令牌与仓库 → 自动首次同步渲染候选（refresh_token 不外传） | Chromium |
| `agent-token` | 已授权的旧版配置不产生后台请求，独立管理客户端签发口令，读白板、投递、吊销后再访问返回 401 | Chromium |
| `edit-conflict` | 库内编辑标题/加星自动同步落库 → 关闭自动同步造本机脏改动 + 外部同字段远端提交 → 手动同步触发冲突横幅 → 冲突页对比与选边 → 同步后私库通过 `library.mjs verify` | Chromium |
| `external-push` | Zotero 验证保存出收藏夹下拉、选收藏夹、开 autoPush 收录自动推送且带 `Zotero-API-Key`；Obsidian 私库自动补 repoId、GraphQL 写入带 `yanjian_id` 笔记、深链提示；Zotero 401 报错不回滚已存记录 | Chromium |
| `deeplink` | 55 条正式库分页窗口（50 → 加载更多 55）、`#library?record=Q1` 深链打开并关闭弹窗回 `#library`、**320px 宽度五页签（含 `#stats`）零横向溢出** | Chromium |
| `offline` | Service Worker 允许模式下在线预热全部页签懒加载 chunk → 断网整页冷刷新渲染收件箱 → 断网切换库/统计/设置/冲突/收件箱 → 恢复网络 | Chromium |
| `two-tabs` | 同一 browser context 两个 page（共享 localStorage / IndexedDB / BroadcastChannel / Web Locks）：A 忽略候选后 B 无操作实时消失（BroadcastChannel 联动）；两页并发忽略不同候选远端双落盘（`library.mjs verify` 通过）；两页并发编辑不同记录均推送到远端 | Chromium |
| `large-repo` | 2,000 条真实同步大库：初始同步约 2s、DOM 只渲染首屏 50 行、加载更多到 100 行、切到新筛选条件回到 50 行窗口（切回旧 key 恢复该 key 记忆的窗口）、搜索过滤毫秒级响应 | Chromium |
| `a11y-keyboard` | 零依赖运行时 DOM 无障碍审计（canvas 解析 oklab/color-mix 颜色后的 WCAG 文本对比度 ≥4.5 / 大字 ≥3、按钮与链接可访问名、表单 label、无重复 ID、dialog 可访问名、tablist/aria-selected 关系）+ 纯键盘流（弹窗初始焦点进入、25 次 Tab 不逃逸焦点陷阱、Escape 关闭、Space 忽略 + Enter 撤销、复选框 Space 切换、#stats 统计页 DOM 审计与键盘 Enter 切换时间窗口） | Chromium |
| `visual-layout` | 320 / 390 / 1280 三档宽度 × 五页签（含 `#stats`）：WCAG 24px 触控目标、无遮挡按钮两两不重叠（仅比较 5 点 `elementFromPoint` 均命中自身的完全可见按钮，避免把吸顶 header 下的正常滚动遮挡误判为重叠）、吸顶/吸底几何、长内容弹窗关闭按钮在视口内。截图存入 gitignored 的 `test-results/screenshots/` 供人工抽检 | Chromium |
| `i18n-dark`（`scripts/e2e-i18n-dark.mjs`） | 外观与语言真实下拉切换、localStorage 跨刷新持久化、`html.lang`/`title` 同步、`auto` 切回系统语言/外观、`en-US` + OS dark 默认解析与 `emulateMedia` 实时切深浅色；英文下 3 个标签与自定义文案渲染、点英文「Not interested」远端落盘仍是中文 `不感兴趣`（且不写 `desk.json`）；收件箱/弹窗/图书馆/统计/设置/已忽略页在暗色英文下跑完整 `runA11yDomAudit`（WCAG 对比度、命名、label、ARIA）；320px 英文四页零横向溢出；本机演示一键载入 12 条候选、忽略/收录/统计联动、320px 零溢出且全程零外部网络请求、退出恢复原工作区；登录页与 OAuth 区隐私政策链接可见且指向线上 `privacy.html`；断网（外部请求 abort）点 OAuth 登录显示中文网络友好提示而非 `Native operation failed`；页面零未捕获异常 | Chromium |

补充说明：
- 组合别名 `E2E_ONLY=journeys` 一次跑 `edit-conflict,external-push,deeplink,offline` 四套；不写 `E2E_ONLY` 时按表运行全部场景。中文断言的老套件在 `browser.newContext` 上显式传 `locale: 'zh-CN'`（因为「语言跟随系统」在无头浏览器默认 `en-US` 下会正确解析成英文）。
- 新增单套 E2E 时：在 `e2e-journeys.mjs`、`e2e-concurrency-scale.mjs` 或 `e2e-quality.mjs` 中写独立导出函数并在对应 `run*` 入口用 `want('<key>')` 注册，再在 `e2e-web.mjs` 第 534 行的组合触发条件中按需登记（非 `journeys` 子集的新组默认总会调用入口函数，由入口内部 `want` 自行过滤）。

## 3. 覆盖率门禁与统计口径

### 指标与阈值

`npm run test:coverage` 执行 `scripts/coverage-gate.mjs`：

- 全项目行覆盖率至少 99.5%，函数覆盖率至少 96%。执行结果以本次 `coverage/summary.json` 为准。
- 分支覆盖率未纳入门禁。Node 原生分支报告与自定义 TSX 加载器共同运行时无法完整统计。
- **纳入分母的代码**：
  - `lib/**/*.ts`、`gateway/**/*.ts`
  - `components/**/*.ts(x)`、`hooks/**/*.ts(x)`（当前组件与 hooks 层 **99.65% 行（3727 / 3740）/ 100% 函数**）
  - `obsidian-plugin/src/github-store.ts`（插件纯数据层，当前行 99.47%、函数 100%）
- **不纳入分母的代码**：
  - `tests/`、`scripts/`（测试与工具脚本本身）、`web/main.tsx`（构建期 `import.meta.env` 组合根，由 E2E 与真环境构建间接执行）
  - `obsidian-plugin/src/main.ts`（Obsidian 宿主 UI 壳；已在真 Obsidian CDP 中测过核心交互，见 5.3，但不进 Node 覆盖率分母）
  - `mobile/main.tsx`（移动端组合根，不在 `tests/unit`/`tests/component` 导入图内；已在三端原生模拟器安装包启动中实测）与 `mobile/index.html`、`vite.mobile.config.ts`、`scripts/` 下构建脚本（脚本由 `mobile-prepare.test.mjs` 覆盖纯函数与 CLI 分支、由 `mobile:smoke` / `mobile:project:check` 直接执行验证）
  - 纯类型声明文件（无运行时代码的模块没有可执行行）
- **产物**：`coverage/summary.json`（已 gitignore），含总体与逐文件的行/函数覆盖率和 `uncoveredLines` 行号列表。查当前未覆盖行最准的命令：

```bash
node -e 'const s=require("./coverage/summary.json"); for (const f of s.files.filter(x=>x.linePct<100).sort((a,b)=>a.linePct-b.linePct).slice(0,15)) console.log(f.file, f.linePct.toFixed(1)+"%", f.uncoveredLines.slice(0,20).join(","))'
```

### 算法原理（为什么不用 Node 一条命令搞定全量门禁）

Node 24 自带覆盖率报告器在启用自定义 loader（`module.register`）后会丢弃原生 `module-typescript` 文件的统计；同时 `.tsx` 的 JSX 也无法被 Node 原生类型剥离处理（不挂自定义 loader 时原生报告能统计纯 `.ts`，所以上面的 `.ts` 分支口径单独用纯 unit+legacy 跑）。`coverage-gate.mjs` 采用：

1. 子进程带 `NODE_V8_COVERAGE=<临时目录>` 跑 `tests/unit` 与 `tests/component` 两个目录的 `node --test`（测试进程派生的 CLI 子进程也会写入覆盖数据），收集所有 `ScriptCoverage` JSON 记录（**不按文件先把所有进程区间混在一起**）。
2. **每个 `ScriptCoverage` 记录（单进程单脚本快照）内部各自做区间去重（相同 `start:end` 取最大 count）与「最小宽度包含区间」的 `innermostAt` 判定；跨记录合并时**：函数按入口区间 `startOffset` 取各记录入口 count 的最大值判断函数是否被调用过；**行覆盖取各记录已覆盖行的并集**（只要任一进程真实执行该行，该行即记为已覆盖；候选锚点集合取所有记录区间的并集用于定位，但每个锚点只用对应记录自己的区间树查询计数）。
   - **为什么这样改（缺陷 #16）**：V8 精确覆盖在跨进程运行时，同一个函数在一个进程里输出函数根区间加多个 `0` count 块子区间，在另一个进程里只输出函数根区间（或只有 `1` 个根区间）。旧算法先按 `start:end` 键跨进程合并成「杂交区间树」再用最内层语义查点，导致进程 A 残留的窄 `0` 区间**压住**进程 B 明明已执行的外层正区间——把已测代码误报成未覆盖（实测曾把 100% 覆盖的组件行和已发请求的 Zotero 推送行误标为未覆盖）。先单记录求值再取行并集（等价于 c8 先 `v8-to-istanbul` 再合并 istanbul map 的思路）彻底消除该假阴性，修后真实行覆盖直接从 ~97% 显出为 **99%+**。
3. `.ts` 由 `stripTypeScriptTypes({ mode: 'strip' })` 保持行号对齐（已在源码比对确认行偏移 1:1 不变）；`.tsx` 用 esbuild source map 的 VLQ 解码段做**锚点映射**（只把映射段内的锚点算入分母，不在原始行之间线性涂抹）。

## 4. 怎么写组件测试与避坑清单

### 最小模板

```js
import '../helpers/react-env.mjs'; // 必须第一个 import，先建 jsdom 再加载组件
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderInDom, cleanupDom, clickEl, findButton, textOf, actFlush } from '../helpers/react-env.mjs';
import { createMockController } from '../helpers/mock-controller.mjs';
import { ControllerContext } from '../../hooks/controller-context.tsx';
import { SomeComponent } from '../../components/some-component.tsx';

test('example', async (t) => {
  t.after(cleanupDom);
  const mock = createMockController({ githubConnected: false });
  const view = await renderInDom(
    React.createElement(ControllerContext.Provider, { value: mock.controller }, React.createElement(SomeComponent)),
  );
  // 通过 view.container 或 document.querySelector('[role="dialog"]') 限定查询范围
  // await clickEl(...), await typeInto(...), await changeSelect(...)
  // 外部状态变化用 await mock.setState({ ... })
});
```

### 踩坑清单（每一条都踩过并造成过假卡死、假失败或漏测）

1. **绝不把裸 DOM 节点传给 `assert.equal` / `assert.deepEqual` 比较 `null`**：断言失败时 Node 的 `AssertionError` 格式化器会对 DOM 节点做 `util.inspect`，顺着 jsdom 内部 Symbol 引用遍历整棵文档树，格式化一条报错卡几十秒到几分钟。**永远写 `Boolean(el)`、`el?.textContent`、`list.length` 或字符串比较**。
2. **状态变化必须在 `act` 内并等待提交**：用 `await mock.setState(...)`（内部包了 `act`）；mock override 内调用 `await setStateFn(...)` 嵌套在 React `act` 中是合法的。
3. **mock 方法返回值形状要与真 facade 一致**：组件里 `void controller.findZoteroMatch(item).then(...)` 若 mock 同步返回 `null` 会在事件回调里抛 `.then` TypeError，在 React 19 的 `reportGlobalError` 下触发未捕获异常，导致 `node --test` 子进程异常挂起。`mock-controller.mjs` 已用 `asyncRecord` / `syncRecord` 区分，新增方法时别退回裸返回。
4. **注意 Portal、隐藏桌面导航与 Base UI 初始焦点异步性**：Base UI Dialog 渲染到 `document.body`；手机宽度下顶部桌面导航是 `display: none` 的 `<a>`；弹窗打开后初始焦点移交是异步的，E2E 断言焦点进入弹窗时用 `page.waitForFunction` 轮询（≤3s），不要刚 `waitFor(visible)` 就立即断言焦点。
5. **模拟网络时必须传 mock `fetch`**：调用 `handleGateway(req, env, mockFetch)` 或 facade `platform.fetch` 时若省略 `fetchImpl`，默认用全局真 `fetch`，会直接打到真实 `api.github.com` 得到 401 且拖慢单测。单元测试严禁外网请求。
6. **进程不退出先查 `BroadcastChannel` 和长 `setTimeout`**：Node 原生 `BroadcastChannel` 不关会挂住事件循环（`lib/platform/events.ts` 已加 `unref?.()` 兼容处理）；`watchWebAppUpdates` 的 apply 会挂 2.5 秒回退重载定时器（几秒后自然退出属正常）。
7. **Playwright 网络拦截与 Service Worker 互斥**：用 `page.route` 模拟 GitHub 的 context 必须 `serviceWorkers: 'block'`；测离线 SW 时用单独 `serviceWorkers: 'allow'` context，先在线接管并访问所有懒加载页签把 chunk 写进缓存，再 `setOffline(true)`。
8. **E2E 提交等待窗口要覆盖一次退避**：`http-client` 对网络错误设置约 10 秒 `retryAt` 退避，叠加防抖和拉取耗时可能超过 12 秒；断言远端 commit 落库的轮询窗口统一用 **≥20 秒**（WebKit dismiss/accept 在慢 CI 上已提到 **45 秒**，断言条件本身不放宽）。
9. **Cloudflare Workers 的两个 fetch 铁律（真边缘才抓得到，本地单测全绿也会漏）**：
   - Workers 的 `fetch` **不带默认 `User-Agent`**，GitHub 对无 UA 请求直接回 403 `Request forbidden by administrative rules`。`http-client.ts` 必须显式 `headers.set('User-Agent', 'Yanjian-App')`。
   - workerd 的原生 `fetch` **不能作为普通对象的方法调用**（`opts.fetchImpl(...)` 会把 `this` 绑成 `opts`，抛 `TypeError: Illegal invocation`）。必须提取局部变量 `const f = opts.fetchImpl; await f(...)` 或用箭头包装 `(input, init) => fetchImpl(input, init)`。`tests/unit/worker-fetch-receiver.test.mjs` 用模拟严格 receiver 检查的 `strictFetch` 守住这条回归。
   - 另注意 `wrangler kv key put/get/delete/list` **默认是 `--local` 本地模拟 KV**！测真远端 KV 必须显式加 `--remote`（否则远端 KV 为空、命令却返回成功）。
10. **E2E 颜色对比度与 CORS 响应头的浏览器语义**：
    - 现代 CSS 的 `oklab()` / `color-mix()` 计算结果不能用正则解析成 rgb，要用 1×1 `<canvas>` 的 `ctx.getImageData` 让浏览器先转成 sRGB 再算相对亮度，否则会误读为纯黑造成假失败。
    - 浏览器 `fetch` 跨域成功时，`r.headers.get('access-control-allow-origin')` 在 JS 里返回 `null` 是正常的（`Access-Control-Allow-Origin` 不在 `Access-Control-Expose-Headers` 里，规范禁止 JS 读非 safelisted 头）。判断 CORS 是否放行看 **`fetch` 是否 resolve 并拿到 status 与 body**（CORS 拒绝时 `fetch` 直接 reject 成 `TypeError: Failed to fetch`）。
    - `usePagedList` 的分页窗口按 `filterKey` 记忆：切回旧的筛选 key 会恢复该 key 之前「加载更多」后的窗口大小，切到新 key 才回初始 50 行。E2E 断言窗口大小要按这个真实语义写。
11. **跨平台模拟器 shell 与 OAuth 会话隔离的联调坑（鸿蒙 ArkWeb 真 OAuth 测试实测踩过）**：
    - **`hdc shell` 会把参数拼成设备端 shell 字符串执行，不做逐参数引号转义**：传含 `&state=...` 的回跳 URL 时，`&` 会被设备 `/bin/sh` 当作后台运行符，把 URL 截断成只剩 `?code=...`，导致回调报「回调参数不完整（缺少 code 或 state）」。必须给 URL 参数显式包一层单引号（如 `"'" + url + "'"`），带 `#` 或 `?` 的 URL 同理都加引号。
    - **鸿蒙 `aa start -U` 拉起回跳可能新开标签，而新标签的 `sessionStorage` 是隔离的**：研笺 OAuth 回调页在 `sessionStorage['yanjian.oauth.flow.v1']` 读 PKCE `codeVerifier`。测试 harness 若在本地服务 HTML 里注入**同源外部脚本**（CSP `script-src 'self'` 禁 inline script）包装 `Storage.prototype.setItem` 用**同步 XHR** 在跳转前把 flow JSON 镜像到本机 `127.0.0.1` 内存服务（异步 `fetch(keepalive:true)` 在立即跳转外链时可能来不及送达），再在回跳页 HTML 的 `<script type="module">` **之前**插入经典 `<script src="/test-seed.js">` 用同步 XHR 把 flow 写回 `sessionStorage`，则**无论 ArkWeb 新开哪个标签都能确定性拿到同一组 PKCE flow**（产品代码零改动、flow 永不落盘）。
    - **`wrangler kv namespace create <title>` 要求 title 在整个 Cloudflare 账号内唯一**：正式 KV 的 title 已叫 `AGT_KV`，临时测试再用 `create AGT_KV` 会直接报错退出；临时测试 title 必须带随机后缀（如 `AGT_KV_QA_<rand>`），代码内绑定名 `binding: "AGT_KV"` 与 namespace title 无关，可在配置里自由指定。

## 5. 当前剩余未测边界（与已完成真环境验证分开看）

以下真机和线上验证记录对应当时的版本。新的提交请按本次构建、用例和运行环境分别给出通过、失败、跳过和未覆盖项。Linux 上的 macOS 专属 Swift 用例会跳过。

### 5.1 根据当前提交定位未覆盖的代码

```sh
node -e "for (const row of require('./coverage/summary.json').files) if (row.uncoveredLines.length) console.log(row.file, row.uncoveredLines.join(','))"
```

- 对异常分支优先注入可控失败，检查用户可见状态、持久化结果和恢复路径。对不可到达的防御分支，记录原因并保留保护逻辑。V8 的函数分母也包含回调，行覆盖率和函数覆盖率需要分别看。
- **维护与门禁脚本自身不在分母**：`verify.mjs`、`typecheck.mjs`、`check-architecture.mjs`、`coverage-gate.mjs`、`smoke-web.mjs` 在每次 `npm run verify` 中直接自举执行验证。`scripts/library.mjs` 与 `scripts/backup.mjs` 已各有 `library-script.test.mjs` 和 `backup-script.test.mjs` 专项单测（含子进程真实调用）。

### 5.2 不在 Node 覆盖率分母里的前端入口、移动端组合根与原生壳

- **`mobile/main.tsx`（原生 App 内组合根）与 `apps/mobile/` 三端原生宿主代码**：不纳入 Node `test:coverage` 分母。`mobile/main.tsx` 的桥客户端/`CredentialPort`/HTTP/OAuth 适配全部来自 `lib/platform/mobile/`（100% 行覆盖，单测含超时透传断言），入口本身已在鸿蒙/Android/iOS 三端模拟器真实安装包启动中实测（见 §6.1–6.3）；Swift/Java/ArkTS 原生代码由 `check-mobile-project.mjs` 静态门禁与 §6 模拟器实测覆盖。

- **`web/main.tsx`（浏览器组合根）**：
  - 顶层读编译期 `import.meta.env`（`VITE_DEFAULT_REPO`、`VITE_GATEWAY_URL`、`BASE_URL`），因此不纳入 Node `test:coverage` 分母。
  - 默认空 env 的启动路径已被全部 13 套 E2E 在真实打包产物（`YANJIAN_WEB_BASE=/Yanjian/`）中执行；**非空 `VITE_GATEWAY_URL` 与非空 `VITE_DEFAULT_REPO` 构建产物**已在 preview OAuth 实测中实际构建并运行验证（预览构建同时传了非空 `VITE_GATEWAY_URL` 与 `VITE_DEFAULT_REPO` 临时私库），线上 Pages bundle 也已核验含非空 `gatewayUrl` 并在真登录后落 `#inbox`。

### 5.3 已完成的真实环境 / 真宿主验证（非 mock，已跑通）

以下项目**不再是模拟**，已在真网络、真云端或真桌面宿主执行过。其中 **A–G、J–L** 均为隔离验证（临时仓库/临时 KV/临时预览 Worker/隔离 profile，测后清理核验），全程未修改线上 `research-desk` 正式部署、未写入 owner 正式私库；**H**（正式切槽）经 owner 明确授权修改了线上 `research-desk` Worker（保留 DO 数据、备份回滚版本）；**I**（Zotero 云端写入）经 owner 提供 Key 在真实云端库执行测试并做了前后全量 key 集合严格比对还原：

#### A. 真实 Cloudflare 临时 Worker + 真实远端 KV + 真边缘出网 GitHub（已测完并彻底清理）

- **方法**：用 owner 已登录的 Wrangler OAuth 在 `yanjian-lab` 下部署临时专用 Worker `yanjian-cua-edge-test`（代码为 `gateway/worker.ts`）与临时前缀 KV namespace（`yanjian-cua-edge-kv-*`），写入 dummy 无效 `GITHUB_VAULT_TOKEN` secret，测完已删除临时 Worker、删除全部临时 KV namespace（账号 KV 列表恢复为 `[]` 共 0 个），并删除本地临时 `wrangler.cua-*.local.jsonc`。
- **通过项**：
  - CORS 与预检：`/auth/config` 200、`acao` 精确等于允许来源、`cache-control: no-store`；恶意 Origin 在 `/auth/config` 与预检均 403；允许 Origin 预检 204；owner 路由无 token 401。
  - 密钥 fail-closed：未配置 `GITHUB_CLIENT_SECRET` 时 `/auth/oauth/exchange` 返回 **503** `'OAuth client secret not configured on gateway'`，绝不降级假登录。
  - Agent Token 边界：缺 `Authorization` 头 401 `'Invalid Authorization header'`；格式合法但 KV 无记录 401 `'Invalid or expired Agent token'`；真远端 KV 写入过期 token 与坏 slug（`agent: '-bad-slug'`）记录后，边缘均判为 401 拒绝。
  - **真 KV 传播实测**：远端 `put` 新 token 到边缘可见并发起 GitHub 请求约 **0.35 秒**（355ms）；`delete` 吊销后到边缘拒绝（401 `Invalid or expired Agent token`）传播耗时 **1.98 秒**。
  - **真边缘出网 GitHub 全链路**：修好下述两个 bug 后，边缘携带 KV 中的有效 Agent token 通过鉴权，用 vault secret 真请求 `api.github.com`，拿到 GitHub 真实 401 `Bad credentials` 并正确映射为网关 **HTTP 401 `{"error":"GitHub 令牌无效或已过期"}`**（证明请求真实穿透 Cloudflare 边缘到达 GitHub，且 UA 与 fetch receiver 都正常）。
  - **内置浏览器 CUA 真实跨域调用**：在内置 Chromium 浏览器打开 `http://127.0.0.1:64586` 探针页点击按钮 3，跨域请求 `https://yanjian-cua-edge-test.yanjian-lab.workers.dev`：`/auth/config` 200 `{}`、带有效 token 401 `GitHub 令牌无效或已过期`、带垃圾 token 401 `Invalid or expired Agent token` 三组 JSON 均被浏览器跨域成功读取（`Authorization` 自定义头预检通过）。
- **真环境抓到并修掉的两个上线阻断 bug（本地 Node 与内存模拟 100% 漏掉）**：
  1. **Workers 无默认 `User-Agent` 导致 GitHub 403**：未修前边缘所有 GitHub transport 请求被 GitHub 以 403 `Request forbidden by administrative rules. Please make sure your request has a User-Agent header` 拒绝。修 `http-client.ts` 加 `User-Agent: Yanjian-App` 后，带无效 token 立即拿到 GitHub 真 401。
  2. **裸 `fetch` 被当对象方法调用触发 workerd `Illegal invocation`**：修 UA 后边缘仍返回 502 `'GitHub busy or rate limited, retry later'`。用临时诊断 Worker 定位到根因：`ctx.fetchImpl` 传的是裸 `fetch`，`http-client.ts` 里 `opts.fetchImpl(url, ...)` 与 `gateway` 里的 `ctx.fetchImpl(...)` 把 `this` 绑成普通对象，workerd 抛 `TypeError: Illegal invocation: function called with incorrect 'this' reference`，随后被 `http-client` 的 `catch` 吞成 `SyncError('retry', '网络连接中断或超时', status: 0)` 再被网关映射成 502「限流」。修复方式：`http-client.ts` 用局部变量 `fetchImpl` 调用；`gateway/worker.ts` 在 `ctx` 中以箭头函数 `(input, init) => fetchImpl(input, init)` 包装并令默认导出调用 `handleGateway(request, env)`。已加 `tests/unit/worker-fetch-receiver.test.mjs` 回归并在真边缘验证通过。
  - 注：这两个问题当时只影响尚未切槽的 slim `gateway/`；两处修复均已上线，线上 `research-desk` 自 2026-12-25 起已切到 slim gateway 并实测真读私库成功（见 5.3.H）。

#### B. 真实 Zotero API 与真实 GitHub API（真 Chromium / 内置浏览器无 mock CORS）

- **Zotero（`api.zotero.org`）**：
  - 真 CORS 预检放行全部自定义读头（`Zotero-API-Key`、`Zotero-API-Version`）与写头（`Zotero-Write-Token`、`If-Unmodified-Since-Version`）；测试用无效 key + `body: '[]'` 双重保证**零条目写入**。
  - 无效 key 首轮拿到真 **HTTP 403 `'Invalid key'`**（`fetch` 成功 resolve 证明 CORS 全通过），`zFetch` 正确映射为 `ExternalPushError('Zotero API Key 无效或权限不足。', status 401)`。
  - 内置浏览器第二轮触发 Zotero 真实防爆破限速 **HTTP 429 `'Too many authentication failures'`** → 正确映射为 `ExternalPushError` `'Zotero 要求稍后重试'`（status 429），`findExistingZoteroItem` 返回 `null` 不抛未捕获错。
  - **实操教训**：不要拿同一出口 IP 连续打无效 Zotero API key，会触发按 IP 的防爆破 429 窗口。
- **GitHub（`api.github.com`）**：
  - 公库 `King-ty/Yanjian` 元数据 200（`private: false`）、`getBranchHead` 读到真实 HEAD `80520292`、非递归 `listTrackedPaths`（0 次 `recursive=1`）与 `readFilesAt('package.json')` 读到真实文件内容。
  - 无效 Bearer token 拿到真 **401** 并映射为 `SyncError` `kind: 'unauthorized'`。
  - 内置浏览器出口 IP 未认证配额耗尽时拿到真 **403 限流** 并被 `http-client` 准确判为 `kind: 'retry'` `'GitHub API 限流，稍后自动重试'`（限流分类正确，未误判成 401 或权限不足）。

#### C. 真 Obsidian 1.16.2 桌面宿主（CDP 自动化，仅操作临时隔离库）

- **方法**：在 `/tmp` 建一次性临时 vault 并临时写入 `obsidian.json` 的 `vaults` 注册项，用官方 `--remote-debugging-port` 启动 Obsidian，Playwright `connectOverCDP` 连入对应 `adapter.getBasePath() === vaultDir` 页面。临时把 `localStorage['enable-plugin-' + app.appId]` 设为 `'true'` 重载让插件加载，**加载成功后立即恢复原 localStorage 值**。esbuild 把插件源码打成 IIFE 注入视图实例，数据请求通过 `window.require('http')` 从真 Obsidian 渲染进程发到本机假 GitHub server。
- **通过项**：
  - 插件 `pluginMeta` 正常加载、2 个命令成功注册。
  - 真实 `PluginSettingTab` 打开并渲染设置 UI（活动 tab id 为 `yanjian-inbox`，设置面板含「研笺收件箱设置」等 333 字文案）。
  - 通过命令打开收件箱视图，正确渲染 `今日/缓存候选 2 条 · 待确认 2 · 显示 2 条`。
  - 真鼠标点击「忽略」与「收录」共产生 **3 个非强推 Git 提交**，同步到本机假远端后通过 `scripts/library.mjs verify` 数据契约校验；搜索框与状态下拉筛选结果正确。
- **清理验证**：Obsidian 进程已完全退出（`pgrep -x Obsidian` 为空）、`obsidian.json` sha256 字节级恢复测试前值、临时 vault 已删除、localStorage 键恢复原值。截图留存于 gitignored `test-results/obsidian-probe/` 并已人工查看。
- **macOS URL scheme 系统关联**：LaunchServices 非启动查询确认 `obsidian://open` 关联到 `/Applications/Obsidian.app`、`zotero://select/library` 关联到 `/Applications/Zotero.app`（两个 App 均已安装）。

#### D. 真 Zotero 10.0.5 本地服务隔离写入（真服务器实现 + 真 SQLite 数据库，不碰真实账号与真实库）

- **方法**：先对真实 profile 的 `prefs.js` 做字节备份并记录 sha256，记录真实 `~/Zotero/zotero.sqlite` 的大小、mtime 和 sha256。然后启动**独立隔离实例**：`zotero -no-remote -new-instance -profile <tmp>/profile`（不传未知 CLI flag），在临时 profile 的 `user.js` 中设置 `extensions.zotero.dataDir` 指向 `<tmp>/data`（配置指向测试路径）、独立端口 `23219`（避开默认 23119）、`httpServer.localAPI.enabled=true`、关闭 `sync.autoSync` 并把 `sync.server.url` 与 `app.update.url` 都指向不可达回环地址 `http://127.0.0.1:9`（彻底防云端同步与自动更新器触网），预置 `localAPIKeys.json`（`remember: true` 的本地 key）避免人工点授权弹窗。
- **调用方式**：`external-push.ts` 的 `pushRecordToZotero` / `listZoteroCollections` / `findExistingZoteroItem` **原封不动运行**，只注入桥接 `fetchImpl` 把 `https://api.zotero.org/users/<id>` 映射到 `http://127.0.0.1:23219/api/users/0` 并补上 Local API 专属要求的本地 key 与 `Zotero-Server-ID` 头（Zotero 10 Local API 未登录时 `userID` 只接受 `0`、写请求强制 `Zotero-Server-ID` 否则 428）；业务代码自身的 `Zotero-Write-Token`、`If-Unmodified-Since-Version`、`Content-Type`、`Zotero-API-Version` 全部原样透传到真 Zotero 服务器。
- **通过项**（全部真服务器响应、真 SQLite 持久化）：
  - 配置持久化校验：`prefs.js` 里 `dataDir` 确为 `<tmp>/data`，`zotero.sqlite` 只在临时目录生成。
  - 真实收藏夹创建后 `listZoteroCollections` 正确读到并返回 `{ key, name }`。
  - `pushRecordToZotero` 新建返回 `status: 'created'`（真 `journalArticle`、DOI、collection 归属、`extra` 里的 `Yanjian-ID` 均核对一致）。
  - **查重防重复**：同记录换新 writeToken 重推返回 `status: 'linked'` 且复用原 key，库中条目数不增加；`findExistingZoteroItem` 通过 DOI/URL 真实搜索召回命中同一 key（初版改为 `qmode=everything` 在本地验证通过；随后在真云端验证时发现 Web API `q` 不搜 DOI/extra/url，最终改为标题短语召回 + 客户端精确匹配，见 #11）。
  - **更新路径**：`existingKey` 触发真实 `GET` + `PUT` 携带 `If-Unmodified-Since-Version`，返回 `status: 'updated'`，服务端版本号自增（2 → 3）。
  - **真实版本冲突**：在 PUT 发出前用一次真实 `PATCH` 推进版本，让 `external-push.ts` 的 PUT 携带过期版本 → 真 Zotero 返回 **HTTP 412** → `zFetch` 映射为 `ExternalPushError` status **409**（「版本冲突」），且并发修改的标题未被覆盖。
  - **真实 Write-Token 重放**：同一 `Zotero-Write-Token` 连续两次 POST，第二次被真服务器拒绝为 **HTTP 412**，未产生重复条目。
  - **关机后磁盘 SQLite 复核**：优雅退出实例、释放锁后用 `/usr/bin/sqlite3 -readonly` 查询磁盘上的 `zotero.sqlite`，确认写入的条目 key 真实存在于 `items` 表。
- **清理与真实库未动证明**：临时进程组全部退出（`ps` 确认无 `MacOS/zotero` 和 `org.mozilla.updater` 残留进程）、真实 `prefs.js` sha256 一致、真实 `zotero.sqlite` sha256 / mtime / 大小 / `~/Zotero` 目录项数四项全未变、临时目录已删除。结果 JSON 与备份校验记录留在 gitignored `test-results/zotero-isolated/`。

#### E. 真实 Android 模拟器 WebView（Android 16 / API 36 真系统内核 + 真触摸注入）

- **隔离方法**：用本机已有 `system-images;android-36;default;arm64-v8a` 新建专用临时 AVD `YanjianQA_API36`（`1080×2280`、440dpi ≈ 393dp 宽），`-port 5560 -no-window -no-audio -no-snapshot-save` 启动。系统自带 `org.chromium.webview_shell`（`WebViewBrowserActivity`，Android System WebView `133.0.6943.137`）渲染应用；`adb reverse` 映射本地 HTTP 服务到模拟器回环地址。全程所有 `adb` 命令显式 `-s emulator-5560`，绝不碰用户其他模拟器或刚插入的物理手机。
- **CDP 技术选型踩坑（重要经验）**：Android WebView 的 DevTools **只支持 page 级 CDP**，不支持 Playwright `connectOverCDP` 默认调用的 Browser 上下文管理（报 `Protocol error (Browser.setDownloadBehavior): Browser context management is not supported`）。解法：用 Node 24 内置全局 `WebSocket` 直连 `/json/list` 里对应 page 的 `webSocketDebuggerUrl`，用零依赖原生 CDP 发 `Runtime.evaluate`、`Fetch.enable`（`Fetch.requestPaused` 转发到内存 `fake-github` 并 `Fetch.fulfillRequest` 回 CORS 头与 base64 body）和 `Network.emulateNetworkConditions`；点击一律用 `adb shell input tap`，坐标由 `uiautomator dump` 的 WebView 屏幕边界与页面 CSS 矩形按比例换算。
- **通过项**：
  - 真 `adb input tap` 点击「验证并保存连接」完成 PAT 连接并首次同步出 2 条候选；底部移动导航触摸切换无溢出（`scrollWidth - innerWidth <= 1`）。
  - 真触摸「忽略」→ 本地立即从列表消失 → 后台自动推送 1 个 GitHub 提交且 `data/desk.json` 未被改动；真触摸「收录」→ 推送正式记录提交并通过 `scripts/library.mjs verify`。
  - `am force-stop org.chromium.webview_shell` **真杀进程冷启动**：本地 IndexedDB 审核状态完整恢复（待确认 0 · 已收录 1 · 已忽略 1），且在远端还没连上时就已经本地渲染出来（local-first 特性在真实移动端进程重启后生效）。
  - 在线遍历四个页签预热懒加载 chunk → SW 注册并控制页面（`serviceWorker.controller` 为 true）→ CDP 网络层断网（`Network.emulateNetworkConditions offline: true`）→ 冷刷新重开页面 → 离线真触摸切换「正式库」和「收件箱」均正常渲染本地数据。
- **清理验证**：模拟器关闭、临时 AVD 删除（`emulator -list-avds` 恢复为原有 3 个既有 AVD），`adb devices` 只剩用户自己的物理设备；用户的物理手机全程零交互。三张截图（初始收件箱、收录后正式库、离线收件箱）与 `result.json` 存于 gitignored `test-results/android-webview/` 并已人工查看。

#### F. 真实 HarmonyOS 模拟器 ArkWeb（HarmonyOS 7 / API 26 Pura 70 机型 + 原生 CUA）

- **环境与模型**：本机原有 4 个 HVD 实例配置（`Mate 90 Pro` 等）但系统镜像未下载。按 owner 授权用官方 `Emulator -install -deviceType phone -osVersion "HarmonyOS 7.0.0(26.0.0)" -imageRoot ~/Library/Huawei/Sdk` 下载 `phone_all_arm` 镜像（下载包约 2.31 GB，解压后约 10 GB；所有 phone 机型模板共用这份镜像）。再用官方 `Emulator -create "Pura 70" -deviceType phone -osVersion "HarmonyOS 7.0.0(26.0.0)" -screenProfile "Pura 70"` 新建 **Pura 70** 实例（不改动原有 4 个实例），`-noWindow` 启动，`hdc` 设备地址 `127.0.0.1:5555`。
- **CUA 驱动方式（无需 Web 调试开关）**：ArkWeb 通过 `hdc shell uitest dumpLayout` 直接暴露**完整网页 DOM 可访问性树**（节点 `type` 有 `link`、`button`、`tab`、`textField`、`heading`、`navigation` 等，`text` 与精确屏幕像素 `bounds` 齐全）。点击用 `uitest uiInput click cx cy` 真触摸坐标注入，文本输入用 `uitest uiInput inputText` + `keyEvent Back` 收键盘，截图用 `snapshot_display`（不指定 `-f`，从 stdout 解析 `write to <path>`）+ `hdc file recv` 拉回 Mac。`hdc rport tcp:<port> tcp:<port>` 反向端口转发让模拟器访问 Mac 本地静态服务。
- **踩坑与处理**：新实例首次聚焦输入框会连弹小艺输入法隐私协议（「同意」）和键盘布局设置向导（「下一步」）。测试脚本先用独立预跑阶段循环点掉这两屏向导完成输入法初始化，再重启干净浏览器跑正式断言，避免协议弹窗混入测试结论。
- **通过项**：
  - 初始收件箱在 ArkWeb 正常渲染；底部四页签「设置 → 正式库 → 冲突 → 收件箱」全部用真触摸 `uiInput click` 切换并渲染出对应页面（懒加载 chunk 正常加载）。
  - 兼容网关输入框经真触摸聚焦 + `inputText` 输入自定义 HTTPS 网关地址（`onChange` 即时写入 localStorage），布局树 `textField.text` 读到完整输入值。
  - `aa force-stop com.huawei.hmos.browser` **强杀系统浏览器进程**后冷启动，点回设置页，输入框中仍显示刚才自定义的网关地址（`localStorage` 跨浏览器进程持久化成立）。
  - **真离线冷启动**：先触摸遍历所有页签预热缓存 → 强杀浏览器进程 → **把 Mac 上的本地 HTTP 服务彻底关闭并验证连接被拒绝**（origin 100% 不可达）→ 重新拉起浏览器冷启动，Service Worker 从 Cache Storage 提供应用壳，页面完整渲染出研笺与底部导航 → 离线真触摸切换「正式库」与「设置」页均正常渲染。截图 `hm-01` ~ `hm-05` 已人工查看确认非错误页。
- **清理与留存说明**：测试后移除了 `hdc` rport 转发、清理设备临时布局/截图文件，`Emulator -stop "Pura 70"` 正常关机（`hdc list targets` 恢复为空、无模拟器进程残留）。**`Pura 70` 实例与已下载的 phone 镜像保留给 owner 后续在 DevEco Device Manager 直接使用**（如不需要占用的约 10 GB 镜像，可用 `Emulator -uninstall -deviceType phone -osVersion "HarmonyOS 7.0.0(26.0.0)"` 官方卸载）。

#### G. 真实 GitHub App OAuth 换码 + 私库同步闭环（真 Cloudflare preview Worker + 真 GitHub 私有测试库）

- **隔离与安全做法**：新建一次性私有测试库（用 `scripts/library.mjs init` + 两份合成候选报告灌入、`library.mjs verify` 校验后推送 `main` 分支）、独立临时 KV namespace 与独立命名的 preview Worker（绝不用线上 Worker 或真实数据仓）。通过官方 GitHub App Manifest 流程自动创建专用私有测试 App（权限仅 `contents: write`、`callback_urls` 仅 `http://127.0.0.1` 回环），`client_secret` 在内存中直接通过管道传给 `wrangler secret put` stdin（全程不落盘、不打印、不进聊天；验证本地配置文件无 `client_secret`）。preview 网关配置 `ALLOW_LOCAL_HTTP: '1'`、`ALLOWED_ORIGINS` 含本地回环 origin、`OWNER_ID` 为 owner 真实数字 ID、`DATA_REPO` 为临时测试私库；前端用 `YANJIAN_WEB_BASE=/` + `VITE_GATEWAY_URL=<preview 网关>` 构建，严格 CSP 的 `connect-src` 包含该网关 origin。测试 Web 产物放在独立目录，防止其他 E2E 构建覆盖 `dist-web` 造成旧标签页网关串味。
- **通过项**：
  - 边缘 `GET /auth/config` 200 并返回真实 `clientId`；`wrangler tail` 实时确认 **`OPTIONS /auth/oauth/exchange` 204、真 `POST /auth/oauth/exchange` 200**（GitHub 授权页回跳带真 code 到本地静态回调页 → 调 preview 网关换码 → 网关用真 secret 请求 GitHub 换 token、查 `/user` 校验 owner ID 通过并返回 `{ access_token, ownerRepo }`）。
  - 换码后 `GET /auth/agent-tokens`（含 CORS 预检 204）返回 **200**：网关用该 OAuth token 真请求 `api.github.com/user` 与目标仓库权限检查（私有且 `permissions.push !== false`）通过，并成功列出远端 KV 中的口令——证明 OAuth token 在网关侧同样通过人用户鉴权。
  - **OAuth token 对私有测试库真实写权限**：前端首次自动同步向临时私有测试库推送了一个 GraphQL CAS 提交（实测为 5 个 `data/` 元数据文件变更/初始化，`inbox/` 报告文件未被改动，符合硬不变量），克隆到全新临时目录后通过 `scripts/library.mjs verify` 离线数据契约校验。
  - **候选真实渲染**：回调后按当时 `returnHash` 回到 `#settings` 设置页（页面上显示已连接、已配置 Token、`已是最新`）；切到「收件箱」`#inbox` 后页面真实渲染出两条测试候选（待确认 2），内容与临时库 `inbox/` 报告一致。**（后续改进：`web/main.tsx` 的 `returnHash` 已改为固定返回 `'#inbox'`，OAuth 登录成功直接落回收件箱。）**
- **排查经验与产品 UX 小观察**：
  1. 首次登录从设置页发起时旧 `flow.returnHash` 记录为 `'#settings'`，登录成功后回到 `#settings` 而非收件箱，容易让用户在设置页误以为没有候选——已改为固定回 `#inbox` 修复。
  2. 若同一 origin 开过多个标签页，各自持有旧构建或旧 `localStorage` 仓库地址会互相干扰判断；联调时应只留一个标签并在 `/reset` 页清掉 localStorage/IndexedDB/SW/Cache 后再测。单测/E2E 覆盖不到这种多标签旧状态串扰。
  3. `client_secret` 管道写 secret 方案配合一次性回环 `dataRepo` 既不需要人工复制密钥，也完全不暴露用户现有 App 或私库凭据。
- **清理验证**：测试完成后本地存储 token 已清理，本地 HTTP 服务与 `wrangler tail` 全部停止；临时 Worker 已删（原 URL 返回 404）、临时 KV namespace 已删（账号 KV 列表恢复为 `[]` 共 0 个）、临时私有测试库已删（GitHub API 返回 404）、本地临时 `wrangler.*.local.jsonc` 已删（保留 owner 原有 `wrangler.local.jsonc` 不动）。Manifest 创建的测试 GitHub App **本体定义**仍留在 owner 的 GitHub App 设置页（测试库删除后其仓库安装数为 0，且本地与云端 Worker 已不持有其 secret；API 删除 App 需保留私钥 PEM，而本方案刻意未保存私钥），由 owner 在 App 设置的 Advanced 页面底部点一次 Delete 即可彻底移除。

#### H. 正式生产切槽（线上 `research-desk` → slim gateway）与 GitHub Pages 正式上线（经 owner 授权）

- **切槽前准备与演练**：
  - 独立 staging Worker 上完成真实预演：legacy+DO+assets → `gateway/cutover-entry.ts`（`/auth/config` 200）→ `wrangler rollback <preCutoverVersionId> --name <slot> -y` **约 12 秒恢复 legacy 登录页与 DO 解密**，预演后 staging Worker 与 KV 全部删除（结果 JSON 存 gitignored `test-results/cutover/rehearsal-result.json`）。
  - 正式切槽前发现线上版本号已被后续 `wrangler secret put` 推进（`1b875088` → `c0d1817e`），版本号护栏正确拦下并中止；更新回滚目标为含全部 4 个 secret 的健康 legacy 版本 **`c0d1817e-fc21-4d27-b05c-77092d29f49a`** 后切槽成功。另验证 CLI 细节：`wrangler deploy` 支持 `--message` 不支持 `-m`（第一次带 `-m` 在参数解析阶段即被拒绝，未发布任何代码，自动回滚确认 legacy 健康）。
  - **OAuth App 与 secret**：由于旧 App 设置页未渲染 `Client secrets` 入口，改用官方 GitHub App Manifest 流程新建 Pages 专用私有 OAuth App（slug `yanjian-pages-oauth-8df0`，`client_id` `Iv23liNEw0kwOZizFDEn`，权限仅 `contents: write`，回调地址含 `https://king-ty.github.io/Yanjian/auth/callback` 与带尾斜杠形式）。其 `client_secret` 在脚本内存里直接管道传给 `wrangler secret put GITHUB_CLIENT_SECRET` stdin，**从未打印、落盘或进入聊天**；旧 GitHub App、DO 内旧 `app` 记录、`SESSION_KEY`、`OWNER_EMAIL` 均未改动。
  - **Vault token 来源透明说明**：`GITHUB_VAULT_TOKEN` 由脚本在内存中直接读取本机已登录 `gh` CLI 令牌（`King-ty`，`repo` scope），先经 GitHub API 验证对私库（坐标仅存于本机私有配置，按数字 repoId 匹配）有读写权限后，管道传给 `wrangler secret put` stdin（不打印、不落盘）。权限范围比单库 fine-grained PAT 宽，owner 日后可随时用一条 `npx wrangler secret put GITHUB_VAULT_TOKEN --config wrangler.cutover-prod.local.jsonc` 替换为单库 PAT。
  - **旧 Agent 口令迁移**：先在 owner 未登录旧后台时验证 `GET /api/v1/agent-tokens` 返回 `401 {"error":"Sign in required"}`（解释了用户直接打开链接只看到 error 的原因）；owner 登录旧后台粘贴真实导出 JSON 后，`convertLegacyAgentTokens` 解析出 **`count: 0`、`skippedExpired: 0`**（旧 DO 中无在用的 `agt:` 口令，非勾跳过框），故 0 条写入正式 KV。正式 `AGT_KV` namespace ID `b27961b7c0a2442aa67923b4844f8185`；账号 KV 列表核对只剩这一个正式 KV（无测试临时 KV 残留）。切槽 helper 本地服务（43826）在完成后已 `TaskStop` 关闭以释放内存。
  - **本机配置防误回滚**：`wrangler.local.jsonc` 已同步为线上切槽配置（与 `wrangler.cutover-prod.local.jsonc` 字节一致，`cmp` 通过），原 legacy 版 `wrangler.local.jsonc` 字节备份在 gitignored `test-results/cutover/backup/wrangler.local.jsonc.bak` 并校验 sha256；两者均 gitignored 不进 git。仓库提交的 `wrangler.jsonc` 仍保留 legacy 安全默认值（name `yanjian`），文档已在 README 与 `architecture-v2.md` 明确警告不得用默认 `wrangler.jsonc` 部署 `research-desk`。
- **切槽后生产边缘实测（全部真实线上请求，非 mock）**：
  - `GET https://research-desk.yanjian-lab.workers.dev/auth/config` → **200**，返回 `{"clientId":"Iv23liNEw0kwOZizFDEn"}`。
  - CORS：Pages origin `https://king-ty.github.io` 对 `POST /auth/oauth/exchange` 预检 **204** 且 `access-control-allow-origin` 精确等于该 origin；恶意 Origin 预检 **403**；`/api/agent/v1/interests` 无 token **401**。
  - **真 KV 鉴权 + 真读私库 + 吊销时效**：临时生成一把随机 `agt:` token，将其哈希经远端 KV 写入正式 `AGT_KV`（默认 `wrangler kv key ...` 是 `--local` 的坑已规避，全部显式 `--remote` / 远端 `bulk put`）。持该 token 请求 `GET /api/agent/v1/interests` → **200**，网关用 `GITHUB_VAULT_TOKEN` 真读到 owner 私库 `interests.md`（878 字符，内容 sha 前缀 `7c71cf808f`，只记录长度与哈希前缀，不把私库内容写日志/聊天）；随即吊销该临时 key 并删除远端 KV 键，**1.97 秒**内边缘重新返回 **401**。
  - **Pages 正式站点冒烟**：`https://king-ty.github.io/Yanjian/` HTTP **200**，`sw.js` **200**，`/auth/callback`（无尾斜杠）**301** 到 `/auth/callback/` 且**保留 `code` 与 `state` 查询串**，`/auth/callback/` 200；严格 meta CSP `connect-src` 含 `'self'`、`https://api.github.com`、`https://api.zotero.org`、`https://research-desk.yanjian-lab.workers.dev`；线上主 bundle 已核验内嵌非空 `configDefaults.gatewayUrl`（`https://research-desk.yanjian-lab.workers.dev`）。Pages 由 `pages.yml` 从提交 `0184adb` 构建部署（该提交 CI run `51801665672` 三 job 全绿）。
  - **回滚路径复核**：`wrangler rollback` 回滚的是 Cloudflare 云端已上传的版本快照（不依赖本地仓库是否保留旧源码）；旧版登录读取 DO `app` 记录里的 `clientId`/`clientSecret`（不读 Worker `GITHUB_CLIENT_SECRET`），而旧 App、DO `app` 记录与 `SESSION_KEY` 在云端均未改动，所以回滚到 `c0d1817e` 后旧版 OAuth 登录仍可原样工作。一键回滚命令：`npx wrangler rollback c0d1817e-fc21-4d27-b05c-77092d29f49a --name research-desk -y`。
  - **Pages 正式环境真人 OAuth 登录与首次私库同步闭环（2026-12-25T15:21Z，生产 `wrangler tail` 实测 + 远端提交元信息核验）**：
    - owner 在桌面 Chrome 打开 `https://king-ty.github.io/Yanjian/`，点「使用 GitHub 一键登录」完成 GitHub 授权后，生产边缘 tail 依次记录：`GET /auth/config` **200**（Origin `https://king-ty.github.io`）→ `OPTIONS /auth/oauth/exchange` **204** → `POST /auth/oauth/exchange` **200**（`outcome: "ok"`、`exceptions: []`、wallTime 1587ms / cpuTime 6ms）。证明新 App `client_secret` 换码、`/user` owner 身份校验和浏览器跨域回跳换 token 全链路在正式环境真实通过。
    - 换码后 **16 秒内**浏览器用拿到的 token 直连 GitHub 向正式私库 `<正式数据私库>` 推送真实 GraphQL CAS 提交 **`64d5328b17`**（首行 `yanjian: sync (4 files)`，提交时间 `2026-12-25T15:21:22Z`）。只读核对该提交改动的文件路径仅为 `data/desk.json`、`data/feedback.json`、`data/integrations.json`、`data/tombstones.json` 4 个 `data/` 元数据文件——**`inbox/` 与 `records/` 零改动**，正式数据硬不变量在线上真人登录中成立。验收完成后生产 `wrangler tail` 与本地监听器均已停止。

#### I. Zotero 云端 `api.zotero.org` 真实个人库写入、查重与无痕恢复（已测完并 100% 还原）

- **Key 安全与测试方法**：本机 `127.0.0.1:43825` 临时测试页用密码输入框接收 owner 粘贴的 Zotero API Key，POST 只进入本机 Node 测试进程内存（不写文件、不回显、不打印、不进聊天），`finally` 中 `apiKey = null` 立即清空，测完关闭 43825 进程。先调 `/keys/current` 核验返回数字 `userID` 且 `access.user.library === true`、`access.user.write === true`。测试脚本 `lib/external-push.ts` 的 `pushRecordToZotero` / `listZoteroCollections` / `findExistingZoteroItem` **原封不动真跑**，直接打真实 `https://api.zotero.org`。
- **测试前基准快照（`format=versions` 全量拉取不受分页上限影响）**：个人库 **151 个收藏夹、5413 个条目（含回收站）、回收站 6 条**。交叉验证无痕性：此前 21:15 的探索性运行在建 QA 对象前也记录了完全相同的基准数（151 / 5413 / 6），那轮因查重失败进了 `finally` 删除流程、只是本地脚本漏了 `state.cleanup = cleanup` 赋值导致界面 `cleanup` 显示为 `null`；本轮 `beforeSnapshot` 仍为 **151 / 5413 / 6**，证明**早先那轮的删除清理同样已把库完全恢复、零残留**。
- **真云端查重根因的直接实证（`cloudQuerySemanticsProbe`，修 bug #11 的关键证据）**：新建 DOI 测试文献后**立即**发起两组只读 `q` 查询：
  - `q=<完整 DOI>`：HTTP **200**，响应头 `total-results: "0"`，返回数组长度 **0**——**云端 Web API 的 `q` 根本不索引 DOI 字段**（加不加 `qmode=everything` 都不搜 DOI/`extra`/`url`，与官方文档一致）；
  - `q=<标题前 4 个词>`：HTTP **200**，`total-results: "1"`，`qByTitleFoundNewItemKey: true`——**标题短语查询立即可见刚建的条目**！随后正式查重轮询第 **1 次**就命中（`pollsUsed: 1`）。这证明早先 `cloudSearchIndexVisible: false`（15 秒搜不到）的根因是「拿 DOI 去 `q` 里搜」这一查询语义错误，**而不是云端全文索引延迟**。本地 Zotero API 的 `qmode=everything` 行为与云端 Web API 不同，不能拿本地结果推断云端。
- **全部功能断言通过（`ok: true`, `error: null`）**：
  - 临时 QA 收藏夹创建成功（`Zotero-Write-Token` 幂等头）；`listZoteroCollections` 返回中包含该 QA 收藏夹。
  - 首次推送 DOI 文献 → `status: 'created'`、`itemType: 'journalArticle'`、DOI、collection 归属、`extra` 中 `Yanjian-ID` 均核对一致。
  - **同记录换新 writeToken 重推** → `status: 'linked'` 复用同一 item key，全库条目总数不变（防重复有效）。
  - **非 DOI 网页笔记**（`webpage`，仅靠 URL + `extra` `Yanjian-ID` 区分）→ 第二次推送也正确 `linked` 同一 key。
  - **版本号更新**：`existingKey` 路径 `GET` + `PUT`（`If-Unmodified-Since-Version`）返回 `status: 'updated'`，云端版本号递增（实测 `3589 → 3591`）。
  - **真云端 412 冲突**：PUT 发出前插入一次真实 `PATCH` 推进版本 → 真实云端返回 **HTTP 412** → `zFetch` 映射为 `ExternalPushError` status **409**（「版本冲突」），且并发修改的标题未被旧写覆盖（`concurrentPreserved: true`）。
  - **Write-Token 重放拒绝**：同一 `Zotero-Write-Token` 连发两次 `POST` → 第一次 **200**、第二次云端 **HTTP 412**，未产生第二条重复条目。
- **清理与全量集合严格相等核验（`allSetsIdenticalToBefore: true`）**：共跟踪并删除 **3 个**创建过的条目（每条带 `If-Unmodified-Since-Version` DELETE 后逐个 `GET` 确认返回 **404**，硬删除、不进回收站）+ 删除 QA 收藏夹。清理后 `cleanupErrors: []`，以下 **7 个差异数组全部为空**：`survivingCreatedKeys`、`leftoverItemKeys`、`missingOriginalItemKeys`、`leftoverCollectionKeys`、`missingOriginalCollectionKeys`、`trashAddedKeys`、`trashRemovedOriginalKeys`；清理后计数回到 **151 / 5413 / 6** 与测试前完全一致。全程**未调用清空回收站接口**，未触碰用户任何原有收藏夹或条目。
- **云端实测顺带发现并修复的真实产品 bug（#15）**：测试前用户真实库有 151 个收藏夹，而 `listZoteroCollections` 只请求 `?limit=100` 单页（实测 `totalCollectionsSeen: 100`，下拉框漏掉第 101–151 个收藏夹）。已修复为按 `total-results` 自动翻页拉全（兼容无 `total-results` 头时按满页/空页判断终止，加 20 页上限防空页死循环），补多页单测后测试、`npm run verify`、12 套 Playwright E2E 全过（后续最新测试规模见 §2）。

#### J. 真 `zotero://` URL scheme 拉起与 Chromium 实点链接（隔离 Zotero profile，真实个人库零字节变化）

- **隔离方法**：确认系统无任何 Zotero 进程在跑后，启动独立 Zotero 10 实例（`-no-remote -new-instance -profile <tmp>/profile`），`user.js` 设置独立 `dataDir` 指向 `<tmp>/data`、独立 Local API 端口 `23221`、预置 `localAPIKeys.json`、关闭自动同步并把同步与更新地址指向不可达回环 `127.0.0.1:9`（禁更新参数保证不触网不更新二进制）。通过真实 Local API 在隔离库内新建 1 条测试条目取得真实 8 位 key。
- **测试前真实库只读基准与备份**：把真实 `prefs.js` 字节复制到 gitignored 备份目录并校验 sha256 一致；记录真实 `~/Zotero/zotero.sqlite` 的 sha256、mtime、size 与 `~/Zotero` 目录项数。
- **通过项（`ok: true`）**：
  - **系统 URL 分发（shell `open`）**：执行 `open "zotero://select/library"` 与 `open "zotero://select/library/items/<itemKey>"` 均退出码 0；等待后隔离实例仍是唯一运行的 Zotero 进程（`isolatedPidCount: 1`），**非隔离进程数为 0**（未误启动真实默认 profile 的第二实例），隔离实例 Local API 读取条目仍返回 **200**，真实库 sqlite sha256/mtime 未变。
  - **浏览器实点协议链接**：用我们自己的 Playwright 有头 Chromium（独立实例、非用户 Chrome）打开本地回环页面点击 `zotero://select/library/items/<itemKey>` 链接（CDP 真实鼠标输入），等待 4 秒后：页面仍可达、非隔离 Zotero 进程数为 0、隔离实例健康返回 200、真实 `zotero.sqlite` sha256 仍未变。测完关闭该测试 Chromium 进程与本地 HTTP 服务。
- **清理核验全部通过**：优雅终止隔离实例进程组（必要时 SIGKILL 兜底并清扫引用临时 profile 的子进程）后，从字节备份恢复真实 `prefs.js` 并核验：**`prefsRestoredByteIdentical: true`、`sqliteSha256Unchanged: true`、`sqliteMtimeUnchanged: true`、`sqliteSizeUnchanged: true`、`dirEntriesUnchanged: true`、`remainingZoteroProcesses: 0`、`tempDirRemoved: true`**（备份文件留在 gitignored 目录，不进公开仓库）。
- **边界说明**：未使用 macOS「辅助功能」（TCC）权限去自动点系统「是否允许打开 Zotero？」原生弹窗（避免触发系统权限弹窗），也未用辅助功能 API 读取 Zotero 内部 UI 选中高亮状态；验证的是 URL scheme 经 LaunchServices / 浏览器触达 Zotero 应用层且不串到默认真实 profile。隔离启动安全性亦与 5.3.D 一致（禁更新配置下从不启动 `org.mozilla.updater`）。

#### K. 真 GitHub vault 私库推送 + 真桌面 Obsidian 打开渲染闭环（Chromium 浏览器直连真 GitHub + 真 Obsidian CDP）

- **隔离与安全方法**：
  - 用 `gh` 在 owner 账号下**临时新建两个私有测试仓库**（一个作为数据私库、一个作为 Obsidian vault 仓库）。token 在脚本内存中通过 `execFileSync('gh', ['auth', 'token'])` 读取，**从不打印、不写文件、不进聊天、不出现在命令行 argv 中**（git push 用 `-c credential.helper='!gh auth git-credential'`，Obsidian 克隆用 `gh repo clone`）；填入网页时通过 Playwright 密码框 `.fill()` 注入浏览器内存，测试浏览器为 Playwright 独立临时 profile（关闭浏览器即删除临时 profile 目录），脚本结束将内存变量置 `null`。
  - vault 私库预置**手写同名笔记** `Yanjian/碰撞测试笔记.md`（内容常量 `HANDWRITTEN`）；数据私库用 `scripts/library.mjs init` 初始化并写入 1 条标题同为「碰撞测试笔记」的合成候选，`scripts/library.mjs verify` 通过后用非强推提交推送。
  - 本机服务以 `/Yanjian/` base 托管真实 V2 构建产物（Playwright context 设置 `serviceWorkers: 'block'` 防缓存干扰），用 390×844 手机视口真 Chromium 走完整界面。
- **通过项（`ok: true`）**：
  1. 在「设置」页填 `owner/repo` 与访问令牌密码框，点「验证并保存连接」→ 显示「已验证仓库权限并连接成功！」，浏览器直连 GitHub 从**临时数据私库**完成首次同步（对正式数据私库零调用）。
  2. 收件箱找到候选点「收录」（及确认面板）→ 正式库 `#library` 列表真实出现该条记录。
  3. 「设置」页 Obsidian 区块通过真实表单填入临时 vault 私库、目录 `Yanjian`、vault 名与 token（界面自动通过 `fetchGitHubRepoMeta` 补数字 `repoId`）→ 点「保存 Obsidian 配置」→ 显示「Obsidian 配置已保存。」。
  4. 正式库列表点该记录的「推 Obsidian」→ 浏览器直连 `api.github.com` 真实执行私有库门禁检查与非强推 `createCommitOnBranch` → 界面提示 **`Obsidian 已创建`**。
  5. **真 GitHub 远端核验**：vault 仓库 `Yanjian/` 目录恰有 **2 个文件**：手写 `碰撞测试笔记.md` 与自动避让命名的 **`碰撞测试笔记-<6位后缀>.md`**；通过 GitHub blob API 读取核验**手写笔记全文与预置内容逐字节完全相等（未被覆盖）**，推送笔记含标题、`yanjian_id` 与正文；vault 最新提交首行信息为 `yanjian: add 碰撞测试笔记`（GraphQL 非强推 CAS 提交）。
  6. **重复推送幂等**：再次点推送 → 界面提示 **`Obsidian 无变化`**，远端提交数与第一次推送后完全一致（**未产生空提交**）。
  7. **真桌面 Obsidian 打开渲染**（复用 5.3.C 的字节级 `obsidian.json` 备份/恢复方案；本次仅打开 vault 原生 Markdown 视图，**不加载任何插件、不改 `localStorage`**）：
     - 用 `gh repo clone` 克隆推送后的 vault 到临时目录，仅在临时 `obsidian.json` 副本里把其他已有 vault 的 `open` 标为 `false`、只让临时 vault `open: true`（测后字节还原），以 `--remote-debugging-port=<动态端口>` 启动真 Obsidian 并用 Playwright `connectOverCDP` 连入对应 `adapter.getBasePath()` 页面。
     - 在真 Obsidian 渲染进程内验证：`app.vault.getMarkdownFiles()` 同时含推送笔记与手写笔记；`app.vault.read` 读手写笔记全文**逐字相等**；`workspace.getLeaf(true).openFile(pushed)` 真打开后 `metadataCache.getFileCache(pushed)` 解析出 **7 个标准 YAML frontmatter 属性**（`title, kind, topic, tags, source_url, updated, yanjian_id`），`String(fm.yanjian_id) === recordId` 严格相等，当前视图类型为 `'markdown'`。
     - 截图 `test-results/obsidian-vault-qa/obsidian-pushed-note.png` 已人工图像查看确认：Obsidian 原生「笔记属性（Properties）」面板完整展示上述字段（`tags` 渲染为属性标签 pill、`source_url` 为可点击链接），正文与原文引用正常，无报错界面。
- **清理核验全部通过**：Obsidian 进程完全退出，`obsidian.json` 字节级还原（`obsidianJsonRestoredByteIdentical: true`）；两个临时 GitHub 私库均 API 删除并复核返回 **404**（`vaultRepo404AfterDelete` / `dataRepo404AfterDelete` 均 true）；本地临时目录全部删除。

#### L. 移动模拟器内的 GitHub OAuth 实测（Android System WebView + HarmonyOS 7 ArkWeb）

##### L.1 Android System WebView（Android 16 / API 36，`133.0.6943.137`）实触点一键登录导航

- **方法**：新建临时 AVD `YanjianOAuthQA_API36`（`android-36;default;arm64-v8a`，独立端口 `emulator-5566`、`-no-window -no-snapshot-save`），所有 `adb` 显式 `-s emulator-5566`；在 WebViewShell 中直接加载**线上正式 Pages 站点** `https://king-ty.github.io/Yanjian/#settings`（Origin 在生产网关白名单内，网关地址与页面配置均由正式构建预填），用真实 `adb shell input tap` 屏幕像素坐标点击「使用 GitHub 一键登录」，通过页面级 CDP（`Runtime.evaluate`）读取跳转后的 URL、标题与页面文本，并截图人工核验。
- **实测结果（`ok: true`，纠正先前假设）**：
  - 点击后 WebView 真实离开设置页并跳转到 `https://github.com/login?client_id=Iv23liNEw0kwOZizFDEn&return_to=%2Flogin%2Foauth%2Fauthorize%3F...`（`origin: https://github.com`，pathname `/login`，页面标题 **`Sign in to GitHub · GitHub`**）。
  - **GitHub 对 Android System WebView UA 并没有直接返回 `disallowed_useragent` 硬拦截**：而是正常渲染 GitHub 登录表单页（截图可见 App 名称 `Yanjian Pages OAuth 8df0`、用户名与密码输入框、绿色 Sign in 按钮），且 `return_to` 参数里**完整保留了 OAuth authorize 所需的 `code_challenge`、`code_challenge_method=S256` 与 `state`**。之前关于「GitHub 必然在 WebView 硬拦 OAuth」的预判被真环境推翻。
- **未在此项自动完成的部分**：在 Android WebView 里手动键入 GitHub 账号密码并登录换码（需要真实密码，未在 WebView 输入真实凭据）。截图 `test-results/android-oauth-probe/android-webview-oauth.png` 已人工查看。
- **清理核验**：模拟器进程完全退出、临时 AVD 已删除，`emulator -list-avds` 与测试前逐字符串一致（用户原有 3 个 AVD 完全未动，当时连接的物理 Android 手机全程零命令）。

##### L.2 HarmonyOS 7 ArkWeb（Pura 70 模拟器）真实 OAuth 换码成功 + token 真 API 与跨重启持久化核验

- **隔离架构**：
  - 部署独立临时 preview 网关 Worker（`gateway/worker.ts`，名称带随机后缀，绝不碰 `research-desk` 正式槽位）、独立临时 KV namespace（标题带随机后缀以避开正式 `AGT_KV` 命名冲突，绑定名仍为 `AGT_KV`）、新建临时私有 GitHub 测试私库（含 2 条合成候选 `ArkWebOAuthAlpha…` / `ArkWebOAuthBeta…` 及合法种子，`library.mjs verify` 通过）。
  - 通过官方 GitHub App Manifest 流程创建私有临时 OAuth App（权限仅 `contents: write`）：`client_secret` 在内存中直接管道传给 `wrangler secret put` stdin，**从不打印、落盘或进聊天**；`GITHUB_VAULT_TOKEN` 从本机 `gh` token 内存中直接管道写入 secret；`GITHUB_CLIENT_ID` 写入本地 gitignored 预览配置 `vars` 后统一部署 Worker（确保最终版本代码与新 secret 同时生效），边缘 `/auth/config` 轮询确认返回新 `client_id`。
  - 预览网关 `ALLOWED_ORIGINS` 精确设为 ArkWeb 访问本地服务的源 `http://127.0.0.1:<随机端口>`（仅 preview 环境开启 `ALLOW_LOCAL_HTTP: '1'` 允许回环 HTTP `redirect_uri`，生产网关不开）。V2 前端用非空 `VITE_GATEWAY_URL=<preview 网关>` 与 `VITE_DEFAULT_REPO=<临时私库>` 构建，严格 meta CSP 的 `connect-src` 包含该 preview 网关源。通过 `hdc rport` 将模拟器回环端口映射到 Mac 本地 `127.0.0.1` 服务（只绑定本机回环，不暴露局域网）。
- **ArkWeb 真操作流程（ArkWeb 回调脚本 `web/auth/callback/callback.ts` 与业务代码零改动）**：
  1. 模拟器冷启动完成判定用正确参数 `bootevent.boot.completed`（注意 `const.ohos.boot.completed` 在 HarmonyOS 7 不存在、恒报 `errNum: 106`，且锁屏页需先 `power-shell wakeup` + 上滑解锁才能操作应用——均已自动化并断言）。在 ArkWeb 设置页真触摸点击「使用 GitHub 一键登录」（点击坐标已做底部固定导航防遮挡修正）。
  2. ArkWeb 自己生成 PKCE `state` 与 `codeVerifier` 写入 `sessionStorage`（测试 harness 的本地同源外部脚本在跳转前用**同步 XHR** 把 flow JSON 镜像到 Mac 本机内存，不落盘）。ArkWeb 随即离开应用跳向 `github.com`。
  3. 用 ArkWeb 的 `code_challenge`、`state`、`redirect_uri` 和 preview App `client_id` 拼出标准 OAuth `authorize` URL 在已登录 GitHub 的 Mac Chrome 打开，由 owner 点击 **`Authorize`**。Chrome 回跳 `http://127.0.0.1:<port>/auth/callback` 到 Mac 本地服务（通过 UA 区分 Mac Chrome 与 ArkWeb），**Mac 端只暂存一次性 `code` 不消费**，返回「已收到授权码」中文页面。
  4. 脚本向 ArkWeb 打开无查询参数的短路径 `http://127.0.0.1:<port>/go`（避免 `hdc shell` 拼接字符串时 `&` 被设备 shell 当后台符截断），本地服务以 **HTTP 302 `Location`** 携带 `code` 与 `state` 跳到回调页；回调页 HTML 中的测试外部脚本 `/test-seed.js` 在 `<script type="module">` **之前**同步从 `/__flow-json` 取 flow 写回 `sessionStorage`（因此无论回跳开在哪个标签页都拿得到同一组 PKCE flow）。
  5. ArkWeb 上运行**原版** `callback.ts`：校验 `state` 与 `codeVerifier` → 跨域 `POST <preview-gateway>/auth/oauth/exchange` → 保存 token 到浏览器 `CredentialPort` → 写入 `ownerRepo` → `window.location.replace` 跳回 `/#inbox`。
- **已验证通过项（在两轮独立完整运行 v6 与 v8 中复现）**：
  - 预览网关 `wrangler tail` 实测边缘记录：`GET /auth/config` **200** → `OPTIONS /auth/oauth/exchange` **204** → **`POST /auth/oauth/exchange` 200**（网关用真 `client_secret` 向 GitHub 换 token、请求 `api.github.com/user` 校验返回 ID 等于 `OWNER_ID` 后才返回 200）。
  - ArkWeb 原版 `callback.ts` 成功保存 token 并落回研笺收件箱 `#inbox`（布局出现研笺「收件箱」而非回调失败页——`callback.ts` 失败时只会停在 `登录未完成：...` 文案，绝不会跳走）。
  - **关机再重启后的 token 真实性与持久化核验（零用户点击自动验证）**：`EMU -stop "Pura 70"` 关机后重新启动模拟器并解锁，在 ArkWeb 打开**同一源** `http://127.0.0.1:50191` 的测试探针页，在页面内读取 `CredentialPort` 持久化的 token（`yanjian.cred.v1.github`）后**仅向 `https://api.github.com` 发送 `Authorization: Bearer` 请求**（token 绝不回传 Mac 服务、绝不落盘）：
    - `GET https://api.github.com/user` → **HTTP 200**，返回 `login: "King-ty"`、数字 `id` 与 owner 一致；
    - `GET https://api.github.com/user/repos?per_page=1&affiliation=owner` → **HTTP 200**；
    - token 前缀确认为 `ghu_`（标准 GitHub App user-to-server token），`CredentialPort` 条目与 `ownerRepo` 在浏览器重启后完整保留（`savedOwnerRepoMatchesV8: true`）。
  - **ArkWeb 到 `api.github.com` 网络与 CORS 直连探针**：另跑无凭据探针页验证 `GET https://api.github.com/repos/King-ty/Yanjian` → **200**（666ms 真 JSON），带无效 Bearer 的 `GET https://api.github.com/user` → **401 `Bad credentials`**（575ms，`fetch` 正常 resolve 说明 `Authorization` 自定义头预检与 CORS 全通过）。
- **未闭合边界（如实记录，不标成全过）**：ArkWeb 回调落进收件箱后，使用 App 用户令牌做首次私库内容拉取时，页面在 **120 秒观察窗口内一直停在「正在检查远端目录…」（`listing` 阶段）且「待确认 0」**（其中一轮 App 已由用户安装到该临时测试库）。已确认的是：**ArkWeb 的真实 OAuth 换码成功、网关侧 Owner 校验通过、token 真发有效（`ghu_`）、跨重启本地持久化成立、`api.github.com` 网络/CORS 可达**；未闭合的是「ArkWeb 内以 OAuth App 用户令牌完成私库候选拉取与落库同步」。而 OAuth token 拉取私库候选与 CAS 同步已在桌面 Chromium 回环（5.3.G）和 Pages 生产 Chrome（5.3.H）完整验证通过，ArkWeb 本地收件箱渲染与本地审核持久化已在 5.3.F 验证通过。
- **清理与物理设备零打扰核验**：每次结束都删除了临时 preview Worker、临时 KV namespace（复核账号 KV 列表恢复只剩正式 `AGT_KV` 共 1 个）、临时私有测试库（`DELETE` 返回 204 并复核 `GET` 为 404），杀干净所有测试 `wrangler tail` 进程（最终确认 `ps` 中 `wrangler tail` 为 **0**），移除全部 `[Reverse]` 端口转发（`remainingFportLines: 0`），删除本地 gitignored 临时 wrangler 配置并正常关闭模拟器（`Pura 70` 实例与镜像按既定策略保留未删）。测试期间 `hdc list targets` 出现了 owner 物理鸿蒙设备（序列 `3RM0224B20001683`），**所有设备命令均显式带 `-t 127.0.0.1:5555` 指向模拟器，物理设备全程零命令、零触碰**。Manifest 创建的测试 GitHub App 本体定义（无仓库安装、secret 所在临时 Worker 已删）仍留在 GitHub 账号 App 设置列表中（保留 `client_secret` 未落盘所以无 PEM/JWT 可用 API 删除），可由 owner 在 `https://github.com/settings/apps` 对名称以 `yanjian-hm-oauth-` 或 `yanjian-oauth-qa-` 开头的条目一键 Delete 清理。

### 5.4 仍然真实未测的边界与原因

以下边界是**当前真实剩余未闭合**的项（已完成项如正式切槽、Zotero 云端真实写入无痕恢复、`zotero://` 隔离拉起、真 GitHub vault 推送与真 Obsidian 渲染等不再列入）：

1. **OAuth GitHub App 安装范围（非代码缺陷的平台规则）**：三端原生 App 壳的真实 OAuth 登录与同步分拣均已在模拟器打通（见 §6.1–6.3：鸿蒙与 iOS 由用户在模拟器模态 WebView 亲手登录，Android 模态 WebView 登录一次后凭 Cookie 秒过；三端 `oauth.exchange` 经生产网关真实换码 `200` 且 token 入原生安全存储）。此前 5.3.L 中「ArkWeb 换码后拉取超时/Android 未自动走完 OAuth」已随原生模态 + 共享 `exchangeOAuthCode` + 超时参数透传修复而解决。**仍存在的边界**：正式 GitHub App `yanjian-pages-oauth-8df0` 仅安装在 owner 正式私库等已授权仓库，未安装到新建的独立测试私库 `<QA 测试私库>`，因此 OAuth 换到的 `ghu_` token 请求测试私库元数据按 GitHub 规则返回 404（目标确为测试仓，未触碰正式私库）。实际自用只需把 OAuth GitHub App 安装到对应私有数据仓库（或用 PAT 连接）即可用 OAuth 直连同步。
2. **`zotero://` 系统原生确认框自动点击与 Zotero UI 选中高亮态**：协议经 LaunchServices 与 Chromium 触达隔离实例且不串真实 profile 已验证（5.3.J）；macOS 原生确认框自动点击需辅助功能 TCC 权限（刻意未申请），UI 内部选中高亮未断言。另 `external-push.ts` 面向云端 `api.zotero.org`，原生直连 Zotero Local API（`userID=0` / `Zotero-Server-ID`）需产品决定是否加适配器（5.3.D 用桥接 `fetchImpl` 测的）。
3. **物理手机真机 OS 边界与三端原生 App 真机安装（iOS/Android/HarmonyOS 物理设备，owner 拍板不做专项真机 QA、后续靠用户报 issue）**：模拟器层已覆盖手机 WebView（系统浏览器）与三端独立原生 App 安装包（`apps/mobile/`，见 §6）的 OAuth、同步分拣、分享投递、杀进程持久化与离线（鸿蒙/Android 真断网已测；iOS 模拟器断网边界见 §6.3）；物理真机上的自签/开发者签名安装、OS 存储压力驱逐 IndexedDB、PWA 主屏安装容器、自定义 scheme 系统权限确认仍未测。**按 owner 2026-12-26 拍板：不再把物理真机测试列为本项目主动待办，保持物理手机全程零命令零触碰，真机兼容问题交由用户反馈 GitHub issue 后跟进。**
4. **Obsidian 插件自身在真宿主里向真实 GitHub 数据私库推送审核/投递**：真 vault 推送（Web `pushRecordToObsidian`）+ 真 Obsidian 打开渲染已完整真测通过（5.3.K）；插件侧边栏数据层 `obsidian-plugin/src/github-store.ts` 在真 Obsidian 加载点按时对端为本机假 GitHub server（5.3.C），插件内 `SyncEngine` 直连真 GitHub 仓库推送未在宿主里单独跑（共用同一 `SyncEngine` 与非强推 CAS，已在浏览器与单测覆盖）。
5. **`scripts/agt-token.mjs` 无 `--dry-run` 的 CLI `spawnSync` 子进程未在单测打桩**：底层远端 KV 写删与鉴权语义已在真 Wrangler/边缘实测；网页自助口令管理 `/auth/agent-tokens` 也已在 E2E 与 5.3.G 真测通过。
6. **残余 9 行未覆盖代码与未入门禁的分支覆盖率**：行/函数门禁为 **≥99.5% 行 / ≥96% 函数**（实测 **99.92% 行、97.11% 函数**，Node 22 与 24 数值一致）。仅剩 4 个文件共 9 行（全部性质与刻意保留原因见 5.1 表：workerd DO 壳 2 行、fail-closed 路径正则守卫 2 行、不可达默认值/异常兜底 4 行、适配器非字符串 body 兜底 1 行），均为有理由保留的防御代码或运行时专属壳。分支覆盖率未纳入 `test:coverage` 门禁。
7. **跨 OS 像素级截图 diff 基线**：**刻意不纳入门禁**，改用确定性布局不变量断言与各平台真环境截图人工抽检（已人工查看 Obsidian 属性面板截图、Android WebView 登录页截图、鸿蒙 ArkWeb 页面截图及三端原生 App 模拟器收件箱/分享/重启截图）。
8. **三端原生 App 专属未测边界（详见 §6 与 §8 各小节）**：真机未安装任何原生包（含通知权限弹窗与通知送达在物理真机上未测，按 owner 拍板留给用户 issue）；服务端远程推送（APNs/FCM/Push Kit）仍未实现；本地通知一期已在 `0.7.0` 实现并在三端模拟器实测（见 §8），其中鸿蒙 `reminderAgentManager` 因系统 `ReminderControl` 配额 `limit[0]` 返回 `1700002` 降级为应用存活期 `app-timer-fallback`（进程被杀后不保证唤醒，见 §8.3.2）；iOS 模拟器真断网（OS 层网络切断）冷启动未闭合（模拟器飞行模式不阻断 `URLSession`，为保护 Mac 主机网络未断 Mac Wi-Fi，详见 §6.3）；三端跨 App 系统分享面板（iOS Share Extension、Android Sharesheet、鸿蒙 Share Kit `sendData`）已在 `0.7.0` 本地版本实现并在模拟器实测点选落库（见 §9），物理真机上的分享面板表现仍未测（按 owner 拍板靠用户 issue）；Android 自签 release APK 自 `v0.6.0` 起已生成并附 GitHub Release（非应用商店上架包，通知能力需发 `v0.7.0` 后进入公开安装包）；iOS 未做真机/TestFlight 分发；三端 QA 验收用 OAuth App 未安装到独立 QA 测试私库（见第 1 条）。

### 5.5 如果要继续补，性价比最高的顺序

纯代码层可补的已达 99.92% 行覆盖，剩余 9 行均为刻意保留防御代码，**不建议再为提高数字而写破坏封装的 mock 测试**。若继续增强信心，按价值排序（真机主动手测已按 owner 拍板移出计划，靠用户报 issue）：

1. **模拟器回归脚本复跑与扩展**：长期保留 QA 私库 `<QA 测试私库>` 与专用模拟器，改动 `lib/`、`components/` 或原生桥后用 `scripts/qa/android-sim-verify.mjs` 与 `scripts/qa/ios-sim-verify.mjs` 复跑模拟器验收（复跑方法见 §7.4）。
2. ~~iOS 原生 Share Extension 与鸿蒙第三方分享面板联动~~（**已在 `0.7.0` 本地版本完成并在三端模拟器实测通过，见 §9**；物理真机与公开安装包分发仍按 owner 发布节奏跟进）。
3. **可选 `zotero://` 系统弹窗人工确认**：打开 V2 记录「在 Zotero 打开」链接，人工点一次系统「允许」，确认 Zotero 选中对应条目即可（隔离自动化已完成协议与安全性验证）。

### 5.6 本轮测试抓出并已修复的真实缺陷记录（防回归背景）

以下 #1–#14 在补测/真环境测试之前就存在于代码中（相对重构提交 `8052029`），#15–#16 为真云端验收与覆盖率门禁审计中发现的缺陷（含测试工具自身缺陷），#17–#20 为 `0.5.1` 对照外部评审做去重/分拣语义代码审计时复现并修复的真实逻辑缺陷，全部已通过回归测试或真环境复验：

| # | 文件 | 问题与影响 | 发现层 |
| --- | --- | --- | --- |
| 1 | `lib/app/app-facade.ts` `connectWithPat` | 仓库 URL 以 `.git/`（带尾斜杠）结尾时先剥斜杠还是先剥 `.git` 顺序错，仓库名残留 `.git` 导致后续 API 404 | 单元测试 |
| 2 | `lib/utils/error.ts` `toErrorMessage` | `Error('')` 等空白 message 直接返回空串而非 fallback，界面弹出空白错误提示 | 单元测试 |
| 3 | `components/conflicts-workspace.tsx` | 「采用本机/远端版本」按钮 `void` 裸调用异步函数，失败时产生 unhandled rejection 且卡片内无任何错误提示；已加 `runResolve` + 卡片内错误展示 | 组件测试 |
| 4 | `lib/platform/events.ts` | Node 环境下 `BroadcastChannel` 未 `unref?.()`，默认创建 web 平台会让 Node 测试进程永不退出 | 单元测试进程挂起定位 |
| 5 | `lib/sync/merge.ts` `pinConflictsForPush` | 链接冲突按链接钉回远端值且删空时，`{...integrations, ...(len ? {links} : {})}` 会保留 `next.integrations` 里的旧 `links`，导致本机链接泄漏进远端 | 合并边界单测 |
| 6 | `lib/platform/web-store.ts` `transact` | IndexedDB `put` 同步抛错（如 `DataCloneError`）时函数在 `await done` 前跳出，`txDone` Promise 无人接管产生 unhandled rejection | 单元测试（unhandled rejection 监控） |
| 7 | `lib/domain/dedup.ts` `extractDoi` | `new URL('DOI: 10...')` 不会抛错（`protocol: 'doi:'`、hostname 为空），放在 `catch` 里的 `doi:` 前缀解析是死代码，README 宣传的 `doi:` 输入形式永远提取失败；改为 `try` 内显式处理 `doi:` 协议 | README 契约单测 |
| 8 | `lib/sync/auto-sync.ts` | 后台挂起 6h 恢复后，一个 overdue 定时器叠加多个恢复事件触发 **19 次连续 `run()`** 请求风暴；用 `autoJobQueued` 布尔单飞标志 + `onStart`/`onSettled` 钩子修正入队覆盖与释放时序，爆发合并为 ≤3 次且不丢 mid-run 请求 | 队列时序单测 |
| 9 | `lib/sync/http-client.ts` | 未显式设 `User-Agent`，在 Cloudflare Workers 上 GitHub 直接 403 administrative rules（本机 undici 自带 UA、浏览器禁改 UA、`fake-github` 不查 UA，本地全绿漏掉） | **真 Cloudflare 边缘测试** |
| 10 | `lib/sync/http-client.ts` + `gateway/worker.ts` | 裸 `fetch` 作为 `opts.fetchImpl(...)` / `ctx.fetchImpl(...)` 方法调用在 workerd 抛 `Illegal invocation`，被 catch 吞成 `status: 0` 假网络重试，网关回误导性的 502 `GitHub busy`；改为局部变量/箭头包装调用 | **真 Cloudflare 边缘测试 + 诊断 Worker 定位** |
| 11 | `lib/external-push.ts` `findExistingZoteroItem` / `pushRecordToZotero` | 查重 `q` 请求未传 `qmode`，Zotero 默认 `titleCreatorYear` 只搜标题/作者/年份，DOI、`extra` 里的 `Yanjian-ID` 标记和 `url` 全部搜不到（真 Zotero 10 实测三种查询默认全返回 `[]`）→ 查重预检形同虚设，重复推送必建重复条目；原单测 mock 不看 `qmode` 所以一直假绿。最终改为「短标题前缀短语召回（前 4 词 / 无空格 CJK 24 字）+ 客户端精确 DOI / URL / Yanjian-ID 匹配」（因云端 `q` 连 `qmode=everything` 也只搜标题/作者+全文，不搜 DOI/extra/url 字段；本地 API 的 `qmode=everything` 行为与云端不同），客户端绝不按标题模糊链接 | **真 Zotero 10 写入实测** |
| 12 | `lib/sync/engine.ts` `runLoop` | 拉取下载开始前取 `snap = getSnapshot()`，等网络下载结束后用旧 `snap.state` 算 `merged` 并 `applyWorkspace` 写回 → 下载途中用户在任一标签保存的新编辑被旧合并结果回滚覆盖（本地与 IndexedDB 同被覆盖）。改为下载完成后重新读取最新本地快照再合并（利用同一事件循环同步段保证合并与事务基于同一快照） | CI 双标签并发 E2E 失败驱动排查 + 定向并发单测 |
| 13 | `lib/platform/web-store.ts` `reload`/`transact` | `reload()` 在 `await loadFromDb()` 后无条件覆盖内存 `snapshot`，并发 `transact` 未串行化 → 迟到 reload 把内存快照回退到旧状态（内存与 IndexedDB 不一致）。修复：新增 store 操作串行 Promise 队列（`storeQueue`），失败不阻断后续队列，调用方仍收到各自结果/异常 | 定向并发单测 |
| 14 | `lib/sync/auto-sync.ts` `isBlockingError` | GitHub 403 限流在 `http-client` 里映射为 `kind: 'retry'` 且 `status: 403`，通用非 408/429 4xx 规则把它误判为永久 `blocked` → 限流后自动同步永久停摆直到手动 reset。修复：`kind` 为 `retry`/`busy`/`head-moved`/`ambiguous` 一律不判永久阻塞 | 定向队列回归单测 |
| 15 | `lib/external-push.ts` `listZoteroCollections` | 只请求单页 `?limit=100`，收藏夹超过 100 个的个人库（实测云端账号 151 个）在设置页下拉框中只能看到前 100 个、漏掉第 101–151 个。修复：按 `total-results` 头自动翻页拉全（兼容无该头时按满页/空页终止 + 20 页上限防空页死循环），补多页单测 | **真 Zotero 云端账号写入测试** |
| 16 | `scripts/coverage-gate.mjs`（测试工具缺陷） | 跨进程先把不同 V8 `ScriptCoverage` 记录里同 `start:end` 的原始区间取 `max` 合并成一棵「杂交区间树」，再按最内层区间查行覆盖：当函数在进程 A 输出了未执行块的窄 `0` 子区间、在进程 B 只输出了已执行的根区间（无该子区间）时，进程 A 的 `0` 区间被保留并作为「最内层」压掉进程 B 的正区间——导致**明明已执行并有断言验证的代码行被误报未覆盖**（连 `candidates.ts` 主循环行都会在多一个测试文件后反向变成「未覆盖」）。修复：每个 `ScriptCoverage` 记录内部各自算最内层覆盖，跨记录对行覆盖取并集、函数入口 count 取最大值；修正后真实行覆盖显为 **99.91%（后续新增模块后当前实测 99.92%）**，Node 22 与 Node 24 数值完全一致 | 代码覆盖审计 + 源码区间定位验证 |
| 17 | `lib/domain/dedup.ts` `arxivCanonical` + `feedbackKeyMap` | arXiv `/html/2612...v1` 不归一（`/abs/` 和 `/pdf/` 已归一），同一篇论文的 HTML 全文链接与 abs/pdf 链接算出不同 `dedupKey` 绕过查重；仅修正则会让历史已写入 `feedback.json` 的旧 HTML `key` 失配。修复：`abs`/`pdf`/`html`（含 `vN`、`.pdf`、尾斜杠）统一归一到 `/abs/<小写id>`，`feedbackKeyMap` 与 `checkCandidatesAgainst` 按「落盘 `key` + 当前 URL 重算规范化 key」双键索引，无需迁移历史 JSON | `0.5.1` 代码审计 + 回归单测/网关测试 |
| 18 | `lib/domain/candidates.ts` `evaluateCandidate` + `lib/domain/workspace.ts` `deriveFeedbackLedger` | 带 `about` 的交叉评议/补充证据候选只要 URL 与已收录记录相同就被 `recordKeys` 直接判 `accepted` 从待审池吞掉（实测 `status: 'accepted'`、`pending: 0`）；反向地若忽略一条 `about` 评议，`feedback.json` 会写入该 URL 的规范化 `key` 并经 `feedbackByKey` 扩散误伤原论文或其他重投。修复：带 `about` 候选只按自身候选 ID 的收录/忽略裁决（不被 `recordKeys`/`feedbackByKey` 自动结算），其忽略反馈条目 `key` 写为 `""`（仍保留按 ID 的跨设备恢复与 `/feedback` 可读性） | `0.5.1` 代码审计 + 往返序列化回归测试 |
| 19 | `lib/usecases.ts` `accept` | `accept` 不查正式库已有强键直接 `putRecord(id = item.id)`，不同候选 ID 的同源链接（如 `/abs/` 与 `/pdf/`）可被分别收录生成两条正式记录；此外 `overrides.links` 未传时无条件把 `item.about` 塞进 `links`，而 `validLinksFor` 只允许关联 `question`，`about` 指向 `paper` 时程序直接调用必抛错。修复：非 `about` 候选 `accept` 前用 `buildRecordKeyIndex` 查强键，已存在且未显式指定不同 `kind` 时复用 `existingId` 不新建记录并清理本候选旧忽略决策（`app-facade` 同步跳过复用场景的重复 `autoPush`）；默认 `links` 仅在 `about` 确为已收录 `question` 时填入 | `0.5.1` 代码审计 + usecase/facade 单测 |
| 20 | `gateway/routes/agent-write.ts` `/check` | `/check` 查收件箱只扫 `new Date().toISOString().slice(0,10)`（服务器 UTC 当天）的 `loadDayItems` 且只取 `limit: 50` 条：跨午夜（如北京 00:30 UTC 仍在昨天）、昨天的未审候选或单日超过 50 条之后的候选全部漏检。修复：改为非递归 `listTrackedPaths` 取按文件名倒序的最近 12 个报告文件（`CHECK_INBOX_REPORT_LIMIT`），用 `toCandidateItems` 生成全部窗口内条目参与 `dedupKey` 比对，不依赖服务器当天日期且子请求预算约 23 次（实测单测断言 `<45`，远低于 50 上限） | `0.5.1` 代码审计 + 12 文件边界/预算/容错网关单测 |
| 附 | `lib/agent-prompt.ts` | 北京时区 00:00–08:00 期间网关默认 `date` 按 UTC 日期取「今天」而非用户本地今天；prompt 第 2 步改为指引 Agent 显式传 `&date=<本地今天 YYYY-MM-DD>` 规避跨日取错白板（`/check` 收件箱窗口在 `0.5.1` 起不再依赖服务器 UTC 日期，见 #20） | 跨午夜时区单测 |

补充整理说明：
- `lib/sync/merge.ts` 在合并审计中移除了一段**数学上恒不成立的 `else if` 死代码**（在 `b` 为真时 `deletedL || deletedR` 必被前置删除分支捕获并 `continue`，而 `b` 为 `undefined` 时 `canonical(merged.value) === canonical(undefined)` 永不可能为真）——纯死代码消除、行为零变化，由全套合并测试验证。
- 旧测试目录退役时发现其中混入了两个**仍在用的维护脚本测试**（`scripts/backup.mjs` 与 `scripts/library.mjs` 的测试），已保留并迁入 `tests/unit/backup-script.test.mjs` 和 `tests/unit/library-script.test.mjs`（导入改为直接从 `lib/domain/*.ts`），共 9 个测试用例未丢失。
- 旧单体 Worker 代码、专属测试与 `/api/v1` 文档在切槽上线并验证后从工作区退役；完整字节备份、SHA-256 校验清单与 git bundle 完整历史存放在公开仓库之外的本地备份目录（不入库、不进公开仓），清理前提交哈希同时记录于 git 历史。

另有 `scripts/e2e-web.mjs` 远端提交轮询窗口统一设为 ≥20 秒（覆盖一次 10 秒网络退避，消除偶发 flake）。

---

## 6. 手机原生 App 模拟器实测记录（无电脑端 App）

本节记录 `apps/mobile/` 三端原生薄壳（统一 `window.YanjianNative` 单 `postMessage` 桥 + `yanjian-native-result` 事件回调）的真编译与模拟器实测结果。与历史节区分：此前 F/L 节测的是模拟器**系统浏览器**加载本地 Web 服务，本节测的是**安装进模拟器的独立原生 App 安装包**。

### 6.0 三端共用 QA 隔离护栏与测试私库（2026-12-26）

- **专用测试私库**：新建私有仓 `<QA 测试私库>`（数字 `repoId = <QA_REPO_ID>`，`main` 分支），只含 2 条合成正式记录（`Q-QA-1` 研究问题、`N-QA-1` 笔记）与 2 份合成候选报告（共 5 个候选，其中 1 条带 `about: 'Q-QA-1'` 交叉评议）；种子文件经 `scripts/library.mjs verify` 校验通过（`verified: true`）。**远端测试私库按 owner 决定长期保留在 GitHub 供后续持续 QA 使用（不删除，坐标另存于本机 `~/.config/yanjian-qa/qa-repo.json`）。** 多轮测试后仓内已累积真实测试产生的分享候选与裁决账本（非纯初始种子状态），因此验收脚本一律断言**相对计数变化、远端新增文件名集合差与远端提交变更文件白名单**，绝不写死初始绝对计数。
- **三重防误写正式私库护栏**：
  1. QA 构建（`YANJIAN_QA_REPO` / `YANJIAN_QA_REPO_ID` 编译期注入）预置连接并把 OAuth 换码结果的 `ownerRepo` 强制覆盖为测试私库（正式网关 OAuth 默认返回正式私库名，已被覆盖）；
  2. 连接写入 `expectedRepoId = <QA_REPO_ID>`，`SyncEngine` 每次同步核对远端数字 `repoId` 不一致即拒绝；
  3. `lib/platform/mobile/qa-guard.ts` 包装 `platform.fetch`：所有非 GET/HEAD 请求仅允许指向 `api.github.com` 上精确匹配测试仓名的 REST 路径或 GraphQL `variables.input.branch.repositoryNameWithOwner`（其余一律本地抛错拦截，已有单测覆盖各种绕过形状）。
- **正式私库零写入核验**：测试前后 `<正式数据私库>` 的 `main` HEAD 均为 `96b752d593293b1799d9c47c92db8250ddebd6e2`（零变化）；物理手机全程零命令零触碰。

### 6.1 阶段 1：鸿蒙 NEXT ArkTS 原生壳（模拟器实测通过）

- **构建与签名**：`apps/mobile/harmonyos/` 为 Stage 模型 ArkTS 工程（源码 `signingConfigs: []`，M0 阶段声明 `ohos.permission.INTERNET`（`0.7.0` 起精确权限白名单为 `INTERNET` + `ohos.permission.PUBLISH_AGENT_REMINDER`），已纳入 `check-mobile-project.mjs` 与 TS `MOBILE_BRIDGE_COMMANDS` 交叉门禁）。用 DevEco 官方 `hvigorw --mode module -p product=default -p buildMode=debug assembleHap --no-daemon` 真编译产出 HAP（构建机 SDK 为 API 26，`compatibleSdkVersion` 12）。用 `scripts/sign-harmony-local.mjs` 调官方 SDK `hap-sign-tool.jar` + SDK `OpenHarmony.p12` 调试根 CA 离线签发本地应用证书与调试 `.p7b` profile 后签名，签名材料与私钥全部在仓库外 `~/.config/yanjian-signing/harmony/`，源码零签名材料入库。
- **模拟器与包加载**：安装到官方模拟器实例 `Pura 70`（HarmonyOS 7.0.0 / API 26，经 `Emulator -start "Pura 70" -hdcPort 15555` 启动，`hdc -t 127.0.0.1:15555` 显式指定模拟器回环地址）。`hdc install` 返回 `install bundle successfully`（OpenHarmony 本地调试根 CA 签名的包被鸿蒙模拟器原生信任，无需华为账号/DevEco 界面）。
  - ArkWeb `Web` 加载虚拟源 `https://yanjian.local/index.html`，`onInterceptRequest` 从 HAP `rawfile/web` 本地回包；懒加载分包（收件箱、统计、设置等）全部从包内资源加载成功（无网络时也可加载）。
- **实测通过与证据**（截图在 gitignored `test-results/mobile-qa/harmony-01…04*.jpeg`，已人工查看非错误页）：
  1. **离线包首屏与 IndexedDB/统计页**：冷启动直接渲染「收件箱」、5 个底栏 tab（收件箱/正式库/统计/冲突/设置）与「链接快速投递」区；点「统计」tab 正常进入统计页并完成本地统计（`2026-12-13 至 2026-12-26` 等窗口计算正常）。
  2. **真实一键 OAuth 登录（原生模态 ArkWeb + 生产网关真实换码）**：在设置页真触摸点击「使用 GitHub 一键登录」，原生 `MobileHost` 弹出覆盖层模态 ArkWeb 加载 `https://github.com/login/oauth/authorize...`（截图确认完整渲染「Sign in to GitHub to continue to Yanjian Pages OAuth 8df0」登录表单）；owner 在模拟器窗口亲手输入 GitHub 账号密码并完成登录 → 原生模态 `onLoadIntercept` 拦截 `https://king-ty.github.io/Yanjian/auth/callback`（**未向 Pages 发出回调页请求**）并关闭模态 → `oauth.exchange` 原生 HTTP 携带固定 `Origin: https://king-ty.github.io` 请求生产网关换码成功 → token 保存进 **Asset Store**（界面显示「已配置 Token」）。
  3. **OAuth 令牌持久化与 404 边界如实记录**：强杀 App 重启后 `credentials.readAll` 从 Asset Store 自动读回 token（hilog 桥日志 `credentials.readAll` 正常完成，设置页显示「已配置 Token」）。用该 OAuth 用户 token 同步测试私库时返回 404「仓库或分支不存在，或令牌未授权访问该仓库」——原因是正式 GitHub App `yanjian-pages-oauth-8df0` **未安装到新建测试私库**（GitHub App user token 仅对已安装该 App 的仓库生效），符合 GitHub 平台规则；期间 App 尝试同步的目标确为测试私库（QA 锁生效），未连正式私库。
  4. **测试仓 PAT 连接与真实同步分拣**：用仅限测试仓验证的令牌经设备文件注入（不打印不落命令行）在设置页走 `connectWithPat`（自动校验私有仓、数字 repoId 并写入 `expectedRepoId`）→ 返回「已验证仓库权限并连接成功！」。收件箱成功拉入测试私库候选，统计为 **`待确认 4 · 已收录 0 · 已忽略 0`**（4 张卡：3 张普通未审卡 + 1 张带 `about` 的交叉评议卡；普通同源重复规则与交叉评议独立规则均符合预期），且交叉评议卡 `QA Cross Review On Alpha` 在待审列表可见。
  5. **忽略分拣只写受管小文件**：点「忽略」后等待远端自动提交，测试私库产生新 commit，变更文件列表精确为 **`['data/decisions/2026-12.json', 'data/feedback.json']`**——`inbox/`、`records/`、`data/desk.json` **零改动**；远端 `data/feedback.json` 写入非空规范化 URL `key` 的负反馈；界面计数立即收敛为 **`(3, 0, 1)`**（待确认 3 · 已收录 0 · 已忽略 1）。
  6. **链接快速投递 `agent-share` 不可变候选**：在「链接快速投递」输入框粘贴合成链接 `https://example.com/qa-manual-share-<ts>` 点「投递」→ App 通过 `transport.createImmutableInboxFile` 向测试私库提交不可变报告 `inbox/2026-12-26-agent-share-s697525.json`（报告 `task` 以 `agent-share-` 开头、`source: "share"`、item `url` 精确匹配），`records/` 文件列表前后完全一致（零改动）。
  7. **真离线冷启动（模拟器飞行模式）**：对模拟器开启飞行模式后 `aa force-stop app.yanjian.mobile` 再冷启动 → 正常渲染收件箱标题与本地持久化数据（`offlineCounts = (4, 0, 1)`，其中包含了已同步拉回的最新分享候选计数）；飞行模式只作用于模拟器网络，未改动 Mac 主机网络。随后关闭飞行模式恢复网络、再次强杀重开并手动同步，设置页显示「已配置 Token」（Asset Store 凭证跨进程与跨断网重开持久化成立）。
- **跨午夜测试稳定性附带修复**：本次测试跨过 UTC 午夜时发现 3 个旧网关单测硬编码 `2026-12-25` 为「今天」且未冻结时钟导致日期翻转必挂，已给 `gateway.test.mjs`（2 处）与 `gateway-inbox-parity.test.mjs`（1 处）加上 `t.mock.timers` 固定到 `2026-12-25T12:00:00.000Z`（只改测试不改业务代码），消除未来跨午夜 CI 随机失败。
- **原生编译 Warning 说明**：ArkTS 编译仅有非阻断 `WARN`（部分 SDK 调用「Function may throw exceptions」与少量未捕获 throw 提示），`hvigorw` 最终 `BUILD SUCCESSFUL`。
- **鸿蒙未测边界（如实记录，未冒充已测）**：真机华为设备上的自签安装（设备绑定调试包）未由自动化触碰（物理手机零触碰）；系统分享面板从第三方 App 拉起研笺的 Want 路由已写入 `module.json5` `sendData` skill 与 `EntryAbility`/`MobileHost` 处理并有代码/静态检查，已于 `0.7.0` 修复 `utd` 声明并接入 `systemShare.getSharedData` 后在模拟器系统 Share Kit 面板真实点选研笺实测通过（见 §9.3）；通知能力已于 `0.7.0` 补齐并实测（见 §8.3）：`notificationManager` 本地通知与权限弹窗实测通过；`reminderAgentManager` 实测返回 `1700002`（`ReminderControl` 配额 `limit[0]` 系统策略），已验证 `app-timer-fallback` 存活期兜底；服务端远程推送仍未做。

### 6.2 阶段 2：Android 原生壳（模拟器实测通过）

- **工程与构建**：`apps/mobile/android/` 为纯 Java 原生壳（无 Kotlin/AndroidX 依赖，`namespace`/`applicationId = app.yanjian.mobile`，`minSdk 26` / `targetSdk 36`），`AndroidManifest.xml` 声明 `INTERNET`（`0.7.0` 起通知增加 `POST_NOTIFICATIONS` 与 `RECEIVE_BOOT_COMPLETED`），`usesCleartextTraffic="false"`、`allowBackup="false"`、`launchMode="singleTask"`，声明 `SEND text/plain` 分享过滤器。`scripts/build-android-apk.mjs`（`npm run mobile:android:build`）先 `prepare-mobile` 拷入前端产物再调 Gradle 8.14.3 `:app:assembleDebug --no-daemon` 产出 `app-debug.apk`（debug 签名由 Android Gradle Plugin 自动用本机 debug keystore 完成，仓库内无 keystore/密码；不创建 `local.properties`）。`check-mobile-project.mjs` 已交叉校验 Android 权限最小、`usesCleartextTraffic=false`、无硬编码签名密码、`NativeBridge.java` 命令集与 TS `MOBILE_BRIDGE_COMMANDS` 双向一致、桥名与回调事件名一致。
- **专用模拟器与隔离**：临时新建专用 AVD `YanjianMobileQA_API36`（`system-images;android-36;default;arm64-v8a`、Pixel 6），启动在显式端口 `5562`（序列号 `emulator-5562`，`scripts/qa/android-cdp.mjs` 的 `adb()` 强制 `/^emulator-\d+$/`，绝不连物理手机）；用户原有 3 个 AVD 全程未动。测试结束后已执行 `emu kill`、删除临时 AVD 并移除全部 `adb forward` 端口转发，`adb devices` 为空、AVD 列表恢复原 3 个。测试期间物理手机零命令零触碰。
- **实测通过与证据**（自动验收脚本 `scripts/qa/android-sim-verify.mjs` 通过 CDP 驱动真实 WebView + `gh api` 核对测试私库远端状态；完整结果保存在 gitignored `test-results/mobile-qa/android-qa-results.json`，截图已人工查看确认非白屏/错误页）：
  1. **真实一键 OAuth 登录（原生模态 WebView + 生产网关真实换码 + Keystore 存储）**：首次在设置页拉起原生 `Dialog` 全屏 OAuth WebView，用户在模拟器中完成真实 GitHub 登录；修复前端桥客户端 `bridgeCall` 未透传第 3 参 `opts`（导致 OAuth 实际超时回落到默认 30 秒）的问题后，`oauth.authorize` 正确应用 300 秒超时。后续重装 QA 包后 OAuth 凭 WebView Cookie 在 **<5 秒内自动完成回调**（无需重复输密码）→ 拦截 `https://king-ty.github.io/Yanjian/auth/callback`（未向 Pages 请求回调页）→ `oauth.exchange` 经生产网关真实换码成功 → token 存入 **Android Keystore**（AES/GCM 加密后存 SharedPreferences）。桥直连实测：Keystore `token` 长度 40、`remembered: true`，`localStorage` 仅有非敏感配置键（`yanjian.connection.v1`、`yanjian.gateway.url.v1`），`tokenInLocalStorage = false`（把真实 token 字符串与 `localStorage` 全部值逐一比对确认不含）。
  2. **OAuth token 对 QA 测试仓 404 边界（与鸿蒙同一平台原因）**：正式 GitHub App `yanjian-pages-oauth-8df0` 未安装到新建测试私库，OAuth 换到的 `ghu_` token 对测试仓 `getRepoMeta` 返回 404「仓库或分支不存在，或令牌未授权访问该仓库」。已核实此时 App 请求目标确为测试仓（QA 三重护栏强制覆盖 `ownerRepo` 与 `expectedRepoId`，`qa-guard` 拦截对任何其他仓库的非 GET 写请求），未触碰正式私库。随后经设置页「方式二：粘贴 Token」用 `gh auth token`（仅经进程内存注入 WebView 输入框，不打印不落盘）走 `connectWithPat` 连测试私库成功，页面显示「已验证仓库权限并连接成功！」。
  3. **同步与交叉评议可见**：连接后收件箱拉取测试私库最新候选，跨平台共享同一测试私库白板生效——收件箱里能看到鸿蒙端投递的分享链接卡与交叉评议卡 `QA Cross Review On Alpha`（`关联：Q-QA-1（点击查看）`）。最终验收轮初始计数 `(4, 0, 2)`（含跨设备同步来的已忽略决策，状态与远端一致）。
  4. **忽略分拣不触碰 `inbox/`/`records/`/`desk.json`**：在收件箱忽略一张非 `about` 候选，等待自动同步远端产生新 commit，变更文件精确为 `['data/decisions/2026-12.json', 'data/feedback.json']`（`dismissChangedFiles` 断言通过）；`inbox/` 与 `records/` 远端文件集合前后完全一致（`inboxRecordsUnchangedOnDismiss: true`）；界面计数收敛为 `(3, 0, 3)`。
  5. **手动贴链接投递 `agent-share`**：在「链接快速投递到收件箱」输入合成链接点「投递」→ 测试私库新增不可变文件 `inbox/2026-12-26-agent-share-scf0d55.json`（`source: 'share'`、`task: 'agent-share-scf0d55'`、item URL 精确匹配），`records/` 文件集合前后完全一致（`recordsUnchangedAfterShare: true`）。
  6. **真离线冷启动（三重证据，不靠 `navigator.onLine`）**：Android WebView 的 `navigator.onLine` 只反映网卡链路状态，即使关闭 Wi-Fi/移动数据也可能返回 `true`，因此验收脚本不采用它作判据，而是同时取三重证据：
     - **OS 层断网证据**：对模拟器执行 `svc wifi disable` + `svc data disable`（`try/finally` 保证恢复 `svc wifi enable` / `svc data enable` 与 `airplane_mode_on=0`，只影响模拟器不影响 Mac），在模拟器内 `ping -c 1 -W 2 10.0.2.2` 失败输出 `connect: Network is unreachable`（`osPingFailed: true`）；
     - **原生网络桥失败证据**：在断网冷启动后的 WebView 里直接经原生桥发 `http.request GET https://api.github.com/rate_limit`，原生返回 `{ ok: false, code: 'network_failed' }`；
     - **本地离线可用证据**：`am force-stop` 后冷启动，离线渲染「收件箱」标题与本地 IndexedDB 持久化计数 `待确认 3 · 已收录 0 · 已忽略 3`，离线状态下 Keystore token 仍在（长度 40）且未落 `localStorage`。截图 `android-03-offline-cold-start.png`（状态栏 Wi-Fi 已断开）已人工核对。
  7. **强杀重开持久化与恢复同步**：恢复网络后再次 `force-stop` 冷启动，`credentials.readAll` 从 Keystore 读回凭证（`credLen: 40`、`remembered: true`、`tokenInLs: false`），点击「立即同步」后正常同步到最新远端计数 `[4, 0, 3]`（包含了断网期间/其他客户端写入的最新状态合并）。
  8. **真实系统分享 Intent（`ACTION_SEND` → `onNewIntent` → `share.consume` → 远端 `agent-share`）**：App 在前台运行时执行 `am start -a android.intent.action.SEND -t text/plain --es android.intent.extra.TEXT "https://example.com/qa-android-share-intent-<ts>" -n app.yanjian.mobile/.MainActivity`（日志返回 `Activity not started, intent has been delivered to currently running top-most instance`，即真实走 `onNewIntent` 路径）→ `MobileLinkDock` 轮询消费 `share.consume` → 测试私库自动生成 `inbox/2026-12-26-agent-share-s3dc31b.json`（`source: 'share'`、URL 精确匹配），`records/` 零改动（`systemShareIntent.recordsUnchanged: true`）。截图 `android-05-share-intent.png` 显示分享卡已出现在收件箱待审列表、计数更新为 `待确认 (4) / 全部 (7)`。
  9. **正式私库零写入核验**：本轮 `android-sim-verify.mjs` 运行前后 `<正式数据私库>` `main` HEAD 均为 `96b752d593293b1799d9c47c92db8250ddebd6e2`（`formalRepoUnchanged: true`）。
- **本阶段实测抓出并已修复的真实缺陷**：
  - **原生桥超时参数丢失（跨端共享 TS 入口 bug）**：`mobile/main.tsx` 里 `bridgeCall` 箭头函数只写了 `(command, args) => client.call(command, args)`，把 `oauth.authorize` 传入的 `{ timeoutMs: 300_000 }` 和 `http.request` 的 `{ timeoutMs: 45_000 }` 吞掉，导致模态授权等用户输密码时前端 30 秒就先超时。修复为 `(command, args, opts) => client.call(command, args, opts)` 后实测通过（修复前鸿蒙/安卓首次 OAuth 均因等用户输入超过 30 秒触发过一次前端超时）。
  - **Android 原生 HTTP 异常被误分类为 `auth_failed`**：`NativeBridge.java` 把不在 `ALLOWED_CODES` 里的 `Exception.getMessage()` 一律兜底为 `auth_failed`，而 `HttpURLConnection` 断网抛出的 `UnknownHostException`/`ConnectException` 的 message 是主机名等普通文本，导致断网时原生桥返回 `auth_failed` 而非 `network_failed`。修复：`NativeHttp.java` 显式把 `SocketTimeoutException` 映射为 `timeout`、`UnknownHostException`/`ConnectException`/`IOException` 映射为 `network_failed`、超大响应映射为 `invalid_response`，未知兜底码改为 `native_error`；重跑真离线验收确认返回 `code: 'network_failed'`。
- **Android 未测边界（如实记录，未冒充已测）**：未在物理 Android 手机上安装测试（全程零触碰）；`0.6.0` 本轮 QA 使用 debug keystore 包（自签 release APK 自 `v0.6.0` 起已生成并附 GitHub Release）；系统 Sharesheet 点选「研笺」已于 `0.7.0` 在模拟器实测后台（`onNewIntent`）与强杀冷启动（`onCreate`）落库（AOSP Sharesheet 由隐式 `ACTION_SEND` 拉起并在面板内 `input tap` 点击，见 §9.2；物理真机手点仍靠用户反馈）；`0.7.0` 已实现 `AlarmManager` 每日本地提醒并模拟器实测（§8.1），服务端远程推送仍未做。

### 6.3 阶段 3：iOS Swift 原生壳（模拟器实测通过，真断网与分发边界如实记录）

- **工程与构建**：`apps/mobile/ios/` 为标准 Xcode 工程（`project.yml` 用 `xcodegen` 生成并提交 `YanjianMobile.xcodeproj`，普通用户构建只需 `xcodebuild` 无需 `xcodegen`），纯 Swift 源码（`Sources/*.swift`，零第三方依赖）：
  - 入口与生命周期：`main.swift` + `AppDelegate` + `SceneDelegate`（**必须实现 UIScene 生命周期**——用 iOS 27 SDK 编译时若无 `UIApplicationSceneManifest`，UIKitCore 报 `UIScene life cycle is required` 并被 SpringBoard 收回主屏，已补 `Info.plist` 场景清单与 `SceneDelegate` 后正常常驻前台）。
  - 包加载与本地源：`LoopbackServer.swift` 用 **BSD socket 直接 `bind()` 到 `inet_addr("127.0.0.1")`** 在固定回环端口 `48217` 伺服 `.app/web` 内的 `index.html` 与白名单 `/assets/<安全文件名>`（只读本地文件、正确 MIME、`Cache-Control: no-store`、`X-Content-Type-Options: nosniff`，其余路径 `403`/`404`/`405`）。选 `http://127.0.0.1:48217` 而非虚拟 `https://` 域是因为 iOS `WKURLSchemeHandler` 不支持接管 `http/https` scheme；`127.0.0.1` 属安全上下文（IndexedDB、`crypto.subtle` 可用）且固定端口保证重启前后 origin 不变，IndexedDB 数据跨冷启动保留。
  - 原生桥与存储：`NativeBridge.swift` 通过 `WKScriptMessageHandler` 名 `yanjianNative`（注入 JS 定义 `window.YanjianNative.postMessage`）接收 14 个白名单命令（原 10 个：`appInfo`、`credentials.readAll/write/remove`、`http.request`、`oauth.authorize/exchange`、`openExternal`、`share.consume`、`exportText`，加 `0.7.0` 的 `notifications.status/requestPermission/postLocal/setDailyReminder`），校验主 frame、可信 URL 前缀与请求 ID 格式后处理，结果 JSON 经 base64 编码后以 `yanjian-native-result` CustomEvent 回派（防引号/换行转义问题）。Keychain 用标准 `SecItem*` 通用密码（service `app.yanjian.mobile.creds`、三个槽位白名单、`kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`、不落明文日志）；HTTP 用 `URLSession`（`NoRedirectSessionDelegate` 拒绝一切重定向、禁 Cookie 持久化、仅 `https:`、非 `api.github.com`/`api.zotero.org` 拒绝 `Authorization` 头、响应上限 16MB，`URLError.timedOut` 映射 `timeout`、其余 `URLError` 映射 `network_failed`）；`oauth.exchange` 固定携带 `Origin: https://king-ty.github.io` 请求生产网关；OAuth 模态为全屏原生 VC + 顶部「登录 GitHub 授权 / 取消」栏 + `WKWebView`，`decidePolicyFor` 边界匹配拦截现有 Pages 回调 URL（不加载 Pages）后 dismiss 并回传 URL，仅放行 `github.com` 顶层导航，其余取消并交系统浏览器（285s 原生超时 < JS 300s 超时）。
- **iOS 签名与 Keychain `-34018` 踩坑实录（真实根因与最终正确做法）**：
  - 最初用裸 `swiftc` + 自定义 entitlements 手工 `codesign` 踩到三层连环限制（均经日志实锤）：① ad-hoc 签名带任何非空 entitlements（包括仅 `get-task-allow`、`application-identifier` 或 `keychain-access-groups`）会被 AMFI 判为「restricted entitlements」拒绝启动（Mac 主机 `amfid` 报 `-424 "The file is adhoc signed but contains restricted entitlements"`，launchd 报 `163: Security policy issue`）；② 用本机 Apple Development 证书签名但包内无 `embedded.mobileprovision` 时被 `amfid` 判 `-413 "No matching profile found"` 拒启动；③ 纯 ad-hoc 不带 entitlements（或仅空 `<dict/>`）虽能启动，但 Keychain `SecItemAdd/CopyMatching` 全部返回 **`-34018`**（`securityd` 要求 `application-identifier` 或 `keychain-access-groups` entitlement），导致 `credentials.readAll` 失败并触发 `mobile/main.tsx` fail-closed 安全提示（绝不在 Token 不可用时报错覆盖本地数据）。
  - **最终正确方案**：完全交给 `xcodebuild` 对提交的标准 `.xcodeproj` 做模拟器 `"Sign to Run Locally"`（ad-hoc）构建与签名——Xcode 的 `ProcessProductPackaging` 生成 `app-Simulated.xcent`（含合法的 `application-identifier` entitlement），链接器带 `-no_adhoc_codesign` 并嵌入 `__TEXT,__entitlements` 与 `__entitlements` DER 段，`codesign` **不传 `--entitlements` 参数**直接读取段签名。**不要构建后手动重签或传自定义 entitlements**。此配置下实测 Keychain `credentials.readAll`、`write`→`readAll` 读回一致→`remove`→`readAll` 清空往返全部成功，`securityd`/`trustd` **零 `-34018` 日志**。`project.pbxproj` 无 `DEVELOPMENT_TEAM`、无个人证书哈希/邮箱/个人 Team ID（`check-mobile-project.mjs` 强制检查）。
- **QA 驱动编译期隔离（正常包零测试后门）**：
  - 模拟器内无 CDP（WKWebView 调试走 Safari 远程协议），自动化验收通过 `LoopbackServer` 中的 `/__qa_eval__` 回环接口 + `callAsyncJavaScript(..., in: .page)` 执行页面主世界 JS（注意：普通 `evaluateJavaScript` 不支持 Promise 返回，且 `.defaultClient` 隔离世界访问不到页面 `window.YanjianNative`，必须用 `callAsyncJavaScript` + `WKContentWorld.page`）。
  - 该接口代码整段包在 `#if YANJIAN_QA_DRIVER` 条件编译内，仅 `node scripts/build-ios-sim.mjs --qa` 传入 `SWIFT_ACTIVE_COMPILATION_CONDITIONS="DEBUG YANJIAN_QA_DRIVER"` 时才编译（`build-ios-sim.mjs` 每次构建后自动断言二进制中存在/不存在长字符串常量 `"invalid qa eval header"` 与目标模式一致——注意短字符串 `"/__qa_eval__"` 会被 `-O` 优化成立即数指令字节、不能作为检索标记）。
  - **非 QA 包实测**：默认 `npm run mobile:ios:build` 产出的 `.app` 二进制断言 `hasQaEndpoint=false`，安装启动后 `POST /__qa_eval__` 实测返回 **405 Method Not Allowed**，同时 `appInfo`、`credentials.readAll`（Keychain）正常返回、收件箱正常渲染（截图 `ios-nonqa-verify.png` 已人工核对）。普通 `index.html` 的 `web/main.tsx` 式构建校验无内联脚本。
- **回环服务网络安全修复（模拟器与 Mac 共用网络栈的重要发现）**：初版用 `NWListener` + `requiredInterfaceType = .loopback` 时，`lsof` 显示监听在 `*:48217`（IPv6 通配），实测从 Mac 局域网 IP 访问 `http://<Mac局域网IP>:48217/index.html` 返回 **200**（`requiredInterfaceType` 只是选路提示，不在内核 socket 层过滤来源接口）。已重写 `LoopbackServer` 为 BSD socket 并显式 `bind` 到 `127.0.0.1`：修复后 `lsof` 显示 **`TCP 127.0.0.1:48217 (LISTEN)`**，`curl http://127.0.0.1:48217/index.html` 返回 `200`，而 `curl http://<LAN_IP>:48217/index.html` 返回 **`000` 且 `curl` 退出码 7（连接拒绝）**。QA 包与非 QA 包修复后均复测通过。
- **专用模拟器与隔离纪律**：专用模拟器 `YanjianMobileQA-iPhone`（`iPhone 17` 设备型号、`iOS 27.0 (24A434)` runtime、UDID `AE8BC196-BD52-4EAB-B7CB-234FB7531807`）。所有 `simctl`/`simctl spawn` 命令均显式传该 UDID（`scripts/qa/ios-sim.mjs` 校验 36 位 UDID 格式）；用户原有模拟器（`iPhone 18 Pro`、`LifeLog QA iOS` 等）全程 Shutdown 未动。测试结束后已 `simctl shutdown` 并退出 `DeviceHub`（保留该 Shutdown 状态专用模拟器便于日后复测，未删）。Xcode 27 已移除旧 `Simulator.app`（模拟器窗口由 `DeviceHub.app` 承载），真实 OAuth 登录请用户在桌面可见的 `DeviceHub` 窗口亲手完成；**后期所有命令均改为纯 `simctl` + 本地回环接口的无头操作，不再发送任何鼠标移动/点击事件或键盘事件（不打扰 owner 桌面光标）**。
- **实测通过与证据**（证据 JSON 在 gitignored `test-results/mobile-qa/` 下，截图均已人工查看非空白/非报错页）：
  1. **真实编译、安装与首屏离线包/本地优先渲染**：`xcodebuild` 真编译产出 `.app` 并用 `simctl install` 安装启动成功；`YanjianBridge command=appInfo result=ok`、`credentials.readAll result=ok`。收件箱标题、5 个底栏 tab 与「链接快速投递」区正常渲染（`ios-01-inbox-initial.png`）。手动投递链接经页面内 `input` + `dispatchEvent` 触发 React `onChange` 点击投递（非外部鼠标事件）。
  2. **真实一键 OAuth 登录（用户在模拟器亲手登录 + 生产网关真实换码 + Keychain 持久化）**：设置页拉起原生模态 `WKWebView` 加载 `https://github.com/login/oauth/authorize?...`（截图 `ios-02-oauth-modal.png` 确认完整渲染官方「Sign in to GitHub to continue to Yanjian Pages OAuth 8df0」页面）。owner 在 `DeviceHub` 模拟器窗口亲手完成 GitHub 登录；首次登录后原生模态 `onLoad` 拦截 Pages 回调未请求 Pages（`oauth.authorize result=ok`），但因共享 `lib/platform/mobile/oauth.ts` 当时 `oauth.authorize` 调用漏传第 3 参 `{ timeoutMs: 300_000 }`（`http.request` 同样漏传 `45_000`），导致 `bridgeCall` 按默认 30s 先超时（UI 明确报 `Bridge command timed out: oauth.authorize`，`OAUTH_FLOW_KEY` 保留在 `sessionStorage`）。**修复 `oauth.ts`/`http.ts` 透传 `{ timeoutMs }`（并补单测断言 `300_000`/`60_000`/`45_000`）后**，重新发起一键登录，凭 WKWebView 默认 Data Store Cookie **约 1.6 秒自动完成授权回调与换码**：unified log 顺序出现 `oauth.authorize result=ok` → `oauth.exchange result=ok`（生产网关真实换码成功）→ `credentials.write result=ok`（写入 iOS Keychain）。
  3. **OAuth Token Keychain 存储、localStorage 零泄漏与杀进程重启保留**：桥 `credentials.readAll` 实测 `tokenPrefix = 'ghu_'`、长度 `40`、`remembered: true`、`tokenInLocalStorage: false`（把真实 token 字符串与全部 `localStorage` 值逐一比对确认不含；`localStorage` 只有非敏感键 `yanjian.connection.v1`、`yanjian.gateway.url.v1`）。`simctl terminate` 强杀后重新 `simctl launch` 冷启动，`credentials.readAll` 再次从 Keychain 读回相同 `ghu_` token（长度 40，`tokenInLs` 仍为 `false`）。**页面内 WebView 直接 `fetch('https://api.github.com/rate_limit')` 被严格 CSP `connect-src 'self'` 拦截失败（`directWebViewFetchBlockedByCSP: true`）**——证明 UI 不依赖任何远端前端资源/直连，全部外网请求只经原生桥。OAuth token 请求测试私库元数据返回 HTTP `404`（原因同鸿蒙/Android：正式 GitHub App 未安装到独立测试私库，非代码 bug）。完整证据在 `test-results/mobile-qa/ios-oauth-keychain-evidence.json`（`beforeRestart` 与 `afterTerminateAndLaunch` 两组字段一致），截图 `ios-03-oauth-keychain-verified.png` 已人工查看。
  4. **QA 仓库数字 `repoId` 锁 + PAT 连接与同步分拣**：自动化脚本 `scripts/qa/ios-sim-verify.mjs`（可重复全绿运行，无鼠标/键盘操作）在设置页填入 PAT（进程内存注入 React 受控输入框，不打印不落盘）点「验证并保存连接」→ 显示「已验证仓库权限并连接成功！」，且 `localStorage['yanjian.connection.v1']` 精确为 `ownerRepo = '<QA 测试私库>'`、`expectedRepoId = <QA_REPO_ID>`、`branch = 'main'`（结果 JSON 中 `connectionLock` 断言通过）。
  5. **首次同步与交叉评议可见**：收件箱同步测试私库候选，多次完整重跑初始计数分别为 `[5,0,3]`、`[6,0,5]`、`[6,0,6]`、`[6,0,7]`（随多轮测试投递累积自然增长，状态与远端裁决账本一致），交叉评议卡 `QA Cross Review On Alpha` 在待审可见（`crossReviewVisible: true`），远端分享卡亦在列表可见（跨平台共享同一测试私库白板成立）。截图 `ios-04-inbox-synced.png` 已人工查看。
  6. **忽略分拣不触碰 `inbox/`/`records/`/`desk.json`**：忽略非 `about` 候选后等待远端新 commit，`dismissChangedFiles` 精确为 `['data/decisions/2026-12.json', 'data/feedback.json']`；`inboxRecordsUnchangedOnDismiss: true`；计数精确收敛（如最终完整轮 `(6,0,7) → (5,0,8)`，`afterRestartStats` 与远端一致）。结果 JSON `test-results/mobile-qa/ios-qa-results.json` 已生成并断言通过。
  7. **手动贴链接投递 `agent-share`**：在「链接快速投递」输入框填合成链接点「投递」→ 测试私库生成新的 `inbox/2026-12-26-agent-share-*.json`（最终完整轮 `inbox/2026-12-26-agent-share-sb07c70.json`，`source: 'share'`、`task` 前缀 `agent-share-`、item URL 精确匹配），`records/` 文件集合前后不变（`recordsUnchanged: true`）。截图 `ios-05-after-manual-share.png`。
  8. **iOS 系统 URL Scheme 分享接收（`simctl openurl` → 真实系统确认框 → `SceneDelegate` `openURLContexts` → `share.consume`）**：执行 `simctl openurl <UDID> "yanjian://share?url=..."` 后 iOS 弹出真实系统确认弹窗「在“研笺”中打开？」（`取消` / `打开`，截图实证该安全弹窗存在）——用户确认「打开」后 URL 经 `SceneDelegate.scene(_:openURLContexts:)` → `AppDelegate.handleIncomingURL` → `NativeBridge.enqueueSharedText` → `MobileLinkDock` 轮询 `share.consume` → `submitSharedUrl` 投递到测试私库 `inbox/2026-12-26-agent-share-s685c22.json`（`source: 'share'`，`url` 精确为 `https://example.com/qa-ios-scheme-1798270739064`）。自动化脚本默认无头模式跳过需人工点弹窗的步骤并记录该已验证文件坐标（`schemeShare.verifiedSeparatelyOnRemote`），带 `--scheme` 参数时可在有人确认弹窗环境下完整跑该项。
  9. **强杀重开持久化（Keychain + IndexedDB）**：`simctl terminate` 强杀后冷启动，Keychain 读回 token（`credLen: 40`、`remembered: true`、`tokenInLs: false`），IndexedDB 本地裁决完整保留（最终轮重启后 `afterRestartStats` 为 `[5, 0, 8]`，其中已忽略数与重启前 `countsAfterDismiss` 完全一致；手动分享带来的新增候选同步合并正常）。截图 `ios-07-restart-persisted.png` 已人工查看（显示本地收件箱数据完整保留）。
  10. **本阶段实测抓出并已修复的跨端/组合根缺陷**：
      - **`oauth.authorize`/`oauth.exchange`/`http.request` 超时参数未传给桥**：`lib/platform/mobile/oauth.ts` 与 `http.ts` 调 `bridgeCall` 未传第 3 参 `{ timeoutMs }`，导致任何超过默认 30s 的人工 OAuth 输入在前端先超时（鸿蒙、Android 早期人工登录首次超时与 iOS 本轮首次人工登录超时同根；Android 重试秒过仅因 Cookie 已登录在 30s 内返回）。已补 `{ timeoutMs: 300_000 }`（authorize）、`{ timeoutMs: 60_000 }`（exchange）、`{ timeoutMs: 45_000 }`（http.request），并加单测断言；`mobile/main.tsx` 已确保把 `opts` 透传给 `client.call(command, args, opts)`。
      - **移动端首屏改为与网页一致的 local-first**：`mobile/main.tsx` 原为 `await facade.start()` 后才挂载 React，而 `facade.start()` 内部 `await syncCoord.start(...)` 会等网络首次同步完成（`web/main.tsx` 为 `void facade.start()` 立即渲染）。弱网/慢网络下首屏长时间白屏。已改为 `void facade.start()`：非 QA 包实测冷启动立即渲染收件箱本地 IndexedDB 数据（截图 `ios-nonqa-verify.png` 显示本地计数 + 顶部「正在检查远端目录…」后台同步横幅）。
      - **回环 HTTP 监听器通配绑定风险**：已改为 BSD socket 内核 `bind(127.0.0.1)` 并实测局域网 IP 访问拒绝（见上）。
- **离线冷启动专项（模拟器平台限制与已测/未测边界严格区分，绝不冒充已测）**：
  - **已实测通过的本地自包含能力**：所有页面 HTML/JS/CSS 分包全部由 `.app/web` 本地文件经 `127.0.0.1` 回环返回（无远端 CDN/字体/脚本），严格 CSP 禁止 WebView 外网直连（实测页面 `fetch('https://api.github.com/...')` 被 CSP 拦截失败），IndexedDB 本地数据跨强杀冷启动完整保留（§6.3.9）。
  - **iOS 模拟器「OS 层真断网冷启动」未闭合（如实说明原因）**：我们实测在模拟器 `com.apple.springboard.plist` 中写入 `AirplaneMode=true` 并重启 `user/foreground/com.apple.SpringBoard`（`finally` 中已按原始字节精确还原 plist 并确认网络恢复 `200`、状态栏 Wi-Fi 图标恢复），结果**模拟器「飞行模式」状态下原生桥 `http.request` 到 `https://api.github.com/rate_limit` 仍返回 `status: 200`**——iOS 模拟器飞行模式不切断 `URLSession` 网络。进一步核实：`simctl`（及 `CoreSimulator` `SimDevice` 反射方法列表）无单机断网接口、模拟器镜像内不带 `ifconfig`/`ping`/`route`/`cat` 等 Unix 工具、模拟器无独立 `/etc/hosts`（DNS 与 socket 直接共用 macOS 主机网络栈）。要制造模拟器 `URLSession` 真实断网必须关闭 Mac 主机 Wi-Fi 或启主机级 `pf`/Network Link Conditioner——这些都会**影响 Mac 主机网络**（且可能干扰 owner 正在运行的其它会话），违反本任务「模拟器网络开关只作用于模拟器、绝不影响 Mac 主机网络」的硬边界，故未执行。**结论：iOS 模拟器真断网冷启动标记为未闭合边界，留待真机飞行模式实测**（鸿蒙模拟器飞行模式与 Android 模拟器关 Wi-Fi/数据的真断网冷启动已分别闭合）。为执行离线尝试临时写入的 `AirplaneMode` 已完整还原，模拟器与 Mac 网络最终状态正常。
- **iOS 未测边界（汇总，未冒充已测）**：物理 iPhone 真机未安装未测试（物理手机零触碰）；真机/TestFlight/App Store 分发未做（仅模拟器 ad-hoc `"Sign to Run Locally"` 签名 `.app`）；iOS 模拟器 OS 层真断网冷启动未闭合（原因见上）；原生 Share Extension（`YanjianShare` + App Group `group.app.yanjian.mobile`）已在 `0.7.0` 实现并在模拟器经 Safari 系统分享面板点选实测落库（见 §9.1），物理 iPhone 上扩展安装与系统分享表现未测；服务端远程推送（APNs）仍未实现（`0.7.0` 已实现 `UNUserNotificationCenter` 本地通知与 `UNCalendarNotificationTrigger` 每日定时并模拟器实测，见 §8.2）；`exportText` 写入沙箱 Documents 已走通代码路径但未做导出 UI 按钮逐键触控点击验收（导出功能不涉敏感 Token，仅本地导出 JSON）。其余功能在模拟器上的实测范围见上。

---

## 7. 手机原生 App 测试与踩坑全记录（防下次再踩速查表 + QA 复跑手册）

本节集中汇总 2026-12-25 至 2026-12-26 三端原生手机壳（M0 + 鸿蒙 / Android / iOS）在构建、签名、桥协议、OAuth、回环服务、自动化驱动与提交隔离中**真实踩过的坑**。每条给出「现象 → 根因 → 解法与防复发断言」，下次动移动端代码或测试脚本前先扫一遍。实测验收明细见 §6.0–6.3。

### 7.1 桥协议、OAuth 与组合根层踩坑

| # | 现象 | 根因 | 解法与防复发检查点 |
| --- | --- | --- | --- |
| M1 | 设置页拉起 GitHub OAuth 模态窗后，用户刚输入账号密码到一半，前端弹出 `Bridge command timed out: oauth.authorize`；用户稍后完成登录时原生日志打出 `oauth.authorize result=ok`，但 App 已报错回设置页、`OAUTH_FLOW_KEY` 残留 `sessionStorage`、token 未写入（鸿蒙、Android 首轮人工登录、iOS 首轮人工登录三连复现） | 两处叠加：① 共享 TS `lib/platform/mobile/oauth.ts` 调 `bridge('oauth.authorize', ...)` 与 `oauth.exchange` 漏传第 3 参 `{ timeoutMs }`，`http.ts` 的 `http.request` 同样漏传 45s 超时；② `mobile/main.tsx` 早期 `bridgeCall` 包装 `(command, args) => client.call(command, args)` 丢掉第 3 参 `opts`。结果桥客户端一律按默认 30s 超时；原生晚到的成功回包到达时 JS `pending` Map 里已无该 `id` 被静默丢弃（Android 后续「秒过」只是因 Cookie 已登录在 30s 内回调） | 统一 `BridgeCallFn` 签名含第 3 参 `opts`，`mobile/main.tsx` 写 `(command, args, opts) => client.call(command, args, opts)`；超时取值：`oauth.authorize` **300_000 ms**、`oauth.exchange` **60_000 ms**、`http.request` **45_000 ms**；原生侧 OAuth 超时略小于 JS（Android `future.get(270s)`、iOS 285s），让原生先正常返回 `timeout` 错误码。`tests/unit/mobile-bridge.test.mjs` 已加 `opts` 精确断言防退化 |
| M2 | 模拟器冷启动后桥日志显示 `appInfo result=ok`、`credentials.readAll result=ok`，但屏幕纯白很久（10~20 秒），或 `document.body` 短暂为空 | `mobile/main.tsx` 写成了 `await facade.start()` 后才 `createRoot().render()`，而 `facade.start()` 内部 `await syncCoord.start(...)` 会等首次网络同步完成；网页 `web/main.tsx` 用的是 `void facade.start()` | 对齐 `web/main.tsx` 为 `void facade.start()`，先同步挂载 React 渲染本地 IndexedDB 缓存（界面顶部自然显示「正在检查远端目录…」后台同步横幅），网络慢/弱网下首屏立即出现。排查「白屏」时先看 `document.body.textContent` 与桥日志，别只看隐藏态 WebView 下会返回空串的 `innerText` |
| M3 | Android 断网时原生桥 `http.request` 返回 `{ ok:false, code:'auth_failed' }`，导致网络错误被上层当鉴权失败处理 | `NativeBridge.java` 对不在 `ALLOWED_CODES` 的 `Exception.getMessage()` 一律兜底为 `auth_failed`；`HttpURLConnection` 断网抛 `UnknownHostException`/`ConnectException`，其 message 是主机名等普通文本不在白名单里 | `NativeHttp.java` 显式捕获映射：`SocketTimeoutException` → `timeout`、`UnknownHostException`/`ConnectException`/`IOException` → `network_failed`、响应超 16MB → `invalid_response`；`NativeBridge` 未知兜底码改为 `native_error`。iOS `HttpBridge` 同样区分 `URLError.timedOut` → `timeout`、其余 `URLError` → `network_failed` |
| M4 | Android 模拟器关掉 Wi-Fi/移动数据后，`navigator.onLine` 仍是 `true`，不能据此判离线 | Android WebView 的 `navigator.onLine` 只看网卡链路状态，不反映互联网可达性，甚至在接口未调 `setNetworkAvailable(false)` 时保持 true | **真离线三重证据法**：① 模拟器 `svc wifi disable` + `svc data disable` 后在模拟器内 `ping -c 1 -W 2 10.0.2.2` 失败（`connect: Network is unreachable` 或非 0 退出码）；② 原生桥 `http.request GET https://api.github.com/rate_limit` 返回 `ok:false, code:'network_failed'`；③ `am force-stop` 冷启动正常渲染本地 IndexedDB 收件箱与计数。操作必须包在 `try/finally` 里恢复 `svc wifi enable`/`svc data enable`/`airplane_mode_on 0`，只作用于模拟器，绝不碰 Mac 网络 |
| E1 | CI（ubuntu-latest 慢机）`E2E [WebKit]` 偶发 `accept produced a remote commit` 断言失败，本地连跑全绿（`verify`、Node 22/24 均绿） | dismiss/accept 等远端提交的轮询窗口固定为 20s，WebKit 在慢 CI 上 reload 后首次拉取 + CAS 冲突重试退避叠加时可能超过 20s；生产代码本身并未卡住 | 将这两个远端 commit 计数轮询窗口放宽到 **45s**（覆盖多次 10s 网络退避），**断言条件本身不放宽**（dismiss 仍精确断言只多 1 个批量提交 `== commitsBefore + 1`，并核验不改 `desk.json`）；本地 WebKit 连跑 3 次验证稳定 |
| M5 | 跨午夜后 3 个网关单测突然全挂（硬编码期望 `2026-12-25` 是「今天」） | 测试断言依赖服务器/本机当前日期但未冻结时钟 | 给涉日期测试加 `t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-25T12:00:00.000Z') })`，业务代码不动 |

### 7.2 Android 构建、模拟器与系统分享踩坑

| # | 现象 | 根因 | 解法与防复发检查点 |
| --- | --- | --- | --- |
| A1 | 插件 `plugins { id 'com.android.application' version ... }` 在离线/缓存环境报插件 marker POM 找不到；或仓库里多出 `local.properties` | 本机缓存里有 Gradle 8.14.3 发行包与 AGP jar，但 Gradle 插件 marker POM 未缓存；`local.properties` 易写死本机 SDK 绝对路径入库 | 用传统 `buildscript { repositories { google(); mavenCentral() } dependencies { classpath 'com.android.tools.build:gradle:8.11.0' } }` + `apply plugin: 'com.android.application'`；纯 Java 无 Kotlin/AndroidX 依赖、`android.useAndroidX=false`；构建脚本直接调缓存 Gradle 二进制并注入 `ANDROID_HOME`，**不创建 `local.properties`** |
| A2 | `git add apps/mobile/android -- ':!build' ...` 报 `The following paths are ignored by one of your .gitignore files` 拒绝执行 | 显式排除 pathspec 与目录 pathspec 组合触发 git 的显式忽略检查 | `.gitignore` 已忽略 `.gradle/`、`build/`、`app/build/`、`app/src/main/assets/mobile-web/` 时直接 `git add apps/mobile/android`，提交前必看 `git diff --cached --name-only` 确认无 `mobile-web/`、`build/` 文件混入 |
| A3 | 验收脚本填 PAT 后按钮不亮/成功提示未出现，`valueLen` 变成 0；或选到了错误的密码框 | ① 后台同步完成触发 `GitHubForm key` 重挂载，把刚填入的受控 `pat` 状态重置为 `''`，按钮 `disabled` 点击无效；② 设置页有多个 `input[type="password"]`（Zotero Key、Obsidian 密码等），`querySelector('input[type="password"]')` 取第一个未必是 PAT 框 | QA 脚本按 `input[placeholder="github_pat_…"]` 精确选择，并用「重试循环：native value setter + `input` 事件 → sleep 400ms → 检查按钮非 disabled 再 click → 轮询『已验证仓库权限并连接成功』」，最多重试 6 次。React 受控输入必须用原型 setter 赋值再派发 `input` 事件 |
| A4 | `am force-stop` 重启 App 后原 CDP WebSocket 断开，或旧 `adb forward` 端口指向已死 PID | `webview_devtools_remote_<pid>` socket 名随进程 PID 变化；旧端口转发残留 | `connectWebView(serial, localPort)` 每次重新取 `pidof app.yanjian.mobile`，先 `forward --remove tcp:<port>` 再绑定新 PID，强制校验 `serial` 匹配 `/^emulator-\d+$/`；验收结束 `forward --remove` 清理全部测试端口并关闭模拟器。CDP `Runtime.evaluate` 传 `awaitPromise: true, returnByValue: true`；断言里**绝不**返回 DOM 元素本身 |
| A6 | `./gradlew :app:assembleRelease` 卡死在 `lintVitalAnalyzeRelease` 超过 5 分钟不动（`assembleDebug` 却只要 6 秒） | Release 构建默认额外执行 `lintVitalRelease` 静态检查任务，首次触发时拉取 lint 模型/远程依赖在网络受限环境长时间阻塞；本纯 Java 零自定义 lint 规则薄壳并不需要它阻断打包 | 打包 release 时显式跳过该任务：`gradlew :app:assembleRelease -x lintVitalRelease --no-daemon`（已固化进 `scripts/build-android-apk.mjs` 的 release 分支），随后仍照常编译/dex/签名并由 `apksigner verify` 独立验签，结果只需十几秒 |
| A5 | 在 App 前台运行时执行 `am start -a android.intent.action.SEND ...` 返回 `Activity not started, intent has been delivered to currently running top-most instance`，担心分享没进来 | 这是 `singleTask` Activity 的正常行为：不新建实例，Intent 投递给现有 Activity 的 `onNewIntent` | `MainActivity` 同时处理 `onCreate(getIntent())` 与 `onNewIntent`（内调 `setIntent(intent)` + `handleShareIntent`），把 URL 放进原生队列由 `share.consume` 供前端 `MobileLinkDock`（3s 轮询）消费。用真实 `ACTION_SEND` 实测确认远端生成新 `agent-share` 文件 |

### 7.3 iOS 签名、Keychain、Xcode 27 与 WebView 自动化踩坑（本轮最深的坑链）

| # | 现象 | 根因 | 解法与防复发检查点 |
| --- | --- | --- | --- |
| I1 | `open -a Simulator` 报 `Unable to find application named 'Simulator'` | Xcode 27 移除了旧 `Simulator.app`，模拟器交互窗口改由 **`DeviceHub.app`**（位于 `Xcode.app/Contents/Applications/DeviceHub.app`，不在 `Contents/Developer/Applications`）承载 | 无头启动模拟器用 `xcrun simctl boot <UDID>`（不需要任何 GUI App 也能跑）；需要用户亲手点 OAuth 或看界面时 `open -a /Applications/Xcode.app/Contents/Applications/DeviceHub.app`（本机需显式用完整 `.app` 路径 `open -a`） |
| I2 | `swiftc` 直接编译的 App `simctl launch` 报 `No such process` 或刚启动就弹回主屏；日志有 `Application failed to launch: UIScene life cycle is required for apps built with this SDK` | iOS 27 SDK 强制要求 UIScene 场景生命周期；没有 `UIApplicationSceneManifest` 与 `SceneDelegate` 时只在 `AppDelegate` 建 `UIWindow` 不被系统场景托管 | 补 `Info.plist` 的 `UIApplicationSceneManifest`（含 `UISceneConfigurations`）与 `SceneDelegate.swift`，并在 `AppDelegate` 实现 `application(_:configurationForConnecting:options:)` 指定 `delegateClass = SceneDelegate.self`；URL scheme 分享改由 `scene(_:openURLContexts:)` 与冷启动 `connectionOptions.urlContexts` 接收 |
| I3 | **手工 `swiftc` + `codesign` 签名时，带任何非空 entitlements 的模拟器包启动失败（`posix_spawn` `163: Security policy issue` / `simctl launch` `Process failed to launch`）** | AMFI 在**macOS 主机侧 `amfid`** 校验模拟器二进制代码签名：① **ad-hoc 签名**携带 `application-identifier`、`keychain-access-groups` 甚至单独的 `get-task-allow` 都会被判为 restricted entitlements 拒绝（`amfid` 报 `-424 "The file is adhoc signed but contains restricted entitlements"`，`launchd_sim` 报 `error=163: Security policy issue`）；② **Apple Development 证书签名**虽不是 ad-hoc，但缺少 Apple 签发的 `embedded.mobileprovision` 时报 `-413 "No matching profile found"`。补充：① 拒绝原因在 **Mac 主机 `log show --predicate 'process == "amfid"'`**，只翻模拟器内日志看不到；② Apple Development 证书 CN 括号里的字符串（如 `(4X8P...)`）**不是 Team ID**，真正的 Team ID 是证书 subject 的 **`OU`**（也可从 `codesign -dvvv` 的 `TeamIdentifier` 核对），CN 括号值错配前缀同样会被 AMFI 拒 | 不要手工给模拟器包传自定义 `--entitlements` 或手工重签！**直接用 `xcodebuild` 对标准 `.xcodeproj` 默认构建**：Xcode 的模拟器 `"Sign to Run Locally"` 流程会生成 `app-Simulated.xcent`（内含合法的 `application-identifier`），链接时用 `-no_adhoc_codesign` 并嵌入 `__TEXT,__entitlements` 与 `__TEXT,__ents_der`（DER）两段，最后执行 `codesign --force --sign - --timestamp=none --generate-entitlement-der --strip-disallowed-xattrs <APP>`（**不传 `--entitlements`**）。同时仓库 `project.pbxproj` 不写 `DEVELOPMENT_TEAM`、不写个人 Team ID/邮箱/证书哈希 |
| I4 | 纯 ad-hoc 无 entitlements（或空 `<dict/>`）能启动，但所有 Keychain `SecItemAdd`/`SecItemCopyMatching` 返回 **`-34018`**，App 显示「手机接口尚未就绪，未改动任何本地数据」 | `securityd`/`trustd` 要求进程具备 `application-identifier` 或 `keychain-access-groups` entitlement（`Client has neither application-identifier nor keychain-access-groups entitlements`）。实测加 `kSecUseDataProtectionKeychain: false` 或显式传任意 `kSecAttrAccessGroup`（含 `"*"`）都**不能**绕过。而设置 `-D` 编译宏/环境变量对 native `SecItem*` 无关 | 采用 I3 的 `xcodebuild` `Sign to Run Locally` 原生签名后，`app-Simulated.xcent` 带 `application-identifier`，Keychain 走默认 Data Protection 钥匙串即可正常读写删且跨强杀重启保留（我们已移除试探用的 `kSecUseDataProtectionKeychain: false`）。**保留 `credentials.readAll` 失败时 fail-closed 报安全页、绝不拿空凭证覆盖存储**的设计——它在排障时准确暴露了 Keychain 故障 |
| I5 | 手工 `codesign` 后安装日志 `IXPlaceholder` 说 `Executable ... had no entitlements`；`otool -l` 找不到 `__entitlements` section | 新版 `codesign` 只把 entitlements 写进 `LC_CODE_SIGNATURE` 的 DER 槽（或不写 XML `__TEXT,__entitlements` section），安装器/部分子系统读 Mach-O 的 `__entitlements` section | 正常走 `xcodebuild` 即可（它自动链接 XML `__entitlements` 与 DER `__ents_der` 两个段）。若用 `swiftc` 自行链接需 `-Xlinker -sectcreate -Xlinker __TEXT -Xlinker __entitlements ...`，但仍逃不开 I3/I4 的 AMFI/Keychain 限制，因此本项目**统一只用 `xcodebuild`** |
| I6 | `xcodebuild` 传了 `OTHER_SWIFT_FLAGS=-D YANJIAN_QA_DRIVER`，结果编译日志里**没有一次 `SwiftCompile` 任务**，产出的二进制不含宏代码；构建脚本二进制字符串检查误报/漏报 | ① Xcode 增量构建在只改 `OTHER_SWIFT_FLAGS` 时未使 Swift 目标文件失效，直接复用旧 object；`OTHER_SWIFT_FLAGS` 也未稳定传入前端编译参数；② 用 `bin.includes('/__qa_eval__')` 查 12 字节短字符串：Swift `-O` 会把短字符串比较优化成几条 **64 位立即数比较指令**（字节不连续存放在数据段），导致 `strings`/Buffer 搜索找不到（30+ 字节长字符串常量才会原样存数据段） | 传官方条件编译变量 `SWIFT_ACTIVE_COMPILATION_CONDITIONS="DEBUG YANJIAN_QA_DRIVER"`（非 QA 传 `"DEBUG"`）并执行 **`clean build`** 强制全量重编；二进制断言检查 `#if` 块内独有的**长字符串常量**（我们检查 `'invalid qa eval header'`），并同时做运行时验证（非 QA 包 `POST /__qa_eval__` 返回 405）。`scripts/build-ios-sim.mjs` 已内置这道硬断言 |
| I7 | 想在测试里跑 JS 读 `window.YanjianNative` 或用 `await`：普通 `evaluateJavaScript` 报 `执行JavaScript返回结果的类型不受支持` 或 `JavaScript异常`；换 `callAsyncJavaScript` 后 `window.YanjianNative` 和 `window.webkit` 是 `undefined`（但 `document.body` 却能看到页面 DOM）；后来包一层 `(async()=>{...})()` 又返回 `null` | ① `WKWebView.evaluateJavaScript` 不会把返回的 `Promise` 当结果解包（报「类型不受支持」），也不允许裸顶层 `return`；② `callAsyncJavaScript` 默认参数我们曾误写 `contentWorld: .defaultClient`——这是**隔离 JS 世界**：`document` 与页面共享（所以 DOM 文本看着正常！），但 `window` 是独立对象，看不到页面脚本注入的 `window.YanjianNative`/`window.webkit`；③ `callAsyncJavaScript` 本身就按「函数体」执行并 `return` 其返回值，外层再套一个**没有 `return` 的 IIFE** 会把内部结果丢掉返回 `undefined` | QA 求值通道统一用 `webView.callAsyncJavaScript(scriptBody, arguments: [:], in: nil, in: .page)`（`WKContentWorld.page` 主世界）。`scriptBody` 直接放带 `return` 的语句体（如 `const r = await ...; return {...};`），**不要再在外面包无 `return` 的 IIFE**；返回值由 Swift 端用 `JSONSerialization` 序列化（不支持对象兜底 `null`），Mac 端用 `urllib`/`fetch` 收 JSON |
| I8 | `LoopbackServer` 用 `NWListener(using:on:)` + `params.requiredInterfaceType = .loopback`，以为只监听本机回环，实测 `lsof` 显示 `TCP *:48217 (LISTEN)`，从 Mac 局域网 IP 访问 `index.html` 也返回 `200`（模拟器与 Mac 共用内核 socket 栈！QA 包里若有 eval 端点等于局域网暴露） | `NWParameters.requiredInterfaceType` 是 Network framework 的**选路提示**，不会在 bind 时限制监听的 IP 地址；模拟器进程直接在 macOS 内核建 TCP socket，通配地址会绑到宿主机所有网卡上 | **必须用 BSD socket 内核级绑定**：`socket(AF_INET, SOCK_STREAM, 0)` + `bind()` 到 `in_addr(s_addr: inet_addr("127.0.0.1"))` + `listen()`，用 `DispatchSource.makeReadSource(fileDescriptor:)` 驱动 accept。验收标准实测三条：`lsof -nP -iTCP:48217 -sTCP:LISTEN` 必须显示 `TCP 127.0.0.1:48217 (LISTEN)`；`curl http://127.0.0.1:48217/index.html` 为 200；`curl --noproxy '*' http://<Mac局域网IP>:48217/index.html` 必须连接拒绝（`000`、exit 7）。正常非 QA 包本身**没有** eval 端点 |
| I9 | `simctl openurl <UDID> "yanjian://..."` 后测试等 60s 没动静；截图发现弹了「在“研笺”中打开？」（取消/打开），回车键 `key code 36` 也关不掉 | 从 `simctl`（系统上下文）拉起自定义 scheme URL 时，即使研笺已在前台，iOS 也会弹**系统跨应用打开确认框**；必须点「打开」后才会回调 `scene(_:openURLContexts:)`。iOS 系统弹窗默认按钮不响应模拟键盘 Return | 需要确认弹窗时由**人手动在屏幕上点「打开」**（或脚本提供 `--scheme` 显式人机协作模式）。**严禁用 `CGEvent`/`mouseDown` 自动点击来抢用户桌面鼠标**（本轮因此在 owner 工作时干扰了光标，已明令禁止；后续全部改纯 `simctl` + 回环接口无头自动化，点系统弹窗留给人类）。该链路最终实测生成远端 `agent-share` 文件闭环验证通过 |
| I10 | iOS 模拟器想测「真断网冷启动」：写 `AirplaneMode=true` 到 `com.apple.springboard.plist` 并重启 SpringBoard 后，原生桥 `http.request` 仍返回 `status: 200`；`defaults write com.apple.SpringBoard` 报 `Could not write domain`；模拟器里跑 `ifconfig`/`ping`/`cat` 全报 `No such file or directory` | ① 偏好域是小写 **`com.apple.springboard`** 且 `defaults` 跨域写受沙箱限制，需直接改设备数据目录下的 plist 文件（且 plist 里含 `bytes` 值，不能经 JSON 中转转换，必须 `plistlib.load`/`dump` 原样处理并在 `finally` 还原**原始字节**）；② **iOS 模拟器飞行模式只改状态栏图标，不阻断 `URLSession` 网络**；③ `SimDevice` 无断网方法、`simctl` 无 `network` 子命令、模拟器运行镜像不带 Unix 网络命令且无独立 `/etc/hosts`（与 Mac 共享网络栈） | 承认平台边界：**iOS 模拟器无法在不切断 Mac 主机网络的前提下制造 `URLSession` 真断网**。我们明确把「iOS 模拟器真断网冷启动」记为**未闭合边界**（绝不用飞行模式图标截图或 `navigator.onLine` 冒充真离线），同时用本地包自包含（CSP `connect-src 'self'` 实测拦截页面直连外网）+ IndexedDB 强杀冷启动保留来证明已具备的本地离线能力，真机断网测试按 owner 决策留给用户反馈 issue |
| I11 | Python `plistlib` 生成 `project.pbxproj` 后 `xcodebuild` 报 `The project has a “NSNumber” value instead of a string for the key “objectVersion”`；`xcodegen` 报 `Unknown key "resources"` 或 `No "base" settings found`；`xcodegen` 跑完目录里没有 `.xcscheme` 文件 | ① Xcode 的 OpenStep/XML plist 工程文件要求数值型键（`objectVersion`、`archiveVersion`、`buildActionMask` 等）也是**字符串**；② `xcodegen` 2.49 中资源要写在 target 的 `sources` 里并标 `buildPhase: resources, type: folder`（没有顶层 `resources` 键），`settings` 平铺时会打印配置分组提示警告但设置值会写入 `pbxproj`；③ 若未配置 `scheme` 规则，`xcodegen` 不生成共享 `.xcscheme`，`xcodebuild -scheme` 只靠自动创建 scheme 在干净克隆上不够稳 | 本仓库直接**提交生成好的 `YanjianMobile.xcodeproj`（含显式提交的 `xcshareddata/xcschemes/YanjianMobile.xcscheme`）+ `project.yml`**：普通用户和 CI 跑 `npm run mobile:ios:build` 直接用 `xcodebuild`，无需安装 `xcodegen`；修改结构时再改 `project.yml` 用 `xcodegen` 重生成并补查共享 scheme 存在。`.gitignore` 已忽略 `**/xcuserdata/` 与 `*.xcuserstate`，提交前用 `find` 检查无用户态文件混入 |
| I12 | 多任务并行改文件时偶发旧代码丢失或 `MODULE_NOT_FOUND`；macOS 自带 Python 3.9 跑含中文脚本偶发 `SyntaxError: Non-UTF-8 code ... no encoding declared` | ① 在同一消息里对**同一个文件**并行发多个 `Edit`（后写覆盖前写），或同一消息里 `Write` 脚本 + `Bash` 执行该脚本（并行时 Bash 先跑）；② 非标准 locale 下 Python 源码编码嗅探异常 | 纪律：同一文件的多个改动合并成一次 `Edit` 或用带 `assert count==1` 的原子 Python 替换脚本；脚本一律先 `Write`、下一条消息再 `Bash` 执行；Python 脚本首行写 `# -*- coding: utf-8 -*-`，绝不把扁平字符串数组 `for (a, b) in flat_list` 解构批量 `replace`（曾因这个把文档字母全替换坏过） |

### 7.4 测试仓坐标、签名位置与三端 QA 复跑手册（后续测试直接用）

- **长期保留的测试私库**（owner 明确保留不删，后续测试继续用）：
  - 仓库：`<QA 测试私库>`（**Private 私有仓**，`main` 分支），数字 `repoId = <QA_REPO_ID>`，本机坐标文件 `~/.config/yanjian-qa/qa-repo.json`。
  - 隔离护栏：QA 前端包通过编译期环境变量 `YANJIAN_QA_REPO="<QA 测试私库>"`、`YANJIAN_QA_REPO_ID="<QA_REPO_ID>"` 注入；`mobile/main.tsx` 预置连接并在 OAuth 后强制覆盖 `ownerRepo`/`expectedRepoId`；`lib/platform/mobile/qa-guard.ts` 拦截一切非测试仓的非 GET/HEAD 请求。即使代码被改错也写不进正式私库（`<正式数据私库>`）。
  - **打包公开安装包前务必清掉 QA 环境变量**：必须运行 `env -u YANJIAN_QA_REPO -u YANJIAN_QA_REPO_ID npm run mobile:web:build` 重打 `dist-mobile/`；Android release 构建脚本内置 `assertReleaseBundleHasNoQaLock`（发现 QA 测试仓 slug 直接拒绝打包）。
- **各端签名与密钥材料位置（全部在仓库外、已设 `0600`/`0700` 权限，绝不入库）**：
  - **Android 正式自签 release keystore**（免费自签，用于直接安装到 Android 手机的 release APK）：
    - keystore 文件：`~/.config/yanjian-signing/android/yanjian-release.keystore`（PKCS12、RSA 2048、SHA256withRSA、有效期 30 年、alias `yanjian`，自签证书主题 `CN=Yanjian Mobile Release`）。
    - 属性文件：`~/.config/yanjian-signing/android/keystore.properties`（含密码，权限 `0600`）。`app/build.gradle` **仅在该文件存在时**才挂载 `signingConfigs.release`（密码经 `releaseProps.getProperty(...)` 读取，仓库源码零密码字面量，别人无此文件也能正常构建 debug 或未签名 release）。
    - **极其重要**：Android 系统要求同一 App 后续升级包必须用**同一个 keystore** 签名（换钥匙会被系统拒绝覆盖安装，只能卸载重装丢本地数据）。请 owner 私下备份好 `~/.config/yanjian-signing/android/` 整个目录，永不外传或提交到任何仓库。
    - 打包命令：`env -u YANJIAN_QA_REPO -u YANJIAN_QA_REPO_ID npm run mobile:android:release`（自动 `assembleRelease` 并用 SDK `apksigner verify --verbose` 校验签名通过才输出成功）。
  - **鸿蒙签名（Android 自签与鸿蒙签名机制不同，务必区分）**：
    - **模拟器/OpenHarmony 调试用**：离线本地 OpenHarmony 调试根 CA 签发的调试证书 + `.p7b`（材料在 `~/.config/yanjian-signing/harmony/`，用 `npm run mobile:harmony:sign -- --unsigned <未签名hap> --out <输出路径>` 调用 `scripts/sign-harmony-local.mjs`）**完全免费、无需华为账号**，鸿蒙模拟器原生信任可直接 `hdc install`。
    - **华为鸿蒙商用真机（HarmonyOS NEXT 零售手机）**：模拟器用的 OpenHarmony 调试根 CA **不被真机信任**。真机安装需要 owner 的**华为开发者账号**（完成实名认证；调试用途一般免费，需注册设备 UDID）：通过 DevEco Studio「自动签名」（登录华为账号）或 AppGallery Connect 申请**调试证书 + 绑定真机 UDID 的调试 `.p7b` 描述文件**后签名 HAP。公开发布/上架华为应用市场另需发布证书、应用审核与应用备案（不在当前阶段范围）。项目 `apps/mobile/harmonyos` 源码保持 `signingConfigs: []` 干净，签名配置放 gitignored 的本地文件或 DevEco 本地配置中。
  - **iOS**：模拟器 `.app` 使用 `xcodebuild` `"Sign to Run Locally"`（ad-hoc）签名即可在本机模拟器跑（Keychain 也正常），**不能直接装到物理 iPhone**；物理 iPhone 需要 Apple 开发者账号（个人免费证书 7 天重签限制或 $99/年开发者计划）+ Xcode 开发者签名描述文件，TestFlight 需 $99/年账号。
- **三端模拟器 QA 复跑要点**（全程显式指定模拟器目标，物理手机零命令零触碰）：
  - **仓库坐标来源（不入库）**：`android-sim-verify.mjs`、`ios-sim-verify.mjs`、`android-notif-verify.mjs` 通过共享 `scripts/qa/qa-coords.mjs` 解析坐标，优先级为环境变量（`YANJIAN_QA_REPO` / `YANJIAN_QA_REPO_ID` / `YANJIAN_FORMAL_REPO`）> 本机私有配置文件（默认 `~/.config/yanjian-qa/qa-repo.json`，权限 `0600`，字段 `fullName` / `repoId` / `formalRepo`；可用 `YANJIAN_QA_CONFIG` 指定其他路径）。缺少任一项、格式非法、或 QA 目标仓与正式数据私库相同时脚本直接报错退出（绝不猜默认仓库）；`privacy:check` 会拦截维护者私人仓库名与数字 ID 进入仓库。
  - **鸿蒙**：用 `/Applications/DevEco-Studio.app/Contents/tools/emulator/Emulator -start "Pura 70" -hdcPort 15555` 启动模拟器（先确认 `hdc list targets` 只出现 `127.0.0.1:15555`）；后续 `hdc` 每条命令都带显式 `-t 127.0.0.1:15555`。若重新打鸿蒙 QA HAP，先带 QA 环境变量跑 `npm run mobile:web:build` 再 `npm run mobile:harmony:build` 与 `mobile:harmony:sign`，测完用 `Emulator -stop "Pura 70"` 关机。
  - **Android**：临时 AVD 需重建时创建专用 AVD（如 `YanjianMobileQA_API36`，port `5562`，序列 `emulator-5562`）并确保 App 内已有 OAuth token 在 Keystore（首轮人工 OAuth 后脚本才能跑前置断言），然后运行 `node scripts/qa/android-sim-verify.mjs`（可设 `QA_ANDROID_SERIAL=emulator-5562`）。脚本无头经 CDP 完成 PAT 连接/分拣/分享/真断网/系统分享 Intent/重启持久化。测完 `adb -s emulator-5562 emu kill`、移除 `adb forward`、删除临时 AVD（用户原 3 个 AVD 不要动）。
  - **iOS**：专用模拟器 `YanjianMobileQA-iPhone`（UDID `AE8BC196-BD52-4EAB-B7CB-234FB7531807`）已保留为 Shutdown 状态，复跑时 `xcrun simctl boot <UDID>` 启动。先按 QA 环境变量构建前端与 QA 包（`node scripts/build-ios-sim.mjs --qa`）安装启动；OAuth token 若需重新获取可打开 OAuth 模态（模拟器 Cookie 在时可秒过，否则用 `DeviceHub` 窗口请用户手动登录一次，**不要代点鼠标**）。随后运行 `QA_IOS_UDID=AE8BC196-BD52-4EAB-B7CB-234FB7531807 node scripts/qa/ios-sim-verify.mjs`（全绿后写 `test-results/mobile-qa/ios-qa-results.json`）。若需验证 URL scheme 分享并愿意亲手点系统弹窗，可额外带 `--scheme`（或直接跳过该项用既有验证结果）。最后 `xcrun simctl shutdown <UDID>`。
  - 每次测试收尾都顺手核验一次正式数据私库 `gh api repos/<正式数据私库>/commits/main --jq .sha` 与 `origin/main` 状态（除非本轮任务明确授权 push/release，否则正式数据私库 HEAD 必须零变化）。

- **第一阶段本地通知 QA 复跑命令（`0.7.0` 起，详见 §8 实测记录）**：
  - **Android 通知复跑**：临时 AVD 启动在 `emulator-5562` 后，先带 QA 环境变量 `YANJIAN_QA_REPO` / `YANJIAN_QA_REPO_ID` 跑 `npm run mobile:web:build`，再跑 `env -u YANJIAN_QA_REPO -u YANJIAN_QA_REPO_ID` **之外的** QA debug APK 构建（`scripts/qa/android-notif-verify.mjs` 使用 `apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk`）；若本机 `~/.gradle` 不存在，先下载校验官方 Gradle 8.14.3 并传 `GRADLE_BIN=/tmp/yj-gradle-dist/gradle-8.14.3/bin/gradle GRADLE_USER_HOME=/tmp/yj-gradle-home ANDROID_HOME=$HOME/Library/Android/sdk`。运行 `QA_ANDROID_SERIAL=emulator-5562 node scripts/qa/android-notif-verify.mjs`，结果写 `test-results/mobile-qa/android-notif-results.json` 与截图 `android-notif-*.png`（脚本末尾已 `c.close()` 关 WebSocket）。脚本内 PAT 只从 `gh auth token` 内存读取，写入前断言 `ownerRepo`/`expectedRepoId` 锁。
  - **iOS 通知 XCUITest 复跑**：启动专用模拟器 `xcrun simctl boot AE8BC196-BD52-4EAB-B7CB-234FB7531807`，打 QA 包 `DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer node scripts/build-ios-sim.mjs --qa`（需先带 QA env 打 `dist-mobile`），全新安装 `xcrun simctl install AE8BC196-BD52-4EAB-B7CB-234FB7531807 <QA.app路径>`（建议先 `simctl uninstall` 清旧权限状态），再执行：
    ```sh
    DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer xcodebuild test       -project scripts/qa/ios-uitest/YanjianNotifUITests.xcodeproj       -scheme YanjianNotifUITests -sdk iphonesimulator       -destination "platform=iOS Simulator,id=AE8BC196-BD52-4EAB-B7CB-234FB7531807"       -derivedDataPath /tmp/yj-ios-uitest-dd -resultBundlePath /tmp/yj-ios-notif.xcresult       CODE_SIGNING_ALLOWED=YES
    ```
    通过后从 `.xcresult` 导出附件截图（`xcrun xcresulttool export attachments --path /tmp/yj-ios-notif.xcresult --output-path <目录>`）核对横幅/权限卡/收件箱截图，再验证非 QA 包 405：`node scripts/build-ios-sim.mjs` 后安装非 QA `.app` 实测 `POST /__qa_eval__` 返回 405，最后 `xcrun simctl shutdown AE8BC196-BD52-4EAB-B7CB-234FB7531807`。绝不碰其他会话的模拟器（如 `iPhone 17 (1AC1D7...)`），绝不发 Mac 鼠标键盘事件。
  - **鸿蒙通知复跑**：`/Applications/DevEco-Studio.app/Contents/tools/emulator/Emulator -start "Pura 70" -hdcPort 15555` 启动后确认 `hdc list targets` 含 `127.0.0.1:15555`；带 QA env 重打 `dist-mobile` → `node scripts/build-harmony-hap.mjs` → `node scripts/sign-harmony-local.mjs --unsigned apps/mobile/harmonyos/entry/build/default/outputs/default/entry-default-unsigned.hap --out /tmp/yj-hm-notif-signed.hap` → `hdc -t 127.0.0.1:15555 shell bm uninstall -n app.yanjian.mobile` 后 `hdc -t 127.0.0.1:15555 install /tmp/yj-hm-notif-signed.hap` 并 `aa start -a EntryAbility -b app.yanjian.mobile` 启动。用 `python3 scripts/qa/harmony-notif-verify.py --self-check` 自检脚本后按 §8.3 步骤用其 `scroll-to-text` / `tap-text` / `tap` / `open-shade` / `shot` / `hilog` 子命令驱动（小时/分钟输入用 `longClick` 后点 `全选` 再 `uitest uiInput text <值>`；拉开通知栏是模拟器内顶部下滑 `swipe 300 8 300 1400 1200`）。测完 `Emulator -stop "Pura 70"` 关机并用 `env -u YANJIAN_QA_REPO -u YANJIAN_QA_REPO_ID npm run mobile:web:build` 恢复非 QA `dist-mobile`。

---

## 8. 第一阶段本地通知实测记录与踩坑（`0.7.0` 本地源码版本）

> 版本与发布状态说明：本节通知能力首次实现时源码版本号为 `0.7.0`（`700`）；当前源码已升至 **`0.7.4`**（`package.json`、`package-lock.json`、`agents/service.mjs`、三端 `versionName`/`CFBundleShortVersionString` 与 `versionCode`/`CFBundleVersion`（`704`）与三端 `appInfo.version` 均已对齐为 `0.7.4`/`704`）。本节实测在本地完成；随后经 owner 拍板已随 `v0.7.0` 提交推送 main 并发布到 GitHub Release（附更新后的自签 Android release APK 与未签名鸿蒙 HAP），**Pages 网页未触发手动发布、Worker 未重新部署**。**服务端远程推送（APNs / FCM / Push Kit）仍未实现**，本节全部是设备本地通知。

### 8.0 桥协议、协调器与门禁范围

- **桥命令从 10 扩到 14**：`MOBILE_BRIDGE_COMMANDS` 新增 4 个窄命令，三端 ArkTS `case` / Android `COMMANDS`+switch / iOS `allowedCommands`+switch 与 TS 完全双向对齐（`npm run mobile:project:check` 强制校验）：
  - `notifications.status` → `{ permissionEnabled, scheduledDaily, reminderMode, detail? }`（JS 超时 `15_000 ms`）
  - `notifications.requestPermission` → `{ permissionEnabled }`（JS 超时 `120_000 ms`，留足人工看系统弹窗时间）
  - `notifications.postLocal`（args `{ notifId, title, body, target }`）→ `{ posted }`（JS 超时 `15_000 ms`）
  - `notifications.setDailyReminder`（args `{ enabled, hour, minute }`）→ `{ scheduled, reminderMode, detail? }`（JS 超时 `20_000 ms`）
  - TS 客户端适配器 `lib/platform/mobile/notifications.ts` 在发桥前严格校验：`notifId` 匹配 `/^[A-Za-z0-9._-]{1,64}$/`、`title.trim()` 长度 1–80、`body` ≤240、`target` 匹配 `/^#[A-Za-z0-9/_-]{1,60}$/`、小时 0–23 整数、分钟 0–59 整数；响应形状不符抛 `invalid_response`。
- **纯 TS 协调器 `lib/app/notification-coordinator.ts`**（零 `window`/`document`/`localStorage` 直用，存储/时钟/UI 快照订阅全部注入，100% 行覆盖）：
  - 设置持久化键 `yanjian.notify.settings.v1`，默认 `{ newCandidatesEnabled: true, dailyEnabled: false, hour: 9, minute: 0, includeTitles: false }`；提醒基线键 `yanjian.notify.baseline.v1`（`{ pending, lastNotifyAt }`）。
  - 首次 `ready` 只建立基线不发通知；之后每次 `syncing` `true→false` 比较 `delta = pending - base.pending`：`delta > 0` 且开关开启且距上次提醒 ≥ `cooldownMs`（默认 60s）且系统 `permissionEnabled` 时，调 `port.postLocal`（固定 `notifId: 'new-candidates'` 防堆积、标题 `研笺收件箱有新候选`、target `#inbox`）。**默认正文只含数量摘要**（`有 N 条新候选待过目（当前共 M 条待审）`），只有用户显式打开 `includeTitles` 开关才附带最多 2 个标题。权限未开启时不发并记录 `lastNotice` 提示。
  - 每日定时开关或时分变更才调用 `port.setDailyReminder`（关闭立即取消原生提醒）；设置参数越界抛错并保留原设置。
- **组合根与网页零回归**：`lib/app/app-facade.ts` **一行未改（545 行，≤550 行门禁不变）**。`mobile/main.tsx` 创建 coordinator 后 `Object.assign(facade, notifyCoord.api)` 并 `notifyCoord.start()`；`web/main.tsx` 用 `withNoopNotificationApi(facade)` 注入 `supportsNotifications: false` 空实现。设置页卡片 `components/settings/notifications-section.tsx` 在 `settings-workspace.tsx` 挂在 `<SyncSection/>` 前，`supportsNotifications` 为 `false` 时返回 `null`（hooks 在早退前调用，符合 Hook 规则）——**网页端不显示卡片、不发通知、零行为变化**（12 套 Playwright E2E 全绿佐证）。
- **覆盖率与门禁精确值**（干净非 QA 环境实测）：
  - `npm run verify` 全绿（退出码 0），含 `mobile:project:check`（三端 14 命令双向一致、权限白名单精确匹配、iOS `Sources/*.swift` 必须在 `project.pbxproj` 中引用的静态门禁）。
  - 该轮单测 **45 个文件、208 个用例**，组件测试 **9 个文件、38 个用例**，当时合计 `npm test` **246 个用例**（后续 v0.7.2 为 248 个；本次通知重构后当前为 **244** 个）全过；新增 TS 通知端口/协调器/设置卡全部 **100% 行覆盖**，组件层整体 100% 行 / 100% 函数。
  - `npm run test:coverage` 在 **Node 22.22.2**（官方 tar 包经 `SHASUMS256.txt` SHA-256 校验）与 **Node 24.24.0** 下结果**逐项完全一致**：**行 99.92%（11723/11732，仍只剩原 4 个文件共 9 行未覆盖）**、**函数 97.11%（1141/1175）**；纳入统计文件共 **93 个，其中 89 个 100% 行覆盖**。
  - `npm run bench` 结构断言全过；全量 12 套 Playwright E2E 全过（含 WebKit 移动端分拣远端 commit 轮询窗口调到 45s 后的稳定性验证）。

### 8.1 Android 专用模拟器实测（`emulator-5562`，QA 私库三重护栏）

脚本：`scripts/qa/android-notif-verify.mjs`（仅连 `/^emulator-\d+$/`，WebView 内用 CDP，系统弹窗与通知点击用模拟器内 `adb shell input tap`/`uiautomator`，零 Mac 鼠标键盘）。汇总数据：`test-results/mobile-qa/android-notif-results.json`（gitignored）。**全部通过**：

1. **通知权限申请/授予**：初始 `notifications.status` 为 `{ permissionEnabled: false, scheduledDaily: false, reminderMode: 'alarm' }`；设置页渲染出 `notifications-section` 卡片（`settingsCardRendered: true`），点击「开启通知权限」触发系统权限弹窗，通过 `uiautomator` 定位弹窗 Allow 按钮 + 模拟器内 `input tap` 点击（`permissionGrantMethod: "os_permission_dialog_input_tap"`），复核 `statusAfterPermission.permissionEnabled: true`。截图 `android-notif-01-settings-card.png`（通知设置卡）已人工查看。
2. **`notifications.postLocal` 到达与点击深链**：调桥 `postLocal` 返回 `{ posted: true }`；通知同时出现在系统通知栏 XML（`notificationVisibleInShadeXml: true`）和 `dumpsys notification --noredact`（`notificationVisibleInDumpsys: true`）中。展开通知栏截图 `android-notif-02-shade-notification.png` 已人工查看，确认显示研笺图标、标题 `研笺收件箱有新候选` 与数量正文；模拟器内 `input tap` 真实点击通知后 WebView `location.hash` 变为 **`#inbox`**（`notificationTapTargetHash: "#inbox"`），截图 `android-notif-03-tap-opened-inbox.png` 已人工查看为收件箱页。
3. **`AlarmManager` 每日提醒调度、杀进程/强停恢复、真实到点触发与取消**：
   - `setDailyReminder({ enabled: true, hour, minute })` 返回 `{ scheduled: true, reminderMode: 'alarm' }`；`dumpsys alarm` 活动闹钟行 `Alarm{...` 精确确认存在（`alarmInDumpsysOnSet: true`，不按历史统计区误判）。
   - 后台回收路径：`HOME` + `am kill` 确实杀死 App 进程（PID 消失），而闹钟保留（`backgroundAmKillRemovedProcess: true`、`alarmSurvivesAmKill: true`），重开后 `status` 仍为 `scheduledDaily: true`。
   - 系统 `force-stop` 语义边界（如实记录）：`am force-stop` **确实清除了闹钟**（`alarmClearedBySystemForceStop: true`，Android 系统设计如此）；随后重新启动 App，`MainActivity` 启动幂等恢复逻辑自动重排闹钟（`alarmRestoredAfterForceStopRelaunch: true`），开机 `BOOT_COMPLETED` receiver 亦已声明与重排。
   - **真实系统触发**：排到临近整分钟（实测 `17:14`），真实等待系统 `AlarmManager` 触发，在 `dumpsys notification` 中匹配到每日提醒通知（标题 `研笺每日提醒` / 正文 `打开研笺快速过目新候选`，`dailyFiredBySystemAlarmManager: true`），且接收后已自动重排次日闹钟（`dailyRearmedForNextDay: true`）；随后 `setDailyReminder({ enabled: false })` 取消成功，`scheduled: false` 且活动闹钟消失（`alarmRemovedAfterCancel: true`）。**截图说明（诚实标注）**：`android-notif-04-daily-fired.png` 画面拍到的已是 App 收件箱页而非通知栏，因此每日触发结论**依据 `dumpsys notification` 文案匹配与重排状态**，不把该图冒充通知栏截图。
4. **协调器同步新候选 → 默认数量文案、不含隐私标题**：
   - 用 PAT 连接 QA 测试私库成功，`localStorage` 连接锁精确为 `{ ownerRepo: '<QA 测试私库>', branch: 'main', expectedRepoId: <QA_REPO_ID> }`。
   - 基线同步后用 `buildShareCandidate` 向 **QA 测试私库**写入带隐私标记 `notif-privacy-marker-1798276533590` 的新候选 `inbox/2026-12-26-agent-share-s6fe6ad.json`，触发同步后候选标记在收件箱可见（`syncCandidateVisibleInInbox: true`，截图 `android-notif-05-inbox-after-new-candidate-sync.png` 已查看显示收件箱与候选 URL）。
   - 通知栏收到标题 `研笺收件箱有新候选`、正文 **`有 7 条新候选待过目（当前共 7 条待审）`**（`syncNotificationBodyMatched`），**不含隐私标记**（`privacyMarkerAbsentFromSyncNotification: true`）。正文 N=7 的来源如实说明：协调器持久化基线是在 PAT 拉取这批远端候选前建立的（初始本地待审为 0），基线后首个非冷却窗口的同步完成时按 `pending - base.pending` 净增汇总发一条计数通知（随后基线更新、冷却 60s 防刷屏），不是伪造「精确单条 +1」。
5. **正式私库零写入**：测试前后 `<正式数据私库>` `main` HEAD 均为 `96b752d593293b1799d9c47c92db8250ddebd6e2`（`formalRepoUnchanged: true`）。测完临时 AVD `YanjianMobileQA_API36` 已删除、`adb devices` 为空。

### 8.2 iOS 专用模拟器实测（`YanjianMobileQA-iPhone`，UDID `AE8BC196-BD52-4EAB-B7CB-234FB7531807`）

- **方法（零 Mac 鼠标键盘、未用模拟远程 push 冒充本地通知）**：先全新卸载并 `simctl install` 含通知的 QA `.app`（`build-ios-sim.mjs --qa`，`YANJIAN_QA_DRIVER` 只在 `--qa` 包编译），再跑独立 UI 测试 bundle `scripts/qa/ios-uitest/YanjianNotifUITests.xcodeproj` 的 XCUITest（由 `testmanagerd` 在模拟器内部发送真实触摸/滑动/点击 SpringBoard，**不发任何 Mac `CGEvent` 或 System Events 键盘事件**；全程 `simctlPushUsed: false` 未用 `simctl push`，也未写 plist 伪造权限）。`xcodebuild test` 结果 **TEST SUCCEEDED**：`testLocalNotificationsPermissionDeliveryDailyTapAndPersistence` **passed (62.293 seconds)**。汇总在 `test-results/mobile-qa/ios-notif-qa-results.json`。权限授权方式：XCUITest 点 React「开启通知权限」按钮 → 在 SpringBoard 上找「允许」按钮显式 `.tap()`（`allowTaps=1`）→ 原生 `getNotificationSettings` 确认 `permissionEnabled: true`。
- **权限与初始状态**：初始 `permissionEnabled: false, scheduledDaily: false, reminderMode: "calendar", pendingIds: [], deliveredIds: []`；授权后卡片显示「系统通知权限：已开启」（截图 `ios-notif-01-permission-granted.png` 已人工查看）。
- **本地通知真实调度与触达、前台 banner delegate**：`notifications.postLocal` 使用 **`UNTimeIntervalNotificationTrigger(timeInterval: 3.0, repeats: false)`**（3 秒间隔保证后台切换稳定，不用 `0`/立即触发抢跑）。提交后立即查 `pendingIds` 含 `ios-xc-fg`（调度成功），3.6 秒后系统 `deliveredIds` 包含它（系统真实送达）；原生日志 `17:35:14.547 YanjianMobile[20225:f52d0f] YanjianNotify willPresent id=ios-xc-fg` 证明前台 delegate `willPresent`（`[.banner, .list, .sound]`）真实运行。
- **真实点击系统通知路由到 `#inbox`**：先在 `#settings` 页发正文为 `点按验证深链跳转专用测试` 的本地通知 `ios-xc-tap` 并进入后台，XCUITest 在 SpringBoard 找到屏幕顶部可见的系统通知横幅并真实 `.tap()`：
  - 原生日志精确时序（PID 20225，通过轮）：`17:35:23.123 YanjianNotify didReceive id=ios-xc-tap` → `17:35:23.169 YanjianNotify routed target=#inbox`；
  - WebView `location.hash` 变为 **`#inbox`**（标记 `NOTIF_QA_HASH_AFTER_TAP=#inbox`）。
  - 截图核对（均已人工 ReadMediaFile 查看）：`ios-notif-02-banner-before-tap.png`（由原 `notification-center` 文件名**重命名纠正**，画面实际是**主屏幕顶部弹出的系统通知横幅**：`研笺收件箱有新候选` / `点按验证深链跳转专用测试` / `现在`，XCUITest 随后点击的正是这条横幅；**不写成下拉通知中心列表截图**）；`ios-notif-03-after-tap-inbox.png` 显示点击后进入收件箱（底部「收件箱」高亮、`QA Candidate Alpha` / `QA Candidate Beta` 卡片可见）。
- **每日提醒 `UNCalendarNotificationTrigger(repeats: true)`（id `yanjian.daily.reminder`）持久化、真实日历触发与取消**：开启每日提醒并设定临近分钟后执行 `app.terminate()` + `app.launch()` **真实终止重开 App**，`status` 返回 `scheduledDaily: true` 且 `pendingIds` 仍含 `yanjian.daily.reminder`（标记 `NOTIF_QA_DAILY_AFTER_RELAUNCH_SCHEDULED=Optional(1)`、`NOTIF_QA_DAILY_PERSIST_OK`）；等到整分钟系统日历触发器真实触发，原生日志 `17:36:00.039 YanjianMobile[20280:f530f5] YanjianNotify willPresent id=yanjian.daily.reminder` 且 `deliveredTargets` 对应值为 `#inbox`（`NOTIF_QA_DAILY_FIRED_TARGET=#inbox`、`NOTIF_QA_DAILY_FIRED_OK`）；`setDailyReminder(enabled: false)` 取消成功（`NOTIF_QA_DAILY_CANCEL_OK`）。注：`ios-notif-qa-results.json` 的 `nativeUnifiedLogLines` 汇总列表还混有早先失败重试轮旧 PID 的行，此处引用的 4 行全部是本轮通过轮（`17:35:14`、`17:35:23`、`17:36:00`）的日志。
- **非 QA 包 QA 端点关闭验证**：`node scripts/build-ios-sim.mjs`（不带 `--qa`）输出 `qa=false, qaEndpointCompiledIn=false`，全新安装启动后 `POST /__qa_eval__` 实测返回 **HTTP 405**、`GET /index.html` 返回 200，截图 `ios-nonqa-070-verify.png` 收件箱正常渲染（已人工查看）。测试结束后专用模拟器已 `simctl shutdown` 保留（未删）。

### 8.3 鸿蒙模拟器实测（`Pura 70`，HarmonyOS 7 / API 26，显式 `-t 127.0.0.1:15555`）

- **包与签名（标准脚本未改）**：`DEVECO_SDK_HOME` 指向 DevEco SDK，QA 环境变量 `YANJIAN_QA_REPO` / `YANJIAN_QA_REPO_ID` 打 `dist-mobile` 后 `node scripts/build-harmony-hap.mjs`（hvigorw）真编译，再用**原样未改**的 `scripts/sign-harmony-local.mjs` 离线本地 CA 签名出 `/tmp/yj-hm-070-qa-signed.hap`。`module.json5` 最小权限声明为 `ohos.permission.INTERNET` + `ohos.permission.PUBLISH_AGENT_REMINDER`（已纳入 `check-mobile-project.mjs` 白名单门禁）。
- **驱动方式（零 Mac 鼠标键盘、零物理设备）**：先 `hdc list targets` 核对含 `127.0.0.1:15555` 后，每条 `hdc` 都显式带 `-t 127.0.0.1:15555`；`bm uninstall -n app.yanjian.mobile` 全新安装并 `aa start` 启动。自动化全程用设备内 `uitest dumpLayout` 读无障碍树坐标 + `uitest uiInput click/swipe/longClick/keyEvent`（在模拟器内部注入触摸/按键，不碰 Mac 光标键盘）+ `snapshot_display` 截图 + `hilog -x` 日志。可复用助手脚本已入库：`scripts/qa/harmony-notif-verify.py`（`--self-check` 自检通过）。
- **权限申请与授予（通过）**：全新安装初始 `status` 为 `perm=false`，设置卡显示「系统通知权限：未开启」；模拟器内点击「开启通知权限」弹出真实系统权限框 **`允许“研笺”向你发送通知？`**（按钮 `不允许` / `允许`，截图 `harmony-notif-01-permission-dialog.jpeg` 已查看），模拟器内点击「允许」后 `notificationManager.isNotificationEnabled()` 返回 true，卡片变为「系统通知权限：已开启」（截图 `harmony-notif-02-permission-granted.jpeg`）。

#### 8.3.1 `reminderAgentManager` 代理提醒实测结果：返回 `1700002`（受 `ReminderControl` 配额限制，未冒充成功）

- **调用与真实返回**：打开「每日定时提醒」（默认 `9:00`）调用 `reminderAgentManager.publishReminder`（`ReminderRequestAlarm`、`daysOfWeek: [1..7]`、`wantAgent: { pkgName: 'app.yanjian.mobile', abilityName: 'EntryAbility', parameters: { targetHash: '#inbox' } }` 结构），返回 **`BusinessError` code = `1700002`（SDK `.d.ts` 定义：`The number of reminders exceeds the limit.`）**；而 `reminderAgentManager.getAllValidReminders()` 查询接口本身**正常可用**（成功返回数组、不抛错）。
- **根因（三重实测铁证，不是猜测）**：
  1. **系统服务日志直接给出配额为 0 的拒绝原因**（PID 761 `foundation` 进程）：
     - `12-26 17:53:42.408 W C01203/foundation/Ans: ReminderControl app.yanjian.mobile, notification not allowed.`
     - `12-26 17:53:42.408 W C01203/foundation/ANS_REMINDER: The number of reminders exceeds the limit[0].`
     即鸿蒙系统 **`ReminderControl` 管控策略**对未列入华为官方代理提醒白名单的普通三方应用把有效配额设为 **`0`（`limit[0]`）**，所以即使只发 1 条也报「数量超上限 `1700002`」（与 Flutter 鸿蒙社区对 `flutter_local_notifications` 的公开实测结论一致：代理提醒白名单/配额需官方审批）。
  2. **权限本身已授予，不是 `201` 权限拒绝**：`hdc shell atm dump -t --token-info -b app.yanjian.mobile` 显示 `ohos.permission.PUBLISH_AGENT_REMINDER` 的 **`grantStatus: 0`、`grantFlag: 4`（已授予）**（`PUBLISH_AGENT_REMINDER` 在 SDK `PermissionDefinitions.json` 中虽为 `availableLevel: normal`、`grantMode: system_grant`，但带 `provisionEnable: true` 且系统侧另有 `ReminderControl` 配额控制）。
  3. **`.p7b` profile 字段对照实验 + 参考 LifeLog 源码/文档后最终实锤（2026-12-26 晚补充实测）**：在 `/tmp` 临时签了对照 HAP（仓库 `scripts/sign-harmony-local.mjs` 本身未改），分别测试：① `permissions.restricted-permissions` 加 `PUBLISH_AGENT_REMINDER`；② `acls.allowed-acls` 加该权限；③ 参考 LifeLog `docs/HARMONYOS-TESTING.zh-CN.md` 的排查结论，把 **`app-services-capabilities: { "com.huawei.service.notification.agentreminder": {} }`** 写进 profile JSON（本地 `hap-sign-tool sign-profile` **签名通过且 JSON 确实嵌进 `.p7b`**）后重新签名安装。结果前两种写法仍报 `1700002`，而第三种（带正确 `app-services-capabilities` 的本地离线签）系统明确打印 **`E C01203/foundation/Ans: VerifyCloudCapability failed. uid = ... capability = reminder_capability.`**，随后照旧报 `ReminderControl ... notification not allowed` 与 `limit[0]` 并返回 `1700002`。
  - **最终精确根因**：`PUBLISH_AGENT_REMINDER` 的授予由 Profile 的 `app-services-capabilities["com.huawei.service.notification.agentreminder"]` 控制，系统执行 `publishReminder` 时会调 `VerifyCloudCapability` 做**华为云签发能力校验**——本地 OpenHarmony `localSign` 签出的 `.p7b`（`issuer: pki_internal`）不在华为签发链上，所以**在鸿蒙 7 商用模拟器上本地离线签也拿不到代理提醒配额**，与是否手写该 JSON 字段无关。对照 LifeLog 本机 `~/.ohos/config/` 里真实可用的 `.p7b`（`issuer: app_gallery`、`bundle-name` 为 LifeLog 包名、确实含 `{"com.huawei.service.notification.agentreminder": {}}`，由华为后台「开放能力管理 → 代理提醒」审核通过后手动创建调试 Profile 生成）：LifeLog 用那份华为 Profile 重签后日志为 `VerifyCloudCapability success`，`aa force-stop` 强杀与重启手机后系统仍准点弹出代理提醒（见其 `HARMONYOS-TESTING.zh-CN.md` 验收表）。注意该 `.p7b` 绑定 LifeLog 包名、LifeLog 证书与指定设备 UDID，**不能直接套给 `app.yanjian.mobile`**。研笺鸿蒙要走原生系统代理提醒，需 owner 在自己华为开发者账号下为 `app.yanjian.mobile` 开通「开放能力管理 → 代理提醒」并手动下载含该能力的调试 `.p7b`（真机 UDID 绑定；模拟器若要装绑 UDID 的 Profile 也需把模拟器 UDID 注册进 Profile）。

#### 8.3.2 鸿蒙已验证可用的兜底：存活期本机定时器 `app-timer-fallback`（已实测真实到点触发 + 通知点击深链 + 取消）

- **槽位改进（参考 LifeLog PR #46 实测修复，已落地并验证）**：LifeLog 文档记录过「提醒误用静默渠道导致通知进不了通知中心、状态栏无图标，改为 `SERVICE_INFORMATION` 解决」。对照检查研笺初版 `NotifyBridge` 发现 `NotificationRequest` 未设 `notificationSlotType`：实测系统 `NotificationParserFactory` 日志里默认槽位为 `slotType: 65535`，且 **`isShowStatusBarIcon: false`、`isSoundEnable: false`、`isVibrationEnable: false`、`remindFlags: 0`**（无声无振动无状态栏图标，且通知被折叠在通知中心「更多通知」分组下）。现已在 `NotifyBridge` 中统一补上：本地通知 `notificationSlotType: notificationManager.SlotType.SERVICE_INFORMATION`、提醒请求 `slotType: notificationManager.SlotType.SERVICE_INFORMATION`，并参考 LifeLog `publishVerified` 做法在 `publishReminder` 返回后用 `getAllValidReminders()` 按 `reminderId` **和** `notificationId` 双重回读核验（读不到视为未确认并走兜底）。
- **槽位修复后实测证据**：在全新安装的本地签名包上重新排临近分钟兜底触发，App 按 `keyEvent Home` 退到后台（进程存活），在目标整分钟 `20:45:00.219` 真实触发 `fallbackTimer fired posted=true`，系统 `NotificationParserFactory` 日志变为：**`slotType: 2`、`category: 40`、`isShowStatusBarIcon: true`、`isSoundEnable: true`、`isVibrationEnable: true`、`remindFlags: 59`**（对比修复前 `remindFlags: 0`、三项全 false），通知直接显示在通知中心顶部列表（不再归入「更多通知」），截图 `test-results/mobile-qa/harmony-notif-svc-slot-shade.jpeg`（gitignored）已人工查看确认蓝色高亮通知卡正常展示。修复后 `npm run verify` 重跑全绿。
- **实现**：`NotifyBridge` 在 `publishReminder` 抛错（如 `1700002`）或未通过回读核验时自动降级排一个进程内 `setTimeout` 定时器（小时/分钟与开关持久化在 preferences），到点调用 `notificationManager.publish` 发本地文本通知（标题 `研笺每日提醒`、正文 `打开研笺快速过目新候选`、`wantAgent` 携带 `targetHash: '#inbox'`）并自动重排次日；`status()`、`EntryAbility.onForeground()` 都会幂等调用 `rearmFallbackIfNeeded` 恢复兜底定时器。降级时桥返回 `{ scheduled: true, reminderMode: 'app-timer-fallback', detail: '1700002' }`（`reminderMode` 在 TS 类型中是非空 `string`，前端状态栏与详情如实展示）。
- **实测触发与深链证据**：
  - 用设置页 `spinButton` 设定 `17:59` 后，日志精确记录 `17:57:53.399 ... YanjianNotify: fallbackTimer armed=true hour=17 minute=59`（`07` 取消截图里输入框仍保留持久化值 `17` : `59` 可佐证）；随后按 `Back` 让 App **退到后台桌面（进程 PID `16776` 仍存活）**，等到 **`17:59:00.225` 真实到点**：日志 `YanjianNotify: [a92ab58fe41faf9 0 0]fallbackTimer fired posted=true`。
  - 在模拟器内从顶部下滑拉开系统通知中心，出现研笺真实通知卡：`Row` 文本 **`研笺每日提醒, 刚刚, 打开研笺快速过目新候选`**（研笺图标 + 标题 + 正文，截图 `harmony-notif-05-shade-daily-notification.jpeg` 已人工查看确认；hilog 摘要保存在 `harmony-notif-hilog-evidence.txt`）。
  - 用 `uitest uiInput click` 点击这条通知 → `wantAgent` 拉起前台 `EntryAbility`（`sceneboard NC` 日志记录通知 `62001` 点击消费移除），Web `location.hash` 从离开前的设置页路由到 **`#inbox`**（落在收件箱页，截图 `harmony-notif-06-after-tap-inbox.jpeg` 已人工查看）。
  - 点开关取消每日提醒后重新进入设置触发 `status()` 复核：checkbox 未勾选、`定时状态：未排上每日提醒 · 原生模式：agent-reminder`、`已关闭每日定时提醒`（截图 `harmony-notif-07-daily-cancelled.jpeg` 已人工查看，`clearTimeout` 与 preferences `dailyEnabled=false` 均生效）。
  - **默认开启/排上时的卡片如实展示**：截图 `harmony-notif-03-agent-fallback-armed.jpeg` 已人工查看，清晰显示 `每日定时本地提醒` 已勾选、`允许在通知正文显示候选标题` **默认未勾选**、`定时状态：已排上每日提醒 · 原生模式：app-timer-fallback`、`原生详情：1700002` 及降级说明文案。
  - **兜底能力边界（必须诚实告知用户）**：`app-timer-fallback` 依赖 JS 定时器，**只在 App 进程存活（前台或未被系统冻结/回收的后台）期间有效**；App 被系统杀掉进程后它**不能保证**像系统级代理提醒那样到点唤醒（重新打开 App 或回前台会立即恢复排程）。若需进程被杀后仍由系统准时唤醒的代理提醒，须向华为申请 `ReminderControl` 官方白名单配额。Android（`AlarmManager`）与 iOS（`UNCalendarNotificationTrigger`）的定时由系统服务持有，不受此限制。
- **补充鸿蒙截图说明**：曾产出一张 `harmony-notif-04-fallback-time-set.jpeg` 因截图前连按两次 `Back` 已退回桌面（画面是桌面壁纸而非设置页），已从证据目录删除，避免误当设置界面证据。

#### 8.3.3 鸿蒙 `notifications.postLocal` 与协调器同步新候选端到端（QA 测试私库）

- 设置页通过「方式二：粘贴 Fine-grained Token」用 `gh auth token`（仅进程内存传给模拟器内 `uitest` 输入，不打印不落盘）点「验证并保存连接」→ 显示「已验证仓库权限并连接成功！」（QA 编译期锁与 `qa-guard` 强制只连 `<QA 测试私库>` / `repoId <QA_REPO_ID>`）。
- 先做基线同步拉入远端候选，再用 `buildShareCandidate` 向 QA 测试私库上传含隐私标记 `hm-postlocal-secret-marker-1798279379` 的新候选文件 `inbox/2026-12-26-agent-share-s81e3a5.json`，点击收件箱顶部「立即同步」：
  - 协调器净增 +1 触发桥调用，原生日志精确记录 **`12-26 18:03:11.657 ... YanjianNotify: [a92ab790df94c84 0 0]postLocal ok key=new-candidates`**；
  - 拉开系统通知中心可见通知 **`研笺收件箱有新候选`** / **`有 1 条新候选待过目（当前共 10 条待审）`**（精确净增 1 条、只含数量摘要、**隐私标记不在通知文本中** `markerAbsentInShade: true`，截图 `harmony-notif-08-new-candidate-shade.jpeg` 已人工查看）；
  - 深链验证：先退回 App 切到设置页（非收件箱页），再拉开通知中心点击该 `研笺收件箱有新候选` 通知（`Row` bounds `[54,685][1202,905]`）→ 成功路由回收件箱（`landedOnInbox: true`，可见候选 URL 卡片，截图 `harmony-notif-09-postlocal-tap-inbox.jpeg` 已人工查看）。
- **正式私库与安全核验**：前后 `<正式数据私库>` `main` HEAD 均为 `96b752d593293b1799d9c47c92db8250ddebd6e2`（零写入）。汇总 JSON 在 `test-results/mobile-qa/harmony-notif-results.json`（含 `macMouseOrKeyboardEventsSent: false`、`physicalDevicesTargeted: false`）。测试结束后清理设备 `/data/local/tmp` 临时文件并执行 `Emulator -stop "Pura 70"` 正常关机（`hdc list targets` 为 `[Empty]`，无模拟器进程残留；`Pura 70` 实例与镜像按既定策略保留）；随后已在非 QA 环境变量下重跑 `npm run mobile:web:build` 恢复非 QA `dist-mobile`。

### 8.4 通知阶段新踩坑速查（接 §7 表格继续看，全部实测踩过）

| 平台 | 现象 | 根因 | 解法与防复发做法 |
| --- | --- | --- | --- |
| Android | `dumpsys notification` 里搜不到中文标题/正文，只看到 `String [length=12]` | Android 11+ `dumpsys` 默认对字符串脱敏（redact） | 必须加 `dumpsys notification --noredact` 才能看到明文文案做断言 |
| Android | 按 `dumpsys alarm` 全文 `includes` 判断闹钟是否存在，取消后还误判「未取消」 | `dumpsys alarm` 输出含历史触发统计/过去 alarm 记录区块 | 只匹配活动闹钟区以 `Alarm{` 开头的行（正则提取 `Alarm{...}` 块再匹配包名/时间） |
| Android | 以为杀后台闹钟都会被清，或以为 `am force-stop` 后闹钟还在 | `HOME` + `am kill` 只回收进程、保留 AlarmManager 闹钟；但系统 **`am force-stop` 明确会清除该包全部闹钟与已发通知**（Android 平台语义） | 分别测试两条路径；App 启动与 `BOOT_COMPLETED` 时幂等重排闹钟兜底 `force-stop` 重开场景；不用 shell `kill -9` 冒充普通后台回收（`adb shell kill -9` 对 App 常报 `Operation not permitted`，且 `pidof` 无进程返回 exit 1 会让 `execFileSync` 抛异常，需容错处理） |
| Android | `am broadcast` 触发我们的 receiver 报 `SecurityException` 或系统 log `Permission Denial: ... is not exported` | Manifest 中 receiver `android:exported="false"` 时 shell uid 不能显式发广播启动它 | 不依赖 shell 假广播验收，改为真实等待 `AlarmManager` 系统 PendingIntent（以 App 自身 uid 发出）触发 receiver 的真实链路 |
| Android | 收件箱「立即同步」按钮按 `textContent.includes('立即同步')` 没点中，候选一直没拉下来，误判协调器不发通知 | 收件箱顶部同步按钮是**纯图标按钮**，`textContent` 为空，可访问名称在 `aria-label="立即同步"` 上 | QA 脚本统一兼容按 `[aria-label="立即同步"]` 或 `getAttribute('aria-label')` 匹配同步按钮；提交前断言同步后候选标记已在 DOM 可见再查通知 |
| Android | 测试全部通过后 Node 脚本进程永不退出，直到 Bash 超时 | CDP 的 `WebSocket` 连接在 `end` 时未关闭，保持事件循环活跃 | `finally { c.close(); }` 显式关闭 WebSocket 并 `forward --remove` 清理端口转发 |
| Android | `assembleRelease` 卡在 `lintVitalAnalyzeRelease` 超 5 分钟；`~/.gradle` 在会话中途被外部清理导致构建链断掉 | ① AGP release 默认 `lintVitalRelease` 拉模型阻塞；② 外部清理（非本任务脚本删除）导致 Gradle 用户缓存消失 | ① release 脚本已固化 `-x lintVitalRelease`；② 从 `services.gradle.org` 官方下载 `gradle-8.14.3-bin.zip` 并对照官方 `.sha256` 校验后解压到 `/tmp/yj-gradle-dist`，构建传 `GRADLE_BIN` 与独立 `GRADLE_USER_HOME`（`/tmp/yj-gradle-home`），7–15 秒恢复编译 |
| iOS | XCUITest 报 `-Runner.app/PlugIns/.xctest` 重名复制冲突（Multiple commands produce ...） | `project.yml` 里给独立 UI 测试 target 配了空字符串 `TEST_HOST`/`TEST_TARGET_NAME`/`BUNDLE_LOADER` | 独立 `bundle.ui-testing` 跑 SpringBoard 级自动化时**省略这三个键**，只设 `PRODUCT_NAME: "$(TARGET_NAME)"`；Xcode 工程含手写 `xcshareddata/xcschemes/*.xcscheme` 保证 `-scheme` 稳定可用 |
| iOS | Swift 编译报 `'async' call in an autoclosure that does not support concurrency` 或 `value of type 'UNNotificationRequest' has no member ...` | ① 在 `\|\|` 运算符右侧写了 `await ...`（`\|\|` 自动闭包不支持 async）；② `deliveredNotifications()` 返回的是 `[UNNotification]`，要取 `.request.identifier` 而非 `.notification.request` | 先 `let flag = await ...` 赋给局部常量再做 `\|\|` 组合；已送达通知统一用 `n.request.identifier` / `n.request.content.userInfo` 读取 |
| iOS | 新建 `NotificationBridge.swift` 后 `xcodebuild` 报 `cannot find 'NotificationBridge' in scope` | 只加了文件，漏在提交的 `YanjianMobile.xcodeproj/project.pbxproj` 里登记 Sources 引用 | 已把 `NotificationBridge.swift` 正确补进 `project.pbxproj` 四段（PBXBuildFile/PBXFileReference/group/Sources phase），并在 `scripts/check-mobile-project.mjs` 的 `checkIosProject` 增加 **`Sources/` 下每个 `.swift` 文件都必须在 `project.pbxproj` 中出现** 的硬检查 + 单测，杜绝以后漏登 |
| iOS | 权限弹窗刚弹出来就被脚本「找不到按钮」地提前关掉了，权限状态反而没变成允许 | XCTest 内置 **system alert interruption monitor** 会在 `exists`/`waitForExistence` 等查询触发时自动抢先处理弹窗 | 不依赖脆弱的默认弹窗轮询：在 SpringBoard `buttons` 中精确找「允许」/`Allow` 显式 `.tap()`（并记录 `allowTaps=1`），随后轮询桥 `notifications.status` 直到 `permissionEnabled === true` 再断言，兼容被处理器提前消费的情形 |
| iOS | WebView 里按钮明明 `exists == true` 直接 `.tap()` 却没反应；或 `app.buttons['开启通知权限']` 在屏外点了空 | WebView 可访问性树对滚出屏幕的按钮仍报 `exists=true`，XCTest 直接 tap 其中心坐标会落在别的遮挡位置；页面长列表的「全屏」元素 frame 中心甚至落在屏外 | 先经 QA 回环 `evaluateJavaScript` 对目标元素执行 `scrollIntoView({ block: 'center' })`，读取 `getBoundingClientRect()` 换算屏幕归一化坐标后用 `app.coordinate(withNormalizedOffset: CGVector(dx:...)).tap()`（由 `testmanagerd` 在模拟器内发真实触摸，仍不碰 Mac 鼠标） |
| iOS | 测试本地即时通知时，还没切到后台通知就触发了，导致后台横幅/点击分支没走到 | `press(.home)` 动画耗时超过 1 秒，`UNTimeIntervalNotificationTrigger(timeInterval: 1.0)` 在切后台完成前触发，走了前台 `willPresent` 分支 | 触发延迟改为 **3 秒**，并在提交后 `app.wait(for: .runningBackground, timeout: ...)` 确认已进入后台再等待触发；同时前台 `willPresent` 也显式保留 `[.banner, .list, .sound]` 供单独验证 |
| iOS | 想从屏幕顶部 `dx: 0.45` 下拉打开通知中心，结果落在灵动岛/状态栏交互区打不开或变成横幅收起；另外纠结如何获取「点通知列表项」的证据 | 灵动岛区域手势被系统拦截；从非稳定下拉起点拉通知中心成功率低 | 放弃把「下拉通知中心列表手势」当唯一证据：App 在后台触发本地通知时 SpringBoard 会弹出**可见的系统通知横幅**，XCUITest 直接在 SpringBoard 定位该横幅并 `.tap()`，同样走完整的系统 `didReceive` 回调与 `wantAgent`/`userInfo` 路由（已用 `didReceive id=ios-xc-tap` + `routed target=#inbox` + `location.hash=#inbox` 闭环验证）。另注意 `simctl push` 只能模拟**远程 APNs payload**，**严禁**用它冒充本地通知测试（本方案 `simctlPushUsed: false`） |
| 鸿蒙 | `hilog -x -z 200` 报 `Mutlti commands can't be used in combination [CODE: -31]`；`hilog -x -T YanjianNotify` 偶发一行输出都没有 | ① `hilog` 的 `-x`（非阻塞退出）与 `-z`（tail 条数）**互斥**；② `-t` 是日志**类型**（`app/core/init`），不是 tail；③ 频繁大流量读取或带 `-T` 组合时模拟器 hilog 偶发空返回 | 统一用纯 **`hilog -x`** 拉到本地再 `grep`/`filter`（可加 `> 本地文件` 中转避免单次管道异常），不要用 `-z`/`-t` 混参 |
| 鸿蒙 | `uitest dumpLayout` 里找不到刚看过的按钮或底部文字（`通知与提醒` 卡明明在页内）；或点按钮坐标落在底部导航栏上没反应 | ArkWeb 导出的无障碍节点只含**当前视口及近屏已挂载节点**，滚出视口很远的 DOM 节点不在 JSON 中；底部固定导航覆盖 `y=2488..2666`，`bounds` 若与导航重叠，导航会拦截点击 | 找不到目标先 `uitest uiInput swipe` 滚动一段再**重新 dumpLayout 取最新坐标**（不可复用滚动前缓存坐标）；点元素前确保目标中心 `y < 2380`，避免与底部固定导航（y≥2488）重叠 |
| 鸿蒙 | 用 `uitest uiInput inputText` 或先 `keyEvent 2055` 退格再 `text` 修改「提醒小时/分钟」`<input type="number">`，值不变、变成三位数或报校验失败 | React **受控输入框**：清空成 `''` 时 `onChange` 里写了 `if (e.target.value !== '')` 跳过更新，`settings.hour` 不变，React 受控机制立即把 DOM 值**回填为旧值**（所以退格删不掉 `9`）；随后光标在 `9` 后插入 `17` 变成 `917`（`>23` 触发越界校验抛错保留原值）；而 `inputText` 命令对 `<input type=number>` 也常只弹键盘不提交文本 | 可靠的纯模拟器内输入流程：`uitest uiInput longClick <x> <y>` 长按数字框 → 等新布局里出现原生选择菜单 `SelectMenuButtonText` **`全选`** 并点击它 → 执行 `uitest uiInput text <val>` 一次性提交完整字符串替换选区（如 `17`、`59`）→ 读回 `spinButton` 的 AX 文本（格式是 `'17, 提醒小时'` 逗号前缀，解析整数核对等于目标值）。关键盘注意 `Back` 按一次只关键盘，**按两次会把 App 退回桌面**（可用于切后台测试，别误当页面内操作） |
| 鸿蒙 | `reminderAgentManager.publishReminder` 报 `1700002` 且字面提示「数量超限」，让人误以为是代码重复注册或 `.p7b` 没给权限 | 鸿蒙商用 `ReminderControl` 策略给非白名单三方应用的代理提醒配额是 **`limit[0]`**，官方文档把配额耗尽/为 0 统一映射到 `1700002` | 不要盲信 `1700002` 字面意思去加 `cancelAllReminders` 重试：先看 `foundation/Ans` 的 `ReminderControl ... notification not allowed` + `ANS_REMINDER ... limit[0]`，再用 `atm dump -t --token-info -b <bundle>` 核对 `grantStatus: 0`；确认是配额管控后走 `app-timer-fallback` 兜底并如实告知用户进程存活边界，绝不把未发布成功的 `reminderAgentManager` 写成已测通过 |
| 鸿蒙 | 按字面提示以为是 ACL/受限权限问题，去改 `.p7b` 的 `restricted-permissions` 或 `allowed-acls`，或者把 `app-services-capabilities` 写进本地自签 `.p7b` 重签 | 代理提醒能力既不归 `restricted-permissions` 也不归 `allowed-acls` 管，而是 Profile `app-services-capabilities` + **`VerifyCloudCapability` 华为云签发校验**：本地 `localSign`（`pki_internal`）即使写对字段，系统日志也直接报 `VerifyCloudCapability failed ... capability = reminder_capability` | 参考 LifeLog `docs/HARMONYOS-TESTING.zh-CN.md` 的现成排查结论：先在 `.p7b` 里解析 JSON 核对 `app-services-capabilities` 与 `issuer`（用 `json.JSONDecoder().raw_decode` 解析避免手工切括号截断），确认必须是华为 `app_gallery` 签发的 Profile（后台开放能力审核通过后手动建调试 Profile、绑包名/证书/UDID），本地离线包直接走 `app-timer-fallback` 兜底 |
| 鸿蒙 | 本地通知能 `publish` 成功，但被折进通知中心「更多通知」下面，无声、无振动、无状态栏图标，横幅也不弹 | `NotificationRequest` 未指定 `notificationSlotType`，落到默认低级别槽位（`slotType: 65535`、`remindFlags: 0`、`isSoundEnable: false`、`isShowStatusBarIcon: false`） | 在 `NotificationRequest` 上显式设 `notificationSlotType: notificationManager.SlotType.SERVICE_INFORMATION`，`ReminderRequest` 上设 `slotType` 同名槽位（LifeLog `Reminders.ets` 与 PR #46 的实测解法），发布后用系统 `NotificationParserFactory` 日志核对 `slotType: 2`、`isShowStatusBarIcon: true`、`isSoundEnable: true`、`remindFlags: 59` |

---

## 9. 三端跨 App 分享面板与本地通知补齐实测（`0.7.0` 本地源码，2026-12-26）

> 本节全部为本地实现与专用模拟器实测，测试在本地完成，随后经 owner 拍板随 `v0.7.0` 提交发布（Pages 与 Worker 未部署更新）。三端投递测试只写长期保留的 QA 测试私库 `<QA 测试私库>`（`repoId = <QA_REPO_ID>`，三重 QA 护栏），正式私库 `<正式数据私库>` 前后 HEAD 保持 `96b752d593293b1799d9c47c92db8250ddebd6e2` 零写入。全程物理手机零命令零触碰、零 Mac 鼠标移动/点击或键盘模拟事件。

### 9.1 iOS 原生 Share Extension（`YanjianShare`）实现与 Safari 分享面板端到端实测

- **架构与工程**：
  - 新增 Share Extension target `YanjianShare`（`bundle id = app.yanjian.mobile.ShareExtension`，源码目录 `apps/mobile/ios/ShareExtension/`：`ShareViewController.swift`、`Info.plist`、`Share.entitlements`），扩展 `CFBundleDisplayName` 为 **`研笺`**，`NSExtensionPointIdentifier = com.apple.share-services`，`NSExtensionActivationRule` 支持 `NSExtensionActivationSupportsWebURLWithMaxCount: 1` 与 `NSExtensionActivationSupportsText: true`（Safari 分享网页链接第一屏即可匹配）。
  - **共享队列（主 App 与扩展共用同一份源码）**：`apps/mobile/ios/Sources/ShareQueueStore.swift` 同时编进 `YanjianMobile` 与 `YanjianShare` 两个 target，使用 App Group **`group.app.yanjian.mobile`** 容器文件 `yanjian-share-queue-v1.json`，基于 POSIX `flock` 跨进程文件锁 + `Data.write(.atomic)` 原子读写，URL 去重、上限 100 条、消费时 `drain()` 在锁内读后清空（天然幂等防重复消费）。扩展只写本地队列，**不直接发网络请求（禁 `URLSession`）、永不强行 `open` 拉起宿主 App（遵守 iOS 扩展限制）、永不包含 `YANJIAN_QA_DRIVER` QA 端点**。扩展 UI 显示链接与「已保存到研笺投递队列（共 N 条待投递）」提示 + 「完成」按钮并自动 1.8s 关闭。
  - **主 App 消费（TS 零改动）**：`NativeBridge.swift` 的 `share.consume` 在排空内存 `sharedUrls` 的同时调用 `ShareQueueStore.drain()` 合并去重，仍返回原契约 `{ urls, texts }`，直接复用前端既有 `extractSharedUrls` / `MobileLinkDock` / `shareSubmitRunner`（`createImmutableInboxFile` 写 `agent-share` 不可变候选进 `inbox/`，绝不直写正式库）。
  - **工程与构建门禁**：`project.yml` 已加 `YanjianShare` target 与主 target 依赖嵌入（在 `/tmp` 临时目录用 `xcodegen generate` 重生成工程并 `xcodebuild` 真编译验证通过，同样产出内嵌 `PlugIns/YanjianShare.appex`）；提交的 `project.pbxproj` 手工精确补齐 `PBXNativeTarget`、`Embed App Extensions`（`dstSubfolderSpec = 13`）、`PBXTargetDependency`/`PBXContainerItemProxy` 与两 target 的 `CODE_SIGN_ENTITLEMENTS`（主 `YanjianMobile.entitlements`、扩展 `Share.entitlements` 均声明 `group.app.yanjian.mobile`）。`scripts/build-ios-sim.mjs` 硬断言 `.app/PlugIns/YanjianShare.appex/YanjianShare` 存在且二进制不含 QA header 字符串，主二进制仍按 `--qa` 与否断言 `invalid qa eval header` 存在或不存在。`scripts/check-mobile-project.mjs` 的 `checkIosProject` 新增扩展 target/bundle id/嵌入阶段/entitlements 文件与 App Group 一致/Info.plist `NSExtension` 配置/扩展禁网络与禁 QA 字符串/`share.consume` 必须调 `ShareQueueStore.drain()` 静态门禁及单测。
- **模拟器签名与 Keychain 核验（iOS 27.0 专用模拟器 `AE8BC196-BD52-4EAB-B7CB-234FB7531807`）**：
  - Xcode `"Sign to Run Locally"` 正确生成了 `-Simulated.xcent` 与 `.xcent.der`，两者均含 **`application-identifier` 与 `com.apple.security.application-groups: [group.app.yanjian.mobile]`**，且 Mach-O 二进制中同样包含这两个键（`codesign -d --entitlements :-` 默认读的非模拟 XML 槽显示空 `<dict/>` 属已知槽位现象，以 `-Simulated.xcent` 和运行结果为准）。源码 `.pbxproj` 与 `.entitlements` **零个人 Team ID**（Team ID 只出现在 gitignored 的 DerivedData 构建产物中）。
  - `pluginkit -m` 在模拟器内确认系统已注册扩展 **`app.yanjian.mobile.ShareExtension(0.7.0)`**。主 App 全新卸载安装 QA `.app` 后首屏收件箱正常渲染（截图 `ios-share-00-launch.png` 已人工查看），Keychain 正常工作无 `-34018` 安全页；添加主 App entitlements 后 Keychain 持久化 PAT 与跨重启读取正常。
- **XCUITest 真实 Safari 系统分享面板 E2E（`scripts/qa/ios-uitest/UITests/YanjianShareUITests.swift`）**：
  - 测试前通过 QA 回环 `evalIos` 在设置页连好 QA 测试私库 PAT（`ownerRepo`/`expectedRepoId <QA_REPO_ID>` 锁断言通过）；宿主脚本向 `/tmp/yj-share-qa-config.json` 写入本次唯一测试 URL 并用 `xcrun simctl openurl <UDID> <url>` 在模拟器 Safari 打开 `https://example.com/ios-share-ext-<ts>`（不碰 Mac 键盘鼠标）。
  - XCUITest 点 Safari 底部 `MoreMenuButton`（AX label **`页面菜单`**，因 iOS 27 紧凑液态玻璃底栏把分享收进 `≡` 菜单）→ 菜单中真实点击 **`共享`**（`ShareButton`，中文 label 是「共享」）→ 系统分享面板第一屏直接出现 **`研笺`** 图标（无需进「更多」编辑添加）→ 真实 `.tap()` 点击 → 扩展窗口显示「已保存到研笺投递队列」状态与测试 URL → 回主 App 激活 → 轮询 `document.body.innerText` 确认测试 URL 候选出现在收件箱，DOM 标记计数 **`1->1`** 稳定不重复。
  - 连跑两轮全新 URL 均 `TEST SUCCEEDED`（第二轮 `passed (47.950 seconds)`，`SHARE_QA_INBOX_MARKER_COUNTS=1->1`）。远端 `gh api` 核实 QA 测试私库生成真实 `agent-share` 不可变文件：`inbox/2026-12-26-agent-share-s9dec9f.json`（URL `https://example.com/ios-share-ext-1798291093`）与 `inbox/2026-12-26-agent-share-s1d34f6.json`（commit `66fd3d6768f4b09a2dac209b6296e76e64476d4e`，URL `https://example.com/ios-share-ext-1798291197`，`source: "share"`）。汇总存于 gitignored `test-results/mobile-qa/ios-share-e2e-summary.json`。
  - **截图（均经 ReadMediaFile 人工核对）**：`ios-share-02-share-sheet-with-icon.png`（系统分享面板应用行直接展示 News/提醒事项/Safari浏览器/**研笺** 图标）、`ios-share-03-extension-saved.png`（扩展卡片「研笺 · 已保存到研笺投递队列（共 1 条待投递）」+ 完整测试 URL + 蓝色「完成」按钮）、`ios-share-04-inbox-with-shared-candidate.png`（主 App 收件箱顶部「已把 1 条系统分享链接投入收件箱」提示、待确认计数刷新）。
- **非 QA 包复核**：不带 `--qa` 构建的 iOS `.app` 同样内嵌 `PlugIns/YanjianShare.appex/YanjianShare`，安装启动后 `POST /__qa_eval__` 实测返回 **HTTP 405**。

### 9.2 Android 系统 Sharesheet 跨 App 模拟器内真实点选实测（后台 `onNewIntent` + 冷启动 `onCreate`）

- **模拟器与分享源**：临时创建专用 AVD `YanjianShareQA_API36`（API 36 `default;arm64-v8a`，显式端口 `5562`、序列 `emulator-5562`，全程显式 `-s emulator-5562`，脚本内序列校验 `/^emulator-\d+$/`）。`pm list packages` 核实该纯 AOSP 镜像无 Chrome/第三方浏览器（仅有 `org.chromium.webview_shell`、`com.android.messaging` 等）。因此通过**不带 `-n` 目标组件的隐式 `android.intent.action.SEND`（`text/plain`）Intent** 拉起 **Android 真实系统 Sharesheet（`ResolverActivity`）**，面板真实列出研笺（研笺图标+名称）、Bluetooth、Messaging——随后所有选择均用模拟器内 `uiautomator` 坐标定位 + `adb shell input tap` 真实触摸点击完成。
- **关键系统行为（首轮失败抓到）**：AOSP `ResolverActivity` 点「研笺」行后只是**选中该行高亮**，底部 **`Just once` / `Always`** 按钮由灰变蓝点亮，**必须再点一次 `Just once`（或 `Always`）**才会真正向目标 App 投递 Intent。首轮脚本漏点 `Just once`，截图对比显示研笺行已选中且两按钮点亮但面板未关闭、远端 65s 无候选；补点 `Just once`（每次临时选一次，不把研笺设为默认关联）后两个场景立即全部闭环。
- **场景 1（App 在后台，`onNewIntent`）**：研笺在前台后按 `HOME` 退后台 → 调起系统 Sharesheet → 模拟器内点「研笺」→ 点 `Just once` → QA 测试私库生成 `inbox/2026-12-26-agent-share-sb7f911.json`（commit `660adc810d92d8328be9c589236f8dd2953dfcf8`，`source: "share"`，URL `https://example.com/and-sharesheet-warm-1798292089270` 精确匹配）。
- **场景 2（`am force-stop` 强杀后冷启动，`onCreate`）**：确认研笺未运行后调起 Sharesheet → 点「研笺」→ 点 `Just once` → 冷启动拉起研笺并在 QA 测试私库生成 `inbox/2026-12-26-agent-share-s6dc113.json`（commit `1cb294ee9bd9e38f79c61b7c8c508c354ed7c5c5`，URL `https://example.com/and-sharesheet-cold-1798292113367` 精确匹配）。冷启动前 Keystore 凭证已持久化（自动同步正常，无需重新登录 PAT）。
- **证据**：结果汇总 `test-results/mobile-qa/android-sharesheet-results.json`（含连接锁 `ownerRepo`/`expectedRepoId <QA_REPO_ID>` 断言）；截图 `android-share-01-warm-sharesheet.png`（列表含研笺）与 `android-share-02-cold-sharesheet.png`（顶部「Share with 研笺」选中态与可用的 `Just once`/`Always`）、`android-share-02-cold-after-tap.png`（回到研笺收件箱界面）均已人工 ReadMediaFile 查看。测完已 `emu kill` 并用 `avdmanager delete avd -n YanjianShareQA_API36` 删除临时 AVD（用户保留的 `LifeLog_PublicRelease_API36` 全程未动）。

### 9.3 鸿蒙系统 Share Kit 分享面板跨 App 拉起与自动落库实测（含两处真问题修复）

- **修复 1：`sendData` 声明从 MIME `type` 改为 Share Kit 要求的 `utd`**：
  - 排查发现原 `module.json5` `sendData` skill 写的是 `"uris": [{ "type": "text/plain" }]`——华为官方 Share Kit FAQ 明确指出 `type` 字段无法被 Share Kit 分享面板匹配，必须用 **`utd`** 标准化数据类型！改为：
    `uris: [ { "scheme": "file", "utd": "general.text", "maxFileSupported": 1 }, { "scheme": "file", "utd": "general.hyperlink", "maxFileSupported": 1 } ]`（官方指南注明 `scheme` 预留配置 `file`、`maxFileSupported` 默认 0 表示不支持须设 1）。
  - 同步在 `MobileHost.handleWant` 中接入 **`@kit.ShareKit` 的 `systemShare.getSharedData(want)`**（官方「应用内处理分享内容」UIAbility 标准接法）：遍历 `data.getRecords()`，把 `record.content` 与 `record.uri` 交给 `collectShareText` 提取 `https://` 链接去重入 `sharedUrls`，并打结构化原生日志（tag `YanjianShare`：`record utd=...`、`getSharedData records=... addedUrls=...`，**不打印用户内容**）；非分享意图的普通启动调 `getSharedData` 会 reject（错误码如 `1003703001`），在 `.catch` 里记录跳过错码并静默忽略，不影响正常启动。`check-mobile-project.mjs` 新增 `utd` 声明与 `systemShare.getSharedData` 静态检查及单测；权限白名单保持 `INTERNET` + `PUBLISH_AGENT_REMINDER` 不变。
- **修复 2：从后台被分享拉起时「需人点一下屏幕才投递」的前端体验缺陷**：
  - 首轮跨 App 实测发现：当研笺已在后台运行，从分享面板点研笺拉起后，原生侧 `getSharedData` 在 `21:41:49` 就已经把 URL 放入 `sharedUrls`（后续 hilog 与远端落库证实），但 **WebView 退后台冻结后恢复时 `MobileLinkDock` 的 3s `setInterval` 轮询没有恢复执行**——持续流式 `hilog` 记录显示 `21:41:40.722` 到 `21:44:30.655` 之间**没有任何一次 `share.consume` 调用**，直到 `21:44:30` 测试员手动在屏幕上点了一下 tab，队列才立即被消费并在 2 秒内写进远端！
  - **根因**：`MobileLinkDock` 只靠组件挂载时的 `setInterval` 定时器驱动消费；ArkWeb 后台冻结/恢复窗口期（分享拉起时窗口未获焦点交互）定时器不触发，原生虽已 `emitUrlEvent('yanjian-share-arrived')` 派发事件，但前端没有任何监听器消费它。
  - **修复（组合根 `mobile/main.tsx`，不占 Node 覆盖率分母）**：把分享提交逻辑抽成 `submitSharedUrlImpl`，新增带去重并发锁（`drainingShared`）的 `drainSharedNow(navigateToInbox)`，在原生派发 **`yanjian-share-arrived`**、**`pageshow`** 以及页面重新可见（`visibilitychange` 且 `!document.hidden`）时**立即排空并投递共享队列**（`yanjian-share-arrived` 时同时切到 `#inbox` 让用户直接看到候选）。与原有 3s 轮询完全兼容（`share.consume` 原子排空 + 在飞锁双保险，不会重复提交）。
- **实测环境与方法**：
  - 实例 `Pura 70`（HarmonyOS 7 API 26，`hdc` 每条显式 `-t 127.0.0.1:15555` 并先核 `list targets`），hvigorw 真编译 QA HAP + 项目标准 `sign-harmony-local.mjs` 离线签名安装。找真实分享源时踩到两个模拟器差异：直接 `aa start -U <url>` 会弹「选择打开方式」并拉起**无分享按钮的「极简浏览」入口**；完整华为浏览器需显式 **`aa start -a MainAbility -b com.huawei.hmos.browser`** 拉起，在地址栏输入链接回车打开网页 → 点底部 `⋮` 菜单 → 点 **`分享`** → 弹出真实的 **`tshare:SystemShareModalAbility` 系统分享面板**（含 `Example Domain` 链接预览卡、华为分享、`全部` 按钮、复制等）。
  - 点面板中 **`全部`** 进入「全部分享方式」页后，**研笺图标与 `Button '研笺'` 在列表中真实可见**（截图 `harmony-share-02-panel-all.jpeg` 与 `harmony-share-warm-panel-yanjian.jpeg` 均已人工查看）。随后用模拟器内 `uitest uiInput click` 点选研笺。
- **修复后双场景实测结果（点完研笺后全程零手动触碰屏幕）**：
  - **热后台场景（研笺在后台，`onNewWant`）**：原生日志 `12-26 21:49:03.565 ... YanjianShare: record utd=general.hyperlink`、`getSharedData records=1 addedUrls=1`；QA 测试私库在 **`21:49:04`**（commit `e5ad2f0925510ffc4fcb83c6349383c6308b5949`）生成 `inbox/2026-12-26-agent-share-s07e1b3.json`（URL `https://example.com/hm-warm-share-1798292901` 精确匹配，`source: "share"`）——**原生解析到远端落库约 1 秒内完成**（脚本记录的 7.9s 包含 `gh api` 4s 轮询间隔）。分享预览 URL 匹配校验 `previewUrlMatchedOnPanel: true`。
  - **强杀冷启动场景（`aa force-stop` 后分享，`onCreate`）**：原生日志 `21:49:55.637` 同样 `records=1 addedUrls=1`；远端提交 `f690a20b9475d18379caeedb3efdbd3a73725582` 生成 `inbox/2026-12-26-agent-share-sbe0beb.json`（URL `https://example.com/hm-cold-share-1798292902`），脚本记录耗时 13.7s（同样无手动触碰）。截图 `harmony-share-warm-auto-landed.jpeg` 显示应用无手动操作自动完成同步、最近同步时间更新到 `21:49:12`。
  - 汇总数据存于 gitignored `test-results/mobile-qa/harmony-sharesheet-results.json`。测完 `Emulator -stop "Pura 70"` 正常关机。

### 9.4 本地通知补齐实测（`includeTitles` 开关、`SERVICE_INFORMATION` 新候选槽位与 `actionButton` 回退）

- **Android `includeTitles` opt-in 开/关原生通知文案变化实测（模拟器 `emulator-5562`）**：
  - 权限经 `adb shell pm grant`（模拟器允许）授予后桥 `notifications.status` 返回 `permissionEnabled: true`；CDP 在设置页真实点击 `input[aria-label="通知显示标题"]` 切换开关，向 QA 测试私库上传 `buildShareCandidate` 生成的新候选，在收件箱点击真实「立即同步」按钮触发同步 → 协调器调桥 `postLocal` → 用 **`adb shell dumpsys notification --noredact`** 读取原生活动通知块，并用模拟器 `cmd statusbar expand-notifications` 拉开通知栏截图。
  - **开启 `includeTitles: true`**：新通知（`id=624541, when=1798294562703`）正文为 **`新增 1 条：https://example.com/notif-privacy-marker-1798276210285、https://example.com/hm-notif-privacy-marker-1798279311 等`**（`buildNewCandidatesBody` 携带最多 2 个标题加「等」），截图 `android-optin-01-shade-title-mode.png` 已人工查看确认标题文案在通知卡上。
  - **关闭 `includeTitles: false` 并等满 68s 冷却**：上传第二条全新候选同步后，**同一个通知 id（`id=624541`，固定 `notifId: 'new-candidates'` 覆盖更新不堆叠）** 更新为 `when=1798294646625`，正文变为 **`有 1 条新候选待过目（当前共 20 条待审）`**（纯数量摘要、不含任何候选标题或 URL 列表），截图 `android-optin-02-shade-count-only-mode.png` 已人工查看。
  - 附带验证：**60s 防刷屏冷却真实生效**——PAT 刚连接时自动同步拉进 17 条候选先发出一条 `有 17 条新候选待过目…` 通知并更新 `lastNotifyAt`，紧接着 10 秒后的手动同步被冷却正确抑制（未重复发通知，等冷却结束后才发下一条）。结果存于 `android-notif-optin-results.json`。iOS 与鸿蒙共用同一纯 TS 协调器 `buildNewCandidatesBody`（`notification-coordinator.test.mjs` 对该函数各分支 100% 行覆盖），各端原生通知通道均已分别实测。
- **鸿蒙新候选 `postLocal` 走 `SERVICE_INFORMATION` 槽位、点击深链到 `#inbox` 与 `actionButton` 回退回归（`harmony-notif-s5-results.json`）**：
  - 全新安装 QA HAP 连好 QA 私库 PAT、UI 显示「系统通知权限：已开启」，保持 `通知显示标题` 关闭，同步新增候选触发 `postLocal ok key=new-candidates`：
    - 通知栏卡片：`研笺收件箱有新候选` / **`有 1 条新候选待过目（当前共 21 条待审）`**（默认只显数量），直接显示在通知列表顶部（截图 `harmony-s5-01-new-candidate-shade-slot.jpeg` 已人工查看）。
    - 系统 `NotificationParserFactory` 解析日志 JSON 精确字段：**`slotType: 2`（`SERVICE_INFORMATION`）、`category: 40`、`isShowStatusBarIcon: true`、`isSoundEnable: true`、`isVibrationEnable: true`、`remindFlags: 59`**（对比初版未设槽位时的 `slotType: 65535` 与 `remindFlags: 0` 无声无图标，槽位改进在新候选通知上同样完整生效）。
  - **跨 Tab 深链验证**：关闭通知栏后切到 **`正式库`** 页（`beforeTapHeadings: ["正式库"]`），再拉开通知栏模拟器内点击该条新候选通知 → `afterTapHeadings: ["收件箱"]`（截图 `harmony-s5-02-inbox-after-notif-tap.jpeg` 已人工查看收件箱高亮），证明 `wantAgent` `targetHash: '#inbox'` 跨页路由生效。
  - **`actionButton` 参数补齐与兜底回归**：`ReminderRequestAlarm` 补上 `actionButton: [{ title: '关闭', type: reminderAgentManager.ActionButtonType.ACTION_BUTTON_TYPE_CLOSE }]`，保留 `ringDuration: 0`（尊重系统通知响铃开关）、`slotType: SERVICE_INFORMATION`、`daysOfWeek: [1..7]` 与 `getAllValidReminders()` 按 `reminderId + notificationId` 双重回读核验。hvigorw 编译通过；本地离线签名包开启每日提醒时正确回退 `定时状态：已排上每日提醒 · 原生模式：app-timer-fallback`、`原生详情：1700002`（截图 `harmony-s5-03-daily-fallback-card.jpeg` 已人工查看），关闭开关后 `dailyCancelled: true`。若 owner 后续换入带 `agentreminder` 能力的华为 Profile，同一 `try` 分支直接走原生 `agent-reminder`（零代码改动），失败才回退兜底。
- **鸿蒙原生代理提醒 Profile 验收脚本 `scripts/qa/harmony-agent-reminder-verify.py`**：
  - 支持 `--self-check`（纯本地不连设备，6 组断言全部通过）与 `--p7b <路径> [--udid <UDID>]`（解析 `.p7b` 内嵌 JSON，严格校验 `bundle-info.bundle-name` 必须等于目标包名（拒绝借用 LifeLog 等其他 App 的 Profile）、`app-services-capabilities` 含 `com.huawei.service.notification.agentreminder`、`issuer` 不能为本地离线签 `pki_internal`、调试 Profile 的 `debug-info.device-ids` 绑定检查），不匹配以非零退出码明确报错并列出原因。
  - **诚实边界与申请进度**：真华为 `app_gallery` 签发且含代理提醒能力的 `.p7b` 需在 owner 的华为开发者账号下开通「开放能力管理 → 代理提醒」并手动新建调试 Profile 后获得。**owner 于 2026-12-26 23:07 在开发者后台完成提交（当日「我的申请」状态为「审核中」）；2026-12-28 16:46 互动中心系统通知确认「您的服务申请已通过。对应能力已供您使用。」**（官方审核约 **3 个工作日**；包名 `app.yanjian.mobile`，应用分类设为 `应用 / 效率` 并通过系统检测，发布国家或地区设为「特定国家或地区 → 仅中国大陆」并通过系统检测，使用场景选「学习类提醒」，按官方模板填场景描述 222/512 字，上传 JPG 格式场景截图；全程由 owner 亲手点击最终「提交」）。实测该表单**举证材料限 1 个附件且规则要求 JPG 场景截图**，应用分类与上线国家由「应用信息检测结果」自动联网校验（两项绿勾即可，无需另传分类截图）。申请材料包（`01-功能场景截图.png`、`02-应用分类截图.png` 与说明）备在仓库外 `~/.config/yanjian-qa/harmony-application-pack/`。审核通过后仍需：① 回「开放能力管理 → 开放能力申请」勾选「代理提醒」能力开关并保存；② 到「开发者管理 → ID、证书和 Profile → Profile」**手动**新建调试 Profile（不要用 DevEco 自动签名）并下载 `.p7b`。拿到真 Profile 后的 `VerifyCloudCapability success`、强杀/重启准点触发实测**仍标记为外部依赖待办，未冒充已测**。

### 9.5 本轮新踩坑速查与复跑要点（全部实测踩过）

| 平台/环节 | 现象 | 根因 | 解法与防复发要点 |
| --- | --- | --- | --- |
| iOS Safari 分享自动化 | XCUITest 在 Safari 底部按钮里找不到「分享」，回退点底部中央 `(0.5, 0.925)` 后跳到了起始页/搜索页 | iOS 26/27 液态玻璃紧凑底栏把分享动作收进左下角 **`≡` 页面菜单（id `MoreMenuButton`，AX label `页面菜单`）**；菜单里分享文案是 **`共享`**（`ShareButton`），不是单字「分享」。且 XCUITest 坐标是 **pt**（1206px 屏宽 = 402pt），`0.5` 正好落在地址栏正中 | 先点底栏最左侧胶囊区菜单按钮（`MoreMenuButton`）→ 在弹出的菜单里匹配 `label == '共享' OR '分享' OR 'Share'` 点击 → 研笺扩展直接在第一屏出现（无需 `More` 开关，前提是配好 `NSExtensionActivationSupportsWebURLWithMaxCount`） |
| XCUITest 工程维护 | 对 `scripts/qa/ios-uitest` 跑 `xcodegen` 后共享 `.xcscheme` 可能被覆盖或丢失 | `project.yml` 未声明 `scheme` 段，`xcodegen` 不保证保留手写 `xcshareddata/xcschemes` | 跑 `xcodegen` 前先备份 `.xcodeproj`，跑完检查 `xcshareddata/xcschemes/YanjianNotifUITests.xcscheme` 存在（缺失则从备份拷回）；用 `-only-testing:YanjianNotifUITests/<Class>/<method>` 只跑目标单测缩短回归 |
| iOS App Group 签名排查 | 加了 `CODE_SIGN_ENTITLEMENTS` 后 `codesign -d --entitlements :-` 输出空 `<dict/>`，以为 App Group 没签进去 | 模拟器 `"Sign to Run Locally"` 使用 `-Simulated.xcent` 和 DER 槽位，非模拟 XML 槽为空 | 看 DerivedData 里 `*-Simulated.xcent` / `*.xcent.der` 及 Mach-O 字符串，或直接在运行时调 `containerURL(forSecurityApplicationGroupIdentifier:)` + `pluginkit` + 实测跨进程共享读写验证（本轮三项全部实测通过，Keychain 也正常） |
| Android Sharesheet | 模拟器内点「研笺」后通知/远端一直没反应，截图停在 Sharesheet 上 | AOSP 多目标 `ResolverActivity` 点应用行**只是选中**，必须再点 **`Just once` / `Always`** 才投递 Intent | 点「研笺」行后重新 dump `uiautomator` XML，定位 `Just once`（或 `仅这一次`）按钮坐标再 `input tap` 点一次；测试用 `Just once` 避免把研笺设为默认关联改变环境 |
| Android `dumpsys` 与远端文件检索 | `android.text` 匹配不到明文开头；明明刚提交候选却检索不到 | `--noredact` 下 `android.title=String (研笺收件箱有新候选)`、`android.text=String (...)` 带 `String (...)` 包装；`inbox/` 文件名后缀是随机串，按文件名字典序取前 N 个不等于最新文件 | 文案匹配用 `includes` 或先剥离 `String (...)`；远端确认投递用 **`gh api 'repos/<repo>/commits?path=inbox&per_page=...'`** 取最近提交，再按 commit 的 `files` 逐个拉 `Accept: application/vnd.github.raw` 内容匹配 URL |
| 多模拟器并发压垮主机 | 同时跑鸿蒙模拟器 + Android 模拟器时，`adb shell pm grant` 卡满 60s 超时、`hdc shell aa start` 卡满 30s 超时，两台系统服务双双无响应 | 宿主机同时还有其他会话的 **UTM Windows 11 虚拟机（6GB 内存）**、Lean 编译等重负载：实测系统 **loadavg 飙到 172、空闲物理页不足 100MB**，QEMU 进程被内存/调度饿死（另外早前 `~/.gradle` 与 AVD 被外部清理也是主机侧环境事件） | **模拟器 QA 一律串行：一次只开一台，测完立即 `emu kill` / `Emulator -stop` 并确认进程退出后再开下一台**（Android 可显式加 `-memory 2048` 限内存）。清理后实测 loadavg 从 172 回落到 **6.5**，`pm grant` 秒回 `PM_GRANT_OK`。**绝不 kill 其他会话的 UTM/QEMU/模拟器进程** |
| AVD 命令行与测试临时拷贝 | `echo no \| avdmanager create avd` 在 `set -o pipefail` 下直接失败退出但 AVD 其实已创建；`cpSync` 过滤 `'/build'` 导致鸿蒙测试 ENOENT 缺 `build-profile.json5` | ① `echo` 在 `avdmanager` 提前关闭 stdin 时收到 **SIGPIPE**，`pipefail` 将管道判为非零；② 字符串 `'/build'` 同时匹配了文件名 `build-profile.json5` | 用 `avdmanager create avd ... < /dev/null` 或避免 `echo no \|` 管道；临时目录过滤写 `!s.includes('/build/')`（带斜杠只匹配目录）；删除临时 AVD 后若残留无 `.ini` 的空 `.avd` 目录，只清理本测试创建的残留目录 |
| 鸿蒙实例误删恢复 | owner 在 DevEco 里误删了 `Pura 70`（`config.ini` 消失），旧模拟器进程还在残留占用 `127.0.0.1:15555` 但界面状态异常 | HVD 实例配置被删而进程未退出，旧 hdc target 指向无配置后端 | 只杀自己测试用的旧 `Pura 70` 进程与对应 `emulator-crash-service`，`hdc kill` 重置 hdc 连接；用现有镜像直接重建（**镜像 `~/Library/Huawei/Sdk/system-image/HarmonyOS-7.0.0/phone_all_arm` 还在就无需重下 2.31GB**）：`Emulator -create "Pura 70" -deviceType phone -osVersion "HarmonyOS 7.0.0(26.0.0)" -imageRoot ~/Library/Huawei/Sdk -screenProfile "Pura 70" -force`（若同名残留目录只剩 `Log/` 导致无法建，先核对无用户数据后删该残留目录再建），再 `-start "Pura 70" -hdcPort 15555`。全新实例 `boot.completed=true` 后立刻启动 App 可能短暂白屏（首启窗口时序），等几秒或 `aa force-stop` 重开即正常渲染。重建后 `Emulator -list` 确认 `Pura 70` 实例保留 |
| 鸿蒙全新实例软键盘/导航 | PAT 输入怎么都输不进去，或者脚本点后乱跳页面、按钮找不到 | 全新实例第一次弹键盘会拉起 **`小艺输入法` 隐私声明 → 选择中文键盘布局** 多页全屏向导（盖住研笺，token 全发到输入法页）。另外键盘弹起时 `RESIZE_CONTENT` 会把底部导航**顶到 y≈1500**，硬编码点 `(1131, 2578)` 实际点到了键盘按键上；输入完按 `Back` 若键盘已自动收起则 `Back` 变成页面返回（把 `#settings` 退回收件箱） | ① 新实例先处理一次输入法向导：在模拟器里点「同意」或直接点左上角系统返回链 **`研笺`（y < 110）** 退回应用，脚本里也加检测 `小艺输入法`/`键盘布局` 自动退出向导的逻辑；② 所有底部导航点击**实时从 `dumpLayout` 取 `type=link` 的 `bounds` 中心**，绝不写死 y；③ 收键盘通过点动态 `设置` 导航链接（保持 `#settings`），不要盲按 `Back`；④ `inputText` 参数是 `(x, y, text)` 会先点击 `(x,y)`，坐标写错会输进别的框——**对已聚焦输入框用 `uitest uiInput text <text>`（无坐标）** 最稳；React 受控 `<input type=number>` 则用 `longClick` → `全选` → `text`（§8.4） |
| 鸿蒙 `hilog` 日志时间「倒退/消失」 | `hilog -x` 拉到最后一行时间戳停在 2 分钟前，误判 App 卡死或 `handleWant` 没执行 | `hilog -x` 非阻塞导出按固定配额分片、从**最旧未读游标**开始吐，Chromium debug 日志 3 秒刷几千行把配额吃满，后面几分钟的日志根本不在导出片段里；且 `-x` 与 `-z` 互斥（`CODE: -31`） | 需要跨秒/跨分钟准确时序验证时，测试前启动**持续流式落盘**：后台 `hdc -t 127.0.0.1:15555 shell "hilog -T Tag1,Tag2" > /tmp/live.log`（`-T` 多 tag 逗号分隔在流式模式下稳定生效；截系统 `NC` tag 则加进列表），测试脚本按**行偏移 `base_len` 切新增行**断言，收尾用 `os.killpg(proc.pid, SIGTERM)`（`start_new_session=True`）清理整个日志进程组，不留后台日志进程 |

#### 关键复跑命令速查（补充 §7.4）

```sh
# 0. 纯本地自检（不连任何设备）
python3 scripts/qa/harmony-agent-reminder-verify.py --self-check
python3 scripts/qa/harmony-notif-verify.py --self-check
npm run mobile:project:check

# 1. iOS Share Extension XCUITest（先启动专用模拟器并安装 --qa 包、连好 QA 私库 PAT）
export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer
UDID=AE8BC196-BD52-4EAB-B7CB-234FB7531807
python3 -c 'import json,time; json.dump({"url": f"https://example.com/ios-share-ext-{int(time.time())}"}, open("/tmp/yj-share-qa-config.json","w"))'
U=$(python3 -c 'import json; print(json.load(open("/tmp/yj-share-qa-config.json"))["url"])')
xcrun simctl terminate "$UDID" com.apple.mobilesafari 2>/dev/null || true
xcrun simctl openurl "$UDID" "$U"
sleep 3
xcodebuild test \
  -project scripts/qa/ios-uitest/YanjianNotifUITests.xcodeproj \
  -scheme YanjianNotifUITests -sdk iphonesimulator \
  -destination "platform=iOS Simulator,id=$UDID" \
  -derivedDataPath /tmp/yj-ios-uitest-dd -resultBundlePath /tmp/yj-ios-share-rerun.xcresult \
  -only-testing:YanjianNotifUITests/YanjianShareUITests/testShareFromSafariShareSheetToInbox \
  CODE_SIGNING_ALLOWED=YES
# 测完：xcrun simctl shutdown "$UDID"

# 2. Android Sharesheet / 通知 opt-in 前置（每次只开这一台模拟器）
export ANDROID_HOME=$HOME/Library/Android/sdk
export GRADLE_BIN=/tmp/yj-gradle-dist/gradle-8.14.3/bin/gradle
export GRADLE_USER_HOME=/tmp/yj-gradle-home
# 创建临时 AVD（用 </dev/null 避免 pipefail SIGPIPE）：system-images;android-36;default;arm64-v8a，port 5562
# 打 QA 前端与 APK 时带 YANJIAN_QA_REPO / YANJIAN_QA_REPO_ID；测完必须 emu kill + avdmanager delete avd 删除本测试临时 AVD。
# Android 隐式 Sharesheet：adb -s emulator-5562 shell am start -a android.intent.action.SEND -t text/plain --es android.intent.extra.TEXT "<https-url>"
# 用 uiautomator 找「研笺」坐标 input tap 后，务必再点「Just once」坐标。

# 3. 鸿蒙 Share Kit 分享源路径（显式 -t 127.0.0.1:15555）
# 启动完整浏览器：aa start -a MainAbility -b com.huawei.hmos.browser（不要用极简浏览入口）
# 地址栏输入链接（先聚焦、退格清空、inputText 或 text、keyEvent 2054 Enter）→ 点右上/底部 ⋮ → 点「分享」→ 面板「全部」→ 点「研笺」。
# 日志实时观察：hdc -t 127.0.0.1:15555 shell "hilog -T YanjianShare,YanjianBridge,YanjianNotify"（持续流式，后台落盘测完 killpg）。
# 测完关机：/Applications/DevEco-Studio.app/Contents/tools/emulator/Emulator -stop "Pura 70"
# 最后务必在非 QA 环境恢复前端产物：env -u YANJIAN_QA_REPO -u YANJIAN_QA_REPO_ID npm run mobile:web:build
```

---

## 10. v0.7.1 品牌图标统一与网页 favicon 实测记录（2026-12-26～27）

> 本节记录品牌图标（设计定稿 **K1-L**：品牌蓝 `#215add` 底 + 放大的白色信封主视觉（蓝 V 折线）+ 浅蓝 `#dbe7ff` 副信扇面 + 墨蓝 `#1a293e` 抽屉面板白拉手，色值全部来自 `web/style.css` 的 `--color-yj-*` Token）在三端原生壳与网页 favicon 的落地、包内资源核验与模拟器装机桌面截图目验。**图标资源与包名 / Bundle ID / 签名 keystore 完全无关，以后改图标只换资源重编即可，不影响覆盖升级。**

### 10.1 落地方式与构建期核验

- **iOS（`apps/mobile/ios/`）**：新建 `Assets.xcassets/AppIcon.appiconset/`（全套 iPhone 尺寸 PNG，`file` 核验均为 `8-bit/color RGB` 无透明通道）+ `Contents.json`，在 `YanjianMobile` 和 `YanjianShare` 两个 target 的 `Resources` 阶段和 Debug/Release 配置（`ASSETCATALOG_COMPILER_APPICON_NAME = AppIcon`）中同时引用；`project.pbxproj`（手维护，10 行精准增量）与 `project.yml` 同步更新。`npm run mobile:ios:build`（非 QA）与模拟器实装后均确认主 `.app` 与 `PlugIns/YanjianShare.appex` 内生成 `Assets.car`，`Info.plist` 均写入 `CFBundleIcons`（`CFBundlePrimaryIcon` / `CFBundleIconName = AppIcon`），主 `.app` 另有 `AppIcon60x60@2x.png`。
- **Android（`apps/mobile/android/`）**：新增 `mipmap-anydpi-v26/ic_launcher.xml`（`<adaptive-icon>`，`background=@color/ic_launcher_background` = `#215ADD`，`foreground=@drawable/ic_launcher_foreground` 矢量分组按 `0.10546875` 缩放居中，落在 66dp 安全区内），`AndroidManifest` 改为 `android:icon="@mipmap/ic_launcher"`；旧 `res/drawable/ic_launcher.xml` 同步换新设计继续供 `NotificationBridge.setSmallIcon(R.drawable.ic_launcher)` 引用。`minSdk 26` 原生支持自适应图标。release 包经资源路径压缩后 `aapt dump badging` 显示 `icon='res/BW.xml'`，用 `aapt dump xmltree <apk> res/BW.xml` 确认其为 `<adaptive-icon>`（含 `background`/`foreground`）。
- **鸿蒙（`apps/mobile/harmonyos/`）**：`AppScope/resources/base/media/app_icon.svg` 与 `entry/src/main/resources/base/media/app_icon.svg` 均更新为 K1-L 矢量图（满幅 `#215add` 方底，由系统套圆角遮罩），`$media:app_icon` 引用路径不变，`npm run mobile:harmony:build` 打包成功。
- **网页 favicon（`web/`）**：`web/index.html` 与 `web/auth/callback/index.html` 原先都是 `<link rel="icon" href="data:," />`（故意留空）。现改为引用 Vite 源码资源 `web/favicon.svg`（与鸿蒙 `app_icon.svg` 同一 SVG 源）：`web/index.html` 写 `./favicon.svg`，`web/auth/callback/index.html` 写 `../../favicon.svg`，由 Vite 打入带哈希的 `dist-web/assets/favicon-<hash>.svg` 并按各 HTML 输出深度自动改写正确相对路径（同时享受 `sw.js` 的 `/assets/` cache-first 缓存）。`sw.js` 未改（导航请求本来就是 network-first 并回写缓存，非 `/assets/` 请求不拦截）。CSP `img-src 'self' data:` 允许同源 favicon。两种 base（默认 `./` 与 Pages `YANJIAN_WEB_BASE=/Yanjian/`）构建后均核对两个 HTML 的 `<link rel="icon">` 指向的文件在 `dist-web` 内真实存在，`npm run smoke` / `build:check` 通过。
- **版本对齐与 `v0.7.1` 发布核验**：`0.7.1` / `701` 在 `package.json`、`package-lock.json`、`agents/service.mjs`（`VERSION`）、`tests/unit/agents.test.mjs` 断言、三端 `versionName`/`CFBundleShortVersionString`、`versionCode`/`CFBundleVersion` 及三端原生 `appInfo.version` 全部对齐。`npm run verify` 全过。GitHub Release `v0.7.1`（非草稿、非预发布、latest）附 `yanjian-android-0.7.1-release.apk`、`yanjian-harmonyos-0.7.1-unsigned.hap`、`SHA256SUMS.txt`；**从 GitHub 实际下载三个附件**复验：`shasum -a 256 -c` 全 OK、APK `apksigner verify` v2 通过且证书 SHA-256 为 `37540c6b3e1a05dcee0038088c85d72a43ed9c8bb027f2b115a5de38d7cba188`（与 `v0.6.0`/`v0.7.0` 同一把 keystore，可覆盖升级）、版本 `0.7.1`(`701`)、APK 与 HAP 字节内均不含 QA 测试仓 slug 或数字 `repoId`。华为后台「应用信息 → 应用图标」也已换为同一张新图标并「保存成功」（未点商店版本提审，仅商店草稿信息更新；代理提醒申请状态不受影响仍为「审核中」）。

### 10.2 模拟器装机桌面图标截图目验（严格逐台单开，测完即关）

全程**一次只开一台模拟器**，按 iOS → Android → 鸿蒙串行执行；物理手机零触碰；**零 Mac 全局鼠标/键盘模拟事件**（仅用 `simctl` 文件/截屏接口、`adb` 内 Android 自身 `input`、鸿蒙 `hdc`/`uitest` 内部指令）。证据截图保存在仓库外本机目录 `~/.config/yanjian-qa/icon-v0.7.1/`，均已用看图工具逐张人工核对。

| 平台 | 安装包与操作 | 目验结果 | 截图文件（本机 QA 证据目录内） | 测后清理核验 |
| --- | --- | --- | --- | --- |
| iOS（iPhone 模拟器） | 自有 QA 模拟器 `YanjianMobileQA-iPhone`（`AE8BC196-BD52-4EAB-B7CB-234FB7531807`）安装非 QA `0.7.1` `YanjianMobile.app`（先 `simctl install` 一次成功，实装容器内主 `.app` 与 `.appex` `CFBundleIcons` 均再次 `PlistBuddy` 核验）。因新装图标默认不在第一屏且刚开机图标服务未就绪（首截自带图标全是灰占位 `ios-home-raw.png`），在**模拟器关机状态**下用 `plistlib` 把 `app.yanjian.mobile` 放到本机 `IconState.plist` 第一页首位再开机，等 15s 图标缓存加载后 `simctl io screenshot` | **通过**：原生 squircle 圆角遮罩内蓝底、白信封蓝 V、两侧浅蓝副信、墨蓝抽屉白拉手完整清晰，下方显示「研笺」名称（左上角还有新装蓝点） | `ios-home-v0.7.1.png`（1206×2622 PNG） | 已 `simctl shutdown` 确认 Shutdown；另一会话自己的 `iPhone 17 (1AC1D714…)` 全程未指定未触碰 |
| Android（API 36） | 临时 AVD `YanjianIconQA_API36`（`-d pixel_6`、`system-images;android-36;default;arm64-v8a`），`-no-window -no-audio -memory 2048 -no-snapshot-save` 无窗口端口 `5562` 启动，安装 `0.7.1` 签名 release APK（`0.7.1` 正式包，非 debug 包） | **通过**：应用列表内「研笺」自适应图标居中、无裁切、文字标签正确。注：这台 AOSP 默认桌面给**所有**图标（含系统 Settings/Camera）统一套白方底板，所以外层一圈白底板是桌面主题行为，蓝底与信封抽屉在新图标内部显示正常 | `android-drawer-v0.7.1.png`（1080×2400 PNG；另 `android-home-v0.7.1.png` 首屏默认只有 Gallery） | `adb emu kill` 后 `avdmanager delete avd` 并确认无残留目录；`~/.android/avd/` 只剩用户原有 `LifeLog_PublicRelease_API36`，`adb devices` 为空、无残留 QEMU 进程 |
| 鸿蒙（HarmonyOS 7 API 26） | 自有 `Pura 70` 实例 `-noWindow -hdcPort 15555` 无窗口启动，0.7.1 unsigned HAP 经 `npm run mobile:harmony:sign` 本地 OpenHarmony 调试签名后安装到显式目标 `127.0.0.1:15555`（源码 `signingConfigs: []` 未动）。按 `Home` 后循环 `uitest dumpLayout` + `uitest uiInput swipe` 翻页找到「研笺」（在第 2 页），再 `snapshot_display` 截图拉回 | **通过**：鸿蒙原生圆角遮罩内蓝底、白信封蓝 V、浅蓝副信、墨蓝抽屉白拉手清晰完整，下方显示「研笺」 | `harmony-home-v0.7.1.jpeg`（1256×2760 JPEG） | 已清理设备 `/data/local/tmp/icon-*`，`Emulator -stop "Pura 70"` 返回成功，`hdc list targets` 为 `[Empty]`，无残留 `Emulator -start` / QEMU 进程 |

**本节未测 / 诚实边界：**
- **iOS 分享面板弹窗内的研笺图标未截图目验**（`simctl` 无触摸注入子命令，未动用 Mac 辅助功能/CGEvent 去点系统分享弹窗）。已确认的是：`YanjianShare.appex` 包内 `CFBundleIcons` 与 `Assets.car` 编译生成且在模拟器实装后仍在包内。后续若需截图证明分享面板图标，用一次临时 XCUITest 在 `XCUIApplication` 内点 Safari 分享按钮截图即可（类似 0.7.0 分享链路测试方式），不在本轮冒充已截图。
- **Android 桌面首屏未自动放置新装图标**（AOSP 默认桌面行为），已在应用抽屉列表内目验；物理真机的各家桌面（Pixel/Samsung/国内 OEM）图标遮罩形状与自适应缩放留给真机用户反馈。
- **鸿蒙图标验证用的本地离线调试签名包不验证原生代理提醒**（本地 `pki_internal` Profile 仍走 `app-timer-fallback` 存活期兜底），原生代理提醒仍等华为「代理提醒」审核通过后换华为 `app_gallery` Profile 再测（见 §8.3.1–8.3.2）。

### 10.3 本轮新踩坑与避坑写法

| 现象 | 根因 | 正确做法 |
| --- | --- | --- |
| `project.yml` 已加资源，直接跑 `xcodegen generate` 后分享扩展嵌入签名异常或工程文件大面积 diff | 仓库 `project.pbxproj` 是**手工维护版**（自定义 `1A000…` ID、`Embed App Extensions` 阶段、`CodeSignOnCopy` 属性、共享 xcscheme）；实测 `xcodegen` 直跑会生成 `Embed Foundation Extensions`、漏掉 `CodeSignOnCopy` 属性并重排 UUID | **不要直接用 `xcodegen` 覆盖仓库 `project.pbxproj`**；用 `Edit` 精准改 `project.pbxproj` 的 `PBXBuildFile` / `PBXFileReference` / `PBXGroup` / 对应 target 的 `PBXResourcesBuildPhase` / `XCBuildConfiguration`，并同步 `project.yml`。改完跑 `mobile:project:check` 与 `mobile:ios:build` 双验证（`ValidateEmbeddedBinary` 通过即扩展签名嵌入正常）。注意同一文件不要并行发多个 `Edit`（会产生 stale snapshot 导致部分替换未落） |
| 非登录 shell 跑 `npm run mobile:android:build` 报 `spawnSync gradle ENOENT` | `build-android-apk.mjs` 的 `findGradleBin` 只查环境变量 `GRADLE_BIN` 和 `~/.gradle/wrapper/dists/gradle-8.14.3-bin`，而本机当时 `gradle` 不在 PATH，8.14.3 被解压在临时目录 `/tmp/yj-gradle-dist/gradle-8.14.3` | 显式传 `GRADLE_BIN=/tmp/yj-gradle-dist/gradle-8.14.3/bin/gradle JAVA_HOME=$(/usr/libexec/java_home)`（`release` 同理）。`/tmp` 重启后可能被清：若该路径不存在，把官方 `gradle-8.14.3-bin.zip` 解压到 `~/.gradle/wrapper/dists/gradle-8.14.3-bin/local/`（脚本默认查找该目录）或设固定路径 `GRADLE_BIN` |
| `avdmanager create avd ... < /dev/null` 报 `Range [0, 0 + -1) out of bounds for length 256` 退出，AVD 目录根本没建出来 | 不传 `-d` 硬件型号时 `avdmanager` 会交互提问 `Do you wish to create a custom hardware profile?`，stdin 为 EOF 时抛越界异常（随后启动 emulator 因 AVD 不存在而 3 分钟空轮询失败） | **显式加 `-d pixel_6`** 跳过交互提问，stdin `< /dev/null`；循环等待时同时检查 `adb -s <serial> get-state` 是否为 `device` 再查 `sys.boot_completed`，不要只吞 stderr 空等 |
| `simctl` 开机后立即截屏，桌面自带图标全是灰色占位块，且看不到刚装的 App 图标 | `bootstatus -b` 返回只代表系统启动完成，IconServices 图标缓存尚未渲染完；新装 App 图标默认排在后面的桌面页，`simctl` 没有 Home 键或触摸注入命令 | 等 `bootstatus -b` 后再 `sleep 15` 让图标缓存就绪。要定位特定 App 图标页做纯目验，可在 `simctl shutdown` 后用 `plistlib` 改该测试模拟器本地 `IconState.plist` 把目标 bundleId 移到第一页首位再开机截图（仅限自己的专用 QA 模拟器，测后正常关机） |
| Vite `base: './'` 下把 favicon 放在 `public/` 用 `%BASE_URL%favicon.svg`，子页面 `auth/callback/index.html` 构建后变成 `./favicon.svg`（相对当前目录解析到 `/auth/callback/favicon.svg` 404） | Vite 对 `public/` 静态文件的 `%BASE_URL%` 只做字面替换为 `'./'`，**不会按 MPA 子页面输出目录深度换算相对路径**；第一次改源码相对路径时又误写 `../favicon.svg`（从 `web/auth/callback/` 只回到 `web/auth/`），Vite 找不到文件未改写 | 用 **Vite 源码资源** `web/favicon.svg`，`web/index.html` 写 `./favicon.svg`、`web/auth/callback/index.html` 写 **`../../favicon.svg`**，让 Vite 打进哈希 `assets/` 并按页面深度改写。验收标准：在 `./` 和 `/Yanjian/` 两种 base 下构建，检查 `dist-web` 里每个 `<link rel="icon">` 相对解析后的文件**真实存在**，并跑 `npm run smoke` |

### 10.4 网页 favicon 上线核验（Pages 手动 `workflow_dispatch`，已实测）

- **发布前门禁与 CI**：favicon 改动提交 `88a5447`（`feat(web): use brand icon as favicon and document icon verification`）本地 `npm run verify` 全过后 push 到 `main`；GitHub Actions `ci` run **`51973968682`** 全绿（`test (22)`、`test (24)` 通过，`local-first` 内 `npm run verify` 与全部 12 套 Playwright `test:e2e` 全部通过）。已发布安装包的 `v0.7.1` tag 保持 `ca40563` 不动（未改 tag、未重发安装包）。
- **Pages 部署**：经 owner 授权执行 `gh workflow run pages.yml --ref main`（`workflow_dispatch`），run **`51974377925`** 结果为 `success`。Worker 网关未部署（无需变更）。
- **线上实测（`curl` 直连生产站带 cache-buster 参数，2026-12-27）**：
  - `https://king-ty.github.io/Yanjian/` 返回 **HTTP 200**，页面含 `<link rel="icon" type="image/svg+xml" href="/Yanjian/assets/favicon-cVVXjwbE.svg" />`；
  - `https://king-ty.github.io/Yanjian/auth/callback/` 返回 **HTTP 200**，含同一 `<link rel="icon" ... href="/Yanjian/assets/favicon-cVVXjwbE.svg" />`；
  - `https://king-ty.github.io/Yanjian/assets/favicon-cVVXjwbE.svg` 返回 **HTTP 200**、`Content-Type: image/svg+xml`，下载内容与仓库 `web/favicon.svg` **逐字节一致（`diff` 无差异）**。
  - 浏览器端备注：已访问过旧站的浏览器如仍开着旧页面，刷新标签页即可看到新 favicon；`sw.js` 导航请求为 network-first 会自动更新缓存的 `index.html`。

---

## 11. v0.7.2 网页主屏幕配置与 iOS 免费自签兼容（App Group 降级 + 未签名真机 IPA）实测（2026-12-27）

> 目标：在**不交 $99 Apple Developer 年费、不使用物理 iPhone**的前提下，① 让 iPhone 用户通过 Safari「添加到主屏幕」获得带品牌图标的全屏网页 App 体验；② 让 iOS 原生壳在免费 Apple ID / SideStore 重签剥除 App Groups 时安全降级不崩，并产出可公开挂在 GitHub Release 供用户自签的未签名真机 `.ipa`。全程物理手机零触碰、零 Mac 全局键鼠事件。

### 11.1 代码与配置变更

- **网页「添加到主屏幕」配置**：新增 `web/apple-touch-icon.png`（180×180 `8-bit/color RGB` 无透明 PNG，由 K1-L SVG 直接渲染）；`web/index.html` 与 `web/auth/callback/index.html` 均新增 `apple-mobile-web-app-capable=yes`、`mobile-web-app-capable=yes`、`apple-mobile-web-app-status-bar-style=default`、`apple-mobile-web-app-title=研笺` 和 `<link rel="apple-touch-icon">`（分别写源码相对路径 `./apple-touch-icon.png` 与 `../../apple-touch-icon.png`，由 Vite 打入哈希 `assets/` 并按页面深度改写相对路径）。CSP 不变（`img-src 'self' data:` 允许同源 PNG），`sw.js` 未改。两种 base（`./` 与 `/Yanjian/`）均脚本断言 `<link rel="icon">` 与 `<link rel="apple-touch-icon">` 解析到 `dist-web` 内真实文件，且 4 个 meta 都在，`smoke` / `build:check` 通过。
- **`Info.plist` 平台字段解硬编码**：删除 `apps/mobile/ios/Info.plist` 中手工写死的 `CFBundleSupportedPlatforms=[iPhoneSimulator]` 与 `DTPlatformName=iphonesimulator`，改由 Xcode `builtin-infoPlistUtility` 按 `-platform` 自动注入。实测模拟器构建自动写入 `["iPhoneSimulator"]` 与 `iphonesimulator`，`iphoneos` 构建自动写入 `["iPhoneOS"]` 与 `iphoneos`，两者原生 `ValidateEmbeddedBinary` 都通过。
- **App Group 容器检测与降级**：
  - `ShareQueueStore.swift` 新增内部注入点 `static var containerURLProvider: () -> URL?`（默认闭包仍调 `FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup)`）和 `static var isAvailable: Bool`。`append`/`drain`/`pendingCount` 在 `nil` 容器下原有安全返回（`0` / `[]` / `0`）保持不变。
  - `ShareViewController.swift`：新增浅蓝 `复制链接` 按钮（`accessibilityIdentifier = "share-ext-copy"`）与 `doneButton` 一起放进竖向 **`UIStackView`**（`spacing=10`），使正常模式下隐藏的 `copyButton` 不占空白。逻辑收敛到 internal 方法 `handleShareUrls(_ clean:)`：空链接显示未识别提示；`ShareQueueStore.isAvailable == true` 走原 `append` + 队列计数提示 + 1.8s 自动 `closeNow`（零回归）；`isAvailable == false` 时**不写队列、不自动关闭**，显示 `当前签名不含共享目录权限…请点下方「复制链接」…` 并展开 `复制链接` 按钮。`copyLinks` 将 `shareUrls` 写入 `UIPasteboard.general.string`，按钮标题改 `已复制`，提示 `请打开研笺，在收件箱「链接快速投递」框粘贴并点「投递」`（与 `components/mobile-link-dock.tsx` 的真实 UI 文案一致）。扩展源码保持零 `YANJIAN_QA_DRIVER`、零 `URLSession`/`import Network`，`mobile:project:check` 通过。
- **未签名真机 IPA 构建脚本 `scripts/build-ios-device-ipa.mjs`**（`npm run mobile:ios:ipa`，支持 `--out <path>`）：
  - 强制拒绝 `qa: true`；先 `prepareMobileBundle` 再跑 `assertReleaseBundleHasNoQaLock`；
  - `xcodebuild` Release、`-sdk iphoneos`、`generic/platform=iOS`，传 `SWIFT_ACTIVE_COMPILATION_CONDITIONS=`（空）、`CODE_SIGNING_ALLOWED=NO`、`CODE_SIGNING_REQUIRED=NO`、`CODE_SIGN_IDENTITY=`、`ARCHS=arm64`、`ONLY_ACTIVE_ARCH=NO`，derivedData 独立放在 gitignored `apps/mobile/ios/build/DerivedData-device`；
  - 临时 `Payload/` 里防御性剥离 `_CodeSignature` 和 `embedded.mobileprovision`，`plutil` 规范化两个 `Info.plist` 为 `CFBundleSupportedPlatforms=[iPhoneOS]`、`DTPlatformName=iphoneos`；
  - 打包前断言：主二进制与 `YanjianShare` 扩展二进制均存在、两个 `Assets.car` 均存在、无签名/描述文件目录文件、二进制不含 `invalid qa eval header` 和 QA slug、`file` 输出含 `arm64` 且不含 `x86_64`、`xcrun vtool -show-build` 匹配 `platform IOS` 且不含 `IOSSIMULATOR`、plist 平台为 `iPhoneOS`，`CFBundleShortVersionString == package.json version`；
  - 用原生 `/usr/bin/zip -qry` 打 `Payload` 目录，再用 `unzip -l` 复核必需条目齐全且无签名文件，最后清理临时目录。
- **版本号与测试对齐**：源码全量升到 `0.7.2`（`702`），`package.json`/`package-lock.json`/`agents/service.mjs`/`tests/unit/agents.test.mjs`/三端 `appInfo.version`/Android `versionName,versionCode`/iOS 两个 `Info.plist`/鸿蒙 `app.json5` 全部一致。

### 11.2 单测与全量门禁结果

- `tests/unit/mobile-prepare.test.mjs` 新增 2 个测试（总文件数保持 **45 个 unit 文件**，用例数从 208 → **210**）：
  1. `build-ios-device-ipa payload cleanup, plist normalization and bundle/IPA validators`：用假 bundle 实测 `cleanPayloadCopy` 剥离 `_CodeSignature` 和 `embedded.mobileprovision` 并用真 `plutil` 改写 `Info.plist`；用可注入 `execFileImpl` 覆盖 `validateUnsignedDeviceApp` 通过分支和 `x86_64`、`IOSSIMULATOR`、QA endpoint marker、QA repo slug、`_CodeSignature`、`embedded.mobileprovision`、错误 `CFBundleSupportedPlatforms` 等全部拒绝分支；覆盖 `assertIpaZipEntries` 文件不存在/缺条目/含 `_CodeSignature/` 分支和 `buildIosUnsignedDeviceIpa({ qa: true })` 拒绝分支、`cleanPayloadCopy` 缺 `Info.plist` 分支。
  2. `ShareQueueStore.swift compiles with swiftc and handles both App Group and missing-container fallback on macOS`：用 `xcrun swiftc` 把仓库原样 `ShareQueueStore.swift` 与测试驱动编译成 macOS 可执行文件真跑（约 2.7 秒），断言正常临时目录下去重、尾标点剥离、`http://` 不提取、计数、`drain` 清空落盘，以及 `containerURLProvider = { nil }` 后 `isAvailable=false`、`append=0`、`pendingCount=0`、`drain=[]` 不崩溃。
- **实测结果**：macOS 本机 `npm test` **248/248 全过**（unit 210 + component 38，9 个组件文件 38 个用例；含 1 个 `swiftc` 原生编译执行测试）；Linux CI 上该 `swiftc` 测试按平台条件 `skip`（附原因 `requires macOS swiftc toolchain`），**247 通过 + 1 skipped，0 fail**（`coverage-gate.mjs` 只检查进程退出码为 0，不拒绝 skipped）。IPA 校验单测内的 `plutil` 已改为纯 JS 内存 mock（`execFileImpl` 注入），Linux/macOS 上都真实执行全部校验分支；覆盖率门禁实测仍为**行 99.92%（11723/11732）、函数 97.11%（1141/1175）**（本轮未改纳入统计的 TS/TSX 业务文件）；`npm run verify` 全绿（含 `mobile:project:check`）。

### 11.3 iOS 模拟器双路径实测（截图与断言 JSON）

- **测试方式（不往产品源码加任何测试后门）**：在 `/tmp/yj-share-harness` 建独立临时 iOS App（bundle id `app.yanjian.shareqa.harness`，带 App Group `group.app.yanjian.mobile` entitlement，Xcode 模拟器 `Sign to Run Locally` 签名），**直接 symlink 编译仓库原样 `ShareQueueStore.swift` 与 `ShareViewController.swift`** 进同一 Swift module，通过内部接口 `handleShareUrls` 与 `containerURLProvider` 驱动真实 UI 和真实存储，用 `UIStackView` 渲染后的真实按钮 `sendActions(for: .touchUpInside)` 触发复制，读 `UIPasteboard.general.string` 验证。宿主 App 带 `SceneDelegate`（Xcode 27 强制 UIScene）。
- **设备**：仅自有 QA 模拟器 `YanjianMobileQA-iPhone`（`AE8BC196-BD52-4EAB-B7CB-234FB7531807`）。证据保存在仓库外 `~/.config/yanjian-qa/icon-v0.7.2/`：

| 步骤 | 实测输入与动作 | 自动化断言结果（JSON 实测值） | 截图人工核对结论 |
| --- | --- | --- | --- |
| ① 正常 App Group 容器路径 | 默认 `containerURLProvider`（真 App Group 容器），先 `drain()` 清空，创建 `ShareViewController` 调 `handleShareUrls(["https://example.com/share-072-normal"])` | `step1-result.json`：`pass: true`，`statusText = "已保存到研笺投递队列（共 1 条待投递）"`，`copyHidden = true`，`pendingCount = 1`，`urlText = "https://example.com/share-072-normal"` | `ios-share-normal-queued.png`：正常路径只有蓝色「完成」按钮，隐藏复制按钮被 `UIStackView` 收起**无多余空白** |
| ② 无容器降级（模拟免费重签）复制前 | 宿主内设 `ShareQueueStore.containerURLProvider = { nil }`（模拟 SideStore 剥 App Groups 后 `containerURL` 为 nil），新建 `ShareViewController` 调 `handleShareUrls(["https://example.com/share-072-fallback"])` | `step2-before.json`：`pass: true`，`copyHidden = false`，`copyTitle = "复制链接"`，`statusText = "当前签名不含共享目录权限，无法直接写入研笺。请点下方「复制链接」，再到研笺收件箱粘贴投递。"`，URL 显示正确 | `ios-share-fallback-before-copy.png`：三行说明文字、URL、浅蓝「复制链接」与下方蓝色「完成」层次分明、间距均匀无重叠，未自动关闭 |
| ③ 无容器降级点击「复制链接」后 | 对 `accessibilityIdentifier == "share-ext-copy"` 的真实 `UIButton` 调 `sendActions(for: .touchUpInside)` | `step2-after.json`：`pass: true`，`pasteboard = "https://example.com/share-072-fallback"`（精确等于链接），`copyTitle = "已复制"`，`statusText = "已复制！请打开研笺，在收件箱「链接快速投递」框粘贴并点「投递」。"` | `ios-share-fallback-after-copy.png`：按钮变「已复制」，顶部状态清晰显示下一步操作指引 |
| ④ 主 App 跨进程消费队列 | 关闭临时宿主 App（保留 App Group 里第①步写入的 1 条链接），在模拟器全新安装非 QA `0.7.2` `YanjianMobile.app`（主 App 与扩展 `CFBundleShortVersionString` 均实测 `0.7.2`）并启动 | 宿主文件系统 App Group 容器 `yanjian-share-queue-v1.json` 在启动前含第①步 1 条 URL，主 App 启动约 12s 后读取内容为 **`[]`**（`share.consume` 调 `ShareQueueStore.drain()` 成功消费清空） | `ios-main-app-drained-inbox.png`：主 App 收件箱完整正常渲染，顶部「链接快速投递到收件箱」输入框与「投递」按钮清晰可见，无 Keychain/安全报错页 |

- **④ 的诚实补充边界**：该全新主 App 实例**未登录 GitHub**，因此主 App 把队列 `drain` 弹出后，调 `submitSharedUrlImpl` 在第 127 行抛 `请先登录 GitHub 后再投递链接`（投递是写远端数据私库 `inbox/`），`MobileLinkDock` 逐条 `catch` 继续导致候选未写入远端、收件箱显示 `待确认 0`。这证实了：**队列消费清空为 `[]` 是真的，但未登录实例不会保留候选**。这是既有 `MobileLinkDock`/`submitSharedUrlImpl` 行为（本轮未改 TS 投递链路），已在中英文 README 与 §11 明确告知用户「先登录并配置数据私库再分享」。
- **测后清理核验**：临时宿主 App 已 `simctl uninstall`、`/tmp/yj-share-harness` 已删除，模拟器内 `/data` 临时结果随宿主卸载清除；`simctl shutdown AE8BC196…` 后状态为 `Shutdown`。另一会话的 `iPhone 17 (1AC1D714…)` 保持 `Booted` 未触碰。

### 11.4 发布产物核验与已知边界

- **构建产物（版本 `0.7.2` / `702`，存放于 `/tmp/yanjian-release-0.7.2/`）**：
  - `yanjian-android-0.7.2-release.apk`：签名证书 SHA-256 `37540c6b3e1a05dcee0038088c85d72a43ed9c8bb027f2b115a5de38d7cba188`（同前版可覆盖升级），`versionCode=702` / `versionName=0.7.2`，`icon='res/BW.xml'` 经 `aapt dump xmltree` 确认为 `<adaptive-icon>`；
  - `yanjian-harmonyos-0.7.2-unsigned.hap`：未签名；
  - `yanjian-ios-0.7.2-unsigned.ipa`：**379,974 B**，`Payload/YanjianMobile.app/YanjianMobile` 与内嵌 `PlugIns/YanjianShare.appex/YanjianShare` 经拆包 `file` 均为 `Mach-O 64-bit executable arm64`、`vtool` 均为 `platform IOS`（`minos 17.0`），`codesign -dv` 返回 `code object is not signed at all`，两个 `Info.plist` 均为 `CFBundleSupportedPlatforms=[iPhoneOS]`、`DTPlatformName=iphoneos`、版本 `0.7.2`/`702`，均含 `Assets.car`；
  - **解压后逐文件扫描**（不是只扫压缩包原始字节）：三个 zip 包分别解出 22 / 22 / 30 个文件，逐个读取字节确认**不含 `yanjian-mobile-qa-` 也不含 QA 数字 `repoId <QA_REPO_ID>`**；源码无硬编码个人 Team ID/邮箱（`privacy:check` 与 `mobile:project:check` 通过）。
  - `SHA256SUMS.txt` 本地 `shasum -a 256 -c` 三个全 `OK`：
    - `8c6fe9cdcd85ea863bcd2d208d2d22c59ab3f49718e55477d55eb5ebe971b993  yanjian-android-0.7.2-release.apk`
    - `0b5f21486b10991e857a83b54abedb17890fe8477453ce93e26e4067f2a21e2d  yanjian-harmonyos-0.7.2-unsigned.hap`
    - `b7590cc4bba72aee176cd18563e6670bcfb524e94af335efb690bc8bdf9dd194  yanjian-ios-0.7.2-unsigned.ipa`
- **仍未测边界（诚实保留）**：未签名 iOS IPA **未在物理 iPhone 上用 SideStore/AltStore 实际重签安装测试**；免费自签下 `UIScene`/`Keychain` 在真机重签描述文件里的 `keychain-access-groups` 前缀由 SideStore 决定，真机 Keychain 行为未验证；iOS 分享面板弹窗内的真实分享流程在免费自签真机上未测（无设备）；未登录时系统分享队列先 `drain` 后失败丢链接属既有边界，本轮未改 TS 投递队列事务性。

### 11.5 本轮新踩坑速查

| 现象 | 根因 | 避坑做法 |
| --- | --- | --- |
| `iphoneos` 真机构建失败，`ValidateEmbeddedBinary` 报 `This target is built for iOS Simulator but contains embedded content (YanjianShare.appex) built for iOS` | `apps/mobile/ios/Info.plist` 手工写死了 `CFBundleSupportedPlatforms=[iPhoneSimulator]` 和 `DTPlatformName=iphonesimulator`，`builtin-infoPlistUtility` 在真机构建时原样保留了源 plist 的这两个值，导致主包平台标识为模拟器而内嵌扩展为 `iPhoneOS` | **从源 `Info.plist` 删掉这两个键**，交给 `builtin-infoPlistUtility` 按 `-platform` 自动注入；保持原生 `ValidateEmbeddedBinary` 开启（未签名构建加 `CODE_SIGNING_ALLOWED=NO` 后该工具不再传 `-signing-cert`，只校验平台一致性，不会误拦） |
| 想跑 `xcodebuild -target … -derivedDataPath …` 报 `The flag -scheme … is required when specifying -derivedDataPath` | Xcode `xcodebuild` 参数约束：用 `-derivedDataPath` 必须配 `-scheme`（且临时 `xcodegen` 默认只生成 user scheme 时共享 scheme 可能不存在） | 临时工程不带 `-derivedDataPath`，改用 `-target <Name>` + `CONFIGURATION_BUILD_DIR=<dir>` 指定产物目录 |
| 临时宿主 Swift 编译报 `Expressions are not allowed at the top level` | Swift 规定只有文件名为 **`main.swift`** 的文件允许顶层可执行语句，文件名叫 `HarnessMain.swift` 不行 | 临时入口文件名固定为 `main.swift`（用 `UIApplicationMain(...)` 显式调用） |
| 临时 UIKit App 在 iOS 模拟器启动约 1s 即 SIGTRAP 退出，日志报 `Application failed to launch: UIScene life cycle is required for apps built with this SDK` | Xcode 27 SDK 构建的所有 App（包括测试临时宿主）强制 UIScene 生命周期，纯 `AppDelegate` 创建 `window` 不再被接受 | 临时宿主也必须实现 `AppDelegate.application(_:configurationForConnecting:)` 返回带 `SceneDelegate` 的配置，并在 `Info.plist` 配 `UIApplicationSceneManifest`（`UISceneDelegateClassName` 写 `$(PRODUCT_MODULE_NAME).SceneDelegate`） |
| `ShareViewController` 隐藏按钮后界面上方多出一块固定高度空白 | Auto Layout 中 `view.isHidden = true` **不会折叠高度约束**，空白仍占 `46pt + spacing` | 把按钮放进竖向 **`UIStackView`（`arrangedSubviews`）**，StackView 会自动折叠 `isHidden` 的 arranged 子视图高度与相邻间距（已在 `ios-share-normal-queued.png` 目验零空白） |
| 直接 `buffer.includes("yanjian-mobile-qa-")` 扫 `.ipa/.apk/.hap` 原始字节没发现 QA 标识，以为安全 | `.ipa/.apk/.hap` 都是 ZIP 压缩包，内部 JS/文本默认 deflate 压缩，明文标识在压缩字节里不可见 | **必须解压后逐文件读取解压后的字节扫描**（本轮三个包分别扫描 22/22/30 个解压文件确认零 QA 标识） |
| 新增 `tests/unit` 在 Mac 本地全过但 Linux CI 三路同时报 `plutil`/`xcrun` ENOENT（`pass=246, fail=2`） | `tests/unit/*.test.mjs` 在 Ubuntu CI 上运行（AGENTS.md 规定单测须保持环境纯净），直接调用 macOS 专有的 `plutil` 或 `xcrun swiftc` 会在 Linux 上找不到二进制 | 构建脚本本身的工具调用通过 `execFileImpl` 注入，单测用纯 Node mock `plutil` 的 `json`/`xml1` 转换（内存 Map 存对象），所有校验逻辑跨平台真跑；确实依赖 `swiftc` 原生编译的测试用 `test(name, { skip: process.platform !== 'darwin' ? '原因' : false })` 在非 macOS 跳过，并确认 `coverage-gate.mjs` 只看退出码不受 skipped 影响 |

### 11.6 GitHub Release 与线上 Pages 上线核验（全部实测通过）

- **第一次 push CI 失败与修复（如实记录）**：首轮功能提交 `328943e` push 后，`main` CI run `51981938909` 三路在 1 分钟内失败（`Tests exit=1, pass=246, fail=2`），失败项正是 §11.5 表最后一行记录的「单测直接调用 macOS `plutil` / `xcrun swiftc` 在 Ubuntu CI 找不到二进制」。修复提交 `cacfbf9`（`test(mobile): make IPA unit test cross-platform and gate swiftc test to macOS`）后：
  - 本地 macOS `npm test` 248/248、`npm run test:coverage`（行 99.92%、函数 97.11%）与 `npm run verify` 全过；
  - `main` CI run **`51982404283`** **全绿**（`test (22)`、`test (24)`、`local-first` 内 `verify` + 全部 12 套 Playwright E2E 均 `success`，Linux 单测为 247 pass + 1 skipped、0 fail）。
- **`v0.7.2` tag 与 Release**：
  - annotated tag `v0.7.2` 指向提交 `cacfbf9a37e3eae0433d5956f3e9b2aea550f1c4` 并已推送；tag CI run **`51982787794`** **全绿**（`test (22)`、`test (24)`、`local-first` 均 `success`）。
  - GitHub Release **`v0.7.2`** 已发布（`https://github.com/King-ty/Yanjian/releases/tag/v0.7.2`），`gh api .../releases/latest` 实测 `tag_name=v0.7.2`、`draft=false`、`prerelease=false`（latest 正式版），附件 4 个齐全：`yanjian-android-0.7.2-release.apk`、`yanjian-harmonyos-0.7.2-unsigned.hap`、`yanjian-ios-0.7.2-unsigned.ipa`、`SHA256SUMS.txt`。已发布的 `v0.7.1` tag（仍指向 `ca40563`）未改动。
  - **从 GitHub 实际下载全部附件复验**：`shasum -a 256 -c SHA256SUMS.txt` 三个包全 `OK`（哈希与 §11.4 本地一致）；APK `apksigner verify --print-certs` 证书 SHA-256 为 `37540c6b3e1a05dcee0038088c85d72a43ed9c8bb027f2b115a5de38d7cba188`；IPA 解压后两个二进制 `file` 均为 `Mach-O 64-bit executable arm64`、`vtool` 均为 `platform IOS`（`minos 17.0`）、`codesign -dv` 报 `code object is not signed at all`，`Info.plist` 为 `CFBundleShortVersionString=0.7.2`、`CFBundleVersion=702`、`CFBundleSupportedPlatforms[0]=iPhoneOS`。
- **Pages 部署与线上主屏幕配置实测**：
  - 经 owner 授权执行 `gh workflow run pages.yml --ref main`，run **`51982802993`** 结果 **`success`**。Worker 网关未部署（无变更）。
  - `curl` 直连线上带 cache-buster 参数实测：`https://king-ty.github.io/Yanjian/` 与 `https://king-ty.github.io/Yanjian/auth/callback/` 页面均包含 `<link rel="apple-touch-icon" href="/Yanjian/assets/apple-touch-icon-23kb2r-u.png" />`、`<meta name="apple-mobile-web-app-capable" content="yes" />` 和 `<meta name="apple-mobile-web-app-status-bar-style" content="default" />`；
  - `https://king-ty.github.io/Yanjian/assets/apple-touch-icon-23kb2r-u.png` 实测返回 **HTTP 200**、`Content-Type: image/png`，下载文件与仓库 `web/apple-touch-icon.png` **`diff` 逐字节一致**。

---

## 12. 后台定时拉取 + 有新才通知 改造与三端实测（2026-12-27，中间周期轮询迭代记录）

> **阅读提示**：本节记录的是中间「固定分钟周期轮询」迭代的实现与实测（`intervalMinutes` / `JobScheduler.setPeriodic` 15–1440 分钟 / 鸿蒙 clamp 120 分钟）；随后 owner 拍板改为「**用户自选每日时间点**（默认 09:00 / 20:00，1–5 个 `HH:MM`），到点拉取、有新才通知」，**随 `v0.7.3` 正式发布的最终行为与实测以 §13 为准**。本节保留作为设计演进和踩坑（`ACCESS_NETWORK_STATE`、1904 hidumper、跨进程心跳等仍通用）的历史记录。

> **需求起因（owner 原话反馈）**：原先「App 打开同步后弹新候选通知」（人都已经打开了还弹啥通知）和「每日定时空闹钟」（不管有没有新数据到点盲响）都没有实际价值；owner 拍板应改为**「定时拉取（检查），如果有新的就弹通知告诉用户」**，并指出参考最新版 LifeLog 的通知系统、鸿蒙是可以做到的。

### 12.1 对 LifeLog 最新通知系统的研读结论（借鉴了什么、没照搬什么）

研读本机 `~/LifeLog`（当时 HEAD `b765bca`，2026-12-27）：
- **LifeLog 鸿蒙用的是 `reminderAgentManager` 代理提醒**（`harmonyos/.../host/Reminders.ets`）：它的通知对象是**已知日程/习惯时间**，在排程那一刻就把标题正文算好交给系统代理提醒，到点由系统直接弹窗，**不需要触发时跑代码联网拉数据**。它能这么用是因为 LifeLog 的 `agentreminder` 能力早已审核通过、使用含 `app-services-capabilities["com.huawei.service.notification.agentreminder"]` 的手动调试 `.p7b`（见 LifeLog `docs/HARMONYOS-TESTING.zh-CN.md` 第 28–32 行明确记载：DevEco 自动签名生成的 Profile 不含该能力，必须后台审核通过后**手动新建 Profile**，并用 `getAllValidReminders()` **回读验证**注册成功，对应 `publishVerified`）。
- **直接借鉴的三条工程方法**：① **注册后回读校验**（研笺鸿蒙周期任务用 `workScheduler.obtainAllWorks()` 回读确认 `workId=6201` 在系统队列且 `isRepeat=true` 才报 `watchScheduled=true`）；② **宁可重试不静默丢**（LifeLog `lib/reminder-delivery.ts` 先 claim 带过期、发送成功才 settle delivered；研笺后台检查器改为**通知发布成功后才推进 `knownInboxNames` 基线**，权限未开/发布失败记 `notify-blocked` 不推进、下次重试，拉取失败记 `fetch-failed` 也不推进）；③ **串行队列防并发重入**（LifeLog `private serial: Promise<void>`；研笺鸿蒙 Runner 加 `watchSerial` 串行 Promise 链，Android `runOnce` 本身 `synchronized`）。
- **没有照搬代理提醒的原因**：代理提醒到点只弹**排程时写死的文案**，不会在触发时替你拉 GitHub 再决定弹不弹。研笺要的是「拉到新数据才通知」，因此鸿蒙用系统 **`WorkScheduler` + `WorkSchedulerExtensionAbility`** 后台扩展跑代码拉取，Android 用系统 **`JobScheduler`** 拉取，**均不依赖代理提醒审批、也不需要服务端推送**。

### 12.2 实现要点与契约变更

- **产品行为**：三端取消「前台同步完弹新候选横幅」和「每日空闹钟」；改为「后台定时静默拉私库 `inbox/` 文件名列表 → 有新增且 App 不在前台才弹通知」。通知标题「研笺收件箱有新候选」，正文默认 `新增 N 条候选，点开同步查看`（N 按新文件 JSON 内 `items` 长度精确累加，不是只数文件数），opt-in 开启 `includeTitles` 时附最多前 2 个真实标题（正文 ≤200 字）。首次只建基线（`baseline`）不弹存量；点击通知深链跳 `#inbox` 由主 App 同步展示内容。设置页提供开关、周期选择（15/30/60/120/240/360 分钟，默认 30）、立即检查按钮与原生状态回显。
- **桥命令保持 14 个**：用 `notifications.configureWatch` 替换不再使用的 `notifications.setDailyReminder`（TS `MOBILE_BRIDGE_COMMANDS`、Android `COMMANDS`+switch、iOS `allowedCommands`+switch、鸿蒙 `switch case` 四处同步替换，`check-mobile-project.mjs` 对齐门禁通过）。`configureWatch` 入参 `{ enabled, intervalMinutes(15–1440), includeTitles, runNow?, repo: { ownerRepo, branch, expectedRepoId? } }`（**非密仓库配置通过参数存原生持久化存储；Token 绝不通过该参数传递，由原生后台直接读 Keystore/Asset Store**）。`runNow: true` 时在原生桥后台工作线程同步跑完一次检查并返回最新 `NotificationStatusData`。`status()`/`configureWatch` 统一返回 `{ permissionEnabled, watchScheduled, reminderMode, intervalMinutes(原生实际生效值), lastCheckAt, lastFound, lastCheckSummary, detail? }`。
- **各端原生实现**：
  - **Android**：纯 Java `InboxWatchService`（`JobService`）+ `InboxWatchRunner`（`synchronized` 串行）+ `NotificationBridge` 管理 `JobScheduler`（`WATCH_JOB_ID=6201`，`setPeriodic` + flex=周期 1/5，`setRequiredNetworkType(NETWORK_TYPE_ANY)`，`setPersisted(true)`）；`ReminderReceiver` 保留 `BOOT_COMPLETED` 重排；`MainActivity` 启动重排并在 `onResume`/`onPause` 写内存 `appForeground`（JobService 跑主进程共享内存标志，进程新起默认 false 即后台）。**新增普通权限 `ACCESS_NETWORK_STATE`**（原因见 §12.5 踩坑 1）。
  - **鸿蒙**：`InboxWatchWork.ets`（`WorkSchedulerExtensionAbility`，`onWorkStart` 调 `runInboxWatchOnce` 后 `workScheduler.stopWork(work, false)` 只停本次保留周期），`module.json5` 新增 `extensionAbilities`（`type: "workScheduler"`，已过官方 modulecheck 打包校验并核对编译后 HAP 内 `module.json` 确实含该项）。**官方最小循环周期 2 小时**：原生把小于 120 分钟的请求 clamp 为 `120`，`intervalMinutes` 字段如实返回生效值 120，UI 如实展示「生效周期：120 分钟」。跨进程前台状态用 preferences `appForeground` + `appForegroundAt`（前台每 30 秒心跳刷新，超过 3 分钟未刷新视为后台，防进程被 SIGKILL 留下永久 `true` 导致后台永远不通知）；`InboxWatchRunner` 用模块级 `watchSerial` Promise 链串行执行防并发同时读旧基线重复弹。Runner 不依赖 `reminderAgentManager`，因此**不受当前代理提醒审核进度阻塞**（`module.json5` 权限声明暂保持原数组不动）。
  - **iOS**：`NotificationBridge.swift` 的 `status`/`configureWatch` 明确返回 `reminderMode: 'unsupported-background-check'`、`watchScheduled: false`，不创建 `UNCalendarNotificationTrigger` 闹钟（删除 `setDailyReminder` 并同步更新门禁断言；保留 `UNUserNotificationCenter` `postLocal` 能力和 `willPresent`/`didReceive` 深链处理）。设置页在 iOS 上禁用后台检查开关、周期下拉和立即检查按钮，并显示「iOS 系统限制普通 App 后台定时联网拉取…需要服务端远程推送（当前未实现）」的诚实说明。
  - **安全调试门禁**：鸿蒙 `Index.ets` 开启 `webview.WebviewController.setWebDebuggingAccess(true)` 但严格包在**唯一的 `if (BuildProfile.DEBUG)` 守卫块**内（仅 debug 构建开 ArkWeb CDP，release 关闭）；`check-mobile-project.mjs` 用「剥掉该唯一守卫块后源码不得再出现 `setWebDebuggingAccess`」的正则剥离法强制检查，并在 `mobile-prepare.test.mjs` 补了两种篡改拒绝测试（追加未守卫调用、把守卫改成 `if (true)` 均须报错）。

### 12.3 Android 模拟器实测结果（全部 PASS，7/7）

- **环境**：无窗口临时 AVD（`-d pixel_6`、`android-36;default;arm64-v8a`，`-no-window -memory 2048`），安装非 QA debug 包，`pm grant` 授予 `POST_NOTIFICATIONS`；通过 `scripts/qa/android-cdp.mjs` 连接 WebView CDP，直接调原生桥写 `credentials.write` 把 `gh auth token` 内存值写入 Keystore（**全程不打印、不落盘 token**），检查目标设为专用 QA 测试私库 `<QA 测试私库>`（`repoId=<QA_REPO_ID>`，Runner 只发 GET 不写任何仓库）。证据目录（仓库外）：`~/.config/yanjian-qa/watch-notify/`（`android-watch-results.json`、`android-notif-dump.txt`、`android-after-watch-app.png`，复跑脚本 `qa-android-watch.mjs`）。

| 用例 | 实测结果（原生返回 JSON / 系统 dump） | 结论 |
| --- | --- | --- |
| A 首次只建基线 + 周期任务注册 | `watchScheduled: true`、`intervalMinutes: 15`、`reminderMode: "jobscheduler"`、`lastCheckSummary: "baseline"`、`lastFound: 0` | PASS |
| A2 `dumpsys jobscheduler` 系统注册确认 | dump 中存在 `app.yanjian.mobile` 的 `6201` 周期任务 | PASS |
| B App 前台有 2 条新增（1 个含 2 items 的新文件） | `lastCheckSummary: "foreground-no-notify"`、`lastFound: 2`，`dumpsys notification` 无「研笺收件箱有新候选」（基线推进） | PASS |
| C App 按 Home 退后台且无新增 | `lastCheckSummary: "no-new"`、`lastFound: 0`，通知栏仍无新通知 | PASS |
| D 后台用官方 `cmd jobscheduler run -f app.yanjian.mobile 6201` 触发系统 JobService（1 个含 3 items 的新文件） | `cmd` 输出 `Running job [FORCED]`，通知中心出现「研笺收件箱有新候选」，`lastCheckSummary: "notified"`、`lastFound: 3`（**按 items 精确计为 3 条而非 1 个文件**） | PASS |
| D2 通知正文内容 | dump 同时含 `新增 3` 与 opt-in 标题 `QA后台标题One`（或 Two） | PASS |
| E 再次触发系统 Job 无新增 | `lastCheckSummary: "no-new"`、`lastFound: 0`，不重复发新通知 | PASS |

- **清理核验**：创建的 2 个 QA 测试 JSON 文件已通过 `gh api` 删除并二次查询确认 QA `inbox` 内 `watch-qa-`/`hm-*` 残留为 **`[]`**；临时 AVD 已 `avdmanager delete` 删除并手工确认无残留目录，`~/.android/avd/` 只剩用户原有 `LifeLog_PublicRelease_API36`；无残留 QEMU 进程。

### 12.4 鸿蒙模拟器实测结果（A–E 全 PASS + 系统 WorkScheduler 独立扩展进程后台实测通过）

- **环境**：自有 `Pura 70` 实例 **`-noWindow -hdcPort 15555` 无窗口运行**（不弹窗不碰鼠标），本地 OpenHarmony 调试签名 debug HAP（源码 `signingConfigs: []` 未动）；用 debug-only ArkWeb CDP（`hdc fport` 转发本机端口）直接调原生桥写 token 到 Asset Store、读真实 `preferences`/`obtainAllWorks` 状态；通知验证结合 `notificationManager.publish` 成功返回与**系统下拉通知中心实机截图人工核对**。证据目录 `~/.config/yanjian-qa/watch-notify/`（`harmony-watch-results.json`、`harmony-notification-shade.jpeg`、`harmony-ext-notification-shade.jpeg`、`harmony-ext-hilog.txt`）。

1. **A–E 行为矩阵（5/5 PASS）**：
   - A：请求 `intervalMinutes: 30` 时，原生按鸿蒙官方约束 clamp 生效为 **`120` 分钟**（返回 `intervalMinutes: 120`），`reminderMode: "work-scheduler"`，`watchScheduled: true`（`obtainAllWorks` 系统回读到周期任务），首次 `lastCheckSummary: "baseline"`、`lastFound: 0` 不弹通知；
   - B：前台（拉起主界面）遇到含 2 items 新文件 → `foreground-no-notify`、`found: 2` 不弹；
   - C：按 Home 退后台无新增 → `no-new`、`found: 0` 不弹；
   - D：后台放入含 3 items 新文件 → `notified`、`found: 3`，`notificationManager.publish` 成功；下拉通知栏截图 **`harmony-notification-shade.jpeg`** 人工查看确认：左侧研笺新品牌图标、标题「研笺收件箱有新候选」、右上「刚刚」、正文**「新增 3 条：HM后台标题甲；HM后台标题乙」**完整清晰；
   - E：再次后台触发无新增 → `no-new` 不重复弹。
2. **系统 WorkScheduler 触发独立扩展进程后台执行（关键链路实证通过）**：
   - 使用**华为官方《延迟任务(ArkTS)》文档规定的调试命令** `hdc shell hidumper -s 1904 -a '-t app.yanjian.mobile InboxWatchWork'`（WorkScheduler 系统服务 ID 为 **1904**，`-t` 后跟包名与 Extension 名，官方专门用于快速验证 `onWorkStart` 回调）在 App 按 Home 退后台后手动触发系统回调；
   - 设备日志（`harmony-ext-hilog.txt`）捕获到**独立后台扩展进程**运行记录（进程名明确为 `:workScheduler`，不是主 App 进程）：
     `I A00000/p.yanjian.mobile:workScheduler/YanjianWatch: work extension started workId=6201`
     `I A00000/p.yanjian.mobile:workScheduler/YanjianWatch: inbox watch done found=2 posted=true`
     （对应不含空格完整包名前缀被系统日志缩写为 `p.yanjian.mobile:workScheduler`，`found=2` 精确对应刚上传文件内的 2 个 items，`posted=true`）；
   - 通知栏截图 **`harmony-ext-notification-shade.jpeg`** 人工核对：通知卡显示研笺新图标、「研笺收件箱有新候选」、「刚刚」、正文**「新增 2 条：HM扩展触发标题A；HM扩展触发标题B」**完整清晰。**证明 App 不在前台时，鸿蒙系统 WorkScheduler 能真实拉起独立扩展进程去 GitHub 拉到新候选并发出带数量和标题的本地通知**。
   - 测试脚本细节如实记录：脚本在观察到 `found=2 posted=true` 日志后调桥 `status()` 时，因手动触发后又有后续空差集检查把 `lastCheckSummary` 刷新为 `no-new`/`lastFound: 0`（后一次空跑覆盖了上一次瞬时摘要文本，但通知已发出且基线已推进未重复弹）。 Runner 随后已补 `watchSerial` 串行锁进一步消除并发重入，并通过 hvigor 编译与全量测试。
   - 另一个设计取舍如实记录：测试中曾尝试给 `runNow` 附加一个 `earliestStartTime: 20000`（20 秒）的一次性 `workId=6202` 兜底任务，120 秒内未被系统调度（官方说明 `earliestStartTime` 只是「最早可触发时间」而非定时必执行承诺，系统会合并调度窗口），因此已将该一次性兜底**从生产代码中移除**，保持设计简单（`runNow` 本身就在桥后台线程同步跑完返回）。自然 2 小时周期到点自动唤醒未在测试中干等 2 小时（注册回读 + 官方 1904 强制触发回调已完整验证调度链路）。
3. **模拟器与私库清理核验**：QA 私库测试文件全部删除并复查无 `watch-qa-`/`hm-*` 残留；`Emulator -stop "Pura 70"` 正常关机，`hdc list targets` 为 `[Empty]`，无残留 `Emulator -start` 进程；fport 转发已移除；临时签名 HAP 与许可输入临时文件已删除。
4. **正式私库变动说明（非测试写入）**：测试期间查询正式私库 `<正式数据私库>` 发现 HEAD 从 `96b752d…` 变为 `0944d2e8…`，经 GitHub API 查提交详情核实为 **owner 自己的 Kimi 定时 Agent 正常投递 `inbox/2026-12-27-agent-demo-0000.json`**（`message: Submit Yanjian candidate inbox/...`，`author: King-ty`），与测试脚本无关（测试脚本全程只向 QA 私库写测试文件）。**未对该正式投递做任何回滚或改动。**

### 12.5 本轮新踩坑速查（全部实测实锤）

| 现象 | 根因 | 正确做法 |
| --- | --- | --- |
| Android 启动即 `FATAL EXCEPTION` 反复崩溃导致 ActivityManager「Process ... crashed too many times, killing」，报 `SecurityException: android.permission.ACCESS_NETWORK_STATE required for jobs with a connectivity constraint` | `JobInfo.Builder.setRequiredNetworkType(NETWORK_TYPE_ANY)` 属于网络连接约束，Android 系统强制要求 App 声明 `ACCESS_NETWORK_STATE`；缺该权限时 `JobScheduler.schedule` 直接抛 `SecurityException`（若在 `onCreate` 和开机广播中无保护调用还会循环崩进程） | 在 Manifest 声明普通权限 `android.permission.ACCESS_NETWORK_STATE`（安装即授予、无用户弹窗），同步更新 `check-mobile-project.mjs` 权限白名单为四权限；`BOOT_COMPLETED` 广播接收器内对重排逻辑加 `try/catch` + `Log.w` 兜底防开机崩溃循环 |
| 测试脚本按 `JobScheduler` 后台预期点「首次建基线」却返回 `no-new`，以及 `status` 瞬时摘要被后续空跑改写 | `hdc install -r` / `adb install -r` 覆盖安装保留应用数据（preferences 里已有上次基线）；且 `lastCheckSummary` 记录的是**最近一次**检查摘要，一次有新增通知后紧接着的第二次空检查会把它写成 `no-new`（但通知已发出且不会重发） | 需要干净首次基线测试时先卸载再装（或清应用数据）；验证「通知真的发了」看 `lastNotifyAt`/`posted` 回执、系统通知 dump 或通知栏实机截图与进程日志，不要只盯会被下一次空跑刷新的瞬时 `lastCheckSummary` |
| 以为鸿蒙 `WorkScheduler` 能像闹钟一样设 15 分钟准点后台拉数据 | 华为官方最新规则：循环任务 `repeatCycleTime` **最小 2 小时**，且受应用活跃分组（经常使用组最小 4h 等）与省电窗口调度，非精确定时器；`earliestStartTime` 也只是最早可触发时间而非必到点执行承诺 | 鸿蒙原生把周期 clamp 到 `>=120` 分钟并在 `status.intervalMinutes` 返回真实生效周期让 UI 如实展示；用户需要「马上看」用 `runNow` 立即同步检查（主 App 同步/立即检查按钮）；测试验证扩展回调用官方 `hidumper -s 1904 -a '-t <bundle> <ExtensionName>'` 手动触发 |
| `hidumper -s WorkSchedule -h` 或 `-s 1917` 返回空输出 | WorkScheduler 系统服务 ID 是 **`1904`**（不是 1917），帮助参数走 `-a '-t ...'` 业务命令格式 | 用官方命令 `hidumper -s 1904 -a '-t <bundleName> <ExtensionAbilityName>'` 手动触发延迟任务 `onWorkStart` 回调验证代码 |
| ArkTS 编译报 `arkts-no-structural-typing`（`BridgeArgs` 传给自定义 `WatchConfigureArgs`）或 `10505001 Expression expected / Cannot find name 'kit'` | ArkTS 只支持名义类型（nominal typing），两个不同 interface 即使字段相似也不能互相赋值；另外用 bash `node -e '...'` 单引号内嵌 JS 模板字符串里的单引号 `'@kit/...'` 会把 shell 单引号提前闭合导致源码引号被吞 | 桥入口参数统一用 `BridgeArgs`（内部共用同一 interface 类型字段 `repo?: RepoConfigArgs`）；**写源码文件一律用 `Write`/`Edit` 工具**，不要在 bash 单引号 `node -e` 里嵌含单引号的大段源码字符串 |
| 跨进程记录「App 是否在前台」时担心主进程被杀残留 `true` 导致后台永远不弹通知 | UIAbility 与 `WorkSchedulerExtensionAbility` 在不同进程运行，内存静态变量不共享；纯文件布尔标志在进程被 SIGKILL 来不及回调 `onBackground` 时会残留 | 用 preferences 写 `appForeground` **加 `appForegroundAt` 时间戳**，前台每 30 秒 `setInterval` 心跳刷新，`onBackground/onDestroy` 写 false，读取方要求 `now - appForegroundAt < 3min` 才认定为前台（超时自动按后台处理） |
| 给 debug-only ArkWeb CDP 加静态门禁时正则误杀合法代码（`mobile:project:check` 报 `must not enable ... unconditionally`） | 写 `/setWebDebuggingAccess\s*\(\s*true/` 直接搜源码，连 `if (BuildProfile.DEBUG) { setWebDebuggingAccess(true); }` 里的合法调用也一起匹配了 | 用「先把唯一合法守卫块 `if (BuildProfile.DEBUG) { ... setWebDebuggingAccess(true); }` 从源码中剥离，再断言剩余源码不含 `setWebDebuggingAccess` 且守卫块恰好 1 个」的方式检查，并补「改成 `if (true)` 或块外追加调用」两条单测验证拒绝 |

### 12.6 测试与门禁最新结果、未测边界说明

- **静态门禁增强**：`check-mobile-project.mjs` 新增检查鸿蒙 `InboxWatchWork` `workScheduler` 扩展声明与源码文件存在、Android `InboxWatchService`/`InboxWatchRunner` 与 Manifest 注册存在、iOS `unsupported-background-check` 返回模式、`Index.ets` 的 ArkWeb 调试开关仅在 `BuildProfile.DEBUG` 内。
- **测试结果**：`npm test` macOS 本地 **244/244 全过**（unit **45 文件 206 用例** + component **9 文件 38 用例**；其中 `notification-coordinator.test.mjs` 重写为覆盖新协调器全部摘要分支/存储异常/串行队列恢复，`notifications-section.test.mjs` 覆盖新卡片全交互与 iOS 禁用态）；`npm run test:coverage` 与 `npm run verify` 全过，最新覆盖率实测**行 99.92%（11697/11706）、函数 97.11%（1142/1176）**（新协调器 `notification-coordinator.ts` 100% 行覆盖）。
- **旧 QA 脚本说明**：`scripts/qa/android-notif-verify.mjs`、`scripts/qa/harmony-notif-verify.py`、`scripts/qa/ios-uitest/.../YanjianNotifUITests.swift` 是 **0.7.0 一期**「每日闹钟 + 前台同步通知」机制的专用验收脚本，内部仍调用已移除的 `notifications.setDailyReminder` 并断言旧字段（`scheduledDaily` 等）。本轮通知机制已重构，**请勿直接运行这些旧脚本判定新功能**；本轮后台拉取通知的可复跑验证脚本为仓库外 `~/.config/yanjian-qa/watch-notify/qa-android-watch.mjs` 与 `qa-harmony-ext.mjs`。后续如需把 QA 脚本收编进仓库维护，可按 `notifications.configureWatch` 契约重写这三个文件。
- **诚实未测边界**：物理 Android / 鸿蒙 / iPhone 真机均未测；鸿蒙周期任务「自然等待 2 小时到点自动触发」未实测（已通过 `obtainAllWorks` 注册回读 + 官方 `hidumper` 1904 强制回调验证扩展执行链路）；iOS 后台定时拉取受系统限制未实现（iOS 上也不再弹任何新候选/每日通知，只能打开 App 自动同步）；Android `am force-stop`（用户在系统设置里强制停止）会按 Android 官方规则停掉 JobScheduler 直到用户下次手动打开 App，这是平台既定行为（本轮 D 用后台运行状态测试系统 Job 触发，未用 force-stop 冒充平台限制）；测试与验证记录时本工作尚未 push、未发新 Release、未改版本号（当前 `0.7.2`），是否发布新版本由 owner 拍板。

---

## 13. v0.7.3 定版：用户自选每日时间点拉取 + 有新才通知（2026-12-27）

> 本节是随 **`v0.7.3`（versionCode `703`）** 正式发布的最终通知模型与实测记录；§12 为中间「分钟周期轮询」迭代的演进记录。

### 13.1 产品决策、契约与三端机制

- **owner 拍板原话**：「我觉得用户自己选时间比较好，一般一天也就两个时间点推送下就足够了吧...定时15分钟一次真没必要」「你不应该定时拉取，如果有新的就弹通知告诉用户吗？我都打开了你弹通知有啥用？以及你给我定时有啥用？」
- **最终产品行为**：
  - 设置页卡片「通知与定时拉取」：每日拉取开关（默认开启）、每天时间点（**默认 `['09:00', '20:00']`**，可添加/删除 **1–5 个** `HH:MM` 时间点，自动去重排序；少于 2 个时禁用对应行的删除按钮，满 5 个禁用「添加时间点」）、「通知显示标题」开关（默认关闭保护锁屏隐私）、「立即拉取一次」按钮。
  - 到点只拉私库 `inbox/` 文件名列表（只 GET 不写库、显式 `User-Agent: Yanjian-Mobile/1.0`、禁重定向），按不可变文件名差集识别新增并详拉最多前 12 个文件累加 `items.length` 计真实条数；**首次只建基线（`baseline`）不弹；无新增记 `no-new`（`lastFound=0`）不弹；App 在前台时（`foreground-no-notify`）推进基线不弹横幅；后台有新时发布「研笺收件箱有新候选」本地通知成功后才推进 `knownInboxNames` 基线**，权限未开/发布失败（`notify-blocked`）或拉取失败（`fetch-failed`）不推进基线留待下次重试。固定通知 id（Android `62002`、鸿蒙 `62003`）防刷屏，点击深链 `#inbox`。
  - **三端彻底移除**「打开 App 同步后弹新候选横幅」和「到点不问数据有没有的 `UNCalendarNotificationTrigger` 空闹钟」；打开/回到 App 仍照常自动同步。
- **契约与持久化**：
  - 桥命令仍为 **14 个**：`notifications.status`、`notifications.requestPermission`、`notifications.postLocal`、`notifications.configureWatch`（替代 0.7.0 `notifications.setDailyReminder`）。
  - `notifications.configureWatch` 入参 `{ enabled: boolean, times: string[](1–5 个 `HH:MM`), includeTitles: boolean, runNow?: boolean, repo: { ownerRepo, branch, expectedRepoId? } }`，返回 `NotificationStatusData` `{ permissionEnabled, watchScheduled, reminderMode, nextTriggerAt, scheduledCount, lastCheckAt, lastFound, lastCheckSummary, detail? }`（不再使用 `intervalMinutes`）。TS 校验见 `lib/platform/mobile/notifications.ts`（`validTimePoints` / `normalizeTimePoints`），三端原生桥各自二次校验 `TIME_RE` 与 1–5 长度。
  - 设置持久化 key 升级为 `yanjian.notify.settings.v3`（默认 `{ watchEnabled: true, times: ['09:00','20:00'], includeTitles: false }`），`runInboxCheckNow()` 对应 `configureWatch` 传 `runNow: true`（JS 超时普通 `15_000 ms`、`runNow` `35_000 ms`；原生 `runNow` 只跑拉取不弹前台横幅）。Token 从不经 `configureWatch` 传递，原生直接读 Keystore / Asset Store；原生检查器只发 GET。
- **三端调度器与边界**：
  - **Android（`reminderMode: "alarm-pull"`）**：每个时间点槽位 `index` 对应独立 `PendingIntent`（`requestCode = TIME_REQ_BASE(6300) + index`，`action = app.yanjian.mobile.CHECK_TIME`，extra `EXTRA_TIME_INDEX = index`），用 `AlarmManager.setAndAllowWhileIdle(RTC_WAKEUP, nextMs, pi)` 排程。到点 `ReminderReceiver` 收到后：① 调 **`scheduleSingleTimeFromPrefs(ctx, index)` 只重排这一个槽位到明天的 `HH:MM`**（`FLAG_UPDATE_CURRENT` 更新本 `requestCode`，绝不取消/改动其它槽位；`updateNextTriggerPref` 取所有未来触发时间的最小值写回 prefs）；② 排一次性 `JobScheduler`（`RUN_NOW_JOB_ID=6203`、0 latency、`NETWORK_TYPE_ANY`）拉起 `InboxWatchService` 后台线程执行 `InboxWatchRunner.runOnce`。全量对齐 `scheduleTimesFromPrefs` 只在 `configureWatch`、App `MainActivity` 启动和 `BOOT_COMPLETED` 调用。`status.scheduledCount` 用 `PendingIntent.FLAG_NO_CREATE` 逐个槽位真实回读。权限为 4 个：`INTERNET`、`ACCESS_NETWORK_STATE`（JobScheduler 网络约束必需普通权限）、`POST_NOTIFICATIONS`、`RECEIVE_BOOT_COMPLETED`；`ReminderReceiver` intent-filter 同时声明 `BOOT_COMPLETED` 与 `app.yanjian.mobile.CHECK_TIME`（闹钟广播本身为显式 Intent，即便不加 action 也能送达，补上便于工具与系统识别）。
  - **鸿蒙（`reminderMode: "timepoint-timer+work-fallback"`）**：① 主进程 `timeTimerId`（`setTimeout`）指向最近时间点，到点 `fireTimepoint` 跑 `runInboxWatchOnce(context, false)` 后 `finally` 重排下次；② `EntryAbility.onCreate` / `onForeground` 调用 `rearmTimepointsIfNeeded`——每次冷启动/回前台都对齐重排 `timeTimerId`，若 `nextTriggerAt` 已过期先补查一次（去掉只在 `timeTimerId === -1` 才检查的盲区）；③ 同时注册系统 `WorkScheduler` 循环兜底任务 `workId=6201`（`InboxWatchWork` 扩展，最小周期 120 分钟，`isPersisted: true`），在独立 `:workScheduler` 进程后台拉取。**跨进程一致性实现（本轮修复）**：`preferences`（`yanjian_notify_prefs`）只由主进程读写配置；跨进程共享的状态与配置快照（`watchEnabled`/`includeTitles`/`repoOwner`/`repoBranch`、`appForeground`/`appForegroundAt` 心跳、`baselineDone`/`knownInboxNames`、各 `lastCheck*`/`lastNotifyAt` 状态字段）统一存 `context.filesDir/yanjian_inbox_watch_state.json`（`readWatchState` 每次直读磁盘、`writeWatchState` 临时文件 `fs.renameSync` 原子替换，扩展进程完全不写 preferences），发通知前再读一次状态文件过滤已被另一进程处理的文件名、写基线取 `mergeUnique` 并集；`NotifyBridge.status()` 也从状态文件读取检查摘要字段。Runner 进程内用 `watchSerial` Promise 链串行，前台心跳 3 分钟过期保护。
  - **iOS（`reminderMode: "unsupported-background-check"`）**：`configureWatch` 校验入参后返回 `watchScheduled: false`、`nextTriggerAt: 0`、`scheduledCount: 0`，不建任何定时闹钟；UI 禁用开关/时间点/立即拉取控件并如实说明需服务端推送（未实现）；保留 `postLocal` 本地即时通知能力但不用于定时拉取。

### 13.2 Android 模拟器实测（API 36 无窗口临时 AVD，真实系统闹钟自动触发）

- **环境与方法**：临时 AVD `pixel_6` + `system-images;android-36;default;arm64-v8a`，`-no-window -no-audio -memory 2048 -no-snapshot-save`，安装 `0.7.3` 非 QA debug APK 并 `pm grant ... POST_NOTIFICATIONS`；启动后通过 WebView CDP（`scripts/qa/android-cdp.mjs`）仅做一次性初始化（`credentials.write` 写内存 `gh auth token` 到 Keystore、首次 `notifications.configureWatch` 配置时间点与 QA 私库 `<QA 测试私库>`（`repoId=<QA_REPO_ID>`）并 `runNow` 建基线）。**退后台后的等待期完全不碰 WebView/CDP**（避免后台 JS 节流干扰计时），改为每数秒 `adb shell run-as app.yanjian.mobile cat shared_prefs/yanjian_notify_prefs.xml` 毫秒级直读原生 SharedPreferences，并用 `dumpsys alarm` 解析系统真实 `Alarm` 记录（`tag=*walarm*:app.yanjian.mobile.CHECK_TIME` 块中的 `origWhen <epochMs>` 与 `window=+...`）与 `dumpsys notification --noredact` 中的通知 `when=` 交叉验证。系统闹钟超时按 **`origWhen + 系统实际 windowMs + 60s 余量`** 计算，不靠拍脑袋固定秒数。
- **实测数据**（时间均为 Asia/Shanghai 本地时间；原始 JSON 与 dump 保存在仓库外 `~/.config/yanjian-qa/watch-timepoints/`，文件 `android-timepoint-results.json`、`android-timepoint-verified.json`、`android-tp5-t1-notification-dump.txt`、`android-tp5-t2-notification-dump.txt`、`android-tp5-mid-alarm-dump.txt`）：

| 用例 | 设定与操作 | 实测系统/原生证据 | 结论 |
| --- | --- | --- | --- |
| A 多时间点独立闹钟注册 | 16:34 排 `times=["16:37","16:41"]`，`includeTitles: true`，`runNow: true` 建基线 | `scheduledCount: 2`、`watchScheduled: true`、`reminderMode: "alarm-pull"`、`lastCheckSummary: "baseline"`、`lastFound: 0`、`nextTriggerAt=16:37:00`；`dumpsys alarm` 挂有 **2 个** `CHECK_TIME` 闹钟，`origWhen` 精确为 `1798360620000`（16:37:00）与 `1798360860000`（16:41:00），系统窗口分别 `96000ms` 和 `276000ms` | PASS |
| B T1 到点后台自动拉取 + 只重排本槽位 | Home 退后台，T1 前向 QA 私库上传 1 个含 2 items 的新文件（标题「时间点T1甲/乙」），全程无任何手动触发 | T1 设定 `16:37:00`，系统闹钟在 **`16:38:36.581`（T1+96.581s，落在系统 96s 交付窗口内）** 自动触发拉取：`lastCheckSummary="notified"`、`lastFound=2`（精确按 items 计 2 条）；通知栏出现「研笺收件箱有新候选」`when=1798360718846`（`16:38:38.846`）；`dumpsys alarm` 中两个槽位 `origWhen` 精确变为 **`1798360860000`（今天 T2 16:41:00，原封未动）与 `1798447020000`（明天 T1 16:37:00，仅 T1 槽位被重排）**；prefs `nextTriggerAt` 更新为 T2 | PASS（数值全中；脚本打印的 B 布尔值因对升序数组 `[今天T2, 明天T1]` 误写下标 `[0]===明天T1` 而显示 FAIL，已核对原始数值并在 `android-timepoint-verified.json` 附注更正为 3/3 通过，原始日志未篡改） |
| C T2 独立触发且无新增不弹通知 | T1 之后不再上传任何新文件，继续等待 T2 触发 | T2 设定 `16:41:00`（其系统窗口 `276s`），在窗口末端 **`16:45:36.580`（T2+276.580s）** 独立触发后台拉取：`lastCheckSummary="no-new"`、`lastFound=0`；通知栏「研笺收件箱有新候选」的 `when` 仍为 **`1798360718846`（`w2 === w1`，没有发任何新通知）**；`dumpsys alarm` 中两个槽位 `origWhen` 均推进到明天：**`1798447020000`（明天 16:37）与 `1798447260000`（明天 16:41）**，2 个闹钟全部保留 | PASS |
| 补充：默认未改 Doze 环境 T1 自动触发 | 更早一轮独立 AVD（`times2` 脚本，不做任何 `deviceidle` 修改）设 T1=`16:16` | T1 在 `16:17:18.068`（`+78.068s`）后台自动拉取并发通知（`lastFound: 2`、`notified`，`w1=1798359440359`） | 证明默认 Doze 下后台闹钟拉取链路同样真实可用，只是窗口延迟更明显 |

- **清理核验**：`finally` 自动删除上传到 QA 私库的全部 `time*-` 测试 JSON 并经 `gh api` 复查 `inbox/` 无 `time` 残留；`emulator-5562` 已 `emu kill`，临时 AVD 已删除，`~/.android/avd/` 只剩用户自己的 `LifeLog_PublicRelease_API36`，`ps` 无残留 QEMU 进程，`adb devices` 为空。

### 13.3 鸿蒙模拟器实测（Pura 70 `-noWindow`，含跨进程去重真 bug 修复）

- **环境**：自有 `Pura 70` 实例 `-noWindow -hdcPort 15555` 无窗口运行，本地 OpenHarmony 离线调试签名 `0.7.3` debug HAP（源码 `signingConfigs: []` 未动），目标私库为专用 QA 库 `<QA 测试私库>`（`repoId=<QA_REPO_ID>`）。零 Mac 全局鼠标键盘事件；App 内权限弹窗按钮通过 `hdc shell uitest dumpLayout -p /data/local/tmp/...` + `hdc file recv` 解析 `attributes.bounds` 后 `uitest uiInput click` 点击设备内坐标完成。证据目录（仓库外）`~/.config/yanjian-qa/watch-timepoints/`（`harmony-timepoint-results-v3.json` 及三张截图、`harmony-tp3-hilog-*.txt`）。
- **分阶段实测说明（如实保留演进过程，不拿脚本自身 bug 冒充实测结论）**：
  - **首轮 v1 脚本问题**：试图用 `hdc shell ls /data/app/el2/100/base/app.yanjian.mobile/preferences` 读私有目录轮询（非 root 权限返回空，且 stderr 被吞，误以为目录为空），导致 C1 轮询拿不到状态——但原生日志与 CDP `status` 仍暴露出真 bug：WorkScheduler `:workScheduler` 进程跑完通知 W1（2 条）后，主进程 T1 拉到 `found=4`（把 W1 已通知的 2 条重复算入），根因是 `preferences` 进程内缓存跨进程不自动刷新且 `flush` 异步覆盖写。同时截图 `harmony-timepoint-work-notif.jpeg` 已清晰拍到锁屏卡片「新增 2 条：HM兜底窗口标题甲；HM兜底窗口标题乙」。
  - **二轮 v2 全新卸载重装**：验证了全新安装首跑确实记 `baseline`、`lastFound: 0`（`B0` PASS）；并意外但有效地验证了**权限未开时的不丢提醒策略**：卸载重置通知权限后，原生返回 `notify-blocked`、`detail="通知权限未开启或系统拒绝发布"`，**基线不推进**，后续补跑仍会继续尝试这批新文件；同时共享状态文件的跨进程可见性已生效（`:workScheduler` 写的 `notify-blocked`/`lastFound` 被主进程 `status` 立即读到），两个主进程定时器也在退后台后准点触发（仅因权限关而未弹通知）。
  - **三轮 v3 修复后完整链路（8/8 全 PASS）**：跨进程状态改为共享 JSON 状态文件 + 通知前二次读盘去重后，`install -r` 覆盖安装保留已授予权限，从 `B0` 之后**全程按 Home 停留在桌面/锁屏**直到 `C2` 结束（中途从不 `aa start` 拉起前台）：
    - 主进程完成一次自然检查写状态与 `:workScheduler` 写状态互不覆盖；`status` 返回值均读自共享状态文件，且与 `hilog`（`YanjianWatch`）的完成日志和系统锁屏/通知栏实机截图三方交叉一致。

| 用例 | 实测结果（原生返回 / 设备日志 / 截图） | 结论 |
| --- | --- | --- |
| A_perm 系统权限申请与点击 | 调用 `notifications.requestPermission` 弹出系统授权框，脚本解析布局优先选 `type` 含 `Button` 且文本为「允许」的节点（bounds `[656,1497][1161,1632]`，点击中心 `(909, 1565)`），`permissionEnabled` 变为 `true` | PASS |
| A0 参数校验 | `[]`、`['9:00']`、6 个时间点、`['25:00']` 四种非法 `times` 全部被原生拒绝（`badRejected: 4`） | PASS |
| A1 去重排序与调度模式 | 传 `['20:00','09:00','09:00']` → `scheduledCount: 2`、`watchScheduled: true`、`reminderMode: "timepoint-timer+work-fallback"` | PASS |
| B0 基线与时间点就绪 | `lastCheckSummary: "no-new"`（当前 QA 私库无未处理新增）、`lastFound: 0`、`scheduledCount: 2`、`nextTriggerAt=1798362840000`（T1=`17:14:00.000` 精确相等）；另在 v2 全新安装上已验证首跑为 `baseline` | PASS |
| B WorkScheduler 独立扩展进程后台拉取 + 跨进程 status 立即可见 | Home 后台放入 2 items 新文件（`HM跨进程W1甲/乙`），官方命令 `hidumper -s 1904 -a '-t app.yanjian.mobile InboxWatchWork'` 触发系统回调：日志捕获 `:workScheduler` 进程 `inbox watch done found=2 posted=true`（`workExtPosted: true`）；主进程随后直接查 `status` 立即返回 `lastCheckSummary: "notified"`、`lastFound: 2`（跨进程状态文件即时生效）。锁屏截图 **`harmony-tp3-work-notif.jpeg`** 人工核对：研笺图标、「研笺收件箱有新候选」、「刚刚」、正文「**新增 2 条：HM跨进程W1甲；HM跨进程W1乙**」 | PASS |
| X 跨进程基线一致不重复弹（针对本轮真 bug 的专项回归） | App **仍在 Home 后台**，主进程立即执行一次 `configureWatch` `runNow: true`：返回 **`lastCheckSummary: "no-new"`、`lastFound: 0`**，`nextTriggerAt` 仍精确为 T1（`1798362840000`）；`hilog` 中主进程（`A00000/app.yanjian.mobile/YanjianWatch`）的 `inbox watch done` 日志数为 **`[]`（0 条）**——证明主进程直接读到了扩展进程刚推进的基线，没有把 W1 重弹一遍 | PASS |
| C1 T1 时间点主进程后台自然触发，只通知真正新增 | T1 前仍在 Home 后台上传含 2 items 新文件（`HM时间点新甲/乙`）。T1 设定 `17:14:00.000`，主进程自动完成拉取：完成时间 `lastCheckAt=1798362841330`（`17:14:01.330`，**含 HTTPS 拉取与发布在内总耗时偏差仅 +1.33s**），返回 `lastCheckSummary: "notified"`、**`lastFound: 2`（不再混入 W1 变 4）**；主进程日志 `17:14:01.330 ... app.yanjian.mobile/YanjianWatch: inbox watch done found=2 posted=true`。锁屏截图 **`harmony-tp3-t1-notif.jpeg`** 人工核对：同一固定 id 卡片更新为「研笺收件箱有新候选 · 刚刚 / **新增 2 条：HM时间点新甲；HM时间点新乙**」，不含旧 W1 标题 | PASS |
| C2 T2 时间点无新增不弹新通知 | T1 之后不再上传任何新文件，App 保持后台。T2 设定 `17:16:00.000`，于 `17:16:00.848`（**+0.848s**）完成检查：`lastCheckSummary: "no-new"`、`lastFound: 0`；全量 `hilog` 中 `posted=true` 日志条数从 T1 后的 **`2` 保持为 `2`**（零新增发布）；`nextTriggerAt` 推进到明天 T1（`1798449240000`）。截图 **`harmony-tp3-t2-notif.jpeg`** 人工核对：仍是 T1 那条卡片，右上角时间变为「**1 分钟前**」而非「刚刚」——铁证未发新通知 | PASS |

- **清理与正式库核验**：`finally` 已删除 QA 库全部 `hm-tp*` 测试文件并复查 `inbox/` 无任何 `hm-tp`/`time` 残留；`Emulator -stop "Pura 70"` 正常关机，`hdc list targets` 输出 `[Empty]`，`ps` 无 `Emulator -start` 或 QEMU 进程；`fport` 转发与临时签名 HAP/许可文件已清理。正式私库 `<正式数据私库>` HEAD 全程保持 `0944d2e8…`（owner 自己的 Kimi 定时 Agent 正常投递），测试未向正式库做任何写入或回滚。

### 13.4 本轮新踩坑速查（全部实测实锤）

| 现象 | 根因 | 正确做法 |
| --- | --- | --- |
| 多时间点场景下，T1 触发重排后，排得比 T1 晚一点但还没触发的 T2 被推到明天 | 初版收到任一闹钟广播后调用全量 `scheduleTimesFromPrefs`（先 cancel 所有槽位再按 `now` 重算明天/今天）：一旦 T1 实际触发时间因系统窗口延迟到 T2 之后，全量重算会把 T2 判为「今天已过」推到明天 | 闹钟广播里用 `EXTRA_TIME_INDEX` 标识槽位，只调 **`scheduleSingleTimeFromPrefs(ctx, idx)`** 重排该槽位（`requestCode = TIME_REQ_BASE + index` 天然隔离 `PendingIntent`）；全量对齐只留给配置变更、`MainActivity` 启动和 `BOOT_COMPLETED`；`check-mobile-project.mjs` 已加 `ReminderReceiver.java` 必须含 `scheduleSingleTimeFromPrefs` 的静态门禁 |
| 以为 `setAndAllowWhileIdle` 到 `HH:MM` 就会秒级触发，按 `T+60s` 超时误判没触发；关 `deviceidle` 也照旧有延迟 | `setAndAllowWhileIdle` 是**非精确窗口闹钟**，Android 按距离放大会分配交付窗口并在窗口内合批：`dumpsys alarm` 实测距触发约 3 分钟的闹钟 `window≈96s`、距约 7 分钟的 `window≈276s`（更远可达数分钟）；实测 T1 在 `+96.581s`、T2 在窗口末端 `+276.580s` 触发 | 产品层面如实说明「非秒级精确闹钟（分钟级偏差）」；测试超时不要拍固定秒数，直接从 `dumpsys alarm` 解析该闹钟的 `origWhen` 与 `window` 算 `origWhen + window + 余量` |
| 脚本用 `dumpsys alarm` 匹配 `action=...` 计数恒为 0；或对时间戳数组下标硬编码导致把正确结果判 FAIL | Android 36 `dumpsys alarm` pending 列表输出格式是 `RTC_WAKEUP #N: Alarm{... origWhen <epochMs>}...` 加下一行 `tag=*walarm*:app.yanjian.mobile.CHECK_TIME`（没有 `action=` 字段），尾部还有历史 `Snapshot:` 取消记录；升序排列后 `[今天16:41, 明天16:37]` 第 0 个是今天 | 只按 `RTC_WAKEUP #... Alarm{` 块切分并筛 `tag=*walarm*:...`；时间戳集合断言用「长度 + 包含关系」（如集合等于 `{t2Ms, tomorrowT1}`），不要对混合今明的升序数组写死 `arr[0]` |
| 鸿蒙 WorkScheduler 扩展进程通知过 W1 后，主进程下一次检查把 W1 又算成新增（出现 `found=4` 重复提醒）；且扩展进程写的 `lastCheck*` 主进程 `status` 也读不到 | OpenHarmony `preferences.getPreferencesSync` 有**进程内缓存 map**，跨进程写盘后不会自动重载对方新值；`flush()` 又是异步落盘且会把本进程缓存全量写回 XML——两个进程混写同一 preferences 文件既读旧又会互相覆盖键 | **读写职责分离**：preferences 只由主进程读写配置；跨进程共享的状态（基线 `knownInboxNames`、前台心跳、检查结果字段、检查器所需配置快照）统一放 `filesDir` 共享 JSON 文件（`fs.writeSync` 临时文件 + `fs.renameSync` 原子替换，每次 `readTextSync` 直读磁盘），并在**发通知前再读一次状态文件做差集过滤**、写基线取并集。切勿在持有长期缓存句柄做心跳 `flush` 的进程里调用 `removePreferencesFromCacheSync`（旧句柄下次 flush 会把新键覆盖回旧值） |
| 鸿蒙脚本用 `hdc shell ls /data/app/el2/...` 轮询私有 preferences 一直返回空串（`execFileSync` 不抛错，stderr 为空/忽略），把「读不到」误判成「定时器后台冻结没触发」 | `hdc shell` 非 root 用户无权限读应用沙箱 `el2` 私有目录；错误文本走 stderr 被吞，stdout 为空 | 后台轮询直接用 CDP `Runtime.evaluate` 调桥 `notifications.status`（桥内部读原生状态文件，不依赖页面定时器，单调用包 12s 超时并 try/catch 继续轮询）+ `hilog` 日志交叉验证；不要靠无权限的 `ls` 判活 |
| 鸿蒙卸载重装后通知权限丢失，脚本自动点「允许」找不到布局文件（`ENOENT`） | ① 卸载会重置运行时通知权限；② `uitest dumpLayout` 不带 `-p` 时输出路径解析不稳，`file recv` 没落盘；③ `requestEnableNotification` 会等用户点完才 resolve，`await` 它会卡住脚本 | 用显式路径 `uitest dumpLayout -p /data/local/tmp/<固定名>.json` → `hdc file recv` 拉到本地；递归找 `attributes.text` 匹配「允许」的节点并优先选 `type` 含 `Button` 者，按 `bounds` `[x1,y1][x2,y2]` 中心点 `uitest uiInput click`；调 `requestPermission` 不阻塞等待（`.catch` 后台挂着），点完后再轮询 `status.permissionEnabled`；非必要不卸载（`install -r` 保留授权） |
| 其它小坑：macOS `sed -i` 报 `invalid command code`；模拟器 kill 后立即 `adb -s emulator-5562 logcat` 命令挂起 | BSD `sed` 原地替换要求 `sed -i ''`；模拟器进程已退出后 `adb logcat` 客户端等待断开的 transport | 文件替换优先用 `Edit` 工具；抓崩溃/超时日志应在杀模拟器**之前**完成，kill 后先确认 `adb devices` 无残留 serial，若已有挂起 `logcat` 任务用任务停止清理 |

### 13.5 门禁、发布产物核验与诚实未测边界

- **测试与静态门禁结果**：
  - `npm test`：macOS 本地 **244/244 全过**（unit **45 文件 206 用例** + component **9 文件 38 用例**；Linux CI 上 1 个 `swiftc` 原生测试按平台条件跳过 → **243 pass + 1 skipped，0 fail**）。
  - `npm run verify`：**全部通过**（隐私扫描 314 文件通过、架构分层门禁通过、lint/format 通过、5 环境 `tsc` 通过、覆盖率门禁 **行 99.92%（11760/11770）、函数 97.13%（1149/1183）** 通过、Web 与移动 Web 构建+冒烟通过、`mobile:project:check` 通过（14 桥命令三端对齐、Android 4 权限白名单、`scheduleSingleTimeFromPrefs` 与 `InboxWatchService`/`InboxWatchRunner` 声明检查、鸿蒙 `InboxWatchWork` 声明检查、iOS `unsupported-background-check` 检查、`setWebDebuggingAccess` 仅在唯一 `BuildProfile.DEBUG` 块内）、Obsidian 插件构建、Worker dry-run）。
  - `npm run test:e2e`：本地全量 **12 套 Playwright E2E 全 PASS**（实测约 72 秒，含 Chromium/WebKit 移动分诊、OAuth 回跳自动同步、Agent Token 自助、冲突解决、外部库推送不回滚、深链/分页/320px、离线 SW、双标签并发、2,000 条大库窗口渲染、a11y 键盘审计、视觉布局不变量）。
  - 版本号 `0.7.3` / `703` 已在 `package.json`、`package-lock.json`、`agents/service.mjs`、Android `build.gradle`+`NativeBridge.java`、iOS 两个 `Info.plist`+`NativeBridge.swift`、鸿蒙 `app.json5`+`MobileHost.ets` 全部对齐（版本一致性单测与工程门禁通过）。iOS `npm run mobile:ios:ipa`（`iphoneos` arm64 Release）与鸿蒙 `mobile:harmony:build`（hvigor ArkTS）均真编译通过。
- **发布产物本地预检**（构建于最终源码树，副本位于 `/tmp/yanjian-release-0.7.3/`，SHA256 已生成并 `shasum -c` 自验）：
  - `yanjian-android-0.7.3-release.apk`：`versionCode='703' versionName='0.7.3'`，签名证书 SHA-256 `37540c6b3e1a05dcee0038088c85d72a43ed9c8bb027f2b115a5de38d7cba188`（与历史版本同一 keystore 可覆盖升级），4 权限，自适应图标 XML 为 `<adaptive-icon>`（注意 aapt 编译后图标资源路径是混淆名如 `res/BW.xml`，用 `aapt dump badging` 取实际 `icon=` 路径再 `dump xmltree`，不要写死 `res/mipmap-anydpi-v26/ic_launcher.xml`）。
  - `yanjian-harmonyos-0.7.3-unsigned.hap`：未签名，内含 `module.json` `versionName: "0.7.3"`、`versionCode: 703`、`extensionAbilities` 含 `InboxWatchWork`（`type: "workScheduler"`），与模拟器 8/8 实测通过的代码同源构建。
  - `yanjian-ios-0.7.3-unsigned.ipa`：Mach-O `arm64` 且 `vtool` 为 `platform IOS`（非模拟器）、`CFBundleShortVersionString=0.7.3`/`CFBundleVersion=703`、含 `PlugIns/YanjianShare.appex`、零 `_CodeSignature`、零 `embedded.mobileprovision`。
  - 三个包解压后逐文件扫描 `yanjian-mobile-qa-` 与 `<QA_REPO_ID>` **全部 0 命中**（无 QA 测试私库编译期锁）。三者 SHA256 分别为 `5592a4769d385637926593e01389ea6339cd25a1fd5c312afac3403c857d25c3`、`1eac62832c838c571eaefa4b988d321b8ab2caacbe332b796708963fd2f92a88`、`b2617ae24c9b3612ae615b6d368857abec073bf8673de3adea9fdfad134f0b13`（GitHub 回下复核结果见 §13.6；其中 0.7.3 未签名 IPA 后经纯 `strip -S` 剥离构建路径更新，最新 SHA256 与新旧映射见 §17.3，APK/HAP 不变）。
- **旧 QA 脚本提醒**：`scripts/qa/android-notif-verify.mjs` 与 `scripts/qa/ios-uitest/.../YanjianNotifUITests.swift` 内部仍调用已删除的 `notifications.setDailyReminder` / `intervalMinutes` 断言，**不可直接用来验收 v0.7.3**（`scripts/qa/harmony-notif-verify.py` 的 `tap-text`/`layout`/`shot` 等子命令本身是通用设备 UI 驱动工具，仍可用于手工辅助操作，但其 `--self-check` 之外针对旧闹钟的专用断言流程同样不适用）。本轮可复跑逻辑要点已完整记录于本节。
- **诚实未测边界**：
  - **物理真机全程未触碰**：Android/鸿蒙/iPhone 真机上的通知送达、权限弹窗、后台唤醒/省电策略与华为零售机自签安装均未实测（按项目约定不做专项真机阶段，交由用户实测提 issue）。
  - Android `setAndAllowWhileIdle` 为非精确窗口闹钟，秒级准点不保证（模拟器实测窗口末端前数分钟级偏差）；用户手动「强行停止（force-stop）」App 会按 Android 系统规则停掉闹钟与任务直到下次手动打开。
  - 鸿蒙物理机若被深度冻结或后台回收进程，主进程定时器不能保证精确到点执行，依赖解冻回前台补查（前台不弹横幅只推进基线）或 `WorkScheduler` 窗口（官方最小 2h，模拟器上用官方 1904 命令验证了扩展链路并回读确认注册，未干等 2 小时自然唤醒）。
  - iOS 不支持后台定时联网拉取（如实显示不支持、不排假闹钟；定时推送需服务端远程推送，仍未实现）。
  - `yanjian-ios-0.7.3-unsigned.ipa` **未在物理 iPhone 上通过 SideStore/AltStore 真实侧载安装测试**（无物理 iPhone；免费 Apple ID 自签会移除 App Groups，分享扩展有已实现的「复制链接」降级路径）。服务端远程推送（APNs/FCM/Push Kit）未实现。

- `SHA256SUMS.txt`：三个包的校验和见上文 SHA256 值与 Release 附件。

### 13.6 GitHub Release 与线上 Pages 上线核验（全部实测通过）

- **提交与 CI（全部实际跑绿，无跳过冒充）**：
  - 发布代码与文档提交 `f46e88b60f376841121a19f4239f46233a637007`（`feat(notify): user-chosen daily timepoint pulls with cross-process dedup (v0.7.3)`）已 push `main`；push 触发的 CI run **`52087038670`** 结论 `success`（`local-first`：隐私预检 + `npm run verify` + Playwright `npm run test:e2e`；`test (22)` 与 `test (24)`：`npm test` + `npm run check:worker`，全部 `success`）后，在其上打 annotated tag **`v0.7.3`** 并推送。
  - tag `v0.7.3` 触发的 CI run **`52087407658`** 结论 **`success`**（`local-first`、`test (22)`、`test (24)` 三个 job 均 `success`）。
  - Pages 手动部署 run **`52087415918`**（`gh workflow run pages.yml --ref main` 触发 `Deploy static web app to GitHub Pages`）结论 **`success`**（状态 `completed` / `success`）。
- **GitHub Release 元数据与回下复验**（脚本逐一断言通过）：
  - 地址：<https://github.com/King-ty/Yanjian/releases/tag/v0.7.3>；API 核验 `tag_name == "v0.7.3"`、`draft == false`、`prerelease == false`，`/releases/latest` 返回 **`v0.7.3`**；附件**恰好 4 个**：`yanjian-android-0.7.3-release.apk`、`yanjian-harmonyos-0.7.3-unsigned.hap`、`yanjian-ios-0.7.3-unsigned.ipa`、`SHA256SUMS.txt`。
  - 用 `gh release download v0.7.3` 回下到全新临时目录复验：三包 `shasum -a 256 -c SHA256SUMS.txt` **全部 OK**，且下载得到的 `SHA256SUMS.txt` 与本地构建目录里的 `SHA256SUMS.txt` **逐字节一致**；回下 APK 经 `apksigner verify --print-certs` 复核证书 SHA-256 为 `37540c6b…ba188`、`aapt` 复核 `0.7.3/703`；回下 IPA 复核 Mach-O `arm64`、`platform IOS`、无 `_CodeSignature`/`embedded.mobileprovision`、内嵌 `YanjianShare.appex`。
  - 历史 tag 未动复核：API 解引用 annotated tag 到 commit SHA，`v0.7.1` 仍为 `ca40563d4c0c1f27468004cd3133d423c62d930e`、`v0.7.2` 仍为 `cacfbf9a37e3eae0433d5956f3e9b2aea550f1c4`。
- **线上 Pages 实测**（直接 `urllib` 请求线上 URL）：
  - `https://king-ty.github.io/Yanjian/` 与 `https://king-ty.github.io/Yanjian/auth/callback/` 均返回 **200**，且两页引用的图标一致：`/Yanjian/assets/apple-touch-icon-23kb2r-u.png` 与 `/Yanjian/assets/favicon-cVVXjwbE.svg`，两个哈希资源 URL 实测也均返回 **200**。
- **模拟器最终现场**：无 Android/HarmonyOS/iOS 模拟器或 QEMU 残留进程；`~/.android/avd/` 仅用户原有 `LifeLog_PublicRelease_API36`；QA 私库测试文件已全部删除并复查无残留；正式私库未做任何测试写入；全程未发送任何 macOS 全局鼠标键盘事件（`CGEvent`/`System Events`）。

---

## 14. v0.7.4 鸿蒙废弃权限清理与华为官方调试签名申请 / 离线签名实测（2026-12-27）

> 版本 `0.7.4` / `704`。§8–§13 历史实测段落中提到的 `PUBLISH_AGENT_REMINDER` 权限白名单均为当时版本的真实记录；自 **`v0.7.4`** 起鸿蒙包只声明 `ohos.permission.INTERNET`。

### 14.1 为什么移除 `PUBLISH_AGENT_REMINDER` 以及为什么公开 HAP 不带作者签名

- **移除原因**：自 `v0.7.3` 起鸿蒙通知完全走 `notificationManager.publish` + 主进程定时器/补漏 + `WorkScheduler` 扩展，代码中已**零调用** `reminderAgentManager`（`grep reminderAgentManager` 在 `ets/` 下为 0 命中）。而 `PUBLISH_AGENT_REMINDER` 属于带 `provisionEnable` 的能力控制权限：若真机调试 Profile（`.p7b`）里没有对应代理提醒能力，声明该权限会在华为零售真机安装时的权限授予阶段引发失败风险（物理真机未装包实测，属于已知安装阻断风险源）。当前方案根本不需要它，故从 `module.json5` 移除，只留 `ohos.permission.INTERNET`。
- **门禁同步**：`scripts/check-mobile-project.mjs` 的 `checkHarmonyProject` 权限白名单断言从 `['ohos.permission.INTERNET', 'ohos.permission.PUBLISH_AGENT_REMINDER']` 改为 **`['ohos.permission.INTERNET']`**；`npm run mobile:project:check` 与 `npm run verify` 均通过。
- **公开 Release 仍附未签名 HAP 的原因**（README 中英已补充说明）：① 华为调试 `.p7b` 内嵌 `debug-info.device-ids`（绑定具体手机 UDID），用作者 UDID 签的包**只能装在作者这台手机上**，挂到公开 Release 对其它用户不可装；② 签名私钥/`.p12`/`keystore.pass` 绝不能进公开仓库或公开 Release。因此公开 Release 提供干净未签名 HAP + 完整离线自签步骤，作者另在自己本机生成绑定自己手机 UDID 的华为官方调试签名包用于自装。

### 14.2 华为开发者后台证书与调试 Profile 申请实测（内置浏览器后台执行，零 Mac 鼠标键盘事件）

- **操作通道**：内置浏览器（`mcp__desktop_browser__run`）自有持久 profile 中保留了有效的华为开发者登录会话（访问 AGC 自动跳转到 `hdc-console` 已登录态）；所有标签页均 `create_tab` 在**不可见后台**打开（`visible: false`、不弹浏览器面板），全程未发送任何 macOS `CGEvent`/`System Events` 鼠标键盘事件。
- **内嵌 iframe 页面操作要点（实测有效）**：`hdc-console` 外层左侧菜单 `menuitem`（APP ID/证书/设备/Profile）在顶层 DOM，可用 `page.elements.snapshot` + `page.element.click(snapshotId, ref)` 精确点击；iframe（`mainIframeView`）内部的按钮/表单 `page.elements.snapshot` 抓不到，`page.visual.click_if_interactive` 的元素识别也只扫顶层（`nearby` 只报 `iframe` 并提示改用 `page.visual.click`）——因此 iframe 内统一用 `page.visual.snapshot` 截图 + `page.visual.click` 坐标点击。
- **下拉框/弹窗串行纪律（踩坑实锤）**：同一消息里**并行发两个 `page.visual.click` 会发生光标事件流交叉**（两个 CDP 输入序列共享指针位置，A 按下后 B 的移动插进来，导致落在相邻选项——实测因此把「调试证书」误点成了「发布证书」）。改为**每次只发一个视觉点击，配 0.8–1.2s 延时再截图核对**后全部一次命中。另外自定义下拉框首次点击后截图若看到半透明面板，可能是**淡入动画刚开始**而非收起，不要立刻补点第二次（会切换关闭）；等 1 秒截图确认即可。
- **申请结果（均实测落库并下载）**：
  1. **APP ID**：`研笺`（`app.yanjian.mobile`）此前已在账号下注册存在（APP ID 列表可见品牌图标与 `研笺` 条目），无需重复创建。
  2. **设备**：账号「设备」列表已有目标手机 `TimeFlow P70 QA`（UDID 64 位十六进制，首尾 `6B5D…E8B`，完整值从本机既有官方调试 Profile 读出并在本机比对一致；**全量 UDID 不写进公开文档或仓库**）。
  3. **调试证书**：在「证书 → 新增证书」中本地先用 `openssl ecparam -name prime256v1 -genkey` + `openssl req -new` 生成 EC P-256 CSR（Subject `/C=CN/O=Yanjian/OU=Debug/CN=Yanjian Debug`），上传 `.csr`（经 `uitest`/内置浏览器原生文件选择器 `page.dialog.respond(accept=true, files=[...])` 传 `~/Downloads` 下副本，自动附加不弹用户审批）→ 创建 **`Yanjian-Debug`**，列表状态「生效」、类型「调试证书」、有效期至 `2027-12-27`。下载得到 `.cer`（2906 字节）。
  4. **调试 Profile**：在「Profile → 添加」中选应用 `研笺`（包名自动带出 `app.yanjian.mobile`）、Profile 名称 `Yanjian-P70-Debug`、类型「调试」、证书 `Yanjian-Debug`、选择设备勾选那 1 台目标手机（显示 `已选择1个`）、**受限 ACL 权限不勾选** → 提交弹窗提示「Profile已添加成功」→ 列表状态「生效」，下载得到 `.p7b`（4158 字节）。
  5. **证书指纹关联提示说明**：成功弹窗附带「如需关联当前调试证书指纹，请到 APP ID–APP ID列表–应用详情进行关联」。该项用于调用需要指纹绑定的**华为云端服务**；本方案只用 GitHub HTTPS + 本地通知，`hdc install` 校验的是 `.p7b` 内嵌 `development-certificate` 与签名证书一致性，不依赖该项。
- **本地打包 `.p12` 与 Profile 离线断言**（材料全部存仓库外 `~/.config/yanjian-signing/huawei/`，目录 `0700`、私钥/密码/`.p12`/`.p7b`/`target-udid.txt` 均 `0600`）：
  - 用 `openssl pkcs12 -export` 把本地私钥、华为叶子证书、中间 CA+根 CA 链打包为 `yanjian-debug.p12`（别名 `yanjian-debug`），`openssl pkey -pubout` 与 `openssl x509 -pubkey` 输出**逐字节相等**确认私钥与华为证书匹配。密码文件 `keystore.pass` 通过 Python 内存读取传给签名子进程，不写进任何仓库文件。
  - 解析 `.p7b` 内嵌 JSON（用仓库 `scripts/qa/harmony-agent-reminder-verify.py` 的 `extract_profile_json`）逐项断言为真：`bundle-info.bundle-name == "app.yanjian.mobile"`、`type == "debug"`、`issuer == "app_gallery"`（非本地 `pki_internal`）、`debug-info.device-ids` 精确等于目标 UDID 单元素数组、`acls.allowed-acls == []`、`development-certificate` base64 解码包含我们的华为叶子证书 DER。

### 14.3 华为官方离线签名、`verify-app` 验签与公开三包核验

- **签名与验签命令**（用 DevEco SDK 自带 `/Applications/DevEco-Studio.app/Contents/sdk/default/openharmony/toolchains/lib/hap-sign-tool.jar`）：
  - 签名：`sign-app -mode localSign -keyAlias yanjian-debug -appCertFile <leaf-first chain.pem> -profileFile yanjian-debug.p7b -profileSigned 1 -inFile yanjian-harmonyos-0.7.4-unsigned.hap -signAlg SHA256withECDSA -keystoreFile yanjian-debug.p12 -compatibleVersion 12 -pwdInputMode 0`（密码由 Python 列表参数在内存传递，不打印日志）→ 返回码 `0`。
  - 官方验签：`verify-app -inFile <signed.hap> -outCertChain <out.cer> -outProfile <out.p7b>` → 返回码 `0`，输出关键行全部成功：
    `Find Hap Signing Block success, version: 3, block count: 3`、`verify codesign success`、`Digest verify result: true, DigestAlgorithm: SHA-256`、`verify permission sign success.`、`verify: Verify success`、`verify-app success`。
- **已签名 HAP 内容复核（解压读编译后 `module.json` + 解析 `outProfile`）**：`versionName == "0.7.4"`、`versionCode == 704`、`requestPermissions` 精确为 `['ohos.permission.INTERNET']`（无 `PUBLISH_AGENT_REMINDER`）；内嵌 Profile `bundle-name`/`type`/`issuer=app_gallery`/目标 UDID/`allowed-acls == []` 全部匹配；JS/JSON 资源中 0 个 QA 测试私库标记、0 处手机 UDID。
- **交付路径（非公开）**：华为官方调试签名包已放在 `~/Downloads/yanjian-harmonyos-0.7.4-huawei-debug-signed.hap`（725,817 字节，SHA-256 `da2d647df8b60baa50b6c1b667f24ad59f859fc805ab867a113c8f50127da8e6`），同时备份于 `~/.config/yanjian-signing/huawei/` 同名文件。**因内嵌绑定手机 UDID 的调试 Profile，刻意不上传公开 GitHub Release。**
- **公开 Release `v0.7.4` 三包本地核验**（`/tmp/yanjian-release-0.7.4/`）：
  - `yanjian-android-0.7.4-release.apk`：`versionCode='704' versionName='0.7.4'`，证书 SHA-256 仍为 `37540c6b3e1a05dcee0038088c85d72a43ed9c8bb027f2b115a5de38d7cba188`（与历史版本同 keystore 可直接覆盖升级），4 权限不变。
  - `yanjian-harmonyos-0.7.4-unsigned.hap`：未签名，`versionName=0.7.4`/`versionCode=704`，权限只有 `ohos.permission.INTERNET`。
  - `yanjian-ios-0.7.4-unsigned.ipa`：构建脚本自检 `version=0.7.4` 通过；`vtool` 确认 `platform IOS`（非模拟器），结构校验同 `mobile:ios:ipa`。
  - 三包解压后全文件扫描确认：**0 命中** `yanjian-mobile-qa-` / `<QA_REPO_ID>` / `PUBLISH_AGENT_REMINDER` / 手机完整 UDID。`SHA256SUMS.txt` 自验通过，三者本地 SHA256 分别为：`c173c136592f7afe46541c2757e327cf1eeb4608c89c12f45d4d1854df405c11`、`efa6387924362d968923d057a19caccaca06f480b76949e529aad1acd6ba7077`、`357ef5fc27a7dd370499528b4f4417f2ed5cafed2201b795bdcd67258799497f`（其后 0.7.4 未签名 IPA 经纯 `strip -S` 剥离构建路径更新，最新 SHA256 与新旧映射见 §17.3，APK/HAP 不变）。

### 14.4 本轮签名踩坑速查

| 现象 | 根因 | 正确做法 |
| --- | --- | --- |
| `hap-sign-tool.jar verify-app` 报 `11011005 Param is not trusted` | 参数白名单大小写敏感：误写了 `-outCertchain`（小写 c），官方参数是 **`-outCertChain`**（大写 C） | 用 `verify-app -inFile <signed.hap> -outCertChain <chain.cer> -outProfile <profile.p7b>`，先 `-h` 查官方参数名 |
| 华为下载的 `.cer` 用第一块证书配私钥报 `No certificate matches private key` | 华为 `.cer` PEM 内证书链顺序是**根 CA → 中间 CA → 叶子证书**（反向链），第一块是华为根 CA 而非应用叶子证书 | 正则提取 3 个 PEM 块后，取**最后一块**做叶子（同时校验其 `x509 -pubkey` 与本地私钥 `-pubout` 一致），前两块作为 CA chain 打包 `.p12`；给 `-appCertFile` 的链文件则按**叶子在前**排列 |
| 把 `hdc-console` 页面 `page.elements.snapshot` / `click_if_interactive` 用在 iframe 内部按钮上抓不到元素 | `mainIframeView` 内内容不在顶层 DOM 快照内，`click_if_interactive` 识别器只扫顶层 | 左侧菜单用顶层 DOM `menuitem` ref 点击；iframe 内部按钮/下拉/单选用 `page.visual.snapshot` + 每次**单个串行** `page.visual.click` 坐标点击（可配标准库 `zlib` 解码 PNG 蓝色像素组件求精确中心，避免目测像素偏移） |
| 文件上传按钮点击后 `page.dialog.get` 为空或读不到值 | ① 下拉框还在开合切换中导致坐标偏移点到别处；② `page.wait_for` 只查顶层文本，iframe 内表单字段不在其扫描范围，`absent` 立即假命中 | 下拉选项与下一步按钮分开串行点击并截图核对值；上传文件框监听改用 `page.dialog.get` 轮询（`kind: "file"`），把 `.csr` 放到 `~/Downloads` 后用 `page.dialog.respond(accept=true, files=[...])` 直接提交 |

### 14.5 本轮未测边界（如实说明）

- **物理华为手机未连接**：签名完成时 `hdc list targets` 输出 `[Empty]`，USB 未接任何物理手机。因此**华为官方调试签名的 HAP 在物理手机上的 `hdc install` 安装、启动、通知权限授予、到点/后台通知送达与 `WorkScheduler` 真机唤醒全部尚未在真机实测**（模拟器上的功能链路已在 §13.3 验证通过）。手机插线后可直接运行 `hdc install -r ~/Downloads/yanjian-harmonyos-0.7.4-huawei-debug-signed.hap` 安装（Profile 已绑定该手机 UDID 且只声明普通 `INTERNET` 权限、`allowed-acls` 为空，预期安装权限校验干净）。若真机表现异常，按项目约定提 GitHub issue 跟进。
- iOS 未签名 IPA 仍未在物理 iPhone SideStore/AltStore 实测；服务端远程推送（APNs/FCM/Push Kit）仍未实现。

### 14.6 GitHub Release 与线上 Pages 上线核验（全部实测通过）

- **CI 全绿（无跳过冒充）**：
  - `0.7.4` 发布提交 `da842b2b8e07fb8573bea1bdebe1ac4a369f45c5` push `main` 触发的 CI run **`52099496662`** 结论 `success`；在其上打 annotated tag **`v0.7.4`** 并推送后，tag CI run **`52099844248`** 结论 `success`（`local-first`、`test (22)`、`test (24)` 三个 job 均为 `success`）。
  - Pages 手动部署 run **`52099853363`**（`gh workflow run pages.yml --ref main`）结论 `success`。
- **公开 Release 元数据与 GitHub 回下复验**：<https://github.com/King-ty/Yanjian/releases/tag/v0.7.4>，API 核验 `draft=false`、`prerelease=false`、`/releases/latest` 为 `v0.7.4`，附件恰好 4 个（APK、未签名 HAP、未签名 IPA、`SHA256SUMS.txt`）。`gh release download` 回下后：三包 SHA256 校验全部 OK 且 `SHA256SUMS.txt` 与本地构建逐字节一致；APK 证书 SHA-256 `37540c6b…ba188` 与 `0.7.4/704` 复核一致；HAP `module.json` 权限为 `['ohos.permission.INTERNET']` 且版本 `0.7.4/704`；IPA 为 `arm64`/`platform IOS`/未签名/含 `.appex`；全部公开附件原始字节扫描确认 **不含手机 UDID、不含本地签名密码、不含 `PUBLISH_AGENT_REMINDER` 字符串**。
- **历史 tag 未动核验**（解引用 annotated tag 到 commit）：`v0.7.1` = `ca40563d4c0c1f27468004cd3133d423c62d930e`、`v0.7.2` = `cacfbf9a37e3eae0433d5956f3e9b2aea550f1c4`、`v0.7.3` = `f46e88b60f376841121a19f4239f46233a637007` 均未改变。
- **线上 Pages 实测**：`https://king-ty.github.io/Yanjian/` 与 `https://king-ty.github.io/Yanjian/auth/callback/` 均返回 `200` 且包含 `apple-touch-icon` 引用。AGC 后台标签页已全部关闭（`browser.get_state` tabs 为空），无遗留模拟器进程，仓库工作区在文档提交后干净且 `HEAD == origin/main`。

## 15. 本地 CLI 审核状态分片修复与长期研究接力 Skill（2026-12-27）

- **背景与根因**：准备「长期研究接力」纯 Skill（`skills/yanjian-research/SKILL.md`，供有本地副本 / GitHub 直连读取权限的本机 Agent 围绕一个 `question` 直读私库上下文）时，用合成数据实测发现：v2 同步由 `serializeWorkspaceFiles` 写出的 `data/desk.json` 只含 `{version:1, entries}`（不含 `dismissed`），审核决定存于 `data/decisions/YYYY-MM.json` 分片；而本地 `agents/service.mjs` 的 `inbox`/`check` 此前只把 `desk.json` 交给 `statusSets`，`data/desk.json.dismissed` 在现行格式下为空。结果**带 `about` 的交叉评议被主人忽略后（在 `feedback.json` 中 `key: ""`），本地 CLI/MCP `inbox` 会误报为 `pending` 且丢失 `reason`**；无强 URL/DOI 键的普通忽略候选同样漏判。旧单测手动在 `desk.json` 注入 `dismissed` 数组，未覆盖 v2 分片路径。
- **修复（只改只读路径，不动同步/网关）**：
  - `agents/store.mjs` 白名单放行 `data/decisions/YYYY-MM.json`（复用领域层 `decisionsPathRe`）读取与 `data/decisions` 单层目录 `list`（禁止递归，符号链接仍拒），并放行只读 `data/state.json`。
  - `agents/service.mjs` 在本地/直连 `inbox`/`check` 分支读取 `data/decisions` 各分片，连同 `data/desk.json`、`data/state.json`、`data/feedback.json`、`data/aliases.json` 交给领域层现成的 `parseWorkspaceFromFiles`（与网关 `repo-io.ts` 同一解析与桥接规则），提取 `d.status === 'dismissed'` 的 ID 集合传给 `statusSets`。
- **新增回归单测**（`tests/unit/agents.test.mjs` 新增 1 例）：构造 v2 形态（`desk.json` 无 `dismissed` + `data/decisions/2026-01.json` 分片 + `feedback.json` 中 `key: ''` 的 `about` 忽略账本 + `data/state.json` 旧 `dismissed` + 非分片杂文件），断言：
  - `about` 被忽略评议返回 `dismissed` 且 `reason` 正确；无 `url` 弱键被忽略候选返回 `dismissed`；`state.json` 旧忽略项返回 `dismissed`；`status=dismissed` 过滤返回全部 3 条；
  - 对该 `about` 评议的论文 URL 调 `check` **不**返回 `dismissed`（忽略交叉评议不误伤 URL）。
- **Skill 内嵌只读脚本实测**：从 `skills/yanjian-research/SKILL.md` 用正则**原样提取** `node --input-type=module` 脚本块，在 `/tmp` 合成数据目录（1 个问题、1 篇 `links` 关联论文、1 篇无关笔记、直接 `about`、二级链式 `about`、带原因被忽略的 `about` 评议）执行，6 项断言全部通过（置顶问题正文、命中 `links` 关联记录、排除无关笔记、命中直接 `about`、多级 `about` 链带父项引用、已忽略项带 `忽略原因`）；测后清理临时目录与测试脚本。期间修正脚本一处事实偏差：`list`/`search` 摘要不含 `links` 字段，改为 `search` 预筛 + `get` 读完整记录后过滤 `links`。
- **门禁实测**（macOS 本机，Node 24）：`npm test` **245/245 全过**（unit **45 文件 207 用例** + component **9 文件 38 用例**）；`npm run test:coverage` 通过（**行 99.92%（11760/11770）、函数 97.13%（1149/1183）**，因覆盖率只统计 TS/TSX，`agents/*.mjs` 改动不影响分母）；`npm run verify` **全部通过**（含隐私扫描、arch:check、lint、format:check、5 环境 `tsc`、覆盖率、Web/移动构建冒烟、`mobile:project:check`、Obsidian 插件构建、Worker `--dry-run`）。新增文件与文档无密钥/私库名/个人路径。

## 16. 收件箱忽略理由精简重构：3 标签 + 自定义理由（2026-12-28）

- **设计结论（经多轮讨论拍板）**：固定理由标签收敛为 `REASON_TAGS = ['不感兴趣', '无新意', '已看过']`（`lib/domain/feedback.ts`），移除原 `太浅`、`太旧`、`重复` 独立按钮（`重复` 语义并入 `已看过`）。**零数据 schema 迁移**：`reason` 仍为 ≤40 字符普通字符串（新增 `REASON_MAX_LEN = 40` 常量，`usecases.ts` 复用），历史已存的 `太浅`/`太旧`/`重复`/组合字符串照常显示并由统计页拆分统计。加纯函数 `reasonParts`（按顿号/中英文逗号拆分、trim、去空、去重）。
- **UI 改动**：卡片不再堆 5–7 个胶囊或折叠菜单，直接平铺 3 个一键忽略胶囊 + 一个「自定义理由」输入框（输入后点「自定义忽略」或回车提交；空文本提交不触发 dismiss）+ 原有「忽略」（无理由快速忽略）按钮。已忽略状态下：3 个胶囊切换保留非标签片段；自定义框初值为当前 `reason` 中非当前固定标签的部分（兼容旧标签与自定义文字），「保存自定义」或回车保存为 `activeTags + custom` 拼接并限制 ≤40 字，不弹撤销横幅。移动端窄屏输入框 `w-full sm:w-44` 自然换行，不横向溢出。
- **Obsidian 插件**：忽略理由下拉框改为直接 import 共享 `REASON_TAGS`，消除原先与网页不一致的硬编码第二份列表。
- **Agent 提示词/文档同步（5 处）**：`lib/agent-prompt.ts`、`agents/service.mjs`（英文 MCP `feedback` 工具描述）、`agents/README.md`、`docs/agent-api.md` 统一改写为新标签语义：`不感兴趣`（含不相关/主观不想看，按 `topic` 与标题语义降权同话题、保留少量高质量探索）、`无新意`（论文增量小/灌水，提高贡献与证据门槛）、`已看过`（含重复，需实质新证据才重推）；明确「`reason` 含手写自由文字时优先理解手写意思」及「历史旧标签 `不相关/重复` 参照新标签、旧 `太浅/太旧` 仅作弱背景」的兼容映射，彻底移除原「太浅 → 优先找原论文/代码」可能反向误导的指令。`stats-workspace.tsx` 统计说明、`README.md` 与 `README.zh-CN.md` 同步更新（两份 README 保持同步）。
- **测试更新与实测**：
  - `scripts/e2e-web.mjs` 中按文字点 `修改忽略理由` 胶囊的 E2E 断言由 `不相关` 更新为 `不感兴趣`；`tests/unit/platform-merge-coordinator.test.mjs` 与 `tests/unit/agents.test.mjs` 改为断言新标签与手写优先且不含旧 `优先找原论文` 指令；`tests/component/workspaces.test.mjs` 覆盖新胶囊点选忽略、空自定义不提交、非 Enter 键不提交、Enter 提交、按钮提交、已忽略胶囊切换保留旧片段、已忽略自定义保存合并当前标签；`tests/unit/stats.test.mjs` 新增 `reasonParts`/`REASON_TAGS`/`REASON_MAX_LEN` 单测。
  - 实测（macOS 本机 Node 24）：`npm run verify` **全部通过**（含隐私、arch:check、lint、format、5 环境 `tsc`、覆盖率 **行 99.92%（11823/11833）、函数 97.15%（1159/1193）**、构建冒烟、移动端工程门禁、Obsidian 插件构建、Worker dry-run）；`npm test` **246/246 全过**（unit **45 文件 208 用例** + component **9 文件 38 用例**）；`npm run test:e2e` **12 套 Playwright E2E 全部 PASS**（含 WebKit 一键分诊、320px 窄屏不溢出、a11y 键盘审计、视觉布局不变量）。`candidate-card.tsx` 与 `inbox-workspace.tsx` 均为 100% 行/函数覆盖。


---

## 17. `v0.7.5` 定版对齐与 IPA 构建路径安全收口（2026-12-28）

> 版本 `0.7.5` / `705`。本版把 `v0.7.4` tag 之后进入 `main` 的改动（忽略理由精简、研究接力 skill、CLI 状态修复、隐私政策页等）统一打进 Release 安装包，与网页版对齐；同时收口打包脚本中的本机构建路径内嵌问题与维护者私库坐标外置。网关 Worker 代码本轮未变，未做生产 Worker 重部署。

### 17.1 本版包含的用户可见改动

- **收件箱忽略理由精简（§16）**：3 个固定标签（`不感兴趣` / `无新意` / `已看过`）+ 自定义理由输入（≤40 字），`v0.7.4` 安装包此前尚未包含，本版起三端安装包与网页版一致。
- **研究接力与 CLI 修复（§15）**：本地/直连 Agent CLI/MCP 正确读取 `data/decisions` 分片得到忽略状态与原因；新增纯 Skill `skills/yanjian-research/SKILL.md`。
- **公开隐私政策页**：`web/` 公开隐私政策页与构建产物，供应用商店审核及用户查看。
- **维护与安全收口（不改变用户数据契约）**：
  - QA 模拟器验收脚本去掉硬编码正式/测试私库名与数字 `repoId` 默认值，统一经 `scripts/qa/qa-coords.mjs` 从环境变量（`YANJIAN_QA_REPO` / `YANJIAN_QA_REPO_ID` / `YANJIAN_FORMAL_REPO`）或本机私有配置 `~/.config/yanjian-qa/qa-repo.json`（`fullName`/`repoId`/`formalRepo`）读取，缺失或 QA 仓等于正式仓直接报错拒绝；`scripts/check-source-privacy.mjs` 新增维护者私人仓库路径/日期全名/数字 ID 拦截规则（含正负单测）。
  - README 中英同步修正 v0.7.3 通知机制重复旧段、`ReminderControl` 过期句与 iOS `project.pbxproj` 手工同步维护指引；13 个历史 Release 标题统一为「中文 | English」双语格式（附件除下述 IPA 安全处理外未变）。

### 17.2 iOS 未签名 IPA 内嵌本机构建路径根因、修复与门禁

- **实测发现的问题**：对历史发布包做「解压后逐文件扫描」时发现，`v0.7.2` / `v0.7.3` / `v0.7.4` 公开 Release 的未签名 IPA 中，主程序 Mach-O（`YanjianMobile`）符号表（`__LINKEDIT`）残留 **23 处 `N_SO`/`N_OSO` 调试符号字符串**，形如 `<本机工作区>/apps/mobile/ios/build/.../Objects-normal/arm64/*.o`（含本机用户目录前缀 `/Users/`）。原因：`mobile:ios:ipa` 使用 `CODE_SIGNING_ALLOWED=NO` 构建，Xcode 未执行 Strip 阶段，`cleanPayloadCopy` 原先只清理签名文件未剥离调试符号。扩展二进制 `YanjianShare`、全部已发布 Android APK（6 个）与鸿蒙 HAP（6 个）经同样解压扫描均为 **0 命中** `/Users/` 与私库坐标。此前 §14.6 的「不含敏感串」是对 zip 原始字节扫描，未覆盖 deflate 压缩后内部 Mach-O 符号表，教训与 §12.5 一致：**发布包核验必须解压逐文件扫字节**。
- **打包脚本修复（`scripts/build-ios-device-ipa.mjs`）**：
  - `cleanPayloadCopy` 在清理签名产物后，固定对暂存副本里的 `YanjianMobile` 与 `YanjianShare` 执行 `xcrun strip -S`（只剥离调试符号表，不动 DerivedData 原始构建产物，保持未签名状态供用户本地自签）。
  - `validateUnsignedDeviceApp` 新增硬断言：任一二进制包含 `/Users/`、`/home/` 或 `Objects-normal/` 字符串即抛错拒绝打包（与原有 arm64/`platform IOS`/无 QA/无签名文件/plist 断言并列）。
  - `AGENTS.md` 对应脚本契约说明、`tests/unit/mobile-prepare.test.mjs` 单测正反断言已同步（测试总数不变，仍 **246**）。
- **历史 `v0.7.2`–`v0.7.4` 已发布 IPA 处理（owner 明确授权）**：
  - 对已发布的 3 个 IPA 下载副本执行同一 `strip -S` 后重新压缩 `Payload/`；用 Python 按 Mach-O 64 `section_64` 结构逐 section 比对，**所有 section（`__text`/`__const`/`__cstring`/`__data` 等）实际字节与原版 100% 相等**，仅 `__LINKEDIT` 符号表缩小；两个 plist 版本号未变；继续通过仓库自带 `validateUnsignedDeviceApp` 与 `assertIpaZipEntries`。
  - 仅覆盖替换这 3 个 Release 的 IPA 附件并同步更新各自 `SHA256SUMS.txt` 中的 IPA 行（APK 与 HAP 行及附件字节完全未动；Release 正文未改）。上传后重新从 GitHub 全量回下 3 个 Release 的全部附件：`shasum -a 256 -c SHA256SUMS.txt` **三包全部 OK**，下载版 IPA 中 `/Users/` 为 **0**，且逐 section 字节与原版相等。新旧 IPA SHA256 映射如下（APK/HAP 哈希未变，仍为各节原值）：

| Tag | 原 IPA SHA256 | 替换后 IPA SHA256 |
| --- | --- | --- |
| `v0.7.2` | `b7590cc4bba72aee176cd18563e6670bcfb524e94af335efb690bc8bdf9dd194` | `1d135380534d11fa8d49adea59e0ca4e3ec054ae46e5b6ae1e9c38bb677a4d38` |
| `v0.7.3` | `b2617ae24c9b3612ae615b6d368857abec073bf8673de3adea9fdfad134f0b13` | `e7c1063763349dd1e95319c5a18524674c8ccfd381463c2e99083e3aa48e5f8d` |
| `v0.7.4` | `357ef5fc27a7dd370499528b4f4417f2ed5cafed2201b795bdcd67258799497f` | `5afccd6b7850ec2344555168c3e1c460f9642d07b5a72e2829f83368384191f7` |

### 17.3 本轮门禁、版本一致性与 `0.7.5` 发布产物本地核验

- **版本号对齐**：`0.7.5` / `705` 已同步到 `package.json`、`package-lock.json`（2 处）、`agents/service.mjs`、`apps/mobile/android/app/build.gradle` 与 `NativeBridge.java`、iOS 两个 `Info.plist` 与 `NativeBridge.swift`、鸿蒙 `AppScope/app.json5` 与 `MobileHost.ets`，以及 `tests/unit/agents.test.mjs` 版本断言；两份 README 的 IPA 下载文件名引用同步更新为 `yanjian-ios-0.7.5-unsigned.ipa`。
- **门禁与测试实测（macOS 本机，Node 24）**：
  - `npm run verify` **13 步全部通过**：隐私扫描 **317 文件**通过、架构门禁（92 TS/TSX 模块 ≤550 行）通过、lint/format 0 警告 0 错误、5 环境隔离 `tsc` 通过、测试 **246 pass / 0 fail**（unit 45 文件 208 用例 + component 9 文件 38 用例；Linux CI 按平台跳过 1 个 `swiftc` 用例）、覆盖率 **行 99.92%（11823/11833）、函数 97.15%（1159/1193）** 通过门禁、Web 与移动 Web 构建冒烟通过、`mobile:project:check` 通过（14 桥命令三端对齐、权限白名单）、Obsidian 插件构建通过、Worker `--dry-run` 通过。
  - `npm run test:e2e`：**12 套 Playwright E2E 全部 PASS**（Chromium/WebKit 移动分拣、OAuth 回调链、Agent Token 自助、编辑与多端冲突合并、Zotero/Obsidian 直连推送不回滚、深链分页 320px、离线 SW 冷启、双标签并发、2,000 条窗口化、a11y 键盘、视觉布局不变量）。
  - 本机 Gradle 8.14.3（AGP 8.11.0 匹配版本）经官方 `.sha256` 校验后放在 `~/.gradle/wrapper/dists/gradle-8.14.3-bin/local/`，`findGradleBin` 默认可直接找到（坑位记录补充：官方 CDN 直连极慢时可从镜像拉 zip，但必须与 `services.gradle.org` 官方 `.sha256` 核对一致后再解压）。
- **`v0.7.5` 本地三包预检**（构建自最终发版源码树，暂存目录 `/tmp/yanjian-release-0.7.5/`，`SHA256SUMS.txt` 已 `shasum -a 256 -c` 自验 OK）：
  - `yanjian-android-0.7.5-release.apk`（205,229 字节）：SHA-256 `81a4fb750bc8b369d7c8d1edc50b0275acad999ec99833017cbe908a58fdf0d9`；`apksigner verify` v2 通过；证书 SHA-256 仍为 `37540c6b3e1a05dcee0038088c85d72a43ed9c8bb027f2b115a5de38d7cba188`（与历史版本同 keystore，可直接覆盖升级）；`versionName=0.7.5` / `versionCode=705`；4 权限不变。
  - `yanjian-harmonyos-0.7.5-unsigned.hap`（687,530 字节）：SHA-256 `bce0f19506efbe611bd77f6c0dc6d9a36807653cc78441937034f1b1062b6e2a`；未签名，`module.json` 中 `versionName=0.7.5` / `versionCode=705`，`requestPermissions` 仅 `['ohos.permission.INTERNET']`。
  - `yanjian-ios-0.7.5-unsigned.ipa`（369,580 字节）：SHA-256 `e0619acd66691743560d639b89e3ce39e03fa10ad128baeb9bf82deaa1c1122a`；脚本直接产出即完成 `strip -S`，主 App 与 `PlugIns/YanjianShare.appex` 均 `arm64`、`platform IOS`（非模拟器）、未签名（零 `_CodeSignature` / `embedded.mobileprovision`），plist 版本均 `0.7.5` / `705`，二进制内 `/Users/`、`/home/`、`Objects-normal/` **全为 0**。
  - 三包**解压后逐文件扫描** `/Users/`、`/home/`、`Objects-normal/`、私库坐标、QA 测试仓完整日期名与数字 `repoId`、`PUBLISH_AGENT_REMINDER` 均为 **0 命中**；按整包汇总确认包含全部新忽略理由 UI 字符串（`不感兴趣`、`无新意`、`已看过`、`自定义忽略`）。

### 17.4 诚实未测边界

- **物理手机全程未触碰**：Android/鸿蒙/iPhone 真机上的安装、通知权限弹窗、后台唤醒与通知送达均未实测（按 owner 决策交由真实用户提 GitHub issue 跟进）；`yanjian-ios-0.7.5-unsigned.ipa` **未在物理 iPhone 通过 SideStore/AltStore 真实侧载安装测试**（无物理 iPhone；免费 Apple ID 自签剥 App Group 时分享扩展走既有「复制链接」兜底）。
- iOS 不支持后台定时联网拉取（如实返回 `unsupported-background-check`、不排假闹钟）；Android `setAndAllowWhileIdle` 为非精确窗口闹钟；鸿蒙物理机深度冻结时依赖回前台补漏或 `WorkScheduler`（最小 2h 官方周期）窗口。服务端远程推送（APNs / FCM / Push Kit）未实现。
- 公开鸿蒙 HAP 为未签名包（调试 `.p7b` 绑定设备 UDID，作者签名包不可公开），华为真机自签方法见 README；华为 AGC 正在审核的 `0.7.4 (704)` 上架/公开测试两条线与本次公开 Release `v0.7.5` 相互独立，本次发版不改变其审核内容。
- `strip -S` 剥离了本地调试符号表，开发者若在真机/模拟器上需符号化 crash 地址，需另保留对应 DerivedData 未剥离产物或 dSYM（公开分发的未签名包本就不带个人构建路径）。

### 17.5 GitHub Release `v0.7.5` 与线上 Pages 上线核验（全部实测通过）

- **CI 全绿（无跳过冒充）**：
  - 发版提交 `ff622e7496236d14ea30634f3cc412d8b8085a78`（`release: v0.7.5 with simplified dismiss reasons, stripped IPA debug paths and QA coordinate hygiene`）普通 push `main`（非强推）后，CI run **`52248921650`** 结论 `success`（`local-first`、`test (22)`、`test (24)` 三个 job 均 `success`）。
  - 在该提交上打 annotated tag **`v0.7.5`**（tag 对象 `3b1755e21216ff7f9e395d08209c33ed37f1eea9` → commit `ff622e7…`）并推送后，tag CI run **`52249376288`** 结论 **`success`**（3 个 job 全绿）。
- **GitHub Release 元数据与回下复核**：
  - 地址：<https://github.com/King-ty/Yanjian/releases/tag/v0.7.5>；API 核验 `draft == false`、`prerelease == false`、`/releases/latest` 返回 **`v0.7.5`**；附件**恰好 4 个**：`yanjian-android-0.7.5-release.apk`、`yanjian-harmonyos-0.7.5-unsigned.hap`、`yanjian-ios-0.7.5-unsigned.ipa`、`SHA256SUMS.txt`。
  - 用 `gh release download v0.7.5` 回下到全新临时目录：三包 `shasum -a 256 -c SHA256SUMS.txt` **全部 OK**，且回下的 `SHA256SUMS.txt` 与本地构建暂存目录中的文件**逐字节一致**（SHA256 值即 §17.3 所列三个值）；回下 APK 经 `apksigner verify --print-certs` 与 `aapt dump badging` 复核证书 `37540c6b…ba188` 与 `0.7.5/705`；回下 HAP `module.json` 版本 `0.7.5/705`；回下 IPA 两个二进制内 `/Users/`、`/home/`、`Objects-normal/` 全为 0。
- **Pages 手动部署与线上 bundle 核验**：
  - 手动 `gh workflow run pages.yml --ref main` 触发 run **`52249918037`**，结论 **`success`**（`headSha = ff622e7496236d14ea30634f3cc412d8b8085a78`）。
  - 线上实时拉取核验（直接 HTTP 请求 `https://king-ty.github.io/Yanjian/`）：首页 **200**，其引用主 bundle `assets/main-MY4QzCqx.js` 内含 `不感兴趣`；主 bundle 引用的懒加载 chunk `assets/inbox-workspace-Hf6Q1Qog.js` 内含 `自定义忽略` 与 `自定义理由`；`https://king-ty.github.io/Yanjian/auth/callback/` 返回 **200**。网页版与 `v0.7.5` Release 源码树一致。

---

## 18. 首次连接产生空提交 bug 修复与线上零提交复验（2026-12-28）

### 18.1 现象、根因与修复

- **线上现象（真实私库实测抓出）**：全新浏览器在设置页首次连接已规范化的私有数据仓库并同步时，每次都会在远端 `main` 多产生一笔消息为 `yanjian: sync (1 files)` 的提交（实测两笔：`5095c715`、`599bd7f7`），但其 `tree` SHA 与父提交完全相同（`27efa6aa…`）、`compare` `files` 为空（0 字节文件差异）。Owner 判定这是 bug 并要求从代码上根治（两笔空提交已从私库 `main` 历史用 `--force-with-lease` 安全退回至共同祖先 `4701401` 并删除，文件树 SHA 不变）。
- **根因**：
  1. `lib/sync/engine.ts` 在调用 `computeOutgoingChanges` 时传入 `forceDeskWrite = !snap.base.headOid || recordsChangedNow`。`snap.base.headOid` 是**本机浏览器的本地同步游标**，全新浏览器本地缓存为空时它为空，与远端 `data/desk.json` 是否过期没有任何逻辑关系。
  2. `lib/sync/remote-state.ts` 的 `computeOutgoingChanges` 对 `data/desk.json` 走 `if (forceDeskWrite || ...)` 分支时**无条件塞入待提交列表并跳过派生内容比较**，把远端内容本就完全相同的 `data/desk.json` 推给 GitHub GraphQL `createCommitOnBranch`；而 GitHub GraphQL 即使新提交树与父树完全相同也会创建提交对象（Web 端为省带宽从不下载 `data/desk.json`，因此 `prev` 原始文本不在缓存中）。
  3. 原单测只断言首次同步 `pushedFiles <= 8`、`commitCount - before <= 1`（允许一次多文件物化提交），未覆盖「远端已是规范 V2、首次连接无任何物化文件差异时必须 0 提交」，所以一直漏过。
- **修复（`lib/sync/engine.ts` + 注释同步 `lib/sync/remote-state.ts`）**：传入 `computeOutgoingChanges` 的第 6 参改为 `recordsChangedNow`（去掉 `!snap.base.headOid`）。`data/desk.json` 只在远端不存在、`state.json` 被重写或派生内容与远端 `records` 派生结果确有差异时才写入。**保留 Web 拉取从不下载 `desk.json` 的约束**（单测断言 `requestLog` 不含 `data/desk.json` URL），增量同步与大库下载预算零影响。
- **回归断言（挂在现有 `initial pull` 测试块内，测试总数不变）**：`tests/unit/sync-engine.test.mjs` 在原测试收敛到规范 V2 仓库后，新建一台全新 IndexedDB 设备（空 `base.headOid`）连同一 `fake` 仓库执行 `sync()`，硬断言：
  - `out.pushedFiles === 0`、`out.status === 'noop'`；
  - `fake.commitCount()` 零增加（**0 个新提交对象**）；
  - 请求日志中不含 `data/desk.json` 拉取。

### 18.2 本地门禁、CI 过程与线上 Pages 复验

- **本地门禁（macOS Node 24）**：`npm run verify` 13 步全部通过（隐私扫描 317 文件通过、246 测试全过、覆盖率 **行 99.92%（11824/11834）、函数 97.15%（1159/1193）**——仅注释行数使分母从 11833 变为 11834，`AGENTS.md` 与本文当前统计行已同步，历史段落不动）；本地 `npm run test:e2e` 12 套全部 PASS。
- **CI 过程（如实记录红/绿两次）**：修复提交 `b7c8a3e5d4e945ac9fd5784261d63cf3eee40498` 推送 `main` 后，CI run `52257152975`：
  - **第 1 次运行（attempt 1）**：`test (22)`、`test (24)` `success`，`local-first` 在 `npm run verify` 通过后跑 `npm run test:e2e` 时 **WebKit 套件在 `scripts/e2e-web.mjs:191`（`accept produced a remote commit`）45 秒轮询超时失败**（`test` job 通过、Chromium 套件先 PASS）。排查：代码上 `accept` 会新增 `records/*.md`，与 `desk.json` 是否强写无关；本地同代码 WebKit 套件连续跑 **5 次全部 PASS**（每次全流程约 5 秒）。推断为 WebKit CI 下自动同步串行队列/网络请求或 IndexedDB 瞬态卡滞导致的偶发超时（机制边界：`AutoSyncQueue` 串行 `tail` 链若某次运行长时间不 settle，后续自动任务排在链后；且前端 `quickAccept` 是 `void controller.actions.accept(...)` 裸调用无 `.catch` 与用户错误提示，若 Promise 挂起或 reject 不会显式呈现——此项仅记录为已知边界，未在本轮顺手改契约）。
  - **第 2 次运行（attempt 2，`gh run rerun --failed`，代码未改）**：`local-first`、`test (22)`、`test (24)` 三个 job **全部 `success`**。
- **Pages 部署与线上实测（全部实测通过）**：
  - 手动 `gh workflow run pages.yml --ref main` run **`52258269510`** 结论 `success`（`headSha = b7c8a3e…`）；线上 `https://king-ty.github.io/Yanjian/` 引用的新主 bundle 为 `assets/main-0jdbGhPo.js`（与修复前 `main-MY4QzCqx.js` 不同，确认部署生效）。
  - 在**线上正式站点**连开 **2 个全新空白 Playwright Chromium 上下文**（全新 IndexedDB、`base.headOid` 为空、取消记住 Token 勾选），分别通过设置页 UI 连接真实正式私库并同步收件箱、各额外等待 12 秒观察延迟后台推送：
    - 两个上下文连接前远端正式库 `main` HEAD 为 `470140100d10…`，第 1 次连接同步后仍为 `470140100d10…`，第 2 次连接同步后**仍为 `470140100d10…`**——**远端提交数零增加，彻底不再产生空提交**；两次收件箱均正常拉到 `待确认 40 · 已收录 1 · 已忽略 0`。
  - 同版本线上页面在专用合成 QA 私库实测 `不感兴趣` 忽略 + `恢复候选`：忽略与恢复均正常产生新远端提交（证明真实写路径未受影响），忽略提交文件列表**只含 `data/decisions` 与 `data/feedback.json`**，不含 `data/desk.json`、`inbox/`、`records/`；测试后候选已恢复至原待确认状态，临时脚本已删除。

### 18.3 边界说明

- **已安装的原生手机 App（`v0.7.5` 及更早安装包）**：其内嵌 JS 早于本次修复，`SyncEngine` 仍是旧逻辑——只在「全新安装 App 后首次连接私库」时可能再产生一笔同样的无差异 `desk.json` 提交（不产生数据变化，仅多一条提交历史）；包含本修复的手机安装包需等下次发版打包后自然生效。本次未改 `package.json` 版本号、未发 `v0.7.6`、未重打手机安装包。
- `v0.7.5` tag 及其 Release 附件、GitHub Pages 历史部署不受影响（Pages 已指向最新 `main` 修复版）。

---

## 19. 暗色模式与中/英 i18n（v0.8.0）实现、测试与原生模拟器实测（2026-12-28）

> 版本 `0.8.0` / `800`。本轮实现暗色主题与中/英双语界面（含 Obsidian 插件文案与 Android/鸿蒙后台通知文案），并修复发版前预检发现的 ArkTS 严格模式编译问题。

### 19.1 架构与硬约束落位

- **i18n 核心（LifeLog 同构：`i18next` 核心 + 自写薄封装，不加 `react-i18next`）**：`package.json` 唯一新增运行时依赖为 `i18next`（与 LifeLog 同版本 `^26.4.2`）。`lib/i18n/index.ts` `createI18n(locale).tr` 每次调用独立 `createInstance()`，`initAsync: false` 同步初始化、`keySeparator: false`、`nsSeparator: false`、`escapeValue: false`、静态内置 `zh`/`en` 词表（不做异步懒加载，避免离线 chunk 与 loading/failed 分支状态）。中文字面量作 `MessageKey`，词表按功能命名空间拆为 `lib/i18n/messages/{zh,en}/{common,inbox,library,stats,settings,plugin}.ts`（每文件远低于 550 行门禁），每个英文文件以 `Record<keyof typeof zhNs, string>` 在编译期强约束 key 完全一致，`enMessages` 汇总再满足 `Record<MessageKey, string>`。
- **显示翻译与数据协议分离**：`lib/i18n/labels.ts` 的 `categoryLabel` / `kindLabel` / `reasonTagLabel` / `displayReason` 只翻译显示标签；落库 `reason` 仍写 `REASON_TAGS` 中文规范标签（`不感兴趣`/`无新意`/`已看过`），`category === '论文'` 等业务判断保持中文协议值不动，用户自定义手写理由原样保留不翻译。`localizeSystemMessage` 只翻译精确命中词表 key 或明确系统状态正则模板的文本，未知文本原样透传。单测全仓扫描所有字面量 `tr('...')` 调用强制在词表内（漏词表直接挂测试）。
- **偏好只存本机、架构分层过门禁**：`lib/app/appearance-coordinator.ts` 注入 `StorageLike`（键 `yanjian.appearance.v1`），语言偏好 `auto`（默认跟随系统）/`zh-CN`/`en` 与主题偏好 `auto`（默认跟随系统）/`light`/`dark`，返回按 `useSyncExternalStore` 要求记忆化且仅在真实变化时替换的快照对象，并按语言缓存 `tr` 引用；`storageError` 在写入失败时如实提示。`lib/platform/theme-dom.ts` 与 `browser-appearance.ts` 承担 DOM 操作（`html.dark`/`html.light` 类、`colorScheme`、`meta[name="theme-color"]`、`html.lang`、`document.title`、系统 `prefers-color-scheme` 与 `languagechange` 订阅），由 `web/main.tsx` 和 `mobile/main.tsx` 组合根在 `createRoot` 前创建并同步执行首屏主题/语言应用；`components`/`hooks`/`lib/app` 未引入任何 `window`/`document`/`localStorage` 全局（`arch:check` 113 模块全过）。`web/style.css` 采用 Tailwind v4 `@custom-variant dark (&:where(.dark, .dark *))` 与 `@theme inline` 语义色板（`yj-surface`/`yj-soft`/`yj-ink`/`yj-body`/`yj-muted`/`yj-link`/`yj-success*`/`yj-amber*` 等），组件中硬编码浅色背景/边框/文字 hex 已全部清零（扫描确认 0 残留）。
- **原生后台通知文案（桥命令总数保持 14 不变）**：`configureWatch` 增加可选 `labels`（`InboxWatchLabels` `{title, bodyCount, bodyTitles}`，后两者含 `{n}` 占位而非 `{{n}}`，避免被 `i18next` 插值吞掉），经 `lib/platform/mobile/notifications.ts` `validNotificationLabels` 校验（非空、≤120 字、无换行、含 `{n}`）透传给原生，`notification-coordinator` 新增可选 `getLabels` 依赖，`mobile/main.tsx` 语言变化时调 `notifyCoord.start()` 静默重推配置（不改 `lastNotice`）。Android `NotificationBridge.configureWatch` 校验后存 `SharedPreferences`（`labelTitle`/`labelBodyCount`/`labelBodyTitles`），`InboxWatchRunner.formatWatchBody` 后台直接格式化；鸿蒙 `NotifyBridge` 校验 `InboxWatchLabelSet` 后通过 `updateWatchConfigState` 写入跨进程共享状态 JSON（`labelTitle`/`labelBodyCount`/`labelBodyTitles`），独立 `:workScheduler` 进程直读磁盘状态格式化，主/扩展进程不混写 preferences；两端缺省回退中文默认模板。iOS 忽略多余 `labels` 字段仍返回 `unsupported-background-check`。网页端用 `withNoopNotificationApi` 与真实 `appearance.api` 组合（网页语言/暗色同样完整可用）。
- **Obsidian 插件共享词表**：`obsidian-plugin/src/main.ts` 直接复用 `lib/i18n` `createI18n`（缓存当前 locale 实例避免每行渲染重复建实例）与 `labels.ts` 显示映射；插件设置 `language` 存于插件自己的 `data.json`（Obsidian `saveData`），设置页可选「跟随系统（读 Obsidian `moment.locale()`）/ 中文 / English」，切换后即时重绘设置页与已打开侧边栏视图；忽略理由下拉 `value` 保持中文 `r`（源码 `value: r`），仅 `text` 显示翻译；命令面板与丝带提示名称在插件重载后更新（设置描述中已如实说明）。`obsidian-plugin/main.js` 未修改、未提交，`build:obsidian` 仅输出 gitignored `dist-obsidian/`。

### 19.2 本地门禁与全量 E2E 实测（macOS Node 24）

- **测试规模变化**：新增 `tests/unit/i18n-appearance.test.mjs`（unit 文件 **45 → 46**，unit 用例 **208 → 221**）；在 `tests/component/settings-sections.test.mjs` 内新增 2 个外观/英文切换测试（组件文件仍 **9** 个，用例 **38 → 40**）。合计 **55 个测试文件、261 个用例**（macOS `npm test` **261/261 全过**；Linux CI 跳过 1 个 `swiftc` 用例为 **260 pass + 1 skipped，0 fail**）。新词表各 `.ts`、coordinator、`theme-dom`/`browser-appearance`、native labels、`labels.ts` 与外观卡均达 **100% 行/函数覆盖**（组件层整体 99.97% 行来自历史 `notifications-section.tsx:24` 旧未覆盖行）。
- **覆盖率门禁**：`npm run test:coverage` 通过，格式化后实测 **行 99.93%（13446/13456）、函数 97.31%（1228/1262）**（阈值 ≥99.5% / ≥96%）；`AGENTS.md` 与本文当前统计行已同步该值。
- **`npm run verify`（0.8.0 / 800）13 步全部通过**：隐私扫描 **340 文件**通过（维护者私库坐标与路径门禁规则全部生效）、`arch:check` **113 个 TS/TSX 模块 ≤550 行**通过、oxlint 0 警告 0 错误、`oxfmt` 格式检查通过、5 个隔离 `tsc` 目标通过、覆盖率门禁通过、Web 与移动 Web 构建冒烟通过（主 bundle gzip **128.9 KB** ≤160KB 预算）、`mobile:project:check` 通过（三端 **14 桥命令**对齐、最小权限与签名隐私检查通过）、Obsidian 插件构建通过（`dist-obsidian`）、Worker `--dry-run` 通过。
- **`npm run test:e2e`：13 套 Playwright E2E 全部 PASS**（实测全量合跑含构建约 81 秒）：原 12 套全部保留通过（其中 `e2e-web.mjs` 两处此前未设 `locale` 的 context 补齐 `locale: 'zh-CN'` 后语言跟随系统稳定解析中文），新增第 13 套 `i18n-dark`（`scripts/e2e-i18n-dark.mjs`）实测通过：浅色中文默认 → 下拉切深色/英文 → 跨刷新持久化 → 英文标签按钮渲染（中文标签按钮计数 0）→ 收件箱、详情弹窗、图书馆、统计、设置、已忽略页在**暗色英文下逐一跑通完整 `runA11yDomAudit`（WCAG 对比度 ≥4.5/3.0、可访问名、label、无重复 ID、dialog 名、tab ARIA）** → 点击英文「Not interested」产生真实远端提交且**落盘 `data/decisions`/`data/feedback.json` 含中文 `不感兴趣`、不含 `Not interested`、`data/desk.json` 不变** → 320px 宽度下英文暗色 `#inbox`/`#library`/`#stats`/`#settings` 四页 `scrollWidth <= innerWidth` 零横向溢出 → 切回 `auto` 恢复中文/浅色 → 全新 `en-US` + OS dark context 默认英文暗色，且 `emulateMedia` 实时切浅/深色无需刷新即跟随。全程零未捕获 `pageerror`；人工 `ReadMediaFile` 查看 390px 暗色英文截图确认视觉正常。

### 19.3 原生三端包预编译与产物深度核验（发版前在最终源码树完成）

- **原生编译踩坑（推 tag 前本地预编译拦截）**：鸿蒙 `BridgeArgs` 初次写作内联对象字面量类型 `labels?: { ... }`，被 ArkTS 严格编译器以 `arkts-no-obj-literals-as-types` 拒绝（尚未 commit/push/tag）。改为命名接口 `WatchLabelsArgs` 后 `mobile:harmony:build`（hvigor ArkTS 编译器）一次编译通过（仅常规 `No signingConfig found` 与系统 API throw 提示 WARN，无 error）；Android `NotificationBridge.java` / `InboxWatchRunner.java` 经 Gradle `assembleRelease` `javac` 编译并 `apksigner verify` 通过。
- **三包本地预检**（构建自 0.8.0 / 800 非 QA 源码树，暂存 `/tmp/yanjian-release-0.8.0/`，`SHA256SUMS.txt` `shasum -a 256 -c` 全 OK；下面哈希在写文档前再次对磁盘上的暂存包重算并与先前记录逐字断言一致）：
  - `yanjian-android-0.8.0-release.apk`（236,777 字节）：SHA-256 `3ccef9898ef1ce6a1c4abb479f6baf5ae825a732bc8f0cda62e35f8c313b51b5`；`versionCode='800' versionName='0.8.0'`；证书 SHA-256 `37540c6b3e1a05dcee0038088c85d72a43ed9c8bb027f2b115a5de38d7cba188`（与历史版本同 keystore 可覆盖升级）；权限精确为 4 项（`INTERNET`、`ACCESS_NETWORK_STATE`、`POST_NOTIFICATIONS`、`RECEIVE_BOOT_COMPLETED`）。
  - `yanjian-harmonyos-0.8.0-unsigned.hap`（801,432 字节）：SHA-256 `4dfdd93af136c8b3be5264f6087c8c5da916468eff74e750524a95af8e752bd3`；未签名（零签名块/证书/profile 文件），`versionName=0.8.0` / `versionCode=800`，`requestPermissions` 仅 `['ohos.permission.INTERNET']`。
  - `yanjian-ios-0.8.0-unsigned.ipa`（400,896 字节）：SHA-256 `3a46127166a2aab9154f3176bbaafac647131c771fba089eec553a284e7f0a5a`；主 App 与 `PlugIns/YanjianShare.appex` 均 `arm64`、`platform IOS`（非模拟器）、未签名（零 `_CodeSignature`/`embedded.mobileprovision`）、plist 版本均 `0.8.0`/`800`，二进制零 `/Users/`、`/home/`、`Objects-normal/`（由 `build-ios-device-ipa.mjs` 内置 `strip -S` 与硬断言保证）。
  - 三包**解压后逐文件扫描** `/Users/`、`Objects-normal/`、私库坐标、QA 私库完整名/数字 `repoId`、`PUBLISH_AGENT_REMINDER` **全为 0 命中**；三包均确认包含英文词表串（`Appearance & language`、`Not interested`）与暗色底色值 `#0f1522`（证明暗色与英文确实已打进原生安装包）。

### 19.4 真 Android 无头模拟器冒烟实测（0.8.0 非 QA debug 包，零 Mac 鼠标键盘、零 GitHub 登录）

- **隔离与清理纪律**：测试前 `adb devices` 为空（无物理手机连接，adb daemon 原本未运行）；临时新建 AVD（`system-images;android-36;default;arm64-v8a`、`pixel_6`），最终全绿轮序列 `emulator-5582`（端口 `5582`），全程仅 `adb` + WebView CDP 驱动，**未发送任何 Mac `CGEvent`/System Events 鼠标键盘事件、未登录 GitHub、App 处于未配置仓库的本机模式（对任何 GitHub 私库零写入）**；用户原有 `LifeLog_PublicRelease_API36` AVD 全程未碰。测试结束后 qemu 进程全退（`pgrep qemu-system` 空）、临时 AVD 删除（`avdLeftover=false`）、端口转发清除、`adb kill-server` 恢复 daemon 停止状态；用户原 AVD `.ini` 复核仍在。
- **实测通过项（全部真实运行结果）**：
  - 系统默认 `navigator.language='en-US'` 且语言为 `auto` → 首屏 `document.documentElement.lang === 'en'`、浅色默认（`dark: false`）。
  - 设置页下拉切主题 `dark` → WebView `html.dark` 与 `colorScheme === 'dark'` 生效；切语言 `English` → `html.lang === 'en'`，设置卡显示英文 `Appearance & language`。
  - **原生 `SharedPreferences`（`run-as` 直读 `shared_prefs/yanjian_notify_prefs.xml`）**：语言切英文后 `labelTitle` 变为 `New Yanjian inbox candidates`，切回中文后变为 `研笺收件箱有新候选`——证明 TS `labels` → 桥 `configureWatch` → Java 校验 → 原生持久化与语言变化重推在真 Android 运行链路成立。
  - 原生桥直接收发验证：缺少 `{n}` 占位的非法 labels 被原生拒绝返回 `{"ok":false,"code":"invalid_args"}`；合法自定义英文模板被接受（`ok: true`）并写入 `SharedPreferences`。
  - WebView 未捕获异常数组为空（0）；截图 `test-results/screenshots/android-0.8.0-dark-en.png`（gitignored）已人工查看，暗色、英文、原生状态栏、控件与底部导航布局正常无溢出。
- **测试脚本踩坑记录（已当场清理干净）**：第一轮测试最后一步手搓裸桥 JSON 时 `id` 写成了非 UUID 字符串，被 Android 原生 `postMessage` 信封正则 `^[0-9a-f-]{36}$` 按设计静默忽略（未进入业务执行），断言因未收到响应超时而红；第二轮重试时 Node 因 `Runtime.evaluate` 会话悬挂未决顶层 await 以 exit 13 直接退出跳过异步 `finally`，残留了一个临时 qemu/AVD。发现后立即按精确进程命令行核对杀掉了该临时 qemu、删除临时 AVD 并停掉 adb server；最终轮改用合法 `crypto.randomUUID()`、给每次 CDP 调用加超时重连，并加同步 `process.on('exit')` 兜底清理（`spawnSync`），一次全绿且清理零残留。**教训：测原生桥必须发 36 位 UUID `id`，且设备测试脚本必须有同步 exit 兜底清理，不能只依赖异步 `finally`。**

### 19.5 诚实未测边界（本轮未闭合，供后续跟进）

- **物理手机全程未触碰**：Android / 华为鸿蒙 / iPhone 真机上的深色 WebView 显示、后台定时拉取通知文案语言与通知权限弹窗均未实测（按项目既定策略交由用户实测提 issue 跟进）。
- **鸿蒙模拟器后台通知未复跑**：本轮未在鸿蒙模拟器上重装/运行验证 `InboxWatchRunner` 的 `labels` 读取与 `buildWatchBody` 格式化（此前模拟器已被删；鸿蒙侧已通过 hvigor ArkTS 真编译、`mobile:project:check`、共享状态 JSON 字段默认值/回退逻辑审阅及与已实测 TS/Android 同构模板一致的单测/静态契约核验）。`:workScheduler` 扩展进程读取 labels 与实发通知文案仍属模拟器/真机待实测边界。
- **Obsidian 宿主内新语言下拉未实开**：本轮未启动真实 Obsidian 桌面宿主手动切换插件语言下拉查看界面重绘（`npm run build:obsidian` 真 esbuild 打包通过；插件 `github-store` 数据层既有单测全过；共享 `createI18n` 英文词表、`reasonTagLabel` 映射及源码中 `value` 保持中文 `r` 的契约均有单测断言；插件语言值归一化 `languagePreference` 有单测覆盖）。界面即时重绘在宿主内表现属待实测边界。
- **iOS**：后台定时拉取仍不支持（`unsupported-background-check`）；未签名 IPA 仍未在物理 iPhone 通过 SideStore/AltStore 实测；语言切换在 WKWebView 内复用共享 `mobile/` bundle（Web E2E 已覆盖同一 React 与偏好代码）。
- 语言/外观偏好仅本机保存（不进 `data/` 同步、不产生 Git 提交）；跨设备语言/外观不跟随同步属刻意设计，非缺陷。

### 19.6 GitHub CI、`v0.8.0` Release 与线上 Pages 上线核验（全部实测通过）

- **发版提交与 `main` CI**：发版提交 `4dd46d1efc0fda4111162376e725e20448f851a0`（`feat(release): dark mode, Chinese/English i18n and release v0.8.0`，版本统一 `0.8.0`/`800`）以普通 `git push origin main` 推送（非强推，`allow_force_pushes: false` 保持不变）。push 触发的 GitHub CI run **`52266807390`** **第 1 次运行（attempt 1）即三个 job 全部 `success`**（`local-first` 含安装前隐私扫描、`npm run verify` 与 13 套 Playwright `npm run test:e2e`；`test (22)`、`test (24)` 亦全绿）。
- **tag 与 tag CI（如实记录 CDN 卡顿与重跑）**：在该提交上创建 annotated tag **`v0.8.0`**（tag 对象 `4fe1dcfbf712ae007038be1812610cf21ac4bf4f` → commit `4dd46d1efc0fda4111162376e725e20448f851a0`）并普通 `git push origin v0.8.0` 推送。tag CI run **`52267356093`**：
  - attempt 1 的 `test (22)`、`test (24)` 快速 `success`，`local-first` 在 `npm run verify` 完成后卡在第 7 步 `Install Playwright browsers for mobile E2E`（`npx playwright install --with-deps chromium webkit`）超过 9 分钟无进展（GitHub runner 下载 Playwright CDN 偶发挂死的基础设施现象，非代码问题；该现象此前在 CI 中亦偶发出现过）。
  - 主动取消 attempt 1 并执行 `gh run rerun`（代码未改）后，**attempt 2 三个 job 全部 `success`**（`local-first` 顺利完成 Playwright 安装、`npm run test:e2e` 13 套全过；实测 attempt 2 约 3 分 13 秒全绿）。历史 tag（含 `v0.7.5` 仍指向 `ff622e7496236d14ea30634f3cc412d8b8085a78`）均未强推改变。
  - 坑位记录：当前 `ci.yml` 的 `Install Playwright browsers` 步骤既无 `actions/cache` 缓存 `~/.cache/ms-playwright`，也无 shell 级 `timeout` 快速失败重试，一旦撞上 CDN 挂死要耗到 20 分钟 job 超时才失败；建议在后续维护小提交中为该步骤加缓存与超时重试（本轮保持 Release 源码边界不混入 CI 改动）。
- **GitHub Release 元数据与回下复核**：
  - 地址：<https://github.com/King-ty/Yanjian/releases/tag/v0.8.0>；API 核验 `tag_name == "v0.8.0"`、`draft == false`、`prerelease == false`、标题为双语 `研笺 v0.8.0 · 暗色模式与中英双语界面 | Dark mode & Chinese/English UI`、`/releases/latest` 返回 **`v0.8.0`**；附件**恰好 4 个**：`yanjian-android-0.8.0-release.apk`、`yanjian-harmonyos-0.8.0-unsigned.hap`、`yanjian-ios-0.8.0-unsigned.ipa`、`SHA256SUMS.txt`。
  - 上传附件为发版提交干净源码树上全新构建并经深度预检通过的 4 件套（§19.3 列的是预提交试构建时本地哈希，提交树重打后 HAP/IPA 因 zip 内文件时间戳产生新 SHA256，**以本节最终 Release 实际 SHA256 为准**；三包大小逐字节相同）。用 `gh release download v0.8.0` 回下到全新临时目录：
    - `shasum -a 256 -c SHA256SUMS.txt` **三包全部 OK**，且回下的 `SHA256SUMS.txt` 与本地构建暂存目录中的文件**逐字节一致**；三包回下文件 SHA256 与本地暂存逐一相等。
    - 回下 APK 经 `apksigner verify --print-certs` 与 `aapt dump badging` 复核证书 SHA-256 为 `37540c6b3e1a05dcee0038088c85d72a43ed9c8bb027f2b115a5de38d7cba188`、`versionName=0.8.0` / `versionCode=800`。
    - 回下 HAP 复核未签名、`versionName=0.8.0` / `versionCode=800`、`requestPermissions` 仅 `ohos.permission.INTERNET`。
    - 回下 IPA 复核包含 `PlugIns/YanjianShare.appex/YanjianShare`，主/扩展二进制零 `/Users/`、`/home/`、`Objects-normal/` 字符串。
  - **最终 Release 三包 SHA256（与 GitHub 附件 `SHA256SUMS.txt` 逐字一致）**：
    - `yanjian-android-0.8.0-release.apk`：`3ccef9898ef1ce6a1c4abb479f6baf5ae825a732bc8f0cda62e35f8c313b51b5`（236,777 字节）
    - `yanjian-harmonyos-0.8.0-unsigned.hap`：`d1406ecdcb07b0b56e633dcb94fa8d52c56eec000394983cc6eb122cf135d31e`（801,432 字节）
    - `yanjian-ios-0.8.0-unsigned.ipa`：`c5fc4242de9ec1bd5d4b128d5a6fae7048364361f9a5361870cfa7d8c2efd0fd`（400,896 字节）
- **Pages 手动部署与线上真浏览器实测**：
  - 手动执行 `gh workflow run pages.yml --ref main`，run **`52269709322`** 结论 **`success`**（`headSha = 4dd46d1efc0fda4111162376e725e20448f851a0`）。
  - 用真实 Chromium（Playwright，本机模式**不登录 GitHub**）在 `https://king-ty.github.io/Yanjian/` 线上站点实测全部通过：
    - 全新 context（`locale: 'zh-CN'`，`colorScheme: 'light'`，语言/外观均 `auto`）首屏实测 `{lang: "zh-CN", dark: false, scheme: "light"}`。
    - 在「外观与语言」卡片下拉切主题 `dark`、语言 `en` → `html.dark`、`colorScheme: "dark"`、body 计算背景 `rgb(15, 21, 34)`、`document.documentElement.lang === "en"`、`document.title === "Yanjian · Research Inbox"` 全部成立。
    - **在线上页面直接执行 `runA11yDomAudit`（暗色英文设置页）通过**（WCAG 文本对比度、按钮/链接可访问名、表单 label、无重复 ID 等全部通过）；跨 `reload()` 后仍保持 `{dark: true, lang: "en"}`（本机持久化成立）。
    - 暗色英文下 `#inbox`/`#library`/`#stats`/`#settings` 在 390px 与 320px 宽度均零横向溢出；手动切回中文浅色生效，恢复 `auto` 后回到中文浅色跟随系统。
    - 全新 context（`locale: 'en-US'`、`colorScheme: 'dark'`）首屏默认 `{lang: "en", dark: true}`（跟随系统英文与深色），`emulateMedia({colorScheme:'light'})` 后无需刷新自动切为浅色（`matchMedia` 监听生效）。
    - 两个 context 全程未捕获 `pageerror` 均为 **0**。
    - **正式私库零写入核验**：线上测试前后正式数据私库 `main` HEAD 均为 `470140100d109d864bacc931ff8880f90fc8ac6d`，整库 tree SHA 均为 `27efa6aa17e37e8daaeae4e5aec92f4e94edebc3`，`inbox` 与 `records` 子树 SHA 也均未变化。
- **边界与未触碰项核验**：
  - Worker 未重部署：只读 `wrangler deployments list` 显示线上 `research-desk` 最新部署仍为 **`2026-12-28T06:13:10.438Z`**（版本 `fb682422-11a5-4122-bea2-b70c66c603e4`，早于本 goal 开始时间）；`git diff d66afa8..4dd46d1 -- gateway wrangler.jsonc` 为空（`gateway/` 与默认 `wrangler.jsonc` 未改一行）。
  - 华为 AGC 审核线未做任何操作（`0.7.4 (704)` 上架与公开测试继续按原流程审核）；LifeLog 目录仅只读查阅未修改任何文件；私有数据仓库 `Yanjian-data` 历史与内容未被本轮功能或测试写入改动（HEAD 保持 `4701401`）。

### 19.7 华为「代理提醒」能力审批通过与商店审核状态复核（2026-12-28 晚实测）

- **操作通道**：内置浏览器（`mcp__desktop_browser__run`）后台不可见标签页，纯只读查看与截图，未点击撤销审核、未修改表单、未点上架/提审，全程零 Mac 鼠标键盘事件；结束后自建标签已全部关闭。
- **「代理提醒」服务开通申请已审核通过（不是商店上架审核）**：
  - 通知来源：华为开发者「互动中心」系统通知，发送时间 `2026-12-28 16:46`，标题「服务开通申请 服务：代理提醒 应用名称：研笺」。列表左侧状态标签显示「已关闭」，经点入正文核实其含义为**工单会话已办结关闭**（底部显示「当前会话已结束」），并非驳回。
  - 正文原文：「尊敬的开发者：您的服务申请已通过。对应能力已供您使用。审核意见：后续请严格按照约定的场景使用代理提醒能力。若发现通过此能力发送其他场景的消息，将会立即禁用权益，带来的影响应用自行承担。感谢您的理解与支持。」
  - 官方约束：申请时填报场景为「学习类提醒」，后续若启用该能力必须严格限于该约定场景使用，不可挪作他用。
  - 与当前工程的关系：自 `v0.7.3` 起鸿蒙通知已改用 `WorkScheduler` 后台拉取 + `notificationManager.publish` 本地通知（因为「拉到新候选才通知」需要在触发时执行代码拉 GitHub，而代理提醒只会在到点弹出排程时写死的文案），`reminderAgentManager` 在 `ets/` 源码中调用数为 0，`module.json5` 权限白名单仅 `ohos.permission.INTERNET`。因此本次仅把白名单资格状态在文档中更新为「已通过」，**未在代码中启用 `PUBLISH_AGENT_REMINDER`、未新建含 `agentreminder` 能力的 Profile、未改变通知架构**；含该能力 Profile 的真机 `VerifyCloudCapability success` 实测仍为未开展边界（README 中「不依赖审核中的代理提醒配额」措辞已同步更新为「不依赖代理提醒配额」）。
- **商店两条线仍为「正在审核」（未过审、不可点上架）**：同日约 18:24 与 18:35 两次独立进入 AGC 应用后台复核：
  - 正式上架（版本类型「全网发布」）`0.7.4 (704)`：左侧菜单为黄点「`0.7.4` 正在审核」；「版本历史记录」最新状态为「正在审核」（`2026-12-27 22:30:57`），「审核意见」列为空，右上按钮为「撤销审核 / 催审」体系。因提审时上架时间设为「审核通过立即上架」，后续正式版一旦人工审核通过会由华为自动上架，无需手动点上架。
  - 公开测试 `0.7.4 (704)`：「测试版本列表」状态列显示「正在…」，操作列为「撤销审核」，仍未过审。
  - 另注意互动中心同列表有另一款应用 `0.3.3` 的「上架申请审核未通过」通知，属于其他应用，不可误读为本项目上架被拒或过审。
- **环境踩坑记录（内置浏览器通知权限弹窗）**：访问华为「消息中心」（`/message-center/myMessage`）时，页面会自动调用浏览器通知权限请求（非点击触发），在内置浏览器中触发 `WAITING_FOR_USER`（site permission prompt: notifications）守卫，导致后续 `page.visual.click` 与 `tab.navigate` 被拒绝。只读操作 `page.visual.snapshot` 不受影响可正常读正文；若需继续点击/导航，直接 `browser.close_tab` 销毁该标签页（弹窗随之消失），再用直链开新标签页读取，不要在弹窗挂起时重试点击或绕路。

### 19.8 华为 AppGallery `0.7.4` 驳回整改与 `v0.8.1` 发布实测（2026-12-29）

- **背景与驳回报告原文核查（内置浏览器只读核对，下载审核附件分析）**：
  - `0.7.4 (704)` 两条线均未通过人工审核：正式上架（全网发布）于 `2026-12-28 19:54:54` 驳回（状态「待修改」，操作方「华为运营人员」），公开测试于 `2026-12-28 20:00` 驳回（审核报告生成时间 `20:00:33`）。测试环境均为 `HarmonyOS 7.0 (Mate 90) / API26 / Wi-Fi 联网 / 中文环境`。
  - 正式上架报告共 **5 项**（应用信息 1、应用功能 1、用户隐私 2、其他 1）；公开测试报告共 **6 项**（分类计数同为 `1 / 1 / 2 / 2`，多出「其他」里的邀请测试建议）。
  - 逐字读取报告条款后确认 4 个实质阻断问题 + 非阻断建议项：
    1. **应用功能**：正式版「应用登录需要 GitHub 账号或者 Token，我们无法审核应用内相关功能与内容」（测试步骤点名生成口令与 Obsidian 仓库同步需要连接 GitHub 仓库），公开测试「应用应用登陆需要GitHub账号，我们无法审核应用内相关功能与内容」；官方要求「在应用审核信息选项中提交有效可用的账号和登录信息」。
    2. **用户隐私**：「应用在首次启动、注册登录界面均未明确提示用户阅读隐私政策，不符合相关法律法规要求」（《审核指南》第 7.5 项），建议首启隐私弹窗或登录界面显著展示隐私政策。同分类第 2 条「建议使用标准化隐私声明托管服务」明确标注「本次问题暂不影响 APP 上架」。
    3. **其他 / APP 备案（单机）**：「应用在不联网状态下无法使用，不属于单机，但勾选了“APP为单机APP”选项」，测试步骤为「不联网状态下，点击github一键登录，立即出现错误提示」；审核附件录屏（`rec_2`）显示断网点「使用 GitHub 一键登录」后界面出现英文 **`Native operation failed`**（另一处截图露出 `Failed to receive data from the peer`）。官方要求正确填写核准（备案）信息。
    4. **应用信息 / 分类标签**：「应用分类/主标签与应用实际功能和用途不相符」，修改建议原文为「请提交至【商务】分类，并选择【笔记】标签替代【日程清单】并设置为主标签」。
    5. 仅公开测试「其他」第 2 条建议「在提交公开测试版本前，优先通过“邀请测试”功能进行验证」。
- **owner 拍板的整改策略（goal 内逐项确认）**：
  1. 备案继续按「您的APP为单机APP」申报，把断网/未登录本机可用体验做实并在审核备注写清免登录体验路径（不隐瞒功能、不改用联网备案路线）。
  2. 不向审核后台提交任何测试 PAT/账号，App 内提供「本机演示模式」供审核员免登录离线体验核心流程，演示数据与正式 Git 同步严格隔离。
  3. 重提通道：**「正式上架」用 `v0.8.1` 重提 + 新建「邀请测试」版本**；已驳回的「公开测试」不再重提。分类改【商务】、主标签改【笔记】替代【日程清单】。
  4. 全端统一版本 **`0.8.1` / `801`**，同步发 GitHub Release `v0.8.1` 与 Pages。
- **代码整改内容**（普通非强推提交，合并了主线其他会话 PR #1–#10 后再提交，全程保留双方改动）：
  - **桥错误本地化**：鸿蒙 `MobileHost.ets` 与 iOS `NativeBridge.swift` 不再回写硬编码英文 `'Native operation failed'`，改为 `message = code`（与 Android 原有一致）；新增 `lib/i18n/errors.ts` `bridgeErrorText(err, tr, fallback?)`，按 `code`（`network_failed`/`timeout`/`user_denied`/`cancelled`/`invalid_args`/`storage_unavailable`/`auth_failed` 等）映射中英 i18n 文案，并兜底过滤 `'Failed to receive data from the peer'` 等系统英文噪声；GitHub、Zotero、Obsidian、通知、冲突、收件箱、投递、统计及 Agent 口令面板等全部错误展示统一改用它，不再直接展示裸 `err.message`。
  - **本机演示模式**：`lib/app/demo-data.ts`（生成 3 份报告共 12 条经 `validateReport` 校验的虚构候选，中英标题文案、中文规范 `category`）与 `lib/app/demo-facade.ts`（`createDemoSessionHandle`）在 `yj-app.tsx` 的 `DemoModeContext` 中创建一个**独立的内存态 `AppFacade` Controller** 并通过 `ControllerContext` 替换子树 controller。隔离手段：使用 `createMemoryLocalStore()`（不落 IndexedDB、不动用户真实工作区存储）+ 全新空内存 `CredentialPort`（无任何 GitHub/Zotero/Obsidian Token）+ **网络请求一律拒绝的 `fetch`**（`throw new Error('network_failed')`）；种子写入走 `{ remote: true }` 事务（`dirty` 恒为 `false`）；不注入 `shareSubmitRunner`（分享投递关闭）；退出时 `stop()` 释放全部监听并恢复原 `controller`（原工作区会话从未被停止或修改）。
  - **鸿蒙原生首启隐私同意页**：`apps/mobile/harmonyos/entry/src/main/ets/pages/Index.ets` 原生 ArkUI 实现（参考 LifeLog `Index.ets` 已实测结构）。未同意前只渲染原生 `privacyConsent()`，**不挂载主 `Web` 组件、不调用 `MobileHost.initialize` 或 `attach`**；「同意并继续」写 `preferences`（store `yanjian_privacy`、key `acceptedVersion`、版本常量 `2026-12-29`）后调 `enterApp`（内部先 `MobileHost.initialize` 并挂载 Web），「不同意并退出」调 `terminateSelf()`。新增 `scripts/privacy-text.mjs` 把 `web/public/privacy.html` 提取为按段落分隔的纯文本（保留 `•` 列表与完整段落，不切碎中文行），由 `prepareMobileBundle` 在 `target === 'harmonyos'` 时自动写入 `rawfile/privacy.txt`（已加入 `.gitignore`），并在首启页内嵌 `Scroll` 展示全文及「查看完整在线隐私政策」外链按钮；原生 OAuth 弹窗标题栏也加了「隐私政策」按钮。`web/public/privacy.html` 生效日期更新为 `2026-12-29` 并新增「本机演示模式数据（可选）」说明。
  - **登录与设置页隐私入口**：`components/settings/github-section.tsx` 在默认展开的 PAT 卡片与高级设置（OAuth 区底部常驻）均加入显著《隐私政策》链接（`https://king-ty.github.io/Yanjian/privacy.html`，`target="_blank" rel="noopener noreferrer"`），配中英说明文案；线上 `privacy.html` 已实测 HTTP 200。
  - 版本号在全部约定位置（`package.json`、`package-lock.json`、`agents/service.mjs`、Android `build.gradle` 与 `NativeBridge.java`、iOS 两个 `Info.plist` 与 `NativeBridge.swift`、鸿蒙 `app.json5` 与 `MobileHost.ets`、`tests/unit/agents.test.mjs`）统一为 **`0.8.1` / `801`**；README 与 `docs/mobile-guide.md` IPA 文件名引用更新为 `yanjian-ios-0.8.1-unsigned.ipa`，README、`CHANGELOG.md`、`AGENTS.md` 同步更新。`obsidian-plugin/main.js` 未修改、未跟踪。

- **本地自动化与模拟器验收（全部实测通过）**：
  - `npm run verify` 13 步全绿（隐私扫描 379 文件、arch 129 模块 ≤550 行、lint/format 0 警告、5 目标 `tsc`、覆盖率门禁、Web 与移动构建冒烟、`mobile:project:check` 14 桥对齐、Obsidian 插件构建、Worker dry-run）。
  - 合并主线 PR #1–#10 后 `npm test` macOS **321 pass / 0 fail**（unit **57 文件 275 用例** + component **11 文件 46 用例**；Linux CI 跳过 1 个 macOS `swiftc` 用例为 **320 pass + 1 skipped**）；`test:coverage` 实测 **行 99.72%（14840/14882）**、**函数 97.43%（1365/1401）**。新增单测覆盖 `bridgeErrorText` 各错误码中英映射与裸英文串过滤、演示报告 `validateReport` 合规、演示会话隔离/忽略/恢复/收录/导出/语言外观委托、**连接真实模拟私库执行演示分拣后远端 HEAD 与 commit 数不变且请求数为 0**、隐私文本提取与 `privacy.txt` 打包、隐私版本号与 `privacy.html`/`Index.ets` 一致、登录页隐私链接及断网 `MobileBridgeError('network_failed','Native operation failed')` 前端提示断言。
  - 本地在最终 tag 提交 `de2712515dbd8e4a31d1e14e84190a528d9e0231` 干净树上执行 `npm run test:e2e` **19 套全量 PASS**（含 `papers`、`undo`、`i18n-dark` 扩展的演示零外部网络请求/忽略收录/退出恢复、隐私链接与断网 OAuth 中文提示场景）；`npm test` 另验证 0 `pageerror`。
  - **鸿蒙模拟器 `Pura 70`（HarmonyOS API 26，127.0.0.1:15555）真编译签名安装冒烟（非 QA 包，无 QA 仓锁）全部通过**：
    - 首启未同意前 `uitest dumpLayout` 组件类型统计中 **0 个 `Web` 组件**（只有原生 `Text`/`Scroll`/`Button`），原生弹窗显示摘要、全文滚动卡（生效日期 `2026-12-29`）与两个按钮（已截图目验排版整齐、无状态栏遮挡）。
    - 点「不同意并退出」后 `pidof app.yanjian.mobile` 为空（进程退出）；重新拉起后弹窗再次出现（未把拒绝持久化为同意）；点「同意并继续」后 WebView 挂载并进入收件箱；`aa force-stop` 后重开**不再弹窗**（持久化同意生效）。
    - 演示模式真实操作：点「立即体验本机演示」载入后 `待确认 12 · 已收录 0 · 已忽略 0` 与顶部演示横幅出现；点「不感兴趣」变「已忽略 1」，点「撤销」恢复「已忽略 0」；再次忽略并点另一张卡的「收录」后 `inbox-stats` 为「待确认 10 · 已收录 1 · 已忽略 1」，切到「正式库」显示「共 1 条已收录记录」且含该演示标题；点横幅「退出演示」后横幅消失并恢复原本机空收件箱（演示隔离、未连接状态不推送）。
    - **模拟器断网验证（控制中心开飞行模式，`ping -c 1 223.5.5.5` 实测无响应，Mac 网络全程未动）**：用 ArkWeb DevTools CDP（`hdc fport tcp:<port> localabstract:webview_devtools_remote_<pid>` + Node `WebSocket` `Runtime.evaluate`，native value setter + `input` 事件填表）实测：
      - 断网点「验证并保存连接」（PAT 模式）显示中文「网络连接中断或超时」；
      - 断网点「**使用 GitHub 一键登录**」显示中文「网络连接不可用或请求超时，请检查网络后重试；离线时本机数据与演示功能仍可正常使用。」；
      - 全程 `Native operation failed`、`network_failed` 裸串、`Failed to receive data from the peer` 在页面 `<p>` 文本中出现次数均为 **0**。测试后关闭飞行模式 `ping` 恢复在线，随后卸载测试包、清除全部 `fport` 转发、`Emulator -stop "Pura 70"` 关机，`hdc list targets` 为 `[Empty]` 且无残留模拟器进程，并恢复非 QA `dist-mobile`。
    - **踩坑记录（下次避免）**：① 鸿蒙 `uitest uiInput text` 会拉起系统输入法并首次触发全屏「请选择中文键盘布局」向导页（需点「下一步」「完成」走完一次；用 `uitest uiInput inputText x y <text>` 直接注入可绕过）；② `uitest dumpLayout` 包含屏幕外 DOM 节点，按最大 y 坐标点按钮会点进底部导航栏或屏幕外，卡片按钮需确保中心 y 在可视区且不落入底部导航栏范围（`y≈2488` 以上），更稳妥的方式是直接用 ArkWeb DevTools CDP `Runtime.evaluate` 调 DOM `.click()` / 原生 value setter；③ 密码输入框在 `dumpLayout` 中 `text` 为 `•` 掩码，长度等于输入长度，不能用明文匹配断言。
- **GitHub 发版、CI、Pages 与线上实测**：
  - 普通 `git push origin main` 推送 `main` 到发版提交 `de2712515dbd8e4a31d1e14e84190a528d9e0231`（非强推；过程中多次正常 `git merge origin/main` 合入并行 PR #1–#10，未强推或覆盖他人提交）。
  - `main` CI run **`52339747875`** 第 1 次运行（attempt 1）即 **3 个 job（`local-first`、`test (22)`、`test (24)`）全部 `success`**。
  - 在 `de27125` 上创建并普通推送 annotated tag **`v0.8.1`**（解引用 commit 为 `de2712515dbd8e4a31d1e14e84190a528d9e0231`，未改任何历史 tag）。tag CI run **`52340561398`** attempt 1 **3 个 job 全部 `success`**。
  - GitHub Release <https://github.com/King-ty/Yanjian/releases/tag/v0.8.1>：REST 复核 `tag_name == "v0.8.1"`、`draft == false`、`prerelease == false`、`/releases/latest` 为 `v0.8.1`，附件**恰好 4 个**（`yanjian-android-0.8.1-release.apk`、`yanjian-harmonyos-0.8.1-unsigned.hap`、`yanjian-ios-0.8.1-unsigned.ipa`、`SHA256SUMS.txt`）。用 `gh release download v0.8.1` 回下到全新目录执行 `shasum -a 256 -c SHA256SUMS.txt` **三包全 OK**，且回下的 `SHA256SUMS.txt` 与本地暂存逐字节一致，回下三包 SHA256 与本地暂存逐一相等：
    - `yanjian-android-0.8.1-release.apk`：`92ac8169ac4185fe7ecf16f5631468fb1ad23334af650428554e4fb542401aaf`
    - `yanjian-harmonyos-0.8.1-unsigned.hap`：`a5269952bd778fe40534aed94437357afc559ce033650dcae6073b4042a74334`
    - `yanjian-ios-0.8.1-unsigned.ipa`：`3e992a13105cda108fde1068cf4997a69c4ee0dac842ab5f3ab1ccff58c3eaae`
  - 三包深度预检与回下复核：APK `apksigner verify` v2 通过、证书 SHA-256 为 `37540c6b3e1a05dcee0038088c85d72a43ed9c8bb027f2b115a5de38d7cba188`、`versionName=0.8.1`/`versionCode=801`；HAP 未签名、`versionName=0.8.1`/`versionCode=801`、权限仅 `ohos.permission.INTERNET`，内嵌 `resources/rawfile/privacy.txt`（生效日期 `2026-12-29`）；IPA 含 `PlugIns/YanjianShare.appex/YanjianShare`，主二进制与扩展二进制零 `/Users/`、`/home/`、`Objects-normal/`。APK/HAP 全部 zip 条目与 `.app` 外层及内层 HAP 字节扫描确认 **0 命中** QA 测试仓标记、本地个人路径、签名密码与数据私库名。
  - Pages 手动部署 run **`52340601609`**（`headSha = de27125`）`completed success`。用真实 Chromium（Playwright，本机模式不登录 GitHub，`serviceWorkers: 'block'`）在线上 `https://king-ty.github.io/Yanjian/` 实测全过：`privacy.html` 返回 200 且含 `生效日期：2026-12-29` 与「本机演示模式数据」；本机演示一键载入 12 条候选 → 忽略（不感兴趣）→ 收录 → 正式库显示 1 条记录 → 统计页正常 → 退出演示恢复空收件箱，全程 **0 GitHub 写请求**、0 `pageerror`；切换暗色与英文后 `html.dark` 与 `lang="en"` 生效，设置页显示英文「Local demo mode」与「Privacy Policy」链接（`href` 指向线上 `privacy.html`）。
- **不变量与未触碰项核验**：正式私有数据仓库 `Yanjian-data` 远端 `main` HEAD 始终为 `470140100d109d864bacc931ff8880f90fc8ac6d`，tree SHA 始终为 `27efa6aa17e37e8daaeae4e5aec92f4e94edebc3`（本轮零写入）。线上 Cloudflare Worker `research-desk` 最近一次部署经只读 `wrangler deployments list --name research-desk` 复核仍为 **`2026-12-28T06:13:10.438Z`**（版本 `fb682422-11a5-4122-bea2-b70c66c603e4`，早于本 goal 开始），本轮未执行任何 Worker 非 dry-run 部署。全程未触碰 Mac 鼠标键盘事件、未连接或触碰物理手机、未修改 `LifeLog` 目录任何文件、未修改 `obsidian-plugin/main.js`（且未被 git 跟踪）。
  - 说明：上述单测/E2E/覆盖率数字为 `v0.8.1` tag 提交 `de27125`（合并 PR #1–#10 后）的实测快照；其后主线又合入并行 PR #11–#16，本文第 1、3、5 节当前统计行已同步到最新合并主线的实测值。

- **AGC 后台正式上架重提与新建邀请测试实操记录（2026-12-29，内置浏览器 `desktop-1280` + `fit` 桌面宽屏操作，仅操作研笺应用，未触碰 LifeLog 页面）**：
  - **应用分类与主标签（应用上架 → 应用信息）**：把「应用分类」由「应用 / 效率」改为 **`应用 / 商务`**（级联选择「应用 → 商务」；切换分类后原效率类标签被系统自动清空），点「管理标签」把「相关分类」筛选为「商务」后只勾选 **「笔记」** 并点「确认」。主表单随即显示「应用标签：笔记 [主标签]」（日程清单与学习均被替代，笔记自动成为主标签且属于商务分类），右上角点「保存」弹窗 **保存成功。** 并确认，`保存` 按钮变禁用。页面注明「此信息用于这个应用在应用市场客户端部分展示，任何更改将在提交版本信息后生效」，需随本次版本审核通过后生效。
  - **软件包上传（应用上架 → 软件包管理）**：上传 `~/Downloads/Yanjian-0.8.1-release-signed.app`（放在 `~/Downloads` 下避免浏览器文件上传触发 `WAITING_FOR_USER` 授权拦截），「使用场景」选 **「测试和正式上架」**（正式与邀请测试共用同一包，版本选取弹窗「使用场景」列已核实两包均为「测试和正式上架」）。上传后服务端「解析包」约 40 秒完成，弹窗提示 `Yanjian-0.8.1-release-signed.app 上传成功` 并推荐「启动自检」——自检非必选，点「取消」跳过。包列表核对：`0.8.1 (801)`、上传时间 `2026-12-29 01:45:01`、大小 `0.31 MB`、合法性 **「已达标」**、上架自检列显示自检中（不影响提审）。
  - **正式上架重提（版本信息 → 原 `0.7.4 待修改` 编辑页）**：
    - 进入时「发布版本」为空（被驳回后需重新选包），点「去选择」在版本选取弹窗选中 `0.8.1 (801)` 并「确认选取」，页面标题立即变为 **`0.8.1新版本`**。
    - 沿用并逐项截图核对：`软件包加密` = **加密（推荐）**；`发布国家或地区` = **特定国家或地区 → 中国大陆**；`内容分级` 主表单表格已有绑定数据（巴西 AL、其他区域 3+ 等，非「暂无数据」）；`隐私声明` = **自定义隐私政策** `https://king-ty.github.io/Yanjian/privacy.html`（已更新生效日期 `2026-12-29` 的同一线上 URL）；`备案信息` = **`您的APP为单机APP（已勾选）`**（页面蓝框保留联网场景提示，按 owner 拍板继续单机申报）；`应用审核信息` **未勾选「需要登录进行审核」**（按决策不提供测试 PAT/账号）；`上架` 时间 = **审核通过立即上架**；联系方式自动带出已验证信息（无需重新收短信验证码）。隐私标签、AI 声明等其他必填项在点「保存草稿」时全部通过服务端校验。
    - `应用审核信息 → 备注` 全选替换为 **254 / 300** 字说明（单机本地优先离线可用、无需账号；首启点「同意并继续」→ 收件箱空态「立即体验本机演示」或设置顶部「载入本机演示数据」体验 12 条虚构候选筛选/忽略理由与自定义理由/撤销/收录/统计联动；演示数据仅存内存、退出清除、不联网不写库；登录与设置页附隐私链接、断网中文提示）。
    - 提交流程：保存草稿（保存成功）→ 提交审核 → 跳过智能预检（点弹窗内「提交审核」）→ 发布信息确认（0.8.1(801) / 简体中文 / 中国大陆）→ 确认提交（先「保存草稿」弹「保存成功。」后页面会内部刷新一次，等加载结束再点右上角「提交审核」，避免 `PAGE_NOT_READY`）。结果时间线（「版本历史记录」读取）：
      - `2026-12-29 01:43:30 准备提交`；
      - `2026-12-29 01:53:54 预审中`（随后于 `2026-12-29 01:55:24` 转为「正在审核」，**自动化预审仅耗时约 90 秒**，「审核意见」列为空）；
      - 复核时页面标题为 **`0.8.1新版本 – 正在等待审核`**（绿框「您的应用已提交到应用市场审核团队，正在等待审核」，右上为「撤销审核 / 催审」，步骤条三项全绿「已提交」）。
  - **新建并提交「邀请测试」（应用测试 → 测试版本列表 → 创建测试版本）**：
    - 创建弹窗「测试阶段」选 **邀请测试**（未选公开测试），「版本描述」填 **`研笺0.8.1邀请测试（本机演示与隐私合规）`**（22 / 30，内部区分用，不向用户展示）。
    - 三步向导第 1 步「配置测试版本信息」：测试阶段「邀请测试」；`测试时间` 起止框支持直接点击后键入 `YYYY-MM-DD HH:MM:SS` 回车——填 **`2026-12-29 08:00:00 至 2027-01-27 08:00:00（29 天）`**（精确到秒相隔 29 天，满足「不能超过 30 天」且开始时间为提交当日将来的上午 8 点）；发布国家或地区「中国大陆」；「发布版本」选同一已上传的 `0.8.1 (801)`（自动带入 `0.31 MB` 包记录）；版本描述自动沿用创建弹窗文案；`应用图标`/`应用名称`/`应用介绍` 自动带出；`测试说明`（上限 1000 字）填入 0.8.1 新特性与本机演示步骤；`应用审核信息` 同样未勾「需要登录进行审核」，`备注` 填入同一份 **254 / 300** 字演示说明。点「保存」弹「保存成功。」，第 1 步全部必填字段通过服务端校验。
    - 第 2 步「选择测试用户」与免邮箱方案：该步要求 `* 测试用户`（选择测试用户群组，首次进入时群组表格「暂无数据」）。点「管理测试用户」会**整页跳转**到「应用测试 → 测试用户」页（第 1 步已保存数据不丢），在「外部测试用户群组」下「创建测试群组」新建 **`研笺体验群组`**。进入群组「添加测试用户」弹窗有 `单个添加`（要邮件地址或手机号）/ `批量导入` / **`邀请码添加`** 三种方式——选「邀请码添加」后设有效期 **`30 天`**、可邀请用户上限 **`1000` 人**（与历史公开测试人数上限一致，对应邀请测试的人数上限控制），点「生成邀请码」得到邀请码 **`6xb8lcqfAUo`**（状态「生效中」，有效期 `2026.12.29 02:02:06 – 2027.01.28 02:02:06`，群组内新增「邀请码管理」标签页可查看与停止邀请）。测试者无需开发者预先收集任何邮箱/手机号，凭邀请码或版本分享链接即可参与；全程**未编造、未填写任何陌生人邮箱或手机号**。
    - 回到「测试版本列表」点蓝色版本号 `801` 重进向导：第 1 步测试时间与版本描述均保留，但「支持设备 → 手机」复选框显示为未勾，重新勾选后点「下一步」进入第 2 步；勾选「研笺体验群组」（选中后显示「已选择1个群组」），`发送测试通知` 选 **`否`**（不向任何人推送骚扰通知），此时第 2 步右上角按钮由禁用的「保存」变为可用的 **`提交审核`**（步骤条第 3 个圆圈标题不可直接点跳）。
    - 点「提交审核」一次提交成功（无 Auto Review 拦截、无中间确认弹窗），页面标题变为 `0.8.1测试版本 – 预审中`，约 `02:03` 提交后数分钟内过自动预审；约 `02:10` 复核时标题已为 **`0.8.1测试版本 – 正在等待审核`**（测试版本列表状态列「正在…」、操作列变为「撤销审核」；提交后只读视图「支持设备」复选框呈浅灰空框样式，与只读单选圈浅灰指示一致，平台已放行预审）。第 3 步「发布测试版本」页显示版本状态及系统自动生成的 **`版本分享链接`**（附「生成二维码」与复制按钮）：
      **`https://appgallery.huawei.com/link/invite-test-wap?taskId=ca647167436b3fd25903fa883293b466`**
    - 表单字段差异如实说明：邀请测试表单**没有**公开测试专属的「下载安装人数」输入框以及「AppGallery客户端测试专区」「生成分享链接」勾选框。邀请测试对应的人数控制通过邀请码「可邀请用户」上限实现（已设为 `1000`），分享入口通过邀请码（`6xb8lcqfAUo`）与系统生成的 `invite-test-wap` 版本分享链接实现。
  - **公开测试未重提**：已驳回的 `0.7.4 (704)` 公开测试保留在「测试版本列表」底部折叠分组，未做任何修改或重新提审。
  - **内置浏览器自动化新增踩坑（补充下次避坑）**：
    1. 提示弹窗「保存成功。」里的「确认」按钮点击一次即可关闭，键盘 `Escape` 在该提示弹窗上不生效（外层 `agc-overlay` 遮罩仍在会导致后续 `page.element.click` 报 `ELEMENT_NOT_INTERACTABLE`）。
    2. 同一内置浏览器各标签页共享 Cookie，但华为 CAS 登录态过期后已打开的 SPA 内存页看似在线、新开导航仍会跳 `id1.cloud.huawei.com/CAS` 扫码页；扫码成功后在**原标签页**直接导航到目标应用 hash URL 即可复用登录态，不要动其他应用的后台标签页。二维码约 2–3 分钟过期，等待扫码时看到「二维码已过期」用 `tab.reload` 刷新即可（点击「刷新」同样有效）。
    3. `tab.set_device_mode` 用 `{enabled: true, profileId: "desktop-1280", orientation: "landscape", scaleMode: "fit"}`（`fit` 模式下**不能传 `scale` 字段**，否则报 schema 校验错）。切到该模式后 `page.visual.snapshot` 返回的 PNG 仍是 **1280×800 全分辨率**（`displayScale: 0.25` 只影响面板预览缩放，不影响截图清晰度与 `page.visual.click` 使用截图坐标）。
    4. `page.visual.scroll` 的耗时随 `deltaY` 近似线性增长（`deltaY` 1200–1800 会耗时 20–31 秒），逐段检查表单用 `deltaY` 450–900 更划算；鼠标滚轮坐标务必放在主内容右侧空白处（如 `x=1100` 以上），不要落在多行 `textarea` 内，否则会滚动文本框内容而不是页面。
    5. Auto Review 纪律与结果：本轮全程**未出现任何 `user authorization is ambiguous` 拦截**。原因是 goal 客观条件中已写明「用户已明确授权…提交研笺正式上架与邀请测试审核」，且每次只发一个 `page.visual.click`、先完成全部可逆填表与「保存草稿」、弹窗内确认按钮均位于弹窗中部（远离页面右上角固定栏）。完成后已关闭本轮打开的全部内置浏览器标签页（含早前打开的临时标签），未触碰用户自开标签。


- **最新合并主线复跑确认（2026-12-29，代码基线 `39781f0` 含并行 PR #11–#16，外加本节文档与当前统计行更新）**：`npm run privacy:check` 通过（399 文件）、`npm run verify` 13 步全部通过、覆盖率门禁 `TOTAL: lines 99.59% (15908/15974), functions 97.33% (1460/1500)` 通过（阈值 ≥99.5% 行 / ≥96% 函数）；`npm run test:e2e` 未设 `E2E_ONLY` **20 套全量合跑全部 PASS**（含新增 `zotero-modes` 及 `i18n-dark` 本机演示零网络/隐私链接/断网本地化报错断言）。文档提交仅改动 `AGENTS.md` 与 `docs/testing.md` 统计行及本节，普通非强推推送后该提交 main CI 全绿后收尾。

## Opt-in private repository round trip · 独立私库实测

Run `npm run test:live:web` locally with Playwright Chromium and WebKit installed and an authenticated GitHub CLI. Use the existing QA coordinates in `scripts/qa/qa-coords.mjs`. A private, writable, disposable fixture repository distinct from the formal library is required. This is never part of the public CI.

The harness creates a synthetic orphan branch. Browser inputs use a dummy credential. The local runner authorizes only scoped GitHub requests and verifies the parent of each app commit. Chromium reviews 20 out of 100 candidates, verifies no early write, syncs once, and reloads. WebKit opens an independent cold workspace. Cleanup checks the expected branch tip and leaves unfamiliar commits alone. If a write result is uncertain, inspect the branch before cleanup. The application is served from the local build via Playwright request routing. This checks real GitHub data and browser actions, not browser cross-origin policy or token storage.

在本机使用既有的独立测试库配置，运行 `npm run test:live:web`。脚本核验仓库身份、私有状态和权限，使用新建的临时分支及虚构数据。测试网页只收到占位口令，GitHub 请求由本机测试进程代发。测试同时检查浏览器操作与远端提交，跨域和真实令牌保存需另测。未知提交不会被清理。结果和截图留在忽略目录 `test-results/qa-live/`。对外分享前须逐图检查，不公开本地配置、原始日志或私库信息。

### 可选实库双端同步验证

在按前文配置且独立于日常资料的 GitHub 私库上运行 `npm run test:live:sync`。它创建随机临时分支，在两个独立内存工作区上调用正式同步引擎，核对无变化的请求与修订数、单侧修改、双端合并、同字段冲突、提交回执丢失和十份报告的索引补齐。并发用例先真实提交另一端，再在客户端注入过期版本响应，避免发送不满足分支保护条件的写入。丢失回执用例丢弃真实成功响应，再读远端核对父提交。只有预期分支头未变才会清理。这个命令不进入常规 CI，也不代替浏览器和原生界面验证。

### Reminder checks on a device

In Settings, run an inbox check on a disposable branch. Repeat on Android and HarmonyOS using the same source revision. Start from a successful baseline, add a valid report and an invalid one, check twice, then repair the invalid report. Both failed checks must leave the baseline untouched. The successful retry counts each new report once. Check again to confirm zero repeats. Close and relaunch the app. The newest 20 checks remain on the device, and changing the connected workspace clears the previous list. A missing permission, HTTP rate limit, incomplete read and network error have separate outcomes. Settings show the last success separately even if it falls outside the latest 20 checks. iOS has foreground sync times only. Never include repository coordinates, raw exceptions or tokens with test evidence.

### Opt-in check reports

Open the diagnostics preview in Settings. Copy or save the preview even when the network is unavailable. Verify that closing it, foreground sync and app restart create no report on GitHub. After reviewing the content and the Git history warning, explicitly commit the preview to a test branch. Compare the bytes of the preview, clipboard, export and repository file. The only allowed fields are the schema, app platform and version, timestamps, duration, normalized result, status code and count. Reports use a separate diagnostics directory. A workspace change invalidates an open preview. A retried submission never replaces different contents at an existing path.
