# 研笺测试指南（结构、覆盖率口径、踩坑、真环境验证与剩余边界）

本文是仓库测试的单一参考入口。`AGENTS.md` 保存给编码 Agent 的硬性规则，`CONTRIBUTING.md` 保存 PR 提交要求，具体分层职责、写法模板、覆盖率算法口径、真环境实测记录与已知未覆盖清单以本文为准。

## 1. 测试分层与职责

全部 Node 测试基于 `node:test`，**不引入 Vitest / Jest / Testing Library / axe-core**，零新增运行时或测试依赖（使用已有的 `esbuild`、`jsdom`、React 19 自带 `act`、`fake-indexeddb` 和 Node 原生 `stripTypeScriptTypes`）。

| 层 | 位置与入口 | 运行环境 | 负责测什么 | 当前规模 |
| --- | --- | --- | --- | --- |
| 纯逻辑单元测试 | `tests/unit/*.test.mjs`（`npm run test:unit`） | 纯 Node（无 `window`/`document`） | 领域规则、格式 golden 契约、三向合并、同步引擎 CAS/并发 fuzz、自动同步队列与唤醒风暴合并、跨午夜时区、凭据存储、HTTP 限流/UA/fetch receiver、Zotero 标题召回查重与收藏夹多页拉取回归、2,000+ 条大库结构基准、`gateway` 路由与鉴权、`app-facade` 动作、外部推送 | 37 个文件，143 个用例 |
| 组件 / Hook 交互测试 | `tests/component/*.test.mjs`（`npm run test:component`） | Node 内 jsdom + 真 React 19 | 组件交互分支、表单校验与错误提示、冲突裁决按钮错误显示、弹窗字段/多选/二段删除、标签筛选与撤销、分页窗口、路由 hash 同步、整壳导航与通知栏 | 7 个文件，22 个用例 |
| 冻结旧 Worker 测试 | `tests/legacy-worker/*.test.mjs`（`npm run test:legacy`） | Node（部分 jsdom 测旧前端） | 旧 `/api/v1`、登录、Token、旧 UI 工厂函数、CLI/MCP、备份与离线维护工具 | 9 个文件，72 个用例（切槽后随 `legacy/` 退役） |
| 浏览器端到端测试 | `scripts/e2e-web.mjs` + `e2e-journeys.mjs` + `e2e-concurrency-scale.mjs` + `e2e-quality.mjs`（`npm run test:e2e`） | 真实 Chromium / WebKit 打开打包后的 `dist-web` | 从真实点击到 GitHub CAS 提交/拉取全链路、OAuth 回跳自动同步、Agent Token 自助签发吊销、冲突裁决、外部库直连、离线 SW、双标签并发、2,000 条大库窗口渲染、WCAG 对比度/命名/键盘、视觉布局不变量 | 12 套流程（全量合跑含构建约 62 秒） |
| 大库基准报告 | `scripts/benchmark.mjs`（`npm run bench`） | Node + 内存 `fake-github` | 1k/5k 正式记录 + 200/1,000 份 inbox 报告下解析、投影、合并、初次拉取、增量忽略的耗时/内存报告；**只对结构可扩展性指标设硬断言**，不卡毫秒阈值 | 2 档规模，结构断言全过 |

### 分工原则

- **能抽成纯函数/纯对象逻辑测的，放 unit**：几毫秒跑完，最容易模拟网络中断、429、GraphQL STALE_OBJECT、坏 JSON、时钟跨天等异常。
- **涉及 React 状态流转、条件渲染、表单输入、组件 key 重挂载行为的，放组件测试**：在 Node 里毫秒级执行，适合穷举界面状态组合。
- **Playwright E2E 只守关键用户旅程与浏览器原生能力**：真实打包产物、严格 CSP meta、IndexedDB、localStorage 跨标签共享、BroadcastChannel、Web Locks、Service Worker、真实浏览器 fetch/CORS 预检。
- **大库性能硬门禁放结构约束**：树 API 非递归分页次数、`readFilesAt` 批量大小上限（≤20）、稳态增量忽略的推送文件数（=2）与额外 blob 下载数（=0）、DOM 窗口渲染行数（首屏 50 行）——这些在任何机器负载下都是确定的，不 flaky。

### 共享测试辅助（`tests/helpers/`）

- `fake-github.mjs`：统一 GitHub 模拟器，内存中维护真实 `blob/tree/commit/ref` 对象图与 SHA-1，支持 **GraphQL `createCommitOnBranch`（CAS `expectedHeadOid`）** 和 **旧版 REST 写入**（非强推快进检查、sha 校验），带 `hooks.beforeCommitMutation` / `dropResponseAfterCommit` / `onRequest` 故障注入点。任何 `recursive=1` 请求会直接抛错。
  - 说明：`tests/legacy-worker/` 内的旧测试保留各自定制的局部 mock（用于注入特定的坏树截断/竞态时序），不强行改写成统一模拟器；新测试优先复用 `fake-github.mjs`。
