import { useState } from 'react';
import { useController } from '@/hooks/controller-context.tsx';
import { useI18n } from '@/hooks/use-i18n.ts';
import { validInterval, type SyncSchedule } from '@/lib/app/sync-schedule.ts';
import { TimePoints } from './time-points.tsx';
import { Field } from '../ui/input.tsx';

export function ScheduleFields() {
  const controller = useController();
  const { tr } = useI18n();
  const schedule = controller.getSyncSchedule();
  const [draft, setDraft] = useState(String(schedule.minutes));
  const [error, setError] = useState('');
  function save(patch: Partial<SyncSchedule>) {
    try {
      controller.setSyncSchedule(patch);
      setError('');
    } catch {
      setError(tr('时间设置保存失败'));
    }
  }
  const valid = /^[0-9]+$/.test(draft) && validInterval(Number(draft));
  return (
    <div className="space-y-2 rounded-xl border border-yj-line p-3 text-sm text-yj-ink">
      <Field label={tr('前台检查间隔（分钟）')}>
        <input
          aria-label={tr('前台检查间隔（分钟）')}
          aria-invalid={!valid}
          type="number"
          inputMode="numeric"
          min={1}
          step={1}
          className="min-h-11 w-28 rounded-lg border border-yj-line bg-yj-surface px-3"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => {
            if (valid && Number(draft) !== schedule.minutes)
              save({ minutes: Number(draft) });
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
        />
      </Field>
      {!valid && <p role="alert">{tr('请输入正整数分钟')}</p>}
      <label className="flex min-h-11 items-center gap-2">
        <input
          type="checkbox"
          checked={schedule.checkRemote}
          onChange={(e) => save({ checkRemote: e.target.checked })}
        />
        {tr('无本地修改时也检查远端')}
      </label>
      <p className="text-xs leading-relaxed text-yj-muted">
        {tr('仅在前台计时。默认有本地修改才联网，远端新增会在下次双向同步时拉取。')}
      </p>
      <label className="flex min-h-11 items-center gap-2">
        <input
          type="checkbox"
          checked={schedule.daily}
          onChange={(e) => save({ daily: e.target.checked })}
        />
        {tr('按每日时间表双向同步')}
      </label>
      {schedule.daily && (
        <>
          {!controller.supportsNotifications && (
            <TimePoints times={schedule.times} change={(times) => save({ times })} />
          )}
          <p className="text-xs leading-relaxed text-yj-muted">
            {controller.supportsNotifications
              ? tr(
                  '使用通知设置中的本机时间。提醒可单独关闭，错过的同步在返回时合并执行。',
                )
              : tr('离开后错过的时间点会在返回时合并同步。')}
          </p>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
