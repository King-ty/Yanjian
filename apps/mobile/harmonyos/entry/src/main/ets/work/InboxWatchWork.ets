import WorkSchedulerExtensionAbility from '@ohos.WorkSchedulerExtensionAbility';
import { workScheduler } from '@kit.BackgroundTasksKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { runInboxWatchOnce } from '../host/InboxWatchRunner';

export default class InboxWatchWork extends WorkSchedulerExtensionAbility {
  private async execute(work: workScheduler.WorkInfo): Promise<void> {
    try {
      hilog.info(0, 'YanjianWatch', 'work extension started workId=%{public}s', String(work.workId));
      await runInboxWatchOnce(this.context, false);
    } catch (err) {
      hilog.warn(0, 'YanjianWatch', 'work extension failed %{public}s', String(err));
    } finally {
      try { workScheduler.stopWork(work, false); } catch (_) {}
    }
  }

  onWorkStart(work: workScheduler.WorkInfo): void {
    void this.execute(work);
  }

  onWorkStop(work: workScheduler.WorkInfo): void {
    hilog.info(0, 'YanjianWatch', 'work extension stop workId=%{public}s', String(work.workId));
  }
}