- `tsx-hooks.mjs` + `register-tsx.mjs`：通过 `module.register` 注册的 Node ESM loader，处理 `.tsx`（esbuild JSX 转换 + inline source map）和 `@/` 路径别名；`.ts` 用 `stripTypeScriptTypes({ mode: 'strip' })` 保持行号 1:1 不变。
- `transform-ts.mjs`：loader 与覆盖率脚本共用的转换函数（保证输出代码逐字节一致，V8 字节偏移才能精确对回源码）。
- `react-env.mjs`：jsdom 环境（静默非导航 VirtualConsole 避免污染测试输出）、`ResizeObserver`/`matchMedia` 等 polyfill，导出 `renderInDom`、`actFlush`、`cleanupDom`、`clickEl`、`typeInto`、`changeSelect`、`blur`、`findButton`、`textOf`。
- `mock-controller.mjs`：`createMockController(initialState, overrides)` 响应式假 facade，`useSyncExternalStore` 快照引用仅在 `setState` 时变化。

## 2. 常用命令速查

```bash
# 全量 Node 测试（unit + component + legacy-worker，当前 236 个用例全部通过）
npm test

# 分层单跑
npm run test:unit        # 142 个用例（纯 Node，禁止引入 jsdom）
npm run test:component   # 22 个用例（自动带 register-tsx）
npm run test:legacy      # 72 个用例

# 单跑某个测试文件（涉及 .tsx 的测试必须带 --import 注册 tsx loader）
node --test tests/unit/merge.test.mjs
node --import ./tests/helpers/register-tsx.mjs --test tests/component/dialogs.test.mjs

# 按测试名过滤单跑
node --test --test-name-pattern="resolveConflict" tests/unit/usecases-branches.test.mjs

# 覆盖率门禁（行 >=96%、函数 >=96%，输出 gitignored 的 coverage/summary.json）
npm run test:coverage

# 完整总闸（隐私扫描 -> arch:check -> lint -> format:check -> 5 套隔离 tsc -> 覆盖率门禁测试 -> Vite 构建与冒烟 -> 插件构建 -> 两个 Worker dry-run）
npm run verify

# 大库结构基准报告（1k / 5k 规模，只卡结构指标）
npm run bench

# 全部 12 套 Playwright E2E（自动先以 YANJIAN_WEB_BASE=/Yanjian/ 重新构建）
npm run test:e2e

# 只跑指定 E2E（支持逗号分隔多个 key）
E2E_ONLY=offline npm run test:e2e
E2E_ONLY=chromium,webkit,two-tabs npm run test:e2e
E2E_ONLY=a11y-keyboard,visual-layout npm run test:e2e
```

### `E2E_ONLY` 可用的 key（共 12 套 + 组合别名 `journeys`）

| key | 覆盖内容 | 浏览器 |
| --- | --- | --- |
| `chromium` / `webkit` | 手机 390×844 收件箱筛选/忽略/撤销标签/收录/库内删除恢复/about 跳转/页面无溢出/CLI verify | Chromium / WebKit |
| `oauth` | 静态回调页 → PKCE 换码 → 保存令牌与仓库 → 自动首次同步渲染候选（refresh_token 不外传） | Chromium |
| `agent-token` | 网页自助签发口令 → 口令读白板并投递候选 → 网页吊销 → 再访问 401 | Chromium |
| `edit-conflict` | 库内编辑标题/加星自动同步落库 → 关闭自动同步造本机脏改动 + 外部同字段远端提交 → 手动同步触发冲突横幅 → 冲突页对比与选边 → 同步后私库通过 `library.mjs verify` | Chromium |
| `external-push` | Zotero 验证保存出收藏夹下拉、选收藏夹、开 autoPush 收录自动推送且带 `Zotero-API-Key`；Obsidian 私库自动补 repoId、GraphQL 写入带 `yanjian_id` 笔记、深链提示；Zotero 401 报错不回滚已存记录 | Chromium |
| `deeplink` | 55 条正式库分页窗口（50 → 加载更多 55）、`#library?record=Q1` 深链打开并关闭弹窗回 `#library`、**320px 宽度四页签零横向溢出** | Chromium |
| `offline` | Service Worker 允许模式下在线预热全部页签懒加载 chunk → 断网整页冷刷新渲染收件箱 → 断网切换库/设置/冲突/收件箱 → 恢复网络 | Chromium |
| `two-tabs` | 同一 browser context 两个 page（共享 localStorage / IndexedDB / BroadcastChannel / Web Locks）：A 忽略候选后 B 无操作实时消失（BroadcastChannel 联动）；两页并发忽略不同候选远端双落盘（`library.mjs verify` 通过）；两页并发编辑不同记录均推送到远端 | Chromium |
| `large-repo` | 2,000 条真实同步大库：初始同步约 2s、DOM 只渲染首屏 50 行、加载更多到 100 行、切到新筛选条件回到 50 行窗口（切回旧 key 恢复该 key 记忆的窗口）、搜索过滤毫秒级响应 | Chromium |
| `a11y-keyboard` | 零依赖运行时 DOM 无障碍审计（canvas 解析 oklab/color-mix 颜色后的 WCAG 文本对比度 ≥4.5 / 大字 ≥3、按钮与链接可访问名、表单 label、无重复 ID、dialog 可访问名、tablist/aria-selected 关系）+ 纯键盘流（弹窗初始焦点进入、25 次 Tab 不逃逸焦点陷阱、Escape 关闭、Space 忽略 + Enter 撤销、复选框 Space 切换） | Chromium |
| `visual-layout` | 320 / 390 / 1280 三档宽度 × 四页签：WCAG 24px 触控目标、无遮挡按钮两两不重叠（仅比较 5 点 `elementFromPoint` 均命中自身的完全可见按钮，避免把吸顶 header 下的正常滚动遮挡误判为重叠）、吸顶/吸底几何、长内容弹窗关闭按钮在视口内。截图存入 gitignored 的 `test-results/screenshots/` 供人工抽检 | Chromium |

