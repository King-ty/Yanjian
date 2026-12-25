export const names = {paper:'文献', question:'研究问题', note:'笔记', idea:'想法'};
export const titles = {inbox:'收件箱', paper:'文献库', question:'研究问题', note:'研究笔记', idea:'想法', stars:'星标'};
export const initials = {paper:'文', question:'问', note:'记', idea:'想'};
export const views = ['inbox', 'paper', 'question', 'note', 'idea', 'stars'];
export const statusLabels = {pending:'待确认', accepted:'已收录', dismissed:'已忽略'};

const dateFmt = new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Shanghai'});
export const formatDate = iso => dateFmt.format(new Date(iso));

export function el(doc, tag, className = '', text = '') {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== '') node.textContent = text;
  return node;
}

export function safeURL(value) {
  if (typeof value !== 'string' || value.length > 2048 || !value.startsWith('https://')) return false;
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && !u.username && !u.password;
  } catch {
    return false;
  }
}

export function taskLabel(task) {
  if (task === 'start') return '历史精选';
  if (task === 'daily') return '每日速递';
  if (task === 'weekly') return '每周复核';
  if (task && task.startsWith('agent-')) return 'Agent · ' + task.slice(6);
  return task || '';
}
