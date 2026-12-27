package app.yanjian.mobile;

import android.app.job.JobParameters;
import android.app.job.JobService;

public final class InboxWatchService extends JobService {
    @Override
    public boolean onStartJob(JobParameters params) {
        Thread t = new Thread(() -> {
            try {
                InboxWatchRunner.runOnce(getApplicationContext(), false);
            } catch (Exception ignored) {
            } finally {
                jobFinished(params, false);
            }
        }, "yanjian-inbox-watch");
        t.start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        return true;
    }
}