补充说明：
- 组合别名 `E2E_ONLY=journeys` 一次跑 `edit-conflict,external-push,deeplink,offline` 四套；不写 `E2E_ONLY` 时按顺序全跑 12 套。
- 新增单套 E2E 时：在 `e2e-journeys.mjs`、`e2e-concurrency-scale.mjs` 或 `e2e-quality.mjs` 中写独立导出函数并在对应 `run*` 入口用 `want('<key>')` 注册，再在 `e2e-web.mjs` 第 534 行的组合触发条件中按需登记（非 `journeys` 子集的新组默认总会调用入口函数，由入口内部 `want` 自行过滤）。

## 3. 覆盖率门禁与统计口径

### 指标与阈值

`npm run test:coverage` 执行 `scripts/coverage-gate.mjs`：

- **门禁阈值**：总体 **行覆盖率 ≥ 96%**、**函数覆盖率 ≥ 96%**。当前实测（连续多次运行结果逐字节一致，非时序抖动）：
  - **行覆盖率 97.57%（9386 / 9620）**
  - **函数覆盖率 96.82%（912 / 942）**
- **不设门禁的指标**：**分支覆盖率（branch %）未纳入 `test:coverage` 阈值**。参考口径：`node --test --experimental-test-coverage --test-coverage-include='lib/**/*.ts' --test-coverage-include='gateway/**/*.ts' --test-coverage-include='obsidian-plugin/src/**/*.ts' --test-coverage-exclude='**/*.d.ts' tests/unit/*.test.mjs tests/legacy-worker/*.test.mjs`（不含 component 的原生报告口径）实测 `.ts` **行 98.28%、分支 93.45%、函数 95.58%**。其中 `engine.ts` 分支 95.76%、`github-transport.ts` 分支 96.03%、`http-client.ts` 分支 100%、`merge.ts` 分支 93.57%。
- **纳入分母的代码**：
  - `lib/**/*.ts`、`gateway/**/*.ts`
  - `components/**/*.ts(x)`、`hooks/**/*.ts(x)`
  - `obsidian-plugin/src/github-store.ts`（插件纯数据层，当前行 98.93%、函数 100%）
- **不纳入分母的代码**：
  - `legacy/`（冻结待切槽）
  - `tests/`、`scripts/`（测试与工具脚本本身）、`web/main.tsx`（构建期 `import.meta.env` 组合根，由 E2E 间接执行）
  - `obsidian-plugin/src/main.ts`（Obsidian 宿主 UI 壳；已在真 Obsidian CDP 中测过核心交互，见 5.3，但不进 Node 覆盖率分母）
  - 纯类型声明文件（无运行时代码的模块没有可执行行）
- **产物**：`coverage/summary.json`（已 gitignore），含总体与逐文件的行/函数覆盖率和 `uncoveredLines` 行号列表。查当前未覆盖行最准的命令：

```bash
node -e 'const s=require("./coverage/summary.json"); for (const f of s.files.filter(x=>x.linePct<100).sort((a,b)=>a.linePct-b.linePct).slice(0,15)) console.log(f.file, f.linePct.toFixed(1)+"%", f.uncoveredLines.slice(0,20).join(","))'
```

### 算法原理（为什么不用 Node 一条命令搞定全量门禁）

