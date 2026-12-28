# 研笺手机 App 实施方案（先鸿蒙 → 再 Android → 最后 iOS）

状态：**已实施完成（M0 + 三端原生薄壳均已落地并在模拟器实测；后续 `0.7.0` 本地通知与 iOS Share Extension 也已落地并在模拟器实测，随 `v0.7.0` 提交发布）**。三端模拟器实测证据、QA 测试私库隔离与未测边界详见 [`docs/testing.md`](testing.md) §6（§6.0–6.3）。本文正文保留方案评审时的设计记录。

### 实施结果与方案正文的差异说明（2026-12-26 如实对照）
- **共享换码函数名**：从 `web/auth/callback/callback.ts` 抽取并被网页回调页与移动端共用的纯函数实际命名为 `exchangeOAuthCode`（位于 `lib/app/oauth-flow.ts`，与 `startOAuthFlow` 同文件；Goal 文本中提及的 `exchangeOAuthCallback` 即指该共享回调换码函数）。网页 OAuth E2E 与全量 E2E 零回归通过。
- **Android 原生语言**：正文 §9.2 原写 Kotlin，实际落地为**纯 Java**（`MainActivity.java`、`NativeBridge.java`、`NativeHttp.java`、`SecureStore.java`），刻意避免引入 Kotlin 编译器插件与 Kotlin/AndroidX 依赖、减小 APK 体积与构建脆弱面；桥协议、Keystore AES/GCM、禁重定向 HTTP、OAuth 模态拦截、分享 Intent 与 IndexedDB 行为与方案完全一致。
- **iOS 本地源与原生工程**：正文设想的 iOS 虚拟域未采用 `WKURLSchemeHandler`（它不能接管 `http/https` scheme），实际用 App 内 BSD socket 本地静态服务，**内核 `bind()` 显式绑定 `127.0.0.1:48217`** 提供包内 `.app/web`（`http://127.0.0.1` 是安全上下文且固定端口保证 IndexedDB origin 跨重启稳定；实测初版 `NWListener` 绑了 `*:48217` 通配地址会导致局域网可访问，已修复并实测局域网 IP 访问被拒）。工程为标准提交的 `YanjianMobile.xcodeproj`（附 `project.yml` 可由 `xcodegen` 重新生成），`npm run mobile:ios:build` 调 `xcodebuild` 原生 `"Sign to Run Locally"` 构建签名，Keychain 调用无 `-34018`（手工 `swiftc`+自定义 entitlements 会踩 AMFI `-424` 或 `-413` 导致 163 启动失败，已在 `docs/testing.md` §6.3 详记）。
- **桥协议**：统一 `window.YanjianNative` 单 `postMessage` + `yanjian-native-result` 事件回包。原薄壳一期为 10 个命令；`0.7.0` 本地版本新增 4 个 `notifications.*` 命令后共 **14 个**（`appInfo`、`credentials.readAll`、`credentials.write`、`credentials.remove`、`http.request`、`oauth.authorize`、`oauth.exchange`、`openExternal`、`share.consume`、`exportText`、`notifications.status`、`notifications.requestPermission`、`notifications.postLocal`、`notifications.setDailyReminder`），三端原生处理集合与 TS `MOBILE_BRIDGE_COMMANDS` 由 `npm run mobile:project:check` 强制双向一致。超时由 TS 显式传参：`oauth.authorize` 300s、`oauth.exchange` 60s、`http.request` 45s、`notifications.status`/`postLocal` 15s、`notifications.requestPermission` 120s、`notifications.setDailyReminder` 20s。
- **分享与投递落地范围**：三端均有「链接快速投递」区（`MobileLinkDock` 手动贴链接）并经 `transport.createImmutableInboxFile` 写 `agent-share` 不可变候选进收件箱（`source: 'share'`），不写正式库。系统分享接收：Android 声明并实现 `ACTION_SEND text/plain`（`MainActivity` `onCreate`/`onNewIntent` → `share.consume`，已在模拟器用真实 Intent 实测落库）；iOS 原实现自定义 URL scheme `yanjian://` 经 `SceneDelegate.openURLContexts` 分享，并在 `0.7.0` 本地版本**新增原生 Share Extension（`YanjianShare` + App Group `group.app.yanjian.mobile`）**（已在模拟器经 Safari 分享面板真实点击研笺实测落库）；鸿蒙 `sendData` 已改为 `utd` 声明 + `systemShare.getSharedData` 解析并**在模拟器系统 Share Kit 分享面板真实点选研笺实测落库**（热后台与冷启动均不碰屏幕自动投递，详见 `docs/testing.md` §9）。
- **通知**：方案评审一期曾暂不包含通知；后续在 `0.7.0` 本地源码版本已补**第一阶段本地通知**（仅本机通知，不含服务端远程推送）：同步新候选净增提醒（默认只显数量、可手动 opt-in 显示标题）与每日定时提醒（默认关），点击路由 `#inbox`，网页端隐藏零行为变化。三端模拟器实测明细见 `docs/testing.md` §8：Android `AlarmManager` 与 iOS `UNCalendarNotificationTrigger` 均已系统级到点触发验证；鸿蒙 `reminderAgentManager` 受系统 `ReminderControl` 配额 `limit[0]` 限制返回 `1700002`，已降级为已实测触发的应用存活期 `app-timer-fallback` 定时器并如实披露进程存活边界。
- **QA 隔离与编译期测试开关**：专用私有测试仓（具体 `owner/repo` 与数字 `repoId` 通过本机私有配置或环境变量 `YANJIAN_QA_REPO` / `YANJIAN_QA_REPO_ID` 注入，不入库）配合三重护栏（编译期 `ownerRepo`/`expectedRepoId` 覆盖、`expectedRepoId` 数字校验、`qa-guard.ts` 非测试仓写请求本地拦截）。iOS 自动化驱动另用 `YANJIAN_QA_DRIVER` 条件编译宏提供回环 JS 求值接口——**默认 `npm run mobile:ios:build` 不编译该宏**（构建脚本断言二进制不含 QA 端点且非 QA 实包返回 405）。
目标读者：维护者与实施 Agent。所有引用的现有接口、网关校验规则均已对照当前 `main` 源码核实。

---

## 1. 目标与非目标

### 目标
- 只做**手机端 App**，**不做电脑（macOS / Windows / Linux 桌面）App**。
- 三端都要，实施顺序固定：**鸿蒙 NEXT（第一阶段）→ Android（第二阶段）→ iOS（第三阶段）**。
- 补齐移动 Web 做不到的四个核心原生能力：
  1. **离线即开**：安装包内置 Web 前端，不依赖 `github.io` 可访问性，冷启动秒开、断网可看已同步收件箱。
  2. **系统分享收链接 + 剪贴板快速投递**：从其他 App 把链接投进研笺收件箱（仍是「候选 → 人工快筛」，不直接写正式库）。
  3. **顺畅的 GitHub OAuth 登录与安全凭证保管**：Token 存平台原生安全存储（鸿蒙 Asset Store / Android Keystore / iOS Keychain），不落 WebView `localStorage`。
  4. **通知提醒（分期推进）**：一期只做「打开 App 自动同步 + 普通本地提醒兜底」，二期再做后台定时拉取通知（避开鸿蒙代理提醒审核阻塞）。
- **95% 代码复用**：直接复用现有 `YanjianApp` React 组件树、`AppFacade`、纯领域模块 `lib/domain/`、`SyncEngine` 同步引擎、IndexedDB 本地存储 `web-store.ts`；三端原生只写薄壳 + 一个统一的 JS↔原生桥协议。

### 非目标（本期明确不做）
- 不重写 UI（不用 uni-app/Taro/Flutter/RN 重写界面）。
- 不引入 Tauri、Rust 核心、Rust 移动端 Cargo 插件（LifeLog 用 Tauri 是因为要共享桌面 Rust 层；研笺无桌面 App 且同步引擎纯 TS）。
- 不做服务端远程推送（不接 APNs 服务端证书、不接国内各厂商 Push Kit、不配 GitHub Webhook 推送链）。
- 第一阶段不上任何公开应用商店（不做软著/ICP/App 备案，不做 Apple 4.2 过审适配，不上 Google Play）。
- 不让外部受限 Agent 口令承担主 App 同步（主 App 用用户 OAuth 登录后的 GitHub Token + 现有 `SyncEngine`）。

---

## 2. 代码库现状与硬接口事实（实施前必读）

以下接口签名与行为已核实，方案设计直接受其约束：

