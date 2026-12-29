import { ScheduleFields } from './schedule-fields.tsx';
import { HistorySection } from './history-section.tsx';
import { useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { useController, useControllerState } from '@/hooks/controller-context.tsx';
import { useI18n } from '@/hooks/use-i18n.ts';
import { Button } from '../ui/button.tsx';
import { Textarea, Field } from '../ui/input.tsx';
import { SectionCard } from '../ui/section-card.tsx';

function InterestsEditor({ initial }: { initial: string }) {
  const controller = useController();
  const dirtyRef = useRef(false);
  return (
    <Textarea
      rows={4}
      defaultValue={initial}
      onChange={() => {
        dirtyRef.current = true;
      }}
      onBlur={(e) => {
        if (!dirtyRef.current) return;
        dirtyRef.current = false;
        void controller.actions.saveInterests(e.target.value);
      }}
    />
  );
}

export function SyncSection() {
  const controller = useController();
  const state = useControllerState();
  const [failed, setFailed] = useState(false);
  const [exporting, setExporting] = useState(false);
  const { tr } = useI18n();
  return (
    <SectionCard title={tr('同步与本地数据')}>
      <label className="flex min-h-11 items-center gap-2 text-sm text-yj-ink">
        <input
          type="checkbox"
          checked={state.autoSyncEnabled}
          onChange={(e) => controller.setAutoSyncEnabled(e.target.checked)}
        />
        {tr('启用自动同步（打开或返回时同步，离开时有修改才同步）')}
      </label>
      {state.autoSyncEnabled && <ScheduleFields />}
      {state.workspaceKey && (
        <div className="space-y-2 text-xs text-yj-muted">
          <p>
            {tr(
              '每个私库和分支独立保存。未关联的旧版缓存保留在本机，可切回查看和导出。',
            )}
          </p>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void controller.openLocalWorkspace()}
          >
            {tr('断开 GitHub 并打开本机资料')}
          </Button>
        </div>
      )}
      <Field label={tr('研究兴趣 interests.md（Agent 可参考）')}>
        <InterestsEditor key={state.interests} initial={state.interests} />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="secondary"
          disabled={exporting}
          aria-busy={exporting}
          onClick={async () => {
            setExporting(true);
            setFailed(false);
            try {
              await controller.exportLocalBackup();
            } catch {
              setFailed(true);
            } finally {
              setExporting(false);
            }
          }}
        >
          <Download className="h-4 w-4" /> {tr('导出本机备份 JSON（不含 Token）')}
        </Button>
      </div>
      {failed && (
        <p role="alert">
          {tr('备份失败，请检查文件大小、存储空间、保存权限和资料内容。')}
        </p>
      )}
      <HistorySection key={state.workspaceKey} />
    </SectionCard>
  );
}