Node 24 自带覆盖率报告器在启用自定义 loader（`module.register`）后会丢弃原生 `module-typescript` 文件的统计；同时 `.tsx` 的 JSX 也无法被 Node 原生类型剥离处理（不挂自定义 loader 时原生报告能统计纯 `.ts`，所以上面的 `.ts` 分支口径单独用纯 unit+legacy 跑）。`coverage-gate.mjs` 采用：

1. 子进程带 `NODE_V8_COVERAGE=<临时目录>` 跑全部 3 个测试目录的 `node --test`（测试进程派生的 CLI 子进程也会写入覆盖数据），自行合并所有 JSON。
2. 同一 `(startOffset, endOffset)` 区间跨进程取最大命中次数；对任意位置用「最小宽度的包含区间」语义求最内层命中数（正确处理分支覆盖回退）。
3. `.ts` 由 `stripTypeScriptTypes` 保持行号对齐；`.tsx` 用 esbuild source map 的 VLQ 解码段做**锚点映射**（只把映射段内的锚点算入分母，不在原始行之间线性涂抹）。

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
8. **E2E 提交等待窗口要覆盖一次退避**：`http-client` 对网络错误设置约 10 秒 `retryAt` 退避，叠加防抖和拉取耗时可能超过 12 秒；断言远端 commit 落库的轮询窗口统一用 **≥20 秒**。
9. **Cloudflare Workers 的两个 fetch 铁律（真边缘才抓得到，本地单测全绿也会漏）**：
   - Workers 的 `fetch` **不带默认 `User-Agent`**，GitHub 对无 UA 请求直接回 403 `Request forbidden by administrative rules`。`http-client.ts` 必须显式 `headers.set('User-Agent', 'Yanjian-App')`。
   - workerd 的原生 `fetch` **不能作为普通对象的方法调用**（`opts.fetchImpl(...)` 会把 `this` 绑成 `opts`，抛 `TypeError: Illegal invocation`）。必须提取局部变量 `const f = opts.fetchImpl; await f(...)` 或用箭头包装 `(input, init) => fetchImpl(input, init)`。`tests/unit/worker-fetch-receiver.test.mjs` 用模拟严格 receiver 检查的 `strictFetch` 守住这条回归。
   - 另注意 `wrangler kv key put/get/delete/list` **默认是 `--local` 本地模拟 KV**！测真远端 KV 必须显式加 `--remote`（否则远端 KV 为空、命令却返回成功）。
10. **E2E 颜色对比度与 CORS 响应头的浏览器语义**：
    - 现代 CSS 的 `oklab()` / `color-mix()` 计算结果不能用正则解析成 rgb，要用 1×1 `<canvas>` 的 `ctx.getImageData` 让浏览器先转成 sRGB 再算相对亮度，否则会误读为纯黑造成假失败。
    - 浏览器 `fetch` 跨域成功时，`r.headers.get('access-control-allow-origin')` 在 JS 里返回 `null` 是正常的（`Access-Control-Allow-Origin` 不在 `Access-Control-Expose-Headers` 里，规范禁止 JS 读非 safelisted 头）。判断 CORS 是否放行看 **`fetch` 是否 resolve 并拿到 status 与 body**（CORS 拒绝时 `fetch` 直接 reject 成 `TypeError: Failed to fetch`）。
    - `usePagedList` 的分页窗口按 `filterKey` 记忆：切回旧的筛选 key 会恢复该 key 之前「加载更多」后的窗口大小，切到新 key 才回初始 50 行。E2E 断言窗口大小要按这个真实语义写。

## 5. 当前剩余未测边界（与已完成真环境验证分开看）

`npm test`（237/237）、`npm run test:coverage`（97.57% 行：9403/9637，96.83% 函数：916/946）、`npm run verify` 和 `npm run test:e2e`（12 套全量合跑）当前全绿。下面区分「还剩哪些纯代码分支没测满」「已真测过哪些真环境」「仍真实未测的边界与原因」。

### 5.1 纯代码层尚未测满的部分（基于最新 `coverage/summary.json` 的真实剩余）

整体未覆盖的 234 行和 30 个函数高度集中在以下几类（主要未覆盖文件列出如下）：