| 位置 | 已核实的现状 | 对移动方案的影响 |
| --- | --- | --- |
| `lib/platform/types.ts` `Platform` | `kind: 'web' \| 'node'`，字段为 `workspace`、`credentials`、`fetch`、`openExternal(url): void`、`downloadFile(name, contents, type?)`、`syncLock`、`now()` | 需将 `kind` 联合类型加 `'mobile'`，新增移动端 `Platform` 组装器；全局 grep 确认无代码对 `kind` 做穷尽 switch（当前未发现）。 |
| `lib/platform/credentials.ts` `CredentialPort` | **同步接口**：`read` / `save` / `clear` / `revision` / `isCurrent` / `observe` 全部同步返回；`Credential` 含 `{token, remembered, generation, expiresAt?}` | 原生安全存储读写是异步的，**不能直接包成异步方法塞给 `CredentialPort`**。必须采用「启动预读到内存 + 同步内存读写 + 原生写穿透串行队列」模式（见 §7）。 |
| `lib/platform/web-store.ts` | IndexedDB 实现的 `LocalStore`，带本地事务、滚动备份、快照订阅 | 在合法 `https://` 虚拟源下可直接复用（`domStorageAccess` 打开），无需自写原生文件数据库。 |
| `lib/sync/github-transport.ts` | 纯 TS `fetch`（注入 `fetchImpl`），`createImmutableInboxFile` 提供 `inbox/*-agent-*` 不可变新建 + CAS 重试 + 同内容幂等 `unchanged` / 不同内容 `409` | 分享链接投递可直接用主 App 已登录的 GitHub token 调 `createImmutableInboxFile` 写 `agent-share` 候选，**不需要额外 `agt:` 口令，也不需要本地 `state.reports` 走 `SyncEngine`**（`serializeWorkspaceFiles` 明确不输出 `inbox/*`）。 |
| `lib/app/oauth-flow.ts` `startOAuthFlow` | 生成 PKCE `codeVerifier`/`state`，把 `OAuthFlowStored`（含 `redirectUri`、`codeVerifier`）写入 `StorageLike` 的 `OAUTH_FLOW_KEY`，再调 `opts.navigate(githubAuthorizeUrl)` | 移动端 `redirectUri` 必须保持为网关已放行的 `https://king-ty.github.io/Yanjian/auth/callback`。 |
| `web/auth/callback/callback.ts` | 回调换码逻辑写死在 Pages 回调页脚本里：校验 URL `code`/`state` 唯一且 `flow.state` 匹配 → POST `/auth/oauth/exchange` → 校验 token 格式 → `creds.save('github', ...)` → 写 `yanjian.connection.v1`（`ownerRepo`/`branch`/`ownerRepoFromGateway`）→ 清 `OAUTH_FLOW_KEY` → 跳回 `basePath + returnHash` | 将其中**纯换码与落盘逻辑抽取成 `lib/app/oauth-flow.ts` 纯函数**，网页回调页与移动端桥回调共用同一份代码（不复制两份）。 |
| `lib/app/app-facade.ts` | `navigateTo?: (url: string) => void` 仅在 `startOAuth` 中使用（行 360–369）；`watchUpdates` 为可选注入依赖 | 移动端可不依赖整页跳转：组装原生 OAuth 辅助函数完成「`startOAuthFlow` → 桥授权 → 共享换码 → 写连接配置 → `facade.syncNow()`」。`watchUpdates` 在 App 内传空实现（不弹网页热更新提示，App 更新走安装包）。 |
| `gateway/worker.ts` + `gateway/routes/oauth.ts` | 网关请求若带 `Origin` 则必须在 `ALLOWED_ORIGINS` 内；`/auth/oauth/exchange` **强制要求 `ctx.allowOrigin` 非空**（`Origin` 必须在 `ALLOWED_ORIGINS`），且 `allowedExchangeRedirect` **只放行 `https:` 协议**且 origin 属于 `ALLOWED_ORIGINS` 的固定回调路径（`/auth/callback`、`/Yanjian/auth/callback` 等），自定义 scheme（如 `yanjian://`）会被拒 | **移动端不换 OAuth 协议、不改网关 `redirect_uri` 规则**。采用「拦截现有 Pages 回调 URL + 原生窄命令 `oauth.exchange` 显式携带已放行的 `Origin: https://king-ty.github.io` 头走原生 HTTP」——网关代码、Worker 环境变量、GitHub App 回调配置**全部零改动**（见 §8）。 |
| `lib/domain/reports.ts` `validateReport` | 非 `agent-` 报告（`daily`/`weekly`/`start`）顶层**只允许** `task,date,items` 三个键（禁止 `source`）；`items` 内每项必须有 `title,category,url,topic,body`，可选 `about`；`url` 键必填（可空串 `""` 或 `https://`）；整份 JSON ≤ 24576 B、≤ 8 项 | 系统分享投递使用 `buildSubmission` + `transport.createImmutableInboxFile`，路径形如 `inbox/<date>-agent-share-<batch>.json`，天然满足约束（`source` 由 `forcedSource` 写为 `share`）。 |
| `scripts/check-source-privacy.mjs` | 只扫文本正则（PAT、`gho_` 等、PEM 私钥块、特定本地 Wrangler 配置），**二进制文件跳过，且不拦截签名证书/描述文件扩展名** | 实施移动端时必须补充**签名制品扩展名/文件名黑名单与 `build-profile.json5` 非空签名密码拦截**，并在 `.gitignore` 排除所有签名产物（见 §5.2）。 |

---

## 3. LifeLog 调研结论（吸收什么、砍掉什么）

调研对象：`King-ty/LifeLog`（只读查阅，未修改）。其核心做法：
- 三份构建目标：`dist-web`（Pages 在线网页）、`dist-mobile`（Tauri 移动包）、`dist-desktop`（桌面 Tauri 包）。
- Android/iOS 用 **Tauri 2 + 自写 Cargo 原生插件 + Rust 层**；鸿蒙 NEXT 用**原生 ArkTS Stage 模型宿主**（`harmonyos/`）。

### 直接吸收的做法（已在 LifeLog 代码与真机实践中验证）
1. **虚拟 HTTPS 域 + 拦截回包加载内置资源**（LifeLog `Index.ets`）：
   - ArkWeb `Web({ src: 'https://<虚拟域>/index.html', controller })`，`.javaScriptAccess(true).domStorageAccess(true)`。
   - `onInterceptRequest`：只放行 `index.html` 与 `assets/<安全字符文件名>`，从 HAP `resources/rawfile/web/` 读字节并返回正确 MIME、`Cache-Control: no-store`、`X-Content-Type-Options: nosniff`；非白名单路径回 `403`；外部 API 请求若走原生桥则根本不会发出。
   - `onLoadIntercept`：只允许 `https://<虚拟域>/index.html`（含可选 `#hash`）留在本 WebView；其余一律拦截交 `openExternal` 系统浏览器打开。
   - `.fileAccess(false).mixedMode(MixedMode.None).multiWindowAccess(false)`、键盘避让 `RESIZE_CONTENT`。
2. **单方法异步桥 + 显式 ID 回调关联**：
   - LifeLog 注释明确指出：**ArkWeb API 12 的 async `javaScriptProxy` 方法不会把返回值自动变成 JS Promise**，必须显式关联。
   - 做法：原生只暴露一个 `postMessage(rawJsonString)`，JS 生成 `crypto.randomUUID()` 作为 `id`，原生完成后通过 `runJavaScript`（Android `evaluateJavascript` / iOS `evaluateJavaScript`）触发 `window` 上的 `CustomEvent` 回传 `{id, ok, data, code}`，JS 监听该事件按 `id` resolve/reject，并设超时计时器与清理逻辑。
3. **启动 fail-closed**（LifeLog `mobile/main.tsx`）：
   - 渲染任何可写界面前，先验证原生桥可用并完成工作区与凭证初始化；失败只显示「原生接口未就绪，现有数据未被改动」安全页，绝不拿空内存状态去覆盖存储。
4. **构建准备脚本只碰生成目录**（LifeLog `prepare-harmony.mjs`）：
   - `prepare` 脚本先断言前端已构建、HTML 含目标平台 meta 与严格 CSP、无未编译源码引用，再只清理/覆盖指定的 `rawfile/web` 生成目录，**绝不清除 `harmonyos/` 下任何签名材料或用户配置**；源码内 `signingConfigs` 留空，签名放在 gitignored 的本地 staging 配置中。
5. **测试与模拟器隔离纪律**：
   - TS 桥客户端与原生命令处理器在 Node 中大量 mock 测试；原生编译/安装冒烟脚本强制要求专用 QA 模拟器（名称前缀白名单）与独立测试数据，拒绝连接用户真实数据仓。

