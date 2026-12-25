import { useRef } from 'react';
import { Download } from 'lucide-react';
import { useController, useControllerState } from '@/hooks/controller-context.tsx';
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
  return (
    <SectionCard title="同步与本地数据">
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={state.autoSyncEnabled}
          onChange={(e) => controller.setAutoSyncEnabled(e.target.checked)}
        />
        启用自动同步（点击合并后后台自动推送，回到前台时自动拉取）
      </label>
      <Field label="研究兴趣 interests.md（Agent 可参考）">
        <InterestsEditor key={state.interests} initial={state.interests} />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="secondary"
          onClick={() => controller.exportLocalBackup()}
        >
          <Download className="h-4 w-4" /> 导出本机备份 JSON（不含 Token）
        </Button>
      </div>
    </SectionCard>
  );
}