| 位置 / 范围 | 最新实测与未覆盖行 | 缺口性质与原因 |
| --- | --- | --- |
| `gateway/cutover-entry.ts`（行 0%） | `11,13` | 仅供已有 `DeskVault` DO 槽位切槽的薄包装（默认导出 `worker.ts` 路由 + inert `DeskVault` 空桩类），共 2 个可执行行需在 workerd 环境实例化 DO 基类，已在真 Cloudflare staging 与正式槽位实测运行（见 5.3.H），Node 单测不加载 DO 运行时 |
| `lib/platform/web-updates.ts`（行 86.67%） | `13,15,16,34-36,38-39` | 非浏览器环境守卫与「`apply` 后 2.5 秒仍未收到 `controllerchange`」的超时兜底 `location.reload()` 分支。测试里 `controllerchange` 立即触发，刻意不等 2.5 秒真定时器 |
| `gateway/routes/agent-write.ts`（行 88.42%） | `27-28,50-51,55,60,70-71,87-89` | 防御性入参校验分支：`built.path` 非预期正则（构造器本身已限制路径）、`/api/agent/v1/check` 的 `urls` 简写 body 与 `items` 条数非 1–20、单条 `url` 非法或 >2048 / `title` >240 / 两者皆空、分页游标解析兜底。已覆盖主路径合法/401/403 拒绝，坏 body 组合未逐一枚举 |
| `lib/domain/workspace.ts`（行 88.00%） | `107,135-137,140-141,151,153-154,167-168,171-172,188-189,197-198,208-214,217-218,228-236,249-250,253-254` | 仓库损坏/脏文件容错恢复分支：`records/` 路径与 frontmatter ID 不符（`Misplaced record path ignored`）、坏 Markdown 跳过、坏 `feedback.json`/`state.json`/`aliases.json`/`tombstones.json` 解析失败推 `warnings`、旧 `state.json` 中 `dismissed` 映射为 `legacy-state` 决定等。核心投影已测，腐坏文件的逐文件告警矩阵未穷举 |
| `lib/platform/index.ts`（行 88.71%） | `15,42,48-52` | 浏览器专属默认端口适配：`window.open(url, '_blank', 'noopener,noreferrer')` 打开外链与 `Blob` + `URL.createObjectURL` + `<a download>` 触发文件下载（还有 `URL.revokeObjectURL` 延时回收）。Node 单测环境 `typeof document === 'undefined'` 直接走守卫返回；真实浏览器下载行为由 E2E 点击间接触达但不计入 Node 分母 |
| `lib/domain/candidates.ts`（行 90.10%） | `62-63,72-77,125-133,211,214-215,264,268,270,298-302,325-327` | 坏 base64 blob / 超大 blob 拒绝、`statusOf` 三态部分入参组合、分页游标 `pos.p` 落在全部文件之后（`startIdx === -1`）或偏移匹配数越界的极端游标回退 |
| `lib/platform/events.ts`（行 90.48%） | `26-28,32-34` | `BroadcastChannel` 不可用/构造失败回退到无广播实现的分支（Node 24 与浏览器都原生有 `BroadcastChannel`） |
| `lib/platform/web-store.ts`（行 96.3%）与 `lib/domain/submissions.ts`（行 94.78%） | `web-store` `152-157,220,236-238,304-305`；`submissions` `47,79-83` | IndexedDB 存储的 `base` 字段部分损坏回退、个别 `auxChanged`/`baseChanged` 组合与 `transact` 完成后 `catch` 中 `tx.abort()` 兜底；投递校验的部分布尔子条件组合。主原子事务、重开持久化、journal 恢复、投递主路径已测 |
| `lib/app/sync-coordinator.ts`（行 93.80%） | `78-79,98,110-111,113,149-150` | 前后台切换/网络事件节流窗口内重复触发合并与个别状态回调守卫分支；跨午夜与 6h/8h 恢复主路径已在 `cross-midnight-time.test.mjs` 覆盖 |
| `lib/platform/unsynced-journal.ts`（行 93.91%）与 `locks.ts`（行 95.3%） | journal `65-67,142,144-146`；locks `28-29` | 日志损坏 JSON 容错与序列化异常边界；Web Locks API 不可用回退或锁超时分支 |
| 其余 95%–100% 文件（共 20 余个文件合计约 70 行） | 例如 `merge.ts` `222-231,242-244,248,250,392`、`integrations.ts` `33,68,90,105,116,133-134,232`、`submissions.ts` `47,79-83`、`app-facade.ts` `101-104,165,167-168,255,328-331` | 大多是纯校验函数的某个布尔子条件单独为 false 的组合（如 `collectionKey` 非 8 位大写字母数字、`integrations` JSON 语法错误 vs schema 不符两种报错）、合并中极少触发的删除/时间戳平局分支，以及少数组件回调内的空值兜底（`inbox-workspace.tsx` 仅 243–244 两行未覆盖，`conflicts-workspace.tsx` 已 100% 行/函数） |
| `scripts/` 元工具自身 | `verify.mjs`、`typecheck.mjs`、`check-architecture.mjs`、`coverage-gate.mjs`、`smoke-web.mjs` 没有「测它们自己的单测」 | 每次 `npm run verify` 直接自举执行即验证；它们不在运行时产品代码与覆盖率分母内 |