### 砍掉或绕开的部分（LifeLog 有、研笺不需要）
- **砍掉 Tauri + Rust + Cargo 插件 + XcodeGen/CocoaPods 链**：研笺不做桌面端，`SyncEngine` 纯 TS，引 Rust 只会多出 Rust Android targets、iOS 静态库与链接配置的负担。
- **砍掉两套 TS 移动桥**（LifeLog 同时有 `mobile.ts` 走 Tauri `invoke` 和 `harmony.ts` 走 `postMessage`）：研笺三端统一用 `postMessage` 协议，TS 侧**只写一份**客户端与 `Platform` 适配器。
- **一期绕开鸿蒙代理提醒（`agentreminder`）权限坑**：
  - LifeLog 实测记录：DevEco 自动签名 profile **不包含** `com.huawei.service.notification.agentreminder` 能力，未配时调用报 `1700002`；需华为开发者后台审批能力后手动生成 `.p7b` profile 并指向本地下载的签名文件。
  - 研笺一期**不申请、不调用代理提醒**，通知只做「App 内同步完成提示 / 打开自动同步」；二期要做后台定时提醒时再走手动 `.p7b` 流程（届时把签名放 gitignored staging 工程）。

---

## 4. 总体架构

```
┌────────────────────── 各端原生薄壳（每端只做桥命令执行） ──────────────────────┐
│ 鸿蒙 ArkTS ArkWeb / Android Kotlin WebView / iOS Swift WKWebView（后做）         │
│ - 拦截虚拟域 https://yanjian.local/ 从包内资源回包（403 兜底，外链交系统浏览器）    │
│ - 暴露 window.YanjianNative.postMessage(json) 单方法桥                           │
│ - 执行白名单命令：credentials.* / oauth.* / openExternal / share.* / appInfo      │
│ - 完成后 runJavaScript 派发 window CustomEvent('yanjian-native-result')           │
└───────────────────────────────────┬──────────────────────────────────────────┘
                                    │ JSON 信封 {v:1, id, command, args} ↔ {id, ok, data|code}
┌───────────────────────────────────▼──────────────────────────────────────────┐
│ 共享 TypeScript 桥与平台适配层（纯 TS，无 DOM 依赖部分可单测）                    │
│ lib/platform/mobile/                                                          │
│ - bridge-client.ts   单 postMessage 客户端：Promise 关联、超时、错误码、事件清理 │
│ - credentials.ts     同步 CredentialPort 适配器（预读内存 + 串行写穿透队列）     │
│ - native-http.ts     受限原生 HTTP 执行器（oauth.exchange 专用窄接口）           │
│ - oauth.ts           原生 OAuth 编排（startOAuthFlow + 桥 oauth.authorize + 换码）│
│ - platform.ts        组装 Platform（IndexedDB workspace + 上述 credentials + fetch）│
└───────────────────────────────────┬──────────────────────────────────────────┘
                                    │ 完全复用
┌───────────────────────────────────▼──────────────────────────────────────────┐
│ 现有核心（不改业务语义）                                                        │
│ web-store.ts(IndexedDB) · SyncEngine · GitHubTransport · AppFacade · lib/domain│
│ components/yj-app.tsx（收件箱/正式库/统计/冲突/设置全部沿用，320–430px 已适配）    │
└──────────────────────────────────────────────────────────────────────────────┘
```

### 4.1 目录布局（放公开代码仓，不进私库）
```
Yanjian/
  mobile/                          # 移动端独立 Vite 入口（与 web/ 并列）
    index.html                     # 带严格 CSP 与 <meta name="yanjian-platform" content="...">
    main.tsx                       # 组装移动端 Platform + AppFacade + 挂载现有 YanjianApp
  lib/platform/mobile/             # TS 侧桥客户端与平台适配器（纯 TS，Node 单测覆盖）
    bridge-client.ts
    credentials.ts
    native-http.ts
    oauth.ts
    platform.ts
  apps/
    mobile/
      harmonyos/                   # 阶段 1：ArkTS 工程（源码入库，构建与签名产物 gitignored）
        AppScope/...
        entry/.../src/main/ets/{entryability,host,pages}/...
      android/                     # 阶段 2：Kotlin 工程（源码入库，build/ 与签名 gitignored）
      ios/                         # 阶段 3：Swift 源码与工程配置（源码入库，签名 gitignored）
  scripts/
    prepare-mobile.mjs             # 把 dist-mobile 拷入指定端包内资源目录（带安全断言）
    check-mobile-project.mjs       # 原生工程权限/签名/CSP 静态合规检查（CI 与 npm run verify 用）
  tests/unit/mobile-bridge.test.mjs # 桥协议、超时、防注入、凭证同步语义、工程静态检查单测
  vite.mobile.config.ts            # 移动端独立构建配置（输出 dist-mobile/）
```

> 注意：`lib/platform/mobile/*` 若包含 `window` 引用，会触发 `check-architecture.mjs` 对 `lib/` 下「`window`/`document`/`localStorage` 禁全局」规则（该脚本对 `lib/` 非 domain/app 目录同样检查 `window/document/localStorage` 标识符引用！见 `scripts/check-architecture.mjs` 行 105–107：`isComponent || isHook` 外 `isDomain`/`isApp` 受限，`lib/platform` 现有文件通过参数注入或 `globalThis`/`StorageLike` 隔离）。**实施约束**：`lib/platform/mobile/*` **严禁直接引用 `window` / `document` / `localStorage` 全局标识符**，桥句柄、事件订阅、定时器、随机 UUID 全部通过构造函数/工厂参数注入（例如 `bridge` 句柄由 `mobile/main.tsx` 从全局对象读取后传入），使桥核心可在纯 Node 环境单测且通过架构门禁。

---

## 5. 构建、虚拟域、CSP 与隐私防线

### 5.1 `vite.mobile.config.ts` 与入口
- `root: 'mobile'`、`base: './'`、`outDir: 'dist-mobile'`、`publicDir: false`、`target: 'es2022'`、`sourcemap: false`。
- 入口 `mobile/main.tsx`：复用 `web/main.tsx` 的 `AppFacade` 组装模式，差异如下：
  - `platform`：调用移动端 `createMobilePlatform({ bridge, storage, sessionStorage })`（异步初始化：先 `await bridge.call('appInfo')` 校验协议版本、预读凭证进内存，再打开 IndexedDB `LocalStore`）。
  - `storage` / `sessionStorage`：用虚拟源下的 WebView Storage（只存非密钥配置与 PKCE 会话），但**实现一个不存 Token 的 `CredentialPort`**（见 §7），密钥绝不进这两个 Storage。
  - `oauthBaseUrl: '/Yanjian/'`、`oauthOrigin: 'https://king-ty.github.io'`（保证 `computeCallbackUrl` 产出 `https://king-ty.github.io/Yanjian/auth/callback`，与网关 allowlist 完全一致）。
  - `navigateTo`：不提供整页跳授权能力（传 undefined 或移动端自定义 OAuth 包装器，UI 调用 `facade.startOAuth` 前在移动端组装器内包一层原生 OAuth 流程——见 §8，确保 `controller.startOAuth` 在 App 内直接可用）。
  - `lifecycle`：由桥推送原生前后台事件（或 WebView `visibilitychange`/`online` 注入适配）驱动前台自动同步。
  - `persistStorage`：空操作（原生沙箱内数据不依赖浏览器存储配额回收）。
  - `watchUpdates`：空实现（App 内不检查 Pages SW 更新）。
  - **不注册 Service Worker**：移动端入口不调用 `navigator.serviceWorker.register`；`mobile/index.html` 也不引用 SW。
- `mobile/index.html` 严格 CSP（全部外部网络由原生桥发出，WebView 自身不需要任何外部 `connect-src`）：
  ```html
  <meta http-equiv="Content-Security-Policy"
    content="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; font-src 'self' data:; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'" />
  ```
  （样式 `'unsafe-inline'` 为 Tailwind/内联样式属性兼容所需；**脚本严禁 `'unsafe-inline'` 与 `'unsafe-eval'`**。）
  若个别外部图片/头像需加载再按最小域名加 `img-src`，一期不开放外部图片加载。

### 5.2 `.gitignore` 与 `check-source-privacy.mjs` 加固
必须同步追加到 `.gitignore`（按端路径）：
- `dist-mobile/`
- `apps/mobile/harmonyos/**/build/`、`apps/mobile/harmonyos/.hvigor/`、`apps/mobile/harmonyos/.idea/`、`apps/mobile/harmonyos/**/oh_modules/`、`apps/mobile/harmonyos/entry/src/main/resources/rawfile/web/`
- `apps/mobile/**/signing/`、`apps/mobile/**/staging/`（本地存放 `.p12`、`.p7b`、keystore、密码配置的目录）
- `*.p12`、`*.p7b`、`*.jks`、`*.keystore`、`*.mobileprovision`、`*.p8`、`*.pfx`
- 原生 local.properties（含 SDK 绝对路径）与签名密码 properties 文件。

必须给 `scripts/check-source-privacy.mjs` 增加**路径与配置拦截**（现有脚本只查文本正则）：
1. 文件名后缀黑名单命中即失败（不看是否二进制）：`.p12, .p7b, .jks, .keystore, .mobileprovision, .p8, .pfx`。
2. `.json5` / `.json` 签名配置检查：禁止出现非空 `storePassword` / `keyPassword` 字段值；禁止提交 `build-profile.json5` 中非空 `signingConfigs` 材料路径。
3. 新增单测覆盖新拦截规则（构造临时文件路径/假 JSON 测试函数判定逻辑，不在仓库放真实证书文件）。

