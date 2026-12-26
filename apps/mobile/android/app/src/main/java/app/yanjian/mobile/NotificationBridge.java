package app.yanjian.mobile;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;

import org.json.JSONObject;

import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

public final class NotificationBridge {
    static final String PREFS = "yanjian_notify_prefs";
    static final String CHANNEL_ID = "yanjian_inbox";
    static final String ACTION_DAILY = "app.yanjian.mobile.DAILY_REMINDER";
    static final String ACTION_OPEN_TARGET = "app.yanjian.mobile.OPEN_TARGET";
    static final String EXTRA_TARGET = "targetHash";
    static final int DAILY_REQ = 6201;
    static final int REQ_PERMISSION = 6210;
    private static final int DAILY_NOTIF_ID = 62002;
    private static final String ID_RE = "^[A-Za-z0-9._-]{1,64}$";
    private static final String TARGET_RE = "^#[A-Za-z0-9/_-]{1,60}$";

    private NotificationBridge() {}

    static SharedPreferences prefs(Context ctx) {
        return ctx.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static NotificationManager nm(Context ctx) {
        return (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
    }

    static boolean isNotificationsEnabled(Context ctx) {
        NotificationManager m = nm(ctx);
        return m != null && m.areNotificationsEnabled();
    }

    private static void ensureChannel(Context ctx) {
        NotificationManager m = nm(ctx);
        if (m == null) return;
        NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "研笺收件箱提醒", NotificationManager.IMPORTANCE_DEFAULT);
        ch.setShowBadge(true);
        m.createNotificationChannel(ch);
    }

    private static int idForKey(String key) {
        if ("daily-reminder".equals(key)) return DAILY_NOTIF_ID;
        return 100000 + (Math.floorMod(key.hashCode(), 900000));
    }

    private static PendingIntent dailyPendingIntent(Context ctx, int flags) {
        Intent i = new Intent(ctx, ReminderReceiver.class);
        i.setAction(ACTION_DAILY);
        return PendingIntent.getBroadcast(ctx, DAILY_REQ, i, flags);
    }

    static boolean isDailyScheduled(Context ctx) {
        PendingIntent existing = dailyPendingIntent(ctx, PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE);
        return existing != null && prefs(ctx).getBoolean("dailyEnabled", false);
    }

    static long nextDailyMs(int hour, int minute) {
        java.util.Calendar c = java.util.Calendar.getInstance();
        c.set(java.util.Calendar.HOUR_OF_DAY, hour);
        c.set(java.util.Calendar.MINUTE, minute);
        c.set(java.util.Calendar.SECOND, 0);
        c.set(java.util.Calendar.MILLISECOND, 0);
        long now = System.currentTimeMillis();
        if (c.getTimeInMillis() <= now) c.add(java.util.Calendar.DAY_OF_YEAR, 1);
        return c.getTimeInMillis();
    }

    static void scheduleNextFromPrefs(Context ctx) {
        SharedPreferences p = prefs(ctx);
        if (!p.getBoolean("dailyEnabled", false)) return;
        int hour = p.getInt("dailyHour", 9);
        int minute = p.getInt("dailyMinute", 0);
        long next = nextDailyMs(hour, minute);
        p.edit().putLong("nextMs", next).apply();
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        PendingIntent pi = dailyPendingIntent(ctx, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        if (am != null) am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, pi);
    }

    public static JSONObject status(Context ctx) throws Exception {
        boolean scheduled = isDailyScheduled(ctx);
        JSONObject o = new JSONObject();
        o.put("permissionEnabled", isNotificationsEnabled(ctx));
        o.put("scheduledDaily", scheduled);
        o.put("reminderMode", "alarm");
        o.put("detail", scheduled ? String.valueOf(prefs(ctx).getLong("nextMs", 0)) : "");
        return o;
    }

    private static JSONObject permJson(boolean ok) {
        JSONObject o = new JSONObject();
        try { o.put("permissionEnabled", ok); } catch (Exception ignored) {}
        return o;
    }

    public static CompletableFuture<JSONObject> requestPermission(MainActivity activity) {
        if (Build.VERSION.SDK_INT < 33 || isNotificationsEnabled(activity)) {
            return CompletableFuture.completedFuture(permJson(isNotificationsEnabled(activity)));
        }
        return activity.requestNotifPermission().thenApply(NotificationBridge::permJson);
    }

    static boolean postBasic(Context ctx, String key, String title, String body, String target) {
        if (!isNotificationsEnabled(ctx)) return false;
        ensureChannel(ctx);
        Intent launch = new Intent(ctx, MainActivity.class);
        launch.setAction(ACTION_OPEN_TARGET);
        launch.putExtra(EXTRA_TARGET, target);
        launch.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent contentPi = PendingIntent.getActivity(ctx, idForKey(key), launch, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification n = new Notification.Builder(ctx, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_launcher)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new Notification.BigTextStyle().bigText(body))
            .setAutoCancel(true)
            .setContentIntent(contentPi)
            .build();
        NotificationManager m = nm(ctx);
        if (m == null) return false;
        m.notify(idForKey(key), n);
        return true;
    }

    private static int checkedInt(JSONObject args, String key, int min, int max) throws Exception {
        Object v = args.opt(key);
        if (!(v instanceof Number)) throw new Exception("invalid_args");
        double d = ((Number) v).doubleValue();
        if (d != Math.floor(d) || d < min || d > max) throw new Exception("invalid_args");
        return (int) d;
    }

    public static JSONObject postLocal(Context ctx, JSONObject args) throws Exception {
        Object idObj = args.opt("notifId");
        Object tObj = args.opt("title");
        Object bObj = args.opt("body");
        Object tgObj = args.opt("target");
        if (!(idObj instanceof String) || !(tObj instanceof String) || !(bObj instanceof String) || !(tgObj instanceof String)) throw new Exception("invalid_args");
        String id = (String) idObj, title = ((String) tObj).trim(), body = (String) bObj, target = (String) tgObj;
        if (!id.matches(ID_RE) || title.isEmpty() || title.length() > 80 || body.length() > 240 || !target.matches(TARGET_RE)) throw new Exception("invalid_args");
        boolean posted = postBasic(ctx, id, title, body, target);
        return new JSONObject().put("posted", posted);
    }

    public static JSONObject setDailyReminder(Context ctx, JSONObject args) throws Exception {
        if (!(args.opt("enabled") instanceof Boolean)) throw new Exception("invalid_args");
        boolean enabled = args.getBoolean("enabled");
        int hour = checkedInt(args, "hour", 0, 23);
        int minute = checkedInt(args, "minute", 0, 59);
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am != null) {
            PendingIntent existing = dailyPendingIntent(ctx, PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE);
            if (existing != null) {
                am.cancel(existing);
                existing.cancel();
            }
        }
        prefs(ctx).edit().putBoolean("dailyEnabled", enabled).putInt("dailyHour", hour).putInt("dailyMinute", minute).putLong("nextMs", 0).apply();
        if (enabled) scheduleNextFromPrefs(ctx);
        JSONObject o = new JSONObject();
        o.put("scheduled", isDailyScheduled(ctx));
        o.put("reminderMode", "alarm");
        o.put("detail", enabled ? String.valueOf(prefs(ctx).getLong("nextMs", 0)) : "");
        return o;
    }

    static void fireDailyNotification(Context ctx) {
        SharedPreferences p = prefs(ctx);
        if (!p.getBoolean("dailyEnabled", false)) return;
        postBasic(ctx, "daily-reminder", "研笺每日提醒", "打开研笺快速过目新候选", "#inbox");
        scheduleNextFromPrefs(ctx);
    }
}