补充：`.tsx` 的分支百分比本轮未单独设门禁（行 99.83%、函数 100%，只剩 `inbox-workspace.tsx` 2 行、`agent-tokens-panel.tsx` 2 行未覆盖）；`.ts` 原生分支覆盖率约 93.45%，剩余分支基本就是上表这些防御与容错子条件。

### 5.2 不在 Node 覆盖率分母里的前端入口与插件壳

- **`web/main.tsx`（浏览器组合根）**：
  - 顶层读编译期 `import.meta.env`（`VITE_DEFAULT_REPO`、`VITE_GATEWAY_URL`、`BASE_URL`），因此不纳入 Node `test:coverage` 分母。
  - 默认空 env 的启动路径已被全部 12 套 E2E 在真实打包产物（`YANJIAN_WEB_BASE=/Yanjian/`）中执行；**非空 `VITE_GATEWAY_URL` 构建产物**已在 preview OAuth 实测与 GitHub Pages 正式部署中实际运行验证（Pages 线上 bundle 已核验含 `configDefaults` 非空 `gatewayUrl`，且 `/auth/config` 从网关动态返回 `clientId`）。未单独跑一套「非空 `VITE_DEFAULT_REPO`」的 Pages 线上构建冒烟（该值只透传成 `configDefaults.ownerRepo`，底层合并逻辑在 `app-facade`/`connection-config` 单测已覆盖）。

### 5.3 已完成的真实环境 / 真宿主验证（非 mock，已跑通）

以下项目**不再是模拟**，已在真网络、真云端或真桌面宿主执行过。其中 **A–G** 为隔离验证，全程未修改线上 `https://research-desk.yanjian-lab.workers.dev`、未修改 owner 正式私库；**H**（正式切槽）经 owner 明确授权修改了线上 `research-desk` Worker（保留 DO 数据、备份回滚版本），**I**（Zotero 云端写入）经 owner 提供临时 Key 在真实云端库执行测试并做了前后全量 key 集合严格比对还原：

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
  - **Vault token 来源透明说明**：`GITHUB_VAULT_TOKEN` 由脚本在内存中直接读取本机已登录 `gh` CLI 令牌（`King-ty`，`repo` scope），先经 GitHub API 验证对私库 `owner/private-data-repo`（数字 ID `1508800000` 匹配）有读写权限后，管道传给 `wrangler secret put` stdin（不打印、不落盘）。权限范围比单库 fine-grained PAT 宽，owner 日后可随时用一条 `npx wrangler secret put GITHUB_VAULT_TOKEN --config wrangler.cutover-prod.local.jsonc` 替换为单库 PAT。
  - **旧 Agent 口令迁移**：先在 owner 未登录旧后台时验证 `GET /api/v1/agent-tokens` 返回 `401 {"error":"Sign in required"}`（解释了用户直接打开链接只看到 error 的原因）；owner 登录旧后台粘贴真实导出 JSON 后，`convertLegacyAgentTokens` 解析出 **`count: 0`、`skippedExpired: 0`**（旧 DO 中无在用的 `agt:` 口令，非勾跳过框），故 0 条写入正式 KV。正式 `AGT_KV` namespace ID `b27961b7c0a2442aa67923b4844f8185`；账号 KV 列表核对只剩这一个正式 KV（无测试临时 KV 残留）。切槽 helper 本地服务（43826）在完成后已 `TaskStop` 关闭以释放内存。
  - **本机配置防误回滚**：`wrangler.local.jsonc` 已同步为线上切槽配置（与 `wrangler.cutover-prod.local.jsonc` 字节一致，`cmp` 通过），原 legacy 版 `wrangler.local.jsonc` 字节备份在 gitignored `test-results/cutover/backup/wrangler.local.jsonc.bak` 并校验 sha256；两者均 gitignored 不进 git。仓库提交的 `wrangler.jsonc` 仍保留 legacy 安全默认值（name `yanjian`），文档已在 README 与 `architecture-v2.md` 明确警告不得用默认 `wrangler.jsonc` 部署 `research-desk`。