---

## 6. 桥协议规范（`YanjianNative` v1）

### 6.1 传输与信封
- JS → 原生：调用 `window.YanjianNative.postMessage(JSON.stringify(msg))`（三端原生暴露同名全局对象和方法）。
  - iOS 差异：`WKScriptMessageHandler` 原名是 `window.webkit.messageHandlers.yanjianNative.postMessage`，在 `WKUserScript`（`atDocumentStart`、注入主 frame 且限定虚拟域）里包一层 `window.YanjianNative = { postMessage: (s) => window.webkit.messageHandlers.yanjianNative.postMessage(s) }`，TS 层完全无感。
- 请求信封（严格字段校验）：
  ```ts
  interface BridgeRequest {
    v: 1;
    id: string;        // crypto.randomUUID()，长度 36，正则 ^[0-9a-f-]{36}$ 校验
    command: string;   // 白名单字符串
    args: Record<string, unknown>;
  }
  ```
- 原生 → JS：原生执行完后调用 WebView JS 执行接口（鸿蒙 `controller.runJavaScript`、Android `evaluateJavascript`、iOS `evaluateJavaScript`），派发：
  ```ts
  window.dispatchEvent(new CustomEvent('yanjian-native-result', { detail: { id, ok, data?, code?, message? } }))
  ```
  - **防 JS 注入硬要求**：原生拼接 `evaluateJavaScript` 字符串时，`detail` 对象必须由原生侧 JSON 序列化后**再做一次字符串字面量转义（或 base64 编码后在 JS 内解码 JSON）**，严禁把候选标题、URL 或错误文本直接裸拼进 JS 源码。TS 单测必须包含「恶意字符串 `"}));alert(1)//`、换行、U+2028/U+2029」回调解析测试。
- 原生桥安全约束：
  - 桥对象**只在主 WebView 的虚拟域 `https://yanjian.local` 下处理**；原生 `postMessage` 处理器检查调用上下文 URL 前缀（鸿蒙查 `controller.getUrl()`、Android 查 `webView.url`、iOS 查 `message.frameInfo.securityOrigin` / `webView.url`），不匹配虚拟域直接拒绝。
  - WebView 内**任何页面跳转都不允许离开 `https://yanjian.local/index.html`（含 `#...`）**；外部 https 链接一律走 `openExternal` 由系统浏览器打开。
  - 命令处理函数对 `command`、`args` 键集合做**白名单精确校验**（多余字段即拒），未知命令返回 `{ok:false, code:'unknown_command'}`，不抛原生异常导致 WebView 崩溃。

### 6.2 超时与错误处理
- 默认命令超时 **30 秒**（网络类可放宽到 45 秒，与现有 HTTP 超时兼容）。
- 等待用户交互的命令（OAuth 浏览器会话、系统分享确认/文件导出）超时 **5 分钟**，且超时后向原生发送一次取消通知（原生关闭未完成的模态窗口并清理 pending 回调，避免原生回调晚到后泄漏）。
- 超时/取消统一清理 `window` 事件监听器与 `Map` 中的 pending 项；JS 侧收到重复或迟到 `id` 直接忽略。
- 错误码枚举（字符串，纯 TS 联合类型）：`unknown_command` / `invalid_args` / `bridge_unavailable` / `timeout` / `cancelled` / `user_denied` / `auth_failed` / `network_failed` / `storage_unavailable`。原生 `message` 仅作展示辅助，逻辑判断只依据稳定 `code`。

### 6.3 第一期命令白名单（窄接口原则）

| command | args | data（成功返回） | 原生实现说明 |
| --- | --- | --- | --- |
| `appInfo` | `{}` | `{ platform: 'harmonyos'\|'android'\|'ios', version: string, protocolVersion: 1 }` | 纯常量/包信息读取 |
| `credentials.readAll` | `{}` | `{ slots: Record<CredentialSlot, null \| { token: string, remembered: boolean, generation: string, expiresAt?: number }> }` | 一次性读出 3 个槽位供启动预读（见 §7） |
| `credentials.write` | `{ slot: CredentialSlot, value: { token, remembered, generation, expiresAt? } }` | `{ ok: true }` | 写原生安全存储；带 `generation` 防止旧写覆盖新写（或依赖 TS 侧串行队列保证顺序） |
| `credentials.remove` | `{ slot: CredentialSlot }` | `{ ok: true }` | 删除原生安全存储对应项 |
| `oauth.authorize` | `{ authorizeUrl: string, callbackUrlPrefix: string }` | `{ callbackUrl: string }` | 打开授权界面；拦截回调前缀后取消加载并返回完整回调 URL；用户取消返回 `user_denied`；严格校验 `callbackUrl` 前缀与 origin |
| `oauth.exchange` | `{ gatewayUrl: string, code: string, codeVerifier: string, redirectUri: string }` | `{ status: number, body: unknown }` | **专用窄网络命令**：原生 HTTP POST `<gatewayUrl>/auth/oauth/exchange`（见 §8 安全约束） |
| `http.request` | `{ url: string, method: 'GET'\|'POST'\|'PUT'\|'PATCH'\|'DELETE', headers: Record<string,string>, body?: string }` | `{ status: number, headers: Record<string,string>, bodyBase64: string }` | 受限外部 API 请求（严格 host 白名单 `api.github.com`、`api.zotero.org` 及配置网关 host；禁重定向 3xx 原样返回；请求/响应大小上限；超时 30s；禁止 `Origin` 伪造任意域——仅网关 origin 自动补允许 Origin，见 §8.2） |
| `openExternal` | `{ url: string }` | `{ ok: true }` | 只允许 `https://`（无用户名密码）交系统浏览器，其他 scheme 拒绝 |
| `share.consume` | `{}` | `{ urls: string[], texts: string[] }` | 取出并清空原生侧缓存的系统分享输入（冷启动/热启动分享暂存） |
| `share.open` | `{ url: string, title?: string }` | `{ ok: true }`（可选二期） | 把链接分享回其他 App；一期可不做，先做接收分享 |

> 原则：**坚决不做「传任意 URL + 任意 Header 由原生代发请求」的无限制桥命令**——必须限定 host 白名单、禁跟随重定向、响应限大小，防止恶意注入代码借原生网络栈绕过 WebView CSP 或把 Token 发往攻击者服务器。

---

## 7. `Platform` 与 `CredentialPort` 适配设计

### 7.1 同步 `CredentialPort` 如何包装异步原生存储（关键设计）
现有 `CredentialPort`（`lib/platform/credentials.ts`）所有方法同步，而原生安全存储调用是异步的。采用**「启动预读 + 内存镜像 + per-slot 串行写队列 + generation 校验」**：

1. **启动阶段（`createMobilePlatform` 内，`AppFacade` 创建之前）**：
   - `await bridge.call('credentials.readAll', {})` 一次性从原生安全存储读出 3 个槽位。
   - 写入内存 `Map<CredentialSlot, StoredCred>` 与 `revMap`（revision 字符串）。
   - 若桥调用失败或超时 → **抛出启动错误，`mobile/main.tsx` 渲染 fail-closed 错误页，绝不创建 `AppFacade`**。
2. **运行期同步方法**：
   - `read(slot)`：从内存 `Map` 返回副本（未记住 token 的 `remembered:false` 也仅存活于当前进程内存，**永不写 WebView `localStorage`**；重启后未勾选记住的 token 不恢复——因此原生写入时若 `remembered === false`，原生层只存非持久内存或标记会话级；更简单且符合现有 Web 语义的做法：**`remembered === false` 的凭证只存 TS 内存、不写原生安全存储，重启后需重新登录**；`remembered === true` 才调桥写入原生 Asset Store / Keystore / Keychain。写进文档作为默认规则，避免「不记住」的语义被破坏！）。
   - `save(slot, value)`：生成新 `generation = crypto.randomUUID()`（与现有 `createCredentialStore` 行为对齐，实现时复用其 `normalizePastedToken` 清洗校验——调用它做格式校验，含空格/超长直接抛错拒绝写），同步更新内存 `Map` 与 `revision`，同步触发 `observe` 监听器；若 `value.remembered` 为 `true`，把持久化任务压入**该 slot 专属的串行 Promise 队列**调 `credentials.write`（写失败时记录 lastError 并触发一次后台重试或提示，但内存状态不回滚以免打断用户操作；若 `remembered === false` 则同时向队列发 `credentials.remove` 清除旧持久值）。
   - `clear(slot)`：同步清内存、`generation` 失效、触发 `observe`；压入 `credentials.remove` 到串行队列。
   - `revision(slot)` / `isCurrent(slot, generation)`：纯内存同步比较（与现有 `isCurrent` 语义一致：用当前保存时的 `generation` 比对）。
   - `observe(listener)`：维护 `Set` 订阅，`save`/`clear` 时同步通知；返回取消订阅函数。
