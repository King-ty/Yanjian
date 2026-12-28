import { hasMessageKey } from './index.ts';
import type { MessageKey, TrFn } from './index.ts';
import { REASON_TAGS, reasonParts } from '../domain/feedback.ts';
import type { Category } from '../domain/types.ts';

const REASON_TAG_SET = new Set<string>(REASON_TAGS);

export function categoryLabel(category: string, tr: TrFn): string {
  switch (category as Category) {
    case '论文':
      return tr('论文');
    case '开源':
      return tr('开源');
    case '研究':
      return tr('研究');
    case '新闻':
      return tr('新闻');
    case '兴趣':
      return tr('兴趣');
    case '博客':
      return tr('博客');
    default:
      return category;
  }
}

export function kindLabel(kind: string, tr: TrFn): string {
  if (kind === 'paper') return tr('论文');
  if (kind === 'question') return tr('问题');
  if (kind === 'note') return tr('笔记');
  if (kind === 'idea') return tr('想法');
  return kind;
}

export function kindBadgeLabel(kind: string, tr: TrFn): string {
  if (kind === 'paper') return tr('论');
  if (kind === 'question') return tr('问');
  if (kind === 'note') return tr('记');
  if (kind === 'idea') return tr('想');
  return kind;
}

export function reasonTagLabel(tag: string, tr: TrFn): string {
  if (REASON_TAG_SET.has(tag)) return tr(tag as MessageKey);
  if (
    tag === '未填理由' ||
    tag === '太浅' ||
    tag === '太旧' ||
    tag === '重复' ||
    tag === '不相关'
  ) {
    return tr(tag);
  }
  return tag;
}

export function displayReason(reason: string, tr: TrFn, sep = '、'): string {
  return reasonParts(reason)
    .map((part) => reasonTagLabel(part, tr))
    .join(sep);
}

export function localizeSystemMessage(text: string, tr: TrFn): string {
  if (!text) return text;
  if (hasMessageKey(text)) return tr(text);

  const pats: Array<{
    re: RegExp;
    key: MessageKey;
    names: string[];
  }> = [
    {
      re: /^读取未完成，至少发现 (\d+) 条新候选，保留原进度，下次重试$/,
      key: '读取未完成，至少发现 {{count}} 条新候选，保留原进度，下次重试',
      names: ['count'],
    },
    {
      re: /^本次拉取发现有 (\d+) 条新候选，已发出通知$/,
      key: '本次拉取发现有 {{count}} 条新候选，已发出通知',
      names: ['count'],
    },
    {
      re: /^本次拉取发现有 (\d+) 条新候选（App 正在前台，未弹通知）$/,
      key: '本次拉取发现有 {{count}} 条新候选（App 正在前台，未弹通知）',
      names: ['count'],
    },
    {
      re: /^发现有 (\d+) 条新候选，但未弹出通知（请检查系统通知权限）$/,
      key: '发现有 {{count}} 条新候选，但未弹出通知（请检查系统通知权限）',
      names: ['count'],
    },
    {
      re: /^检查完成（([\s\S]+)）$/,
      key: '检查完成（{{detail}}）',
      names: ['detail'],
    },
    {
      re: /^已开启到点自动检查（每天 ([\s\S]+) 拉取一次，有新候选才通知）$/,
      key: '已开启到点自动检查（每天 {{times}} 拉取一次，有新候选才通知）',
      names: ['times'],
    },
  ];

  for (const p of pats) {
    const m = p.re.exec(text);
    if (m) {
      const values: Record<string, string | number> = {};
      p.names.forEach((name, idx) => {
        const raw = m[idx + 1] ?? '';
        values[name] = name === 'count' ? Number(raw) : raw;
      });
      return tr(p.key, values);
    }
  }
  return text;
}