- **切槽后生产边缘实测（全部真实线上请求，非 mock）**：
  - `GET https://research-desk.yanjian-lab.workers.dev/auth/config` → **200**，返回 `{"clientId":"Iv23liNEw0kwOZizFDEn"}`。
  - CORS：Pages origin `https://king-ty.github.io` 对 `POST /auth/oauth/exchange` 预检 **204** 且 `access-control-allow-origin` 精确等于该 origin；恶意 Origin 预检 **403**；`/api/agent/v1/interests` 无 token **401**。
  - **真 KV 鉴权 + 真读私库 + 吊销时效**：临时生成一把随机 `agt:` token，将其哈希经远端 KV 写入正式 `AGT_KV`（默认 `wrangler kv key ...` 是 `--local` 的坑已规避，全部显式 `--remote` / 远端 `bulk put`）。持该 token 请求 `GET /api/agent/v1/interests` → **200**，网关用 `GITHUB_VAULT_TOKEN` 真读到 owner 私库 `interests.md`（878 字符，内容 sha 前缀 `7c71cf808f`，只记录长度与哈希前缀，不把私库内容写日志/聊天）；随即吊销该临时 key 并删除远端 KV 键，**1.97 秒**内边缘重新返回 **401**。
  - **Pages 正式站点冒烟**：`https://king-ty.github.io/Yanjian/` HTTP **200**，`sw.js` **200**，`/auth/callback`（无尾斜杠）**301** 到 `/auth/callback/` 且**保留 `code` 与 `state` 查询串**，`/auth/callback/` 200；严格 meta CSP `connect-src` 含 `'self'`、`https://api.github.com`、`https://api.zotero.org`、`https://research-desk.yanjian-lab.workers.dev`；线上主 bundle 已核验内嵌非空 `configDefaults.gatewayUrl`（`https://research-desk.yanjian-lab.workers.dev`）。Pages 由 `pages.yml` 从提交 `0184adb` 构建部署（该提交 CI run `51801665672` 三 job 全绿）。
  - **回滚路径代码级复核**：legacy 登录 `legacy/src/auth.mjs` 读 DO `app` 记录的 `clientId`/`clientSecret`（不读 Worker `GITHUB_CLIENT_SECRET`），所以回滚到 `c0d1817e` 后旧 App 与 `SESSION_KEY` 仍可原样完成旧版登录。一键回滚命令：`npx wrangler rollback c0d1817e-fc21-4d27-b05c-77092d29f49a --name research-desk -y`。
  - **Pages 正式环境真人 OAuth 登录与首次私库同步闭环（2026-12-25T15:21Z，生产 `wrangler tail` 实测 + 远端提交元信息核验）**：
    - owner 在桌面 Chrome 打开 `https://king-ty.github.io/Yanjian/`，点「使用 GitHub 一键登录」完成 GitHub 授权后，生产边缘 tail 依次记录：`GET /auth/config` **200**（Origin `https://king-ty.github.io`）→ `OPTIONS /auth/oauth/exchange` **204** → `POST /auth/oauth/exchange` **200**（`outcome: "ok"`、`exceptions: []`、wallTime 1587ms / cpuTime 6ms）。证明新 App `client_secret` 换码、`/user` owner 身份校验和浏览器跨域回跳换 token 全链路在正式环境真实通过。
    - 换码后 **16 秒内**浏览器用拿到的 token 直连 GitHub 向正式私库 `owner/private-data-repo` 推送真实 GraphQL CAS 提交 **`64d5328b17`**（首行 `yanjian: sync (4 files)`，提交时间 `2026-12-25T15:21:22Z`）。只读核对该提交改动的文件路径仅为 `data/desk.json`、`data/feedback.json`、`data/integrations.json`、`data/tombstones.json` 4 个 `data/` 元数据文件——**`inbox/` 与 `records/` 零改动**，正式数据硬不变量在线上真人登录中成立。验收完成后生产 `wrangler tail` 与本地监听器均已停止。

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
- **云端实测顺带发现并修复的真实产品 bug（#15）**：测试前用户真实库有 151 个收藏夹，而 `listZoteroCollections` 只请求 `?limit=100` 单页（实测 `totalCollectionsSeen: 100`，下拉框漏掉第 101–151 个收藏夹）。已修复为按 `total-results` 自动翻页拉全（兼容无 `total-results` 头时按满页/空页判断终止，加 20 页上限防空页死循环），补多页单测后 `npm test` 237/237、`npm run verify`、12 套 Playwright E2E 全过。

### 5.4 仍然真实未测的边界与原因

（已完成项不再列入：正式上线切槽、旧口令迁移核验、生产 KV Agent 鉴权与读私库、Pages 部署、Zotero 云端真实写入与无痕恢复均已在 5.3.H / 5.3.I 真测通过。）