3. **单测重点**：
   - `remembered: false` 绝不调用原生持久写（验证「不记住不落盘」承诺）；
   - 连续快速 `save(A) → save(B)` 队列严格按顺序执行（`A` 后 `B` 落盘，不会出现慢 `A` 覆盖快 `B`）；
   - `clear` 与 `save` 交错顺序正确；`normalizePastedToken` 非法输入同步抛错且不产生桥调用。

### 7.2 `Platform.fetch` 与同步/推送网络
`AppFacade` 与 `SyncEngine` 注入的是 `platform.fetch`。移动端实现一个包装 `fetch(input, init)`：
- 目标 host 为 `api.github.com`（GitHub 同步）、`api.zotero.org`（Zotero 直连推送）、或当前配置网关 `gatewayUrl` 的 origin：
  - 走 `http.request` 原生 HTTP 桥命令（原生 `URLSession` / OkHttp / `@ohos.net.http` 不发送 WebView `Origin` 头、不受虚拟域 CORS 限制、不受 `Zotero-Write-Token` 自定义头预检差异影响）；响应体以 `bodyBase64` 回传，TS 还原成标准 `Response(status, headers, body)` 对象返回给 `fetch` 调用方——**上层 `http-client.ts`（含限流、超时、`redirect: manual` 处理、GraphQL CAS、Zotero 412 判断）完全不用改**！
  - 原生 `http.request` **必须禁止自动跟随重定向**（3xx 原样返回给上层），并把 3xx 的 `location` 暴露给现有 `http-client.ts` 自己的重定向守卫（现有客户端已经显式处理 `redirect: 'manual'` 与拒绝跨域重定向），这样凭证不会被带到未知域。
- 其他任意 URL：默认拒绝（抛错）或仅允许 `https:` 且不带凭据的公开 GET（一期建议**默认只允许上述白名单 host**，外部网页正文阅读由系统浏览器承担，收紧攻击面）。

> 网关 `Origin` 细节处理：`gateway/worker.ts` 允许**不带 `Origin` 头**的普通请求（除 `/auth/oauth/exchange` 外），所以 `/api/agent/v1/*` 若从 App 内调用直接走原生 HTTP 无 `Origin` 即可通过；而 `/auth/oauth/exchange` 强制要求 allowlist `Origin`，因此单独用窄命令 `oauth.exchange` 由原生显式设置 `Origin: https://king-ty.github.io`（固定常量，不接受 JS 传任意 Origin 字符串）。

---

## 8. OAuth 登录设计（鸿蒙 / Android 一期方案：网关与 GitHub App 零改动）

### 8.1 为什么不用自定义 scheme 回跳（已排除的方案）
- 自定义 scheme `yanjian://auth/callback` 需要同时改三处：GitHub App 回调白名单（手工后台配置）、网关 `allowedExchangeRedirect`（当前硬编码 `https:` 协议）、Worker 代码与部署。
- 而现有 Pages 回调 URL `https://king-ty.github.io/Yanjian/auth/callback` **本来就在网关 `allowedExchangeRedirect` 白名单与 GitHub App 回调列表里**。
- 因此移动端选择在**原生弹出的授权 WebView 内拦截这个现有回调 URL（不真正加载它）**，换取零后端与零 GitHub 配置改动。

### 8.2 完整时序
1. JS 调共享 `startOAuthFlow({ gatewayUrl, remembered, baseUrl: '/Yanjian/', origin: 'https://king-ty.github.io', storage: sessionStorage, fetchImpl, navigate: (url) => ..., returnHash: '#inbox' })` 变体（见 §8.4 解耦方式）：
   - `startOAuthFlow` 先请求 `GET <gatewayUrl>/auth/config` 拿 `clientId`——该接口**不要求 `Origin` allowlist**（`gateway/routes/oauth.ts:43-45` 直接 200），WebView 或原生 HTTP 调用均可；为统一网络栈建议此请求也走包装后的 `platform.fetch`（原生 `http.request` 不带 Origin 即可通过网关）。
   - `startOAuthFlow` 把 `OAuthFlowStored`（含 `state`、`codeVerifier`、`redirectUri = 'https://king-ty.github.io/Yanjian/auth/callback'`）写入 `sessionStorage` 的 `OAUTH_FLOW_KEY`。
2. 原生 `oauth.authorize({ authorizeUrl, callbackUrlPrefix: 'https://king-ty.github.io/Yanjian/auth/callback' })`：
   - 弹出独立模态授权 WebView（鸿蒙子窗口/全屏模态 ArkWeb 组件、Android `Dialog` 内 `WebView`、iOS 模态 `WKWebView`），开启 Cookie/DOM storage，允许用户在 GitHub 登录与点 Authorize。
   - `shouldOverrideUrlLoading`（鸿蒙 `onLoadIntercept` / iOS `decidePolicyFor`）规则：
     - 若 `url` 命中 `callbackUrlPrefix`（同时校验 `new URL(url).origin === 'https://king-ty.github.io'` 且 `pathname` 为 `/Yanjian/auth/callback` 或 `/Yanjian/auth/callback/`）→ **立即取消加载、关闭模态窗口**，resolve `{ callbackUrl: url }`；**Pages 回调页根本不会发出网络请求**。
     - 否则只允许在 `https://github.com/` 域内导航（授权确认链路上的 GitHub 子域白名单如需要最小放行），跳往其他第三方域一律 `openExternal` 系统浏览器并取消本次 WebView 加载。
   - 用户点取消或关闭窗口 → reject `{ code: 'user_denied' }`。
3. TS 侧拿到 `callbackUrl` 后调用**共享抽取的 `exchangeOAuthCallback`**（见 §8.4），其中换码 HTTP 请求通过桥 `oauth.exchange` 发出：
   - 原生 `oauth.exchange` 内部约束（防滥用）：
     - `gatewayUrl` 必须匹配预置的网关地址常量（或其 origin 等于预置网关 origin）；
     - `redirectUri` 严格等于 `https://king-ty.github.io/Yanjian/auth/callback`（或 `/auth/callback`）；
     - `code` / `codeVerifier` 格式正则与网关 `oauth.ts` 完全一致（不一致本地直接返回错误）；
     - 原生 HTTP POST `<gatewayUrl>/auth/oauth/exchange`，Header 固定 `Content-Type: application/json`、`Accept: application/json`、**`Origin: https://king-ty.github.io`**、`User-Agent: Yanjian-Mobile/1`；
     - 禁重定向、超时 20s、响应体上限 64 KiB；返回 `{ status, body }`。
   - JS 换码成功后：`creds.save('github', { token, remembered, expiresAt })`（同步写内存 + 异步按 `remembered` 写 Asset Store）→ 把返回的 `ownerRepo`、`branch` 通过 `createConnectionConfigStore` 持久化（沿用 `yanjian.connection.v1` 格式）→ 删除 `sessionStorage` 中 `OAUTH_FLOW_KEY` → 调 `await facade.syncNow()` 完成首次拉取并跳到 `#inbox`。

### 8.3 手动填 Token 兜底
设置页保留现有 PAT 输入（`connectWithPat`），走同一 `CredentialPort.save`（`remembered` 用户自选）→ 原生安全存储。方便开发者调试与无浏览器环境使用。

### 8.4 共享代码重构（保证网页零回归）
- 在 `lib/app/oauth-flow.ts` 新增纯函数 `exchangeOAuthCallback(opts: { callbackUrl: string; storage: StorageLike; sessionStorage: StorageLike; credentials: CredentialPort; connectionStorage: StorageLike; fetchExchange: (payload: { code: string; code_verifier: string; redirect_uri: string }) => Promise<{ status: number; body: unknown }>; now?: () => number }): Promise<{ returnHash: string; ownerRepo?: string; branch?: string }>`。
  - 把 `web/auth/callback/callback.ts` 中的参数解析（单值 `code`/`state`、拒绝 `error`）、`flow.state` 校验、`redirectUri` 匹配、`access_token` 格式校验、`expires_in` 计算、`ownerRepo` 正则与连接配置写入、`OAUTH_FLOW_KEY` 清理全部移入该函数。
  - `web/auth/callback/callback.ts` 改为薄壳：读取 `window.location.href`、用现有 `createBrowserCredentialStore()` 和默认 `fetch` POST 包装成 `fetchExchange` 调用它，成功显示文案并 `window.location.replace(basePath + returnHash)`，失败显示错误与返回链接（`show` 逻辑保留）。
