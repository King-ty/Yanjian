import type { zhSettings } from '../zh/settings.ts';

export const enSettings: Record<keyof typeof zhSettings, string> = {
  设置与连接: 'Settings & connections',
  '两种登录方式任选：一键 GitHub 授权，或自行粘贴 Token。令牌只存在你的设备上。':
    'Choose one-click GitHub OAuth or paste a token yourself. Tokens stay only on your device.',
  'GitHub 数据仓库连接': 'GitHub data repo connection',
  '已配置 Token': 'Token configured',
  '未连接（当前为本机模式）': 'Not connected (local mode)',
  '私有数据仓库（owner/repo）': 'Private data repo (owner/repo)',
  分支: 'Branch',
  '方式一：GitHub 一键授权登录': 'Option 1: GitHub one-click OAuth',
  在此浏览器记住令牌: 'Remember token in this browser',
  '通过研笺的极小兼容层完成 OAuth 换码（兼容层不保存你的 token）。需要填写兼容网关地址。':
    'OAuth code exchange goes through Yanjian’s slim gateway (which never stores your token). Gateway URL required.',
  '兼容网关地址（OAuth 换码与 Agent 投递口）':
    'Gateway URL (OAuth exchange & agent API)',
  '使用 GitHub 一键登录': 'Sign in with GitHub',
  '方式二：粘贴 Fine-grained Token': 'Option 2: Paste a Fine-grained Token',
  '记住令牌（不勾则仅本次标签页会话保留）':
    'Remember token (uncheck for this tab session only)',
  访问令牌: 'Access token',
  '验证中…': 'Verifying…',
  验证并保存连接: 'Verify & save connection',
  '已验证仓库权限并连接成功！': 'Repo access verified and connected!',
  '最近同步：': 'Last sync: ',
  尚未同步: 'Never synced',
  '断开并清除本机 Token': 'Disconnect & clear local token',
  'GitHub 令牌（PAT）配置教程': 'GitHub token (PAT) setup guide',
  新建仓库: 'New repository',
  打开令牌页: 'Open token page',
  '权限只勾 Contents → Read and write；其余权限保持默认。':
    'Grant only Contents → Read and write; leave other permissions at default.',
  '有效期建议先选 30–90 天，到期后在此页换新令牌即可。':
    'Choose a 30–90 day expiry to start; replace it here before it expires.',
  'Repository access 选 Only select repositories，只勾选你的数据仓库。':
    'Set Repository access to Only select repositories and select only your data repo.',
  'Agent 接入与口令管理': 'Agent setup & tokens',
  刷新列表: 'Refresh list',
  '外部 Agent（ChatGPT、Kimi、Claude 等）拿这个口令通过极小兼容网关读今天的推荐白板、查重并投递候选。口令只能写候选收件箱，永远不能写你的正式库。生成后请立即复制保存，之后只显示元数据不再显示原文。':
    'External agents (ChatGPT, Kimi, Claude, etc.) use these tokens via the slim gateway to read today’s shared inbox, check duplicates and submit candidates. Tokens can only write to candidate inbox, never your library. Copy and save immediately after minting; later only metadata is shown.',
  '绑定 Agent 标识（slug）': 'Bound agent slug',
  '1–24 位小写字母、数字或短横线': '1–24 lowercase letters, digits or hyphens',
  有效期: 'Expiry',
  '{{days}} 天': '{{days}} days',
  生成新口令: 'Mint new token',
  '先在上方「GitHub 数据仓库连接」里填好网关地址并登录/保存 GitHub Token，即可在这里直接签发口令。':
    'Set the gateway URL and sign in or save a GitHub token in GitHub data repo connection above first to mint tokens here.',
  '口令已生成（绑定 {{agent}}，{{date}} 到期）——请立即保存：':
    'Token minted (bound to {{agent}}, expires {{date}}) — save it now:',
  已复制口令: 'Token copied',
  复制口令: 'Copy token',
  已复制接入说明: 'Setup guide copied',
  '复制完整接入说明发给 AI': 'Copy full setup prompt for AI',
  '浏览器限制了自动复制，请手动选中口令复制，或查看下方手动接入说明。':
    'Browser blocked automatic copy. Select and copy the token manually, or view the setup guide below.',
  手动查看接入说明文本: 'View setup prompt text manually',
  '{{date}} 到期': 'expires {{date}}',
  长期有效: 'No expiry',
  处理中: 'Working…',
  吊销: 'Revoke',
  'Zotero 直连推送': 'Zotero direct push',
  'Key 已保存在本机': 'Key saved locally',
  '未配置 Key': 'Key not configured',
  'Zotero 设置页': 'Zotero settings page',
  'Zotero 用户 ID（数字）': 'Zotero user ID (numeric)',
  '默认收藏夹（下拉选择）': 'Default collection (dropdown)',
  '整个文库（不指定收藏夹）': 'Entire library (no collection)',
  验证后自动出现下拉选项: 'Dropdown appears after verification',
  'Zotero API Key': 'Zotero API Key',
  '已保存（重新输入可替换）': 'Saved (enter to replace)',
  '记住 Key': 'Remember key',
  '已读取 {{count}} 个收藏夹，请在下拉框选择默认收藏夹。':
    'Loaded {{count}} collections. Choose a default collection in the dropdown.',
  'Zotero 连接成功（读取到 {{count}} 个收藏夹，可在下拉框选择默认收藏夹）。':
    'Connected to Zotero (loaded {{count}} collections; choose a default in the dropdown).',
  '验证并保存 Zotero 配置': 'Verify & save Zotero config',
  读取收藏夹下拉列表: 'Load collections dropdown',
  '收录候选后自动推送到 Zotero': 'Auto-push to Zotero after accepting a candidate',
  '清除本机 Key': 'Clear local key',
  'Obsidian 仓库同步': 'Obsidian vault sync',
  'Vault 仓库（owner/repo）': 'Vault repo (owner/repo)',
  仓库内目录: 'Repo directory',
  'Obsidian Vault 名称（用于 obsidian:// 拉起）':
    'Obsidian vault name (for obsidian:// deep links)',
  'Vault 专用 Fine-grained Token（仅授权 vault 仓库；与数据仓库同库可留空复用）':
    'Vault-specific Fine-grained token (vault repo only; leave blank to reuse if same repo as data repo)',
  '已保存（输入可替换）': 'Saved (enter to replace)',
  可选: 'Optional',
  '记住 Token': 'Remember token',
  '保存 Obsidian 配置': 'Save Obsidian config',
  '保存中…': 'Saving…',
  'Obsidian vault 仓库必须是私有仓库': 'Obsidian vault repo must be private',
  'Obsidian 配置已保存。': 'Obsidian config saved.',
  通知与定时拉取: 'Notifications & scheduled pull',
  '系统通知权限：': 'System notification permission: ',
  已开启: 'Enabled',
  未开启: 'Disabled',
  '请求中…': 'Requesting…',
  开启通知权限: 'Enable notifications',
  定时拉取新候选: 'Scheduled inbox check',
  '每天到点自动拉取新候选（有新才弹通知，没新不打扰）':
    'Pull new candidates at scheduled times daily (notify only when new items exist)',
  '每天拉取时间点（本机时间）': 'Daily pull times (local time)',
  '推送时间点{{n}}': 'Pull time point {{n}}',
  '删除时间点{{n}}': 'Remove time point {{n}}',
  添加时间点: 'Add time point',
  '正在拉取…': 'Pulling…',
  立即拉取一次: 'Check inbox now',
  通知显示标题: 'Show titles in notifications',
  '允许在通知正文显示候选标题（默认关闭以保护锁屏隐私）':
    'Include candidate titles in notification body (off by default for lock-screen privacy)',
  '定时拉取状态：': 'Schedule status: ',
  当前平台不支持: 'Not supported on this platform',
  '已排 {{count}} 个时间点': '{{count}} time points scheduled',
  '下次触发：': 'Next trigger: ',
  ' · 原生模式：': ' · Native mode: ',
  未查询: 'Not queried',
  '上次拉取：': 'Last pull: ',
  '原生详情：': 'Native detail: ',
  时间设置已保存: 'Time settings saved',
  时间设置保存失败: 'Failed to save time settings',
  已开启系统通知权限: 'System notification permission enabled',
  '系统通知权限未开启，可在系统设置中允许研笺通知':
    'Notification permission not enabled; allow Yanjian notifications in system settings',
  请求通知权限失败: 'Failed to request notification permission',
  立即检查失败: 'Check now failed',
  'iOS 系统限制普通 App 在后台定时联网拉取，本地通知到点也不会触发代码拉数据；做到「到点拉取有新才通知」需要服务端远程推送（当前未实现）。打开 App 或回前台仍会自动同步，且不弹多余的前台横幅。':
    'iOS does not allow ordinary apps to run timed network pulls in background, and local notifications do not run code to fetch data. Pull-on-schedule with notify-only-on-new requires server push (not implemented). Opening or returning to the app still auto-syncs without extra foreground banners.',
  '只在设定的时间点去拉取私库，拉到新候选才弹通知；默认只显示数量，不频繁轮询。Android 由系统闹钟触发后台拉取（App 关闭也可执行）；鸿蒙在 App 存活时到点精确拉取，并配合系统后台任务窗口兜底，重开 App 会自动补查错过的检查。':
    'Only pulls the private repo at your chosen times and notifies only when new candidates exist; count-only by default with no frequent polling. Android uses system alarms plus one-shot background jobs (works when app closed); HarmonyOS uses in-process timers plus a system WorkScheduler fallback window and catches up missed checks on reopen.',
  同步与本地数据: 'Sync & local data',
  '启用自动同步（点击合并后后台自动推送，回到前台时自动拉取）':
    'Enable auto-sync (push in background after local edits, pull when returning to foreground)',
  '研究兴趣 interests.md（Agent 可参考）':
    'Research interests (interests.md, readable by agents)',
  '导出本机备份 JSON（不含 Token）': 'Export local backup JSON (no tokens)',
  '本次拉取完成：暂无新候选，未发通知':
    'Check complete: no new candidates, no notification sent',
  '已建立初始基线，后续到点有新候选才会通知':
    'Initial baseline created; only future new candidates trigger notifications',
  '尚未登录 GitHub 或未配置数据仓库，已跳过本次拉取':
    'Skipped: not signed in to GitHub or data repo not configured',
  '自动拉取未开启，本次为手动触发': 'Scheduled pull disabled; manual check completed',
  当前平台不支持客户端到点定时拉取:
    'This platform does not support client-side scheduled background pulls',
  当前平台不支持到点自动拉取:
    'This platform does not support scheduled automatic pulls',
  '暂时无法读取凭据（设备可能处于锁屏状态），下次检查重试':
    'Credentials temporarily unavailable (device may be locked); will retry next check',
  '拉取远端候选列表失败，下次检查重试':
    'Failed to fetch remote candidate list; will retry next check',
  系统通知权限已开启: 'System notification permission enabled',
  系统通知权限未开启: 'System notification permission not enabled',
  已关闭到点自动检查: 'Scheduled checks turned off',
  研笺收件箱有新候选: 'New Yanjian inbox candidates',
  '新增 {n} 条候选，点开同步查看': '{n} new candidates — tap to review',
  '新增 {n} 条：': '{n} new: ',
  '本次拉取发现有 {{count}} 条新候选，已发出通知':
    'New candidates found: {{count}}. Notification sent.',
  '本次拉取发现有 {{count}} 条新候选（App 正在前台，未弹通知）':
    'New candidates found: {{count}} (app in foreground, notification suppressed)',
  '发现有 {{count}} 条新候选，但未弹出通知（请检查系统通知权限）':
    'Found {{count}} new candidates, but notification blocked (check notification permission)',
  '检查完成（{{detail}}）': 'Check complete ({{detail}})',
  '已开启到点自动检查（每天 {{times}} 拉取一次，有新候选才通知）':
    'Scheduled check enabled (daily at {{times}}, notify only on new candidates)',
  '准备一个 Private 私有数据仓库（用于保存你的研究记录，绝不要公开）：':
    'Prepare a Private GitHub repo (stores your research records — never make it public):',
  '创建 Fine-grained token：': 'Create a Fine-grained token:',
  '粘贴到上方令牌框保存。令牌只存在你自己的浏览器里，不会写入 Git 文件、日志或备份。':
    'Paste it into the token field above and save. The token stays only in your browser and is never written to Git files, logs or backups.',
  '推送目标为 Obsidian vault 对应的 GitHub 私有仓库，只会写入/覆盖带匹配':
    'Push target is the private GitHub repo behind your Obsidian vault; only Markdown files with a matching',
  '的 Markdown 文件。': 'are written or overwritten.',
  '浏览器直接请求 api.zotero.org（CORS 已实测放行），Key 不经过服务器也不写入 Git。用户 ID 可在':
    'Browser requests api.zotero.org directly (CORS verified); keys never pass through a server or get written to Git. Find your user ID on the',
  '查看并创建 API Key。': 'to view and create an API key.',
  '用仅限所选私库的个人令牌直连 GitHub，或在本机离线使用。':
    'Connect directly to GitHub with a token limited to your private repository, or work offline.',
  '个人访问令牌（Fine-grained Token）': 'Fine-grained personal access token',
  '高级设置 · 个人网关、OAuth 与 Agent 口令':
    'Advanced · Personal gateway, OAuth & agent tokens',
  '仅启用你自己部署的网关。管理 Agent 口令时会将当前 GitHub 令牌发送到该地址。停用不会吊销已签发的口令。':
    'Only enable your own gateway. Managing agent tokens sends your current GitHub token to this address. Disabling the gateway leaves issued tokens valid.',
  停用网关: 'Disable gateway',
  确认地址并启用网关: 'Confirm address and enable gateway',
  '每个私库和分支独立保存。未关联的旧版缓存保留在本机，可切回查看和导出。':
    'Each repository and branch has separate storage. You can return to unlinked data on this device to inspect and export it.',
  '断开 GitHub 并打开本机资料': 'Disconnect GitHub and open local data',
  工作区已切换: 'The workspace has changed.',
  '登录或粘贴令牌前，请阅读隐私政策：令牌只保存在你的设备本地，除你主动发起的同步与外部集成请求外不会发送给开发者。':
    'Before signing in or pasting a token, please review our Privacy Policy: tokens stay on your device and are only sent to GitHub or integrations you explicitly configure.',
  隐私政策: 'Privacy Policy',
  'Zotero 推送方式': 'Zotero delivery',
  '仅应用于本机当前工作区的新收录。切换方式会取消尚未发送的自动任务，失败后可手动重试。':
    'Applies to new accepts in this workspace on this device. Changing modes cancels unsent automatic pushes. Retry failures manually.',
  '对应版本同步到 GitHub 后推送': 'After this version syncs to GitHub',
  收录后立即推送: 'Immediately after acceptance',
  '完全手动，单篇或批量': 'Manual only, single or batch',
  无效的推送模式: 'Invalid delivery mode',
  推送已取消: 'Push canceled',
  '推送所选 {{count}} 篇到 Zotero': 'Send {{count}} selected to Zotero',
  取消选择: 'Cancel selection',
  '批量推送到 Zotero': 'Send a batch to Zotero',
  '选择 {{title}}': 'Select {{title}}',
  'Zotero 已完成 {{sent}} / {{total}} 篇': 'Zotero processed {{sent}} of {{total}}',
  '已撤销研笺收录，Zotero 条目已保留':
    'Removed from Yanjian. Your Zotero item was kept.',
  '已撤销研笺收录，无法确认 Zotero 写入结果，请在 Zotero 核对':
    'Removed from Yanjian. The write could not be confirmed. Please check Zotero.',
  '已取消尚未发送的 Zotero 推送': 'Canceled the unsent Zotero push.',
  '已撤销研笺收录，正在核实 Zotero 写入结果':
    'Removed from Yanjian. Checking the outcome in Zotero.',
  '备份失败，请检查文件大小、存储空间、保存权限和资料内容。':
    'Backup failed. Check file size, free space, write access and the contents.',
  创建本机快照: 'Create local snapshot',
  收起历史快照: 'Hide history',
  查看历史快照: 'View snapshot history',
  '无法处理快照，请检查本机可用空间并重试。':
    'Could not process the snapshot. Check available space and try again.',
  '历史快照只保存在本机，清除站点数据前请另行导出。':
    'Snapshots stay on this device. Export a copy before clearing site data.',
  暂无本机快照: 'No local snapshots yet',
  定期快照: 'Periodic',
  手动快照: 'Manual',
  操作前快照: 'Before changes',
  '{{count}} 条记录 · {{size}} KB': '{{count}} records · {{size}} KB',
  导出此快照: 'Export snapshot',
  本机快照已不存在: 'The local snapshot is no longer available.',
  恢复此快照: 'Restore snapshot',
  旧版或不完整备份只支持合并: 'Older or partial backups can only be merged.',
  备份归属与当前工作区不符: 'This backup belongs to a different repository or branch.',
  '同名报告内容不同，请先核对原文件':
    'Two reports share a path but have different content. Check the source files first.',
  '资料有变化，已重新计算差异，请再次核对。':
    'Your data changed. Review the updated preview before confirming again.',
  '恢复未完成，请核对同步状态和本机空间后重新预览。':
    'Restore could not finish. Check sync status and available space before previewing again.',
  '无法预览，请检查备份格式、校验值和大小。':
    'Cannot preview this backup. Check its format, checksum and size.',
  从备份恢复: 'Restore a backup',
  本机快照: 'Local snapshot',
  选择备份文件: 'Select a backup file',
  合并到本机: 'Merge locally',
  替换本机资料: 'Replace local data',
  '未记录来源仓库，请核对当前工作区。':
    'Source repository unknown. Check the current workspace.',
  正式资料: 'Library records',
  投递报告: 'Reports',
  审核记录: 'Decisions',
  别名映射: 'Aliases',
  删除标记: 'Deletion markers',
  '新增 {{added}} · 不同 {{changed}} · 仅本机 {{onlyHere}}':
    'New {{added}} · Different {{changed}} · Local only {{onlyHere}}',
  '研究兴趣或外部库设置有变化。': 'Interests or integration settings differ.',
  '备份待同步 {{pending}} · 恢复后冲突 {{count}}':
    'Pending in backup {{pending}} · Conflicts after restore {{count}}',
  '仅本机的内容将从当前工作区移除。':
    'Items found only on this device will be removed from the current workspace.',
  '保留仅本机的内容，有冲突时请手动选择。':
    'Local-only items are kept. Review conflicts manually.',
  '先保存操作前快照。恢复会断开连接、关闭自动同步并清空外部推送队列和撤销历史。请在本机核对后再重新连接。':
    'First a safety snapshot is saved. Restore disconnects services, turns off auto sync and clears delivery queues and undo history. Check the local result before reconnecting.',
  确认恢复到本机: 'Confirm local restore',
  预览恢复差异: 'Preview changes',
  '已恢复到本机，尚未上传。': 'Restored locally. Nothing uploaded.',
  完成核对: 'Finish review',
  '读取未完成，至少发现 {{count}} 条新候选，保留原进度，下次重试':
    'Incomplete check. Found at least {{count}} new candidates. The last successful checkpoint is kept for retry.',
  '已有私库可直接填写。新建时勾选 Private，建议添加 README，记下仓库全名和默认分支。研笺不会代建仓库。':
    'Use an existing private repository or create one yourself. Choose Private, add a README and note the full name and default branch.',
  '填入私库、分支及令牌。验证后同步已有资料，缺少的研笺文件会自动初始化。空仓库需另行确认首次提交。':
    'Enter the repository, branch and token. Verification syncs existing data and adds missing Yanjian files. An empty repository requires confirmation before its first commit.',
  '同步完成后即可使用收件箱。Agent 和外部推送可稍后配置。':
    'After sync, open the inbox. Agents and external delivery are optional.',
  继续仅在本机使用: 'Continue on this device only',
  已保存授权: 'Authorization saved',
  已初始化资料结构: 'Data files initialized',
  正在初始化资料结构: 'Initializing data files',
  资料初始化未完成: 'Data initialization incomplete',
  已识别已有分支: 'Existing branch found',
  等待核对资料结构: 'Waiting to check data files',
  首次同步已完成: 'Initial sync complete',
  正在首次同步: 'Running initial sync',
  '首次同步失败，授权已保留': 'Initial sync failed. Authorization retained.',
  '进入收件箱，稍后配置 Agent': 'Open inbox and set up agents later',
  '仅同步你选择的私库和分支。首次同步会补全缺少的研笺文件。':
    'Only the selected private repository and branch will sync. Initial sync adds missing Yanjian files.',
  '此私库没有分支。确认后仅在所选默认分支创建首个研笺文件，再开始同步。':
    'This private repository has no branches. Confirm to create the first file on the selected default branch, then sync.',
  初始化所选空私库: 'Initialize this empty repository',
  重试资料初始化: 'Retry initialization',
  重试首次同步: 'Retry initial sync',
  '请核对私库名称、分支和令牌权限':
    'Check your private repository name, branch and token permissions.',
  '目标仓库或分支已变更，请重新验证': 'The repository or branch changed. Verify again.',
  '未能确认初始化结果，请重新验证仓库':
    'Could not confirm initialization. Verify your repository again.',
  'GitHub 令牌权限不足（需要数据仓库 Contents 读写权限）':
    'Give your token Contents read and write access for this repository.',
  '该 Token 对此仓库只有读取权限，请使用具备 Contents 读写权限的 Fine-grained Token':
    'This token has read-only access. Use a fine-grained token with Contents read and write access.',
};
