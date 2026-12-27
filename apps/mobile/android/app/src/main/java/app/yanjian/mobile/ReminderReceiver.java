package app.yanjian.mobile;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public final class ReminderReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        if (Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction())) {
            try {
                NotificationBridge.rescheduleFromPrefs(context);
            } catch (Exception e) {
                android.util.Log.w("YanjianWatch", "boot rearm failed: " + e.getMessage());
            }
        }
    }
}
