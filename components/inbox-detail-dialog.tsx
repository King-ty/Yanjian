import { useState } from 'react';
import { ExternalLink, Star } from 'lucide-react';
import type { CandidateItem, RecordEntry, RecordKind } from '@/lib/domain/types.ts';
import { toErrorMessage } from '@/lib/utils/error.ts';
import { useController } from '@/hooks/controller-context.tsx';
import { Button } from './ui/button.tsx';
import { Input, Field } from './ui/input.tsx';
import { Select } from './ui/select.tsx';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from './ui/dialog.tsx';

const KIND_LABELS: Record<RecordKind, string> = {
  paper: '论文',
  question: '问题',
  note: '笔记',
  idea: '想法',
};

export function InboxDetailDialog(props: {
  detail: CandidateItem | null;
  questions: RecordEntry[];
  zoteroKeyHint: string | null;
  onClose: () => void;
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
}: {
  detail: CandidateItem;
  questions: RecordEntry[];
  zoteroKeyHint: string | null;
  onQuickDismiss: (item: CandidateItem) => void;
  onAccepted: (title: string) => void;
}) {
  const controller = useController();
  const [kind, setKind] = useState<RecordKind>(
    detail.category === '论文' ? 'paper' : 'note',
  );
  const [title, setTitle] = useState(detail.title);
  const [topic, setTopic] = useState(detail.topic);
  const [links, setLinks] = useState<string[]>(() =>
    detail.about && questions.some((q) => q.id === detail.about) ? [detail.about] : [],
  );
  const [error, setError] = useState('');

  const submit = async () => {
    try {
      await controller.actions.accept(detail, { kind, title, topic, links });
      onAccepted(title);
    } catch (err) {
      setError(toErrorMessage(err));
    }
  };

  return (
    <>
      <DialogHeader>
        <div className="text-xs text-yj-muted">
          {detail.category} · {detail.topic} · {detail.date} ·{' '}
          {detail.source || detail.task}
        </div>
        <DialogTitle className="mt-1">{detail.title}</DialogTitle>
        {detail.url && (
          <a
            href={detail.url}
            target="_blank"
            rel="noreferrer noopener"
            className="mt-2 inline-flex items-center gap-1 break-all text-sm text-yj-blue underline"
          >
            {detail.url} <ExternalLink className="h-3.5 w-3.5 shrink-0" />
          </a>
        )}
      </DialogHeader>

      {zoteroKeyHint && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#bfe8d8] bg-[#f0fbf7] px-3 py-2 text-xs text-[#197260]">
          <span>已在你的 Zotero 文库中（推送时会优先关联已有条目，不重复创建）</span>
          <button
            type="button"
            className="min-h-9 font-medium underline"
            onClick={() =>
              controller.openExternalUrl(
                'zotero://select/library/items/' + zoteroKeyHint,
              )
            }
          >
            在 Zotero 中打开
          </button>
        </div>
      )}

      <div className="max-h-[32dvh] overflow-y-auto rounded-xl bg-[#f8faff] p-3 text-sm leading-6 text-yj-ink whitespace-pre-wrap">
        {detail.body}
      </div>

      {detail.folded && detail.folded.length > 1 && (
        <div className="mt-3 space-y-2 rounded-xl border border-yj-line bg-white p-3 text-sm">
          <div className="font-medium text-yj-muted">
            同源合并共 {detail.folded.length}{' '}
            条（收录或忽略将一并结算这组普通候选；交叉评议不受影响）
          </div>
          {detail.folded.slice(1).map((f) => (
            <div key={f.id} className="rounded-lg bg-[#f8faff] p-2.5">
              <div className="text-xs text-yj-muted">
                {f.source} · {f.date}
              </div>
              <div className="font-medium text-yj-ink">{f.title}</div>
              <div className="mt-1 whitespace-pre-wrap text-[#3d4c63]">{f.body}</div>
            </div>
          ))}
        </div>
      )}

      <div className="mt-4 space-y-3 rounded-xl border border-yj-line p-3.5">
        <div className="text-sm font-medium">收录到正式库（可调整字段）</div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field label="记录类型">
            <Select
              value={kind}
              onChange={(e) => setKind(e.target.value as RecordKind)}
            >
              {Object.entries(KIND_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </Select>
          </Field>
          <div className="sm:col-span-2">
            <Field label="主题">
              <Input
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                maxLength={80}
              />
            </Field>
          </div>
        </div>
        <Field label="标题">
          <Input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={240}
          />
        </Field>
        {questions.length > 0 && (
          <Field label="关联研究问题（可多选）">
            <div className="max-h-32 space-y-1 overflow-y-auto rounded-lg border border-yj-line p-2">
              {questions.map((qu) => (
                <label key={qu.id} className="flex min-h-9 items-center gap-2 text-sm">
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
        {error && <p className="text-sm text-yj-warn">{error}</p>}
      </div>

      <DialogFooter>
        {detail.status === 'pending' && (
          <Button
            variant="secondary"
            onClick={() => {
              onQuickDismiss(detail);
            }}
          >
            忽略此候选
          </Button>
        )}
        <Button variant="primary" onClick={submit}>
          <Star className="h-4 w-4" /> 确认收录
        </Button>
      </DialogFooter>
    </>
  );
}
