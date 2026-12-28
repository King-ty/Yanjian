import type { zhPlugin } from '../zh/plugin.ts';

export const enPlugin: Record<keyof typeof zhPlugin, string> = {
  插件语言: 'Plugin language',
  '插件语言设置仅保存在本 vault 的插件配置中，不写入研笺数据仓库；界面立即生效，命令面板名称重启插件后更新。':
    'Plugin language is saved only in this vault’s plugin data.json and never written to your Yanjian data repo. UI updates immediately; command palette names update after plugin reload.',
  打开研笺收件箱: 'Open Yanjian Inbox',
  把当前笔记投递到研笺收件箱: 'Submit current note to Yanjian inbox',
  无法打开右侧边栏: 'Cannot open right sidebar',
  '本地 vault 未找到对应笔记，已打开原文链接':
    'Note not found in local vault; opened original link instead',
  '本地 vault 未找到该笔记（若用 Obsidian Git，请先拉取 vault 或先从网页端推送）':
    'Note not found in local vault (if using Obsidian Git, pull the vault first or push from web first)',
  '请先打开一篇 Markdown 笔记': 'Open a Markdown note first',
  '已投递到研笺收件箱：': 'Submitted to Yanjian inbox: ',
  '相同投递已存在（幂等命中）': 'Identical submission already exists (idempotent hit)',
  '投递失败：': 'Submit failed: ',
  研笺收件箱: 'Yanjian Inbox',
  刷新今日: 'Refresh today',
  '搜索标题/主题…': 'Search title/topic…',
  '正在加载本机缓存…': 'Loading local cache…',
  '读取失败：': 'Read failed: ',
  '研笺刷新失败：': 'Yanjian refresh failed: ',
  '今日/缓存候选 {{total}} 条 · 待确认 {{pending}} · 显示 {{shown}} 条':
    'Cached candidates: {{total}} · Pending: {{pending}} · Showing: {{shown}}',
  '没有匹配的候选。可点「刷新今日」拉取最新投递。':
    'No matching candidates. Click Refresh today to pull latest submissions.',
  '忽略理由（可选）': 'Dismiss reason (optional)',
  原文: 'Original',
  '状态：': 'Status: ',
  ' · 来源 ': ' · Source ',
  已收录并同步到私库: 'Accepted and synced to private repo',
  已忽略并同步: 'Dismissed and synced',
  已恢复候选: 'Candidate restored',
  '操作失败已回退界面：': 'Action failed, UI rolled back: ',
  研笺收件箱设置: 'Yanjian Inbox Settings',
  '保存研笺记录的 GitHub Private 私有仓库名':
    'GitHub Private repository name storing Yanjian records',
  '默认 main': 'Default main',
  'GitHub Token（Fine-grained PAT）': 'GitHub Token (Fine-grained PAT)',
  '只授权该数据仓库 Contents: Read and write。Token 保存在本 vault 的插件 data.json 中，请勿将插件 data.json 提交到公开仓库。':
    'Grant only Contents: Read and write on this data repo. Token is saved in plugin data.json in this vault — never commit plugin data.json to a public repository.',
  测试连接: 'Test connection',
  '验证仓库为私有、分支存在且 Token 可读写':
    'Verify repo is private, branch exists and token can read/write',
  测试并保存: 'Test & save',
  '连接成功：': 'Connected: ',
  '连接失败：': 'Connection failed: ',
  '提示：如果 vault 本身通过 Obsidian Git 同步到公开 Git 仓库，请在 .gitignore 中加入 .obsidian/plugins/yanjian-inbox/data.json，避免令牌随 vault 外泄。':
    'Tip: if this vault syncs to a public Git repo via Obsidian Git, add .obsidian/plugins/yanjian-inbox/data.json to .gitignore so tokens never leak with the vault.',
  '工作区已切换，请刷新后重试': 'Workspace changed. Refresh and try again.',
};
