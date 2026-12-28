import type { InboxWatchLabels } from '../platform/types.ts';
import type { TrFn } from './index.ts';

export function inboxWatchLabels(tr: TrFn): InboxWatchLabels {
  return {
    title: tr('研笺收件箱有新候选'),
    bodyCount: tr('新增 {n} 条候选，点开同步查看'),
    bodyTitles: tr('新增 {n} 条：'),
  };
}

export function formatWatchBody(
  labels: InboxWatchLabels,
  totalNewItems: number,
  titles: string[],
  includeTitles: boolean,
): string {
  const countStr = String(totalNewItems);
  const body =
    includeTitles && titles.length > 0
      ? labels.bodyTitles.split('{n}').join(countStr) + titles.slice(0, 2).join(', ')
      : labels.bodyCount.split('{n}').join(countStr);
  return body.length > 200 ? body.slice(0, 200) : body;
}
