package app.yanjian.mobile;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public final class ReminderReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || intent.getAction() == null) return;
        String action = intent.getAction();
        try {
            if (NotificationBridge.ACTION_CHECK_TIME.equals(action)) {
                int idx = intent.getIntExtra(NotificationBridge.EXTRA_TIME_INDEX, -1);
                if (idx >= 0) {
                    // Only re-arm THIS time slot for tomorrow — never disturb other slots.
                    NotificationBridge.scheduleSingleTimeFromPrefs(context, idx);
                } else {
                    NotificationBridge.scheduleTimesFromPrefs(context);
                }
                NotificationBridge.scheduleImmediateCheckJob(context);
            } else if (Intent.ACTION_BOOT_COMPLETED.equals(action)) {
                NotificationBridge.scheduleTimesFromPrefs(context);
            }
        } catch (Exception e) {
            android.util.Log.w("YanjianWatch", "alarm handling failed: " + e.getMessage());
        }
    }
}
