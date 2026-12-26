package app.yanjian.mobile;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public final class ReminderReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        if (Intent.ACTION_BOOT_COMPLETED.equals(action)) {
            NotificationBridge.scheduleNextFromPrefs(context);
        } else if (NotificationBridge.ACTION_DAILY.equals(action)) {
            NotificationBridge.fireDailyNotification(context);
        }
    }
}