- 移动端新增 `completeMobileOAuth(...)`（在 `lib/platform/mobile/oauth.ts`）：调用 `startOAuthFlow`（把 `navigate` 回调改为捕获 `authorizeUrl` 不跳转）→ `await bridge.call('oauth.authorize', ...)` → 调 `exchangeOAuthCallback`（`fetchExchange` 用桥 `oauth.exchange`）→ 触发 `facade.syncNow()` 与跳 `#inbox`。
- 在 `AppFacade` 上为移动端暴露/包装 `startOAuth`：最小改法是在 `createAppFacade` 的 `startOAuth` 中允许注入 `deps.oauthFlowRunner?: (remembered: boolean) => Promise<void>`——有 `oauthFlowRunner` 时走它，否则走原有 `startOAuthFlow`（默认 undefined，网页路径代码行为逐字不变）。这样 `Settings` 里的「GitHub 登录」按钮继续调 `controller.startOAuth(remembered)` 即可在 App 内原生跑通。

---

## 9. 各端实施细节

### 9.1 第一阶段：鸿蒙 NEXT（ArkTS 原生壳）

#### 工程与文件
- 位置：`apps/mobile/harmonyos/`（标准 Stage 模型工程：`AppScope/app.json5`、`build-profile.json5`（`signingConfigs: []`）、`oh-package.json5`、`hvigorfile.ts`、`hvigor/hvigor-config.json5`、`entry/build-profile.json5`、`entry/oh-package.json5`、`entry/src/main/module.json5` 等）。
- 前端产物目录：`entry/src/main/resources/rawfile/web/`（由 `npm run mobile:prepare -- --target harmonyos` 生成，gitignored）。
- ArkTS 源码（建议文件拆分，单个文件职责单一）：
  - `entry/src/main/ets/entryability/EntryAbility.ets`：生命周期、接收 `onCreate`/`onNewWant` 中的系统分享参数并转交 `MobileHost` 缓存；前台事件通知 Web。
  - `entry/src/main/ets/pages/Index.ets`：ArkWeb `Web` 容器 + 虚拟域拦截（参照 LifeLog `Index.ets`）+ `javaScriptProxy`（`object: host, name: 'YanjianNative'`, `asyncMethodList: ['postMessage']`）+ 模态 OAuth WebView 容器。
  - `entry/src/main/ets/host/MobileHost.ets`：桥请求解析、参数校验、`id` 回包派发（用 `runJavaScript` 安全编码 `CustomEvent`）、pending 命令管理、生命周期与 URL 上下文检查（仅 `https://yanjian.local` 允许调用）。
  - `entry/src/main/ets/host/Credentials.ets`：鸿蒙 **Asset Store（`@kit.AssetStoreKit` / `asset`）** 读写删除；键名前缀 `yanjian.cred.v1.<slot>`；`ALIAS` 固定、访问级别 `ACCESSIBLE_WHEN_UNLOCKED` 或默认设备解锁后可读（具体 API 常量以本机 DevEco SDK 类型声明编译为准，编译期校验）。
  - `entry/src/main/ets/host/NetBridge.ets`：`http.request` 与 `oauth.exchange` 原生 HTTP 实现（`@kit.NetworkKit` `http.createHttp()`，`expectDataType` 取字符串/ArrayBuffer 后 base64 编码，禁用重定向 `usingProxy` 默认关闭、超时 30s、响应大小限制）。
  - `entry/src/main/ets/host/ShareInbox.ets`：系统分享接收参数解析与暂存队列（`want` 中的 `uri` / `stream` / `text` 提取 `https://` URL）。

#### 资源拦截白名单（`Index.ets`）
- 允许在 WebView 内加载的 URL 正则：`/^https:\/\/yanjian\.local\/index\.html(?:#.*)?$/`（`onLoadIntercept` 返回 `false` 放行，其他一律 `true` 拦截；外链若是 `https:` 则调系统浏览器打开）。
- `onInterceptRequest`：
  - `https://yanjian.local/` 下的 `index.html` 或 `assets/<文件名>`（文件名正则 `^[A-Za-z0-9_.-]+$` 且防 `..`，MIME 支持 `html/js/css/svg/png/woff2`）：从 `rawfile/web/...` 读字节回 `WebResourceResponse`（200 + 正确 `Content-Type` + `nosniff` + `Cache-Control: no-store`）。
  - 任何其他 `https://yanjian.local/*` 路径 → `403`。
  - 其他 origin 请求（理论上被 `connect-src 'self'` 与桥拦截，防御性兜底）→ `403` 或交 `null` 前确认是安全资源（建议**全部 `403`**，因为网络统一走原生桥）。

#### 权限最小化（`module.json5`）
- 一期只声明：
  - `ohos.permission.INTERNET`
  - `ohos.permission.GET_NETWORK_INFO`（可选，前台网络状态判断；不加也不影响桥 HTTP）
  - 普通通知权限 `ohos.permission.NOTIFICATION_CONTROLLER` **不需要**（鸿蒙应用发普通通知用运行时申请 `notificationManager.requestEnableNotification()`，无需敏感系统权限，但一期 MVP 可完全先不做通知弹窗，权限声明就 `ohos.permission.INTERNET` 一项，最干净）。
- 明确不声明：后台位置、通讯录、麦克风、相机、读写公共存储泛权限。

#### 剪贴板与分享第一期策略
- **MVP 先上剪贴板提示 + 应用内手动贴链接**：在收件箱页（移动端 Web 入口挂载时检测原生 `appInfo.platform`）提供一个小提示条「检测到剪贴板有链接，投入收件箱？」（读取剪贴板用鸿蒙 `pasteboard`——**注意 HarmonyOS NEXT 读取系统剪贴板可能触发系统弹窗提示或需要 `ohos.permission.READ_PASTEBOARD` 受限权限**！为避开受限权限，一期**不做自动读系统剪贴板**，改为在收件箱提供一个明显的「＋ 贴链接投收件箱」输入框/按钮，用户手动粘贴 URL 一键投递 `agent-share` 候选，零权限、全平台一致体验！系统分享面板 `onCreate`/`onNewWant` 接收分享链接作为锦上添花同步开发）。
- 投递分享链接实现：在 TS 侧用 `createGitHubTransport({ ownerRepo, token: credentials.read('github').token, fetchImpl: platform.fetch })` 调 `buildSubmission({ date, task: 'agent-share', batch: 's' + 随机7位小写字母数字, items: [...] }, { forcedSource: 'share' })` → `transport.createImmutableInboxFile(...)` → `facade.syncNow()` 后新候选出现在收件箱。若 `batch` 撞车 `409` 自动换随机 `batch` 重试（最多 3 次）。

#### 签名与真机/模拟器
- 模拟器构建：使用 DevEco 自动签名或模拟器免签安装到本机鸿蒙模拟器（之前会话已在 `127.0.0.1:5555` 跑通过模拟器构建/安装/`hdc` 流程）。实施时**所有模拟器命令显式指定模拟器序列号**，物理手机（`hdc list targets` 中非模拟器序列号）**一律零命令、零触碰**。
- 真机自装（用户自行在 DevEco 点 Run）：源码 `build-profile.json5` 的 `signingConfigs` 保持空数组 `[]`；用户本地 DevEco 自动签名产生的配置写入 gitignored 的 `local.properties` / 本地覆盖文件或由用户 DevEco 界面配置，确保 `git diff` 干净、隐私扫描通过。

### 9.2 第二阶段：Android（Kotlin 原生薄壳）
- 位置：`apps/mobile/android/`（纯 Kotlin + Android Gradle Plugin 工程，不用 Tauri，不用 Rust；Gradle wrapper 不入库二进制 jar 时由本地 Gradle 生成并在文档写明——或采用系统已装 Gradle wrapper 但提交前检查隐私扫描）。`minSdk 26`（Android 8+，对齐 LifeLog 支持面），`compileSdk` 使用本机 SDK 已装版本。
- 与鸿蒙的组件一一对应（桥协议 100% 复用）：

