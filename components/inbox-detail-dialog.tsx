import { useDemoMode } from './demo-context.tsx';
import { useState } from 'react';
import { bridgeErrorText } from '@/lib/i18n/errors.ts';
import { ExternalLink, Star } from 'lucide-react';
import type { CandidateItem, RecordEntry, RecordKind } from '@/lib/domain/types.ts';
import { useController } from '@/hooks/controller-context.tsx';
import { useI18n } from '@/hooks/use-i18n.ts';
import { categoryLabel, kindLabel } from '@/lib/i18n/labels.ts';
import { Button } from './ui/button.tsx';
import { Input, Field, Textarea } from './ui/input.tsx';
import { Select } from './ui/select.tsx';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from './ui/dialog.tsx';

export function InboxDetailDialog(props: {
  detail: CandidateItem | null;
  questions: RecordEntry[];
  zoteroKeyHint: string | null;
  onClose: () => void;
  onOpenRecord?: (id: string) => void;
  onAppended?: (changed: boolean) => void;
  onQuickDismiss: (item: CandidateItem) => void;
  onAccepted: (title: string) => void;
}) {
  const { detail, questions, zoteroKeyHint } = props;
  return (
    <Dialog
      open={!!detail}
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <DialogContent>
        {detail && (
          <DetailBody
            key={detail.id}
            detail={detail}
            questions={questions}
            zoteroKeyHint={zoteroKeyHint}
            onQuickDismiss={props.onQuickDismiss}
            onAccepted={props.onAccepted}
            onOpenRecord={props.onOpenRecord}
            onAppended={props.onAppended}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function DetailBody({
  detail,
  questions,
  zoteroKeyHint,
  onQuickDismiss,
  onAccepted,
  onOpenRecord,
  onAppended,
}: {
  onOpenRecord?: (id: string) => void;
  onAppended?: (changed: boolean) => void;
  detail: CandidateItem;
  questions: RecordEntry[];
  zoteroKeyHint: string | null;
  onQuickDismiss: (item: CandidateItem) => void;
  onAccepted: (title: string) => void;
}) {
  const controller = useController();
  const demo = useDemoMode();
  const { tr } = useI18n();
  const [kind, setKind] = useState<RecordKind>(
    detail.category === '论文' ? 'paper' : 'note',
  );
  const [title, setTitle] = useState(detail.title);
  const [topic, setTopic] = useState(detail.topic);
  const [links, setLinks] = useState<string[]>(() =>
    detail.about && questions.some((q) => q.id === detail.about) ? [detail.about] : [],
  );
  const [error, setError] = useState('');

  const [selectedId, selectSource] = useState(detail.id);
  const selected = detail.folded?.find((f) => f.id === selectedId);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const content = drafts[selectedId] ?? selected?.body ?? detail.body;
  const [saving, setSaving] = useState(false);
  const accepted = detail.status === 'accepted';
  const submit = async () => {
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      if (accepted) {
        const changed = await controller.actions.appendPerspective(
          selected ? { ...detail, ...selected } : detail,
          content,
        );
        onAppended?.(changed);
        return;
      }
      await controller.actions.accept(detail, { kind, title, topic, links });
      onAccepted(title);
    } catch (err) {
      setError(bridgeErrorText(err, tr));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <DialogHeader>
        <div className="text-xs text-yj-muted">
          {categoryLabel(detail.category, tr)} · {detail.topic} · {detail.date} ·{' '}
          {detail.source || detail.task}
        </div>
        <DialogTitle className="mt-1">{detail.title}</DialogTitle>
        {!demo.active && detail.url && (
          <a
            href={detail.url}
            target="_blank"
            rel="noreferrer noopener"
            className="mt-2 inline-flex items-center gap-1 break-all text-sm text-yj-link underline"
          >
            {detail.url} <ExternalLink className="h-3.5 w-3.5 shrink-0" />
          </a>
        )}
      </DialogHeader>

      {zoteroKeyHint && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-yj-success-line bg-yj-success-bg px-3 py-2 text-xs text-yj-success">
          <span>
            {tr('已在你的 Zotero 文库中（推送时会优先关联已有条目，不重复创建）')}
          </span>
          <button
            type="button"
            className="min-h-9 font-medium underline"
            onClick={() =>
              controller.openExternalUrl(
                'zotero://select/library/items/' + zoteroKeyHint,
              )
            }
          >
            {tr('在 Zotero 中打开')}
          </button>
        </div>
      )}

      <div className="max-h-[32dvh] overflow-y-auto rounded-xl bg-yj-soft p-3 text-sm leading-6 text-yj-ink whitespace-pre-wrap">
        {detail.body}
      </div>

      {detail.folded && detail.folded.length > 1 && (
        <div className="mt-3 space-y-2 rounded-xl border border-yj-line bg-yj-surface p-3 text-sm">
          <div className="font-medium text-yj-muted">
            {tr(
              '同篇共 {{count}} 份推荐。收录、忽略和恢复适用于整组，独立评议单独审核。',
              { count: detail.folded.length },
            )}
          </div>
          {detail.folded.slice(1).map((f) => (
            <div key={f.id} className="rounded-lg bg-yj-soft p-2.5">
              <div className="text-xs text-yj-muted">
                {f.source} · {f.date}
              </div>
              <div className="font-medium text-yj-ink">{f.title}</div>
              <div className="mt-1 whitespace-pre-wrap text-yj-body">{f.body}</div>
            </div>
          ))}
        </div>
      )}

      {accepted ? (
        <div className="mt-4 space-y-3">
          {onOpenRecord && (
            <Button variant="secondary" onClick={() => onOpenRecord(detail.recordId)}>
              {tr('查看正式记录')}
            </Button>
          )}
          {detail.folded && detail.folded.length > 1 && (
            <Field label={tr('观点来源')}>
              <Select
                aria-label={tr('观点来源')}
                value={selectedId}
                onChange={(e) => selectSource(e.target.value)}
              >
                {detail.folded.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.source} · {f.date} · {f.title}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field
            label={tr('追加观点或推荐理由')}
            hint={tr('只会在原笔记末尾追加这段文字，并标明来源和推荐日期。')}
          >
            <Textarea
              rows={4}
              value={content}
              maxLength={30000}
              onChange={(e) => setDrafts({ ...drafts, [selectedId]: e.target.value })}
            />
          </Field>
        </div>
      ) : (
        <div className="mt-4 space-y-3 rounded-xl border border-yj-line p-3.5">
          <div className="text-sm font-medium text-yj-ink">
            {tr('收录到正式库（可调整字段）')}
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field label={tr('记录类型')}>
              <Select
                value={kind}
                onChange={(e) => setKind(e.target.value as RecordKind)}
              >
                {(['paper', 'question', 'note', 'idea'] as const).map((k) => (
                  <option key={k} value={k}>
                    {kindLabel(k, tr)}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="sm:col-span-2">
              <Field label={tr('主题')}>
                <Input
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  maxLength={80}
                />
              </Field>
            </div>
          </div>
          <Field label={tr('标题')}>
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={240}
            />
          </Field>
          {questions.length > 0 && (
            <Field label={tr('关联研究问题（可多选）')}>
              <div className="max-h-32 space-y-1 overflow-y-auto rounded-lg border border-yj-line p-2">
                {questions.map((qu) => (
                  <label
                    key={qu.id}
                    className="flex min-h-9 items-center gap-2 text-sm text-yj-ink"
                  >
                    <input
                      type="checkbox"
                      checked={links.includes(qu.id)}
                      onChange={(e) =>
                        setLinks((prev) =>
                          e.target.checked
                            ? [...prev, qu.id]
                            : prev.filter((x) => x !== qu.id),
                        )
                      }
                    />
                    <span className="truncate">{qu.title}</span>
                  </label>
                ))}
              </div>
            </Field>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-yj-warn">
          {error}
        </p>
      )}

      <DialogFooter>
        {detail.status === 'pending' && (
          <Button
            variant="secondary"
            onClick={() => {
              onQuickDismiss(detail);
            }}
          >
            {tr('忽略此候选')}
          </Button>
        )}
        <Button
          variant="primary"
          onClick={submit}
          disabled={saving || (accepted && !content.trim())}
        >
          {accepted ? (
            tr('确认追加')
          ) : (
            <>
              <Star className="h-4 w-4" /> {tr('确认收录')}
            </>
          )}
        </Button>
      </DialogFooter>
    </>
  );
}