1. **`scripts/agt-token.mjs` 无 `--dry-run` 的 CLI 子进程分支未打桩**：其内部 `spawnSync('npx', ['wrangler', ...])` 非 dry-run 调用未在单测打桩执行；但其底层远端 KV 写/删与鉴权语义已在 5.3.A、5.3.G、5.3.H 用真实 `wrangler` 命令与网关请求实测通过，网页自助口令管理 `/auth/agent-tokens` 也已在 G 与 E2E 真测通过。
2. **`zotero://` 桌面协议实点拉起弹窗与 Zotero 内连接器交互**：macOS 浏览器对自定义 scheme 首次拉起有系统确认框，未自动点击（LaunchServices 关联已确认指向 `/Applications/Zotero.app`）。补充更正：本轮已在严格禁更新配置（`app.update.auto=false`、`app.update.url` 指回环、`app.update.enabled=false`）下多次启动并正常退出 Zotero 10.0.5 二进制，全程 **未启动 `org.mozilla.updater`**，`/Applications/Zotero.app` 二进制与 `Info.plist` mtime 保持 `Oct 1 18:02` 不变——证明 Zotero 隔离启动本身是安全的，之前「启动即触发更新器」是因为未禁更新参数。另注意 `external-push.ts` 面向云端 `api.zotero.org`，直连 Zotero 本地 Local API（`userID=0` / `Zotero-Server-ID` 规则）需产品另行决定是否加适配器（5.3.D 测试时通过注入桥接 `fetchImpl` 完成适配）。
3. **物理手机真机 OS 边界（iOS 真机 Safari、物理 Android Chrome 硬件）**：本轮已覆盖 Android 16 真系统模拟器 WebView 与 HarmonyOS 7 ArkWeb 模拟器的真触摸、杀进程持久化与离线冷启动；但物理真机上的 OS 存储压力驱逐 IndexedDB、PWA「添加到主屏幕」独立容器、iOS 自定义 scheme 系统弹窗与权限确认仍未测（owner 插着的物理 Android 手机未被触碰，保持零打扰）。
4. **鸿蒙 / Android 模拟器浏览器内的真实 GitHub OAuth 登录**：两端移动内核测试针对本地静态构建与本地服务完成 UI/触摸/持久化/离线验证，未在 ArkWeb / Android WebView 内走真实 GitHub 授权页登录（真实 GitHub OAuth 换码已在桌面 Chromium 回环 preview 环境与桌面 Chrome 的 GitHub Pages 生产环境验证，见 5.3.G 与 5.3.H）。
5. **Obsidian 插件在真 Obsidian 界面里向真实 GitHub vault 私库推送**：插件本体已在真 Obsidian 1.16.2 加载、渲染并点按筛选（见 5.3.C，当时对端为本机假 GitHub server）；浏览器端 `pushRecordToObsidian` 对私库门禁、归属校验与非强推 CAS 也有 E2E 与单测覆盖，但「真 Obsidian 视图 → 真实 GitHub vault 仓库」端到端推送未单独执行（需要 vault 私库 PAT，避免触碰 owner 真实 vault）。
6. **跨 OS 像素级截图 diff 基线**：**刻意不纳入门禁**。改用确定性布局不变量断言（触控目标尺寸、无遮挡按钮重叠、几何关系、对比度、无横向溢出）加各平台真环境截图人工抽检。
7. **分支覆盖率未纳入 `test:coverage` 门禁，残余防御分支未 100% 穷举**：门禁锁行/函数 ≥96%（实测 97.57% / 96.83%），`.ts` 分支约 93.45%，5.1 表列出了剩余行的具体性质。

### 5.5 如果要继续补，性价比最高的顺序

1. **补仓库脏数据容错矩阵（`workspace.ts` 的 `warnings` 分支）与 `/api/agent/v1/check` 入参校验矩阵（`agent-write.ts`）**：纯 Node 构造坏文件/坏 body 即可覆盖，性价比最高。
2. **补少量定向单测**：`web-updates.ts` 假时钟推进 2.5 秒验证超时兜底 reload；`web-store.ts` 缺字段 `base` 快照与 `subscribe` reload；`candidates.ts` 越界 `cursor`。
3. **补一套非空 `VITE_DEFAULT_REPO` 构建冒烟**：`VITE_DEFAULT_REPO` / `VITE_GATEWAY_URL` 非空时 `smoke-web` + Playwright 设置页预填断言（非空 `VITE_GATEWAY_URL` 已在 Pages 正式部署与 preview OAuth 实测中验证）。
4. **可选专项联调**：一次性隔离 vault 仓库的 fine-grained PAT 做「真 Obsidian 视图 → 真 GitHub vault」推送验收；物理 iPhone / 物理 Android 做一次 Safari/Chrome 真机手测验收（PWA 主屏安装、手势）。

## 6. 本轮测试抓出并已修复的真实缺陷记录（防回归背景）

以下缺陷在补测/真环境测试之前都存在于代码中（相对重构提交 `8052029`），全部已通过回归测试或真环境复验：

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
| 附 | `lib/agent-prompt.ts` | 北京时区 00:00–08:00 期间网关默认 `date` 按 UTC 日期取「今天」而非用户本地今天；prompt 第 2 步改为指引 Agent 显式传 `&date=<本地今天 YYYY-MM-DD>` 规避跨日取错白板 | 跨午夜时区单测 |

另有 `scripts/e2e-web.mjs` 远端提交轮询窗口统一设为 ≥20 秒（覆盖一次 10 秒网络退避，消除偶发 flake）。