| 能力 | 鸿蒙 ArkWeb 做法 | Android WebView 对应做法 |
| --- | --- | --- |
| 虚拟域加载 | `onInterceptRequest` 从 rawfile 回包 `https://yanjian.local/` | `WebViewClient.shouldInterceptRequest` 拦截 `https://yanjian.local/`，从 `assets/mobile-web/` 读 `WebResourceResponse(mime, 'utf-8', stream)` 并设响应头（`no-store`, `nosniff`, 注意 API 21+ `WebResourceResponse` 带 headers 构造器） |
| 导航白名单 | `onLoadIntercept` | `shouldOverrideUrlLoading`：非 `https://yanjian.local/index.html`（含 hash）取消加载；`https:` 外链 `Intent.ACTION_VIEW` 交系统浏览器 |
| 单方法桥 | `javaScriptProxy` `postMessage` | `webView.addJavascriptInterface(hostBridge, 'YanjianNative')` 暴露 `@JavascriptInterface fun postMessage(raw: String)`（注意 Android JS 接口方法是**在后台线程调用**，回包需 `webView.post { webView.evaluateJavascript(js, null) }` 切回 UI 线程执行！） |
| 回包事件 | `runJavaScript` 派发 CustomEvent | `evaluateJavascript` 派发同一个 `'yanjian-native-result'` CustomEvent |
| 凭证存储 | Asset Store | **Android Keystore** 生成 AES/GCM 对称密钥（KeyGenParameterSpec，不设用户认证强制弹窗以保证后台可用）加密槽位 JSON 后存 `SharedPreferences` 密文与 IV；明文绝不落盘 |
| OAuth 模态窗 | ArkWeb 模态拦截回调前缀 | AppCompat/Material `AlertDialog` 或全屏 `Dialog` 内嵌独立 `WebView`，`shouldOverrideUrlLoading` 同规则拦截 Pages 回调后关闭并回调结果 |
| 分享接收 | Want `onCreate`/`onNewWant` | Activity `intent-filter` 收 `ACTION_SEND`（`text/plain`，`android.intent.action.SEND`）→ 解析 `Intent.EXTRA_TEXT` 中 URL 存原生 pending 队列供 `share.consume` 取出；冷启动/热启动（`onNewIntent`）都覆盖 |
| 网络安全 | 原生 http 禁重定向 | `HttpURLConnection`（`setInstanceFollowRedirects(false)`、超时、响应大小上限）或 OkHttp（若不想引第三方依赖就用 JDK `HttpURLConnection` 零依赖） |
| 混淆/打包 | HAP | 自签 release APK（独立生成 keystore 存本机 `~/.config/yanjian-android/` 或密码管理器，**绝不入仓库**），可挂 GitHub Release |

### 9.3 第三阶段：iOS（Swift 原生薄壳）
- 位置：`apps/mobile/ios/`（纯 SwiftUI/UIKit 工程，不引 CocoaPods/Rust）。建议手写 `project.pbxproj` 太易错——采用 **Xcode 工程源码 + 本地生成脚本**（如 LifeLog 用 XcodeGen，或提交一个最小可维护的 `.xcodeproj` 骨架并在 CI 校验 `plutil`/格式），实施前再定工程生成方式，原则不引入 Rust。
- **关键技术差异（提前写明防止照搬鸿蒙失败）**：
  - `WKURLSchemeHandler` **不支持注册 `http` / `https` scheme**（Apple 明确限制只能注册自定义 scheme）。
  - 两条可选路线（在 M4 开工前用一个小 spike 选定）：
    1. **自定义 scheme `yanjian-app://app/index.html` + `WKURLSchemeHandler` 本地回包**；因为自定义 scheme 下 IndexedDB 持久性在 WKWebView 中不可靠，**存储不用 IndexedDB**，而是给 `LocalStore` 写一个 **TS 原生沙箱文件 JSON 快照适配器**（通过桥把 `LocalSnapshot` JSON 存原生 `Application Support` 目录原子写入，接口完全对接现有 `LocalStore`——只需实现 `open/getSnapshot/transact/reload/subscribe` 等少量方法）。这个适配器同时也可供需要文件备份的端复用。
    2. **App 内嵌 `127.0.0.1` 随机端口本地 HTTP 服务**伺服 `dist-mobile`（https 换成 `http://127.0.0.1:port` 属于 Safari/WKWebView 认可的 secure context，IndexedDB 可用），桥限制只服务本机回环。比维护原生文件 `LocalStore` 多一个本地服务进程但 TS 存储零改动。
  - 桥：原生 `WKScriptMessageHandler` 名 `yanjianNative` + `WKUserScript` shim 成 `window.YanjianNative.postMessage`；回包用 `evaluateJavaScript` 派发同一个 `'yanjian-native-result'` 事件。
  - 凭证：iOS **Keychain**（`SecItemAdd`/`SecItemCopyMatching`/`SecItemDelete`，`kSecAttrAccessibleWhenUnlocked`）；**模拟器构建必须正常带 entitlements 签名**（LifeLog 实测教训：`--no-sign` 会丢模拟器 entitlements 导致 Keychain 返回 `-34018` errSecMissingEntitlement）。
  - OAuth：iOS 优先用 **`ASWebAuthenticationSession`**（苹果审核推荐）；若坚持沿用 Pages `https` 回调而不用自定义 scheme，需评估 Universal Links（`king-ty.github.io` 上挂 `apple-app-site-association`）或单独为 iOS 给网关加窄白名单回调——**留到 M4 独立决策，不影响鸿蒙和 Android 架构**。

---

## 10. 测试方案（延续现有门禁，不拉低覆盖率）

### 10.1 纯 Node 单元测试（进 `npm run test` 与覆盖率门禁）
- `lib/platform/mobile/*` 全部纯 TS、依赖注入（桥句柄、事件总线、计时器由参数传入），在**纯 Node 无 jsdom** 环境单测（符合 `tests/unit` 纯度规则）：
  - `bridge-client.ts`：请求 ID 唯一、`CustomEvent` 匹配 id、超时拒绝并清理监听、重复回包忽略、原生错误码映射、桥缺失/抛异常、`protocolVersion` 不匹配 fail-closed。
  - `credentials.ts`：预读 bootstrap、`remembered:false` 不落原生盘、`save`/`clear` 串行写顺序与并发交错、generation/`isCurrent`/`revision` 同步语义、非法 token 输入拒绝、`observe` 通知。
  - `platform.ts`（fetch 包装）：host 白名单拦截非允许域、3xx 不跟随原样转 `Response`、base64 请求/响应往返编码正确、非 ASCII/二进制安全。
  - `oauth.ts` + `exchangeOAuthCallback` 抽取：正常换码成功、`state` 不匹配拒绝、重复 `code`/`state` 参数拒绝、`error` 回调拒绝、token 含空格/超长拒绝、网关非 JSON/非 200 报错、`ownerRepo` 写连接配置与清理 `OAUTH_FLOW_KEY`、移动端 `oauthFlowRunner` 分支调用顺序。
- 原生工程静态合规单测（参照 LifeLog `android-project.test.mjs`、`harmony-*.test.mjs`）：
  - `harmonyos/entry/src/main/module.json5` 权限数组精确等于允许最小集合（解析 JSON5 注释可用脚本内已有解析或去注释工具，不引新 npm 依赖——本机 npm registry 不稳定，**零新增 npm 依赖**）。
  - `build-profile.json5` `signingConfigs` 为空数组、源码内无硬编码密码/设备 ID/私钥路径。
  - `mobile/index.html` CSP 含 `script-src 'self'` 且不含 `'unsafe-inline'`（script 部分）、不含 `'unsafe-eval'`、不含 `<script>` 内联代码。
  - 虚拟域拦截源码中不存在宽泛放行（如 `startsWith('https://')` 白名单写错）。
- `scripts/check-source-privacy.mjs` 新后缀与签名密码拦截单测。
- 覆盖率目标：新增 TS 代码维持行覆盖 **≥99.5%**、函数 **≥96%** 总门禁；把新模块加入现有 `scripts/coverage-gate.mjs` 自动统计范围（确认 `coverage-gate.mjs` 扫描目录清单是否显式列了子目录——若是硬编码目录列表，把 `lib/platform/mobile` 纳入并在文档更新覆盖基线数值）。
- **网页 OAuth 重构回归**：现有 `tests/unit/` 中 OAuth 测试（`admin-client-oauth-flow.test.mjs` 等）+ 全量 12 套 Playwright E2E（尤其 OAuth callback 链 E2E）必须全绿、数值与覆盖行数不下降，保证网页行为零变化。

### 10.2 模拟器端到端验收（隔离数据）
- **只用专用测试数据仓**：新建临时私有 GitHub 测试仓（或复用此前 QA 用的独立测试仓），**绝不连接、绝不读写正式数据私库**。测试脚本与提示词内置断言测试仓不等于正式私库，且仓库坐标只从环境变量或本机私有配置读取。
- **鸿蒙模拟器**（Mac 已装 DevEco SDK 与模拟器）：
  - 所有 `hdc` / 安装命令显式指定模拟器目标（如 `-t 127.0.0.1:5555` 或启动时的模拟器端口），先核对 `hdc list targets` 确认目标是模拟器而非物理设备。
  - 验证场景清单（真构建 HAP 安装，非 Node 模拟）：
    1. 安装启动，离线冷启动直接显示 App 壳与收件箱框架（断网状态启动不白屏）；
    2. 原生 OAuth 弹窗登录（测试账号/测试 App）→ 回跳被拦截（未请求 Pages 回调页）→ 换 token 成功 → 自动完成首次同步；
    3. 拉入合成测试候选 → 一键忽略带理由 → 私库只新增 `data/decisions`、`data/feedback.json` 等受管文件提交，**`inbox/` 与 `records/` 零误改**；折叠卡、统计页（`#stats`）在 App 内显示正常；
    4. 分享链接 / 「＋ 贴链接」投入 `agent-share` 候选 → 私库新增不可变 `inbox/<date>-agent-share-*.json`，收件箱出现该候选；
    5. 强杀 App 进程重开 → 已同步数据与凭证仍在（Asset Store 生效），Token 不落 WebView `localStorage`（脚本或调试日志校验键名）。
