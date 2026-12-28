import { useDemoMode } from './demo-context.tsx';
import { useState } from 'react';
import { bridgeErrorText } from '@/lib/i18n/errors.ts';
import { Trash2 } from 'lucide-react';
import type { RecordEntry, RecordKind } from '@/lib/domain/types.ts';
import { useController } from '@/hooks/controller-context.tsx';
import { useI18n } from '@/hooks/use-i18n.ts';
import { kindLabel } from '@/lib/i18n/labels.ts';
import { QuestionRelations } from './question-relations.tsx';
import { Button } from './ui/button.tsx';
import { Input, Textarea, Field } from './ui/input.tsx';
import { Select } from './ui/select.tsx';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from './ui/dialog.tsx';

export function RecordEditorDialog(props: {
  initial: { record: RecordEntry; isNew: boolean };
  questions: RecordEntry[];
  onClose: () => void;
}) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <DialogContent>
        <EditorBody
          key={props.initial.record.id}
          initial={props.initial}
          questions={props.questions}
          onClose={props.onClose}
        />
      </DialogContent>
    </Dialog>
  );
}

function EditorBody({
  initial,
  questions,
  onClose,
}: {
  initial: { record: RecordEntry; isNew: boolean };
  questions: RecordEntry[];
  onClose: () => void;
}) {
  const controller = useController();
  const demo = useDemoMode();
  const { tr } = useI18n();
  const [rec, setRec] = useState<RecordEntry>(initial.record);
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);

  const save = async () => {
    try {
      await controller.actions.saveRecord(rec);
      onClose();
    } catch (e) {
      setError(bridgeErrorText(e, tr));
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {initial.isNew ? tr('新建正式库记录') : tr('编辑正式库记录')}
        </DialogTitle>
        <DialogDescription>
          {demo.active
            ? tr('改动只保留在演示中。重置或退出后清除。')
            : tr('先保存到本机。连接私库后，可手动同步或开启自动同步。')}
        </DialogDescription>
      </DialogHeader>

      <div className="space-y-3">
        {!initial.isNew && rec.kind === 'question' && (
          <QuestionRelations id={rec.id} title={rec.title} />
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field label={tr('类型（创建后不可改）')}>
            <Select
              value={rec.kind}
              disabled={!initial.isNew}
              onChange={(e) => setRec({ ...rec, kind: e.target.value as RecordKind })}
              className="disabled:bg-yj-soft"
            >
              {(['question', 'paper', 'note', 'idea'] as const).map((k) => (
                <option key={k} value={k}>
                  {kindLabel(k, tr)}
                </option>
              ))}
            </Select>
          </Field>
          <div className="sm:col-span-2">
            <Field label={tr('主题')}>
              <Input
                value={rec.topic}
                onChange={(e) => setRec({ ...rec, topic: e.target.value })}
                maxLength={80}
              />
            </Field>
          </div>
        </div>
        <Field label={tr('标题')}>
          <Input
            value={rec.title}
            onChange={(e) => setRec({ ...rec, title: e.target.value })}
            maxLength={240}
          />
        </Field>
        <Field label={tr('URL（留空或 https://）')}>
          <Input
            value={rec.url}
            onChange={(e) => setRec({ ...rec, url: e.target.value })}
            placeholder="https://"
          />
        </Field>
        <Field label={tr('正文 / 笔记')}>
          <Textarea
            rows={6}
            value={rec.body}
            onChange={(e) => setRec({ ...rec, body: e.target.value })}
            maxLength={30000}
          />
        </Field>
        {questions.length > 0 && (
          <Field label={tr('关联研究问题')}>
            <div className="max-h-36 space-y-1 overflow-y-auto rounded-lg border border-yj-line p-2">
              {questions.map((qu) => (
                <label
                  key={qu.id}
                  className="flex min-h-9 items-center gap-2 text-sm text-yj-ink"
                >
                  <input
                    type="checkbox"
                    checked={rec.links.includes(qu.id)}
                    onChange={(e) =>
                      setRec({
                        ...rec,
                        links: e.target.checked
                          ? [...rec.links, qu.id]
                          : rec.links.filter((x) => x !== qu.id),
                      })
                    }
                  />
                  <span className="truncate">{qu.title}</span>
                </label>
              ))}
            </div>
          </Field>
        )}
        <label className="flex min-h-11 items-center gap-2 text-sm text-yj-ink">
          <input
            type="checkbox"
            checked={rec.starred}
            onChange={(e) => setRec({ ...rec, starred: e.target.checked })}
          />
          {tr('星标收藏')}
        </label>
        {error && (
          <p className="rounded-lg bg-yj-warn-bg p-2 text-sm text-yj-warn">{error}</p>
        )}
      </div>

      <DialogFooter>
        {!initial.isNew && !confirmDelete && (
          <Button
            variant="danger"
            className="mr-auto"
            onClick={() => setConfirmDelete(true)}
          >
            <Trash2 className="h-4 w-4" /> {tr('删除')}
          </Button>
        )}
        {confirmDelete && (
          <Button
            variant="danger"
            className="mr-auto"
            onClick={() => {
              void controller.actions.deleteRecord(rec.id);
              onClose();
            }}
          >
            {tr('确认删除')}
          </Button>
        )}
        <Button variant="secondary" onClick={onClose}>
          {tr('取消')}
        </Button>
        <Button variant="primary" onClick={save}>
          {tr('保存')}
        </Button>
      </DialogFooter>
    </>
  );
}
