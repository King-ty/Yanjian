export const zhPlugin = {
  插件语言: '插件语言',
  '插件语言设置仅保存在本 vault 的插件配置中，不写入研笺数据仓库；界面立即生效，命令面板名称重启插件后更新。':
    '插件语言设置仅保存在本 vault 的插件配置中，不写入研笺数据仓库；界面立即生效，命令面板名称重启插件后更新。',
  打开研笺收件箱: '打开研笺收件箱',
  把当前笔记投递到研笺收件箱: '把当前笔记投递到研笺收件箱',
  无法打开右侧边栏: '无法打开右侧边栏',
  '本地 vault 未找到对应笔记，已打开原文链接':
    '本地 vault 未找到对应笔记，已打开原文链接',
  '本地 vault 未找到该笔记（若用 Obsidian Git，请先拉取 vault 或先从网页端推送）':
    '本地 vault 未找到该笔记（若用 Obsidian Git，请先拉取 vault 或先从网页端推送）',
  '请先打开一篇 Markdown 笔记': '请先打开一篇 Markdown 笔记',
  '已投递到研笺收件箱：': '已投递到研笺收件箱：',
  '相同投递已存在（幂等命中）': '相同投递已存在（幂等命中）',
  '投递失败：': '投递失败：',
  研笺收件箱: '研笺收件箱',
  刷新今日: '刷新今日',
  '搜索标题/主题…': '搜索标题/主题…',
  '正在加载本机缓存…': '正在加载本机缓存…',
  '读取失败：': '读取失败：',
  '研笺刷新失败：': '研笺刷新失败：',
  '今日/缓存候选 {{total}} 条 · 待确认 {{pending}} · 显示 {{shown}} 条':
    '今日/缓存候选 {{total}} 条 · 待确认 {{pending}} · 显示 {{shown}} 条',
  '没有匹配的候选。可点「刷新今日」拉取最新投递。':
    '没有匹配的候选。可点「刷新今日」拉取最新投递。',
  '忽略理由（可选）': '忽略理由（可选）',
  原文: '原文',
  '状态：': '状态：',
  ' · 来源 ': ' · 来源 ',
  已收录并同步到私库: '已收录并同步到私库',
  已忽略并同步: '已忽略并同步',
  已恢复候选: '已恢复候选',
  '操作失败已回退界面：': '操作失败已回退界面：',
  研笺收件箱设置: '研笺收件箱设置',
  '保存研笺记录的 GitHub Private 私有仓库名':
    '保存研笺记录的 GitHub Private 私有仓库名',
  '默认 main': '默认 main',
  'GitHub Token（Fine-grained PAT）': 'GitHub Token（Fine-grained PAT）',
  '只授权该数据仓库 Contents: Read and write。Token 保存在本 vault 的插件 data.json 中，请勿将插件 data.json 提交到公开仓库。':
    '只授权该数据仓库 Contents: Read and write。Token 保存在本 vault 的插件 data.json 中，请勿将插件 data.json 提交到公开仓库。',
  测试连接: '测试连接',
  '验证仓库为私有、分支存在且 Token 可读写': '验证仓库为私有、分支存在且 Token 可读写',
  测试并保存: '测试并保存',
  '连接成功：': '连接成功：',
  '连接失败：': '连接失败：',
  '提示：如果 vault 本身通过 Obsidian Git 同步到公开 Git 仓库，请在 .gitignore 中加入 .obsidian/plugins/yanjian-inbox/data.json，避免令牌随 vault 外泄。':
    '提示：如果 vault 本身通过 Obsidian Git 同步到公开 Git 仓库，请在 .gitignore 中加入 .obsidian/plugins/yanjian-inbox/data.json，避免令牌随 vault 外泄。',
} as const;