- **Android 模拟器**（阶段 2）：只用显式 `-s emulator-<端口>` 的专用 QA AVD（绝不指定任何物理设备序列号），做对应冒烟脚本（模拟器 `WebView` 真实渲染 + Keystore 真实加解密 + 分享 Intent 拉起测试）。
- **物理手机政策**：**默认全程零命令、零触碰**。需要真机验证时，产出安装包/操作说明交用户在 DevEco/Xcode 中自行安装点击，由用户口头反馈结果（除非用户单次明确书面授权才执行特定设备命令）。

### 10.3 CI 接入
- 现有 `.github/workflows/ci.yml`（Node 22/24 `npm run verify` + `local-first`）：保持快、不被原生构建拖慢。新增内容只把**纯 TS 桥单测、原生工程静态合规单测、`mobile:web:build`（`vite.mobile.config.ts` 构建检查）与 `prepare` dry-run（写到临时目录校验）**纳入 `npm run verify` 或 CI 的一个轻量步骤。
- 原生编译单独建 workflow（如 `.github/workflows/mobile-build.yml`）：`workflow_dispatch` 手动触发 + `paths: ['apps/mobile/**', 'mobile/**', 'lib/platform/mobile/**']` 过滤。Linux runner 可跑 Android debug APK 编译（无需签名证书）；鸿蒙 ArkTS 编译和 iOS 编译受 runner 工具链限制先本地执行并在 `docs/mobile-testing.md`（随实施新增）记录命令与结果，CI 能跑多少如实记录，不把「脚本生成成功」写成「原生编译通过」。

---

## 11. 分发与安装策略（对齐 LifeLog 的诚实边界）

| 端 | 开发/自用安装 | 公开分发（GitHub Release / 商店） |
| --- | --- | --- |
| Web（Pages） | 现有线上 Pages 持续可用（主要网页渠道） | 继续公开发布（已有流程） |
| 鸿蒙 NEXT | DevEco 自动签名 / 本地手动 `.p7b` 调试 profile 装用户自己的登记设备；模拟器正常跑 | **不提供公开通用 HAP 下载**（设备绑定调试包不可公开分发；公开发布 HAP 需华为发布签名与应用市场上架，列为后续非承诺项）。公开仓提供源码、脚本与自装教程 |
| Android（阶段 2） | 本地 debug/release 签名装自用机 | 生成独立 release keystore 自签 **release APK 可挂 GitHub Release 公开下载**（keystore 与密码永不入库；README 附签名 SHA-256 指纹供校验；包名与 Web 数据源解耦） |
| iOS（阶段 3） | 模拟器构建测试无需付费账号（正常签名模拟器包） | 真机/TestFlight 需用户 $99/年 Apple Developer 账号并签名审核；未提供账号前**不提供未签名 ipa，也不声称可公开安装** |

文档与 README 更新规则：
- 新增 `docs/mobile.md`（或扩充本文档落地后转实施手册）：写明各端构建命令、前置工具、签名位置、真机/模拟器安装方法、能力边界（哪些通知/分享已测、哪些未测）。
- 根 `README.md` 与 `README.zh-CN.md` 同步更新（遵循现有中英同步规则），`AGENTS.md` 更新目录归属与移动端硬不变量（虚拟域、桥白名单、Token 不入 WebView storage、私库 `inbox` 不可变等）。
- `TODO.md`（工作区外文件）中「app（只做手机版）」项从「暂缓」改为「进行中」，并注明分期顺序与范围（后续更新，不在代码仓内新建多余文件）。

---

## 12. 分期里程碑与完成判定标准

### M0：共享桥契约 + 移动端构建骨架 + OAuth 纯函数抽取（纯代码与单测，1–2 天量级）
- 产出：`lib/platform/mobile/` 全套 TS 适配器与单测、`mobile/` 入口与 `vite.mobile.config.ts`、`exchangeOAuthCallback` 抽取、`apps/mobile/` 目录与 `.gitignore`/隐私扫描加固、`npm run mobile:web:build` 可产出合规 `dist-mobile`。
- 判定：`npm run verify` 全绿（含 ≥99.5% 行覆盖门禁）、12 套 E2E 全绿、隐私扫描 `--committed` 通过。此阶段不改网关、不碰线上。

### M1：鸿蒙模拟器端到端跑通（第一阶段核心交付）
- 产出：`apps/mobile/harmonyos/` 完整 ArkTS 工程 + `prepare` 脚本集成 + 模拟器自动化冒烟脚本。
- 判定（全部在**专用鸿蒙模拟器 + 独立临时测试私库**完成）：
  - 模拟器安装启动成功、断网冷启动可渲染壳与本地数据；
  - 桥协议 `appInfo`/`credentials`/`oauth`/`http.request`/`openExternal`/`share.consume` 全部工作；
  - 原生 OAuth 弹窗拦截 Pages 回调、换码成功、首次自动同步测试私库成功；
  - 收件箱一键忽略/收录/折叠卡与「统计」页可用，忽略提交不触碰 `inbox/` 与 `records/`；
  - 「＋ 贴链接」投递 `agent-share` 不可变报告成功并回拉显示；
  - 强杀重开后数据与（已勾选记住的）凭证仍在；Token 不出现在 WebView `localStorage`。
- 更新 `docs/testing.md` 如实记录「鸿蒙模拟器实测范围」与未测边界。

### M2：鸿蒙用户自用真机安装（由用户配合）
- 产出：用户真机可装的自签 HAP 安装说明（或用户在 DevEco 一键 Run 指南）。
- 判定：用户在自己的华为手机上完成安装、OAuth 登录、同步正式私库与手机刷收件箱；结果记录到 `docs/testing.md`（区分真机用户自测与模拟器实测）。

### M3：Android 薄壳（Kotlin）+ APK 安装与 Release
- 判定：Android QA 模拟器（显式 `-s emulator-…`）冒烟全过；用户自用手机可装；release 签名 APK 构建与校验脚本就绪（是否挂 GitHub Release 发布新版单独问用户拍板）。

### M4：iOS 薄壳（Swift）+ 模拟器冒烟（真机/TestFlight 视用户账号决定）
- 判定：iOS 模拟器编译与核心桥冒烟通过；真机/TestFlight 仅在用户提供 $99 Apple Developer 账号后另行立项。

---

## 13. 需要用户拍板或确认的默认决策

本文档推荐默认值如下（若用户无额外意见即按此实施）：

1. **仓库内位置**：壳工程放公开仓 `apps/mobile/{harmonyos,android,ios}`，TS 桥放 `lib/platform/mobile/`，移动入口放 `mobile/`，构建产物目录 `dist-mobile/`。
2. **虚拟源域名**：`https://yanjian.local`（仅作 WebView 本地 origin 标识，拦截本地回包、绝不发出真实 DNS 请求）。
3. **OAuth 方案（鸿蒙/Android 一期）**：模态 WebView 拦截现有 `https://king-ty.github.io/Yanjian/auth/callback` + 窄命令 `oauth.exchange` 原生带固定 `Origin: https://king-ty.github.io` 换码——**网关代码/环境变量、GitHub App 回调全部零改动**。
4. **存储方案（鸿蒙/Android 一期）**：本地快照继续用 IndexedDB `web-store.ts`（虚拟 `https://` 源下运行）；Token 凭证用原生安全存储（一期规则：`remembered:false` 只留内存重启重登，`remembered:true` 写原生 Asset Store/Keystore，任何 Token 不进 WebView `localStorage`）。
5. **分享投递落点**：系统分享或 App 内「贴链接」统一投 `task: 'agent-share'`、`source: 'share'` 的收件箱候选（走 `transport.createImmutableInboxFile`），**不直接进正式库**；不自动读系统剪贴板（避开鸿蒙剪贴板权限/弹窗），用手动粘贴输入框保底。
6. **通知一期范围**：一期不上后台定时拉取和代理提醒，只做打开自动同步；二期再申请鸿蒙 `agentreminder` 并走本地 `.p7b` 签名。
7. **签名与私钥存放**：一律放仓库外或 gitignored `apps/mobile/*/signing/`（推荐用户主目录下专用配置目录如 `~/.config/yanjian-signing/`，彻底与仓库隔离）；源码 `signingConfigs` 恒为空数组。
8. **模拟器/测试私库隔离**：所有模拟器自动化只用专用测试私库与显式模拟器序列号；正式数据私库与物理手机不进入自动化脚本。
