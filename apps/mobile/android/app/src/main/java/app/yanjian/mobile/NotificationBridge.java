package app.yanjian.mobile;

import android.app.job.JobInfo;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;

import org.json.JSONObject;

import java.util.List;
import java.util.concurrent.CompletableFuture;

public final class NotificationBridge {
    static final String PREFS = "yanjian_notify_prefs";
    static final String CHANNEL_ID = "yanjian_inbox";
    static final String ACTION_OPEN_TARGET = "app.yanjian.mobile.OPEN_TARGET";
    static final String EXTRA_TARGET = "targetHash";
    static final int WATCH_JOB_ID = 6201;
    static final int REQ_PERMISSION = 6210;
    private static final String ID_RE = "^[A-Za-z0-9._-]{1,64}$";
    private static final String TARGET_RE = "^#[A-Za-z0-9/_-]{1,60}$";

    private static volatile boolean appForeground = false;

    private NotificationBridge() {}

    public static void setAppForeground(boolean v) {
        appForeground = v;
    }

    public static boolean isAppForeground() {
        return appForeground;
    }

    static SharedPreferences prefs(Context ctx) {
        return ctx.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static NotificationManager nm(Context ctx) {
        return (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
    }

    private static void ensureChannel(Context ctx) {
        NotificationManager m = nm(ctx);
        if (m == null) return;
        NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "研笺收件箱提醒", NotificationManager.IMPORTANCE_DEFAULT);
        ch.setShowBadge(true);
        m.createNotificationChannel(ch);
    }

    static boolean isNotificationsEnabled(Context ctx) {
        NotificationManager m = nm(ctx);
        return m != null && m.areNotificationsEnabled();
    }

    private static int idForKey(String key) {
        if ("inbox-watch".equals(key)) return 62002;
        return 100000 + (Math.floorMod(key.hashCode(), 900000));
    }

    private static boolean isJobPending(Context ctx, int jobId) {
        JobScheduler js = (JobScheduler) ctx.getSystemService(Context.JOB_SCHEDULER_SERVICE);
        if (js == null) return false;
        List<JobInfo> jobs = js.getAllPendingJobs();
        for (JobInfo j : jobs) if (j.getId() == jobId) return true;
        return false;
    }

    public static JSONObject status(Context ctx) {
        SharedPreferences p = prefs(ctx);
        boolean enabled = p.getBoolean("watchEnabled", true);
        boolean scheduled = enabled && isJobPending(ctx, WATCH_JOB_ID);
        JSONObject o = new JSONObject();
        try {
            o.put("permissionEnabled", isNotificationsEnabled(ctx));
            o.put("watchScheduled", scheduled);
            o.put("reminderMode", "jobscheduler");
            o.put("intervalMinutes", p.getInt("intervalMinutes", 30));
            o.put("lastCheckAt", p.getLong("lastCheckAt", 0L));
            o.put("lastFound", p.getInt("lastFound", 0));
            o.put("lastCheckSummary", p.getString("lastCheckSummary", "never"));
            String d = p.getString("watchDetail", "");
            if (d != null && !d.isEmpty()) o.put("detail", d);
        } catch (Exception ignored) {
        }
        return o;
    }

    private static int checkedInt(JSONObject args, String key, int min, int max) throws Exception {
        Object v = args.opt(key);
        if (!(v instanceof Number)) throw new Exception("invalid_args");
        double d = ((Number) v).doubleValue();
        if (d != Math.floor(d) || d < min || d > max) throw new Exception("invalid_args");
        return (int) d;
    }

    static void scheduleWatchJob(Context ctx, boolean enabled, int intervalMinutes) {
        JobScheduler js = (JobScheduler) ctx.getApplicationContext().getSystemService(Context.JOB_SCHEDULER_SERVICE);
        if (js == null) return;
        js.cancel(WATCH_JOB_ID);
        if (!enabled) return;
        long periodMs = Math.max(15, intervalMinutes) * 60_000L;
        long flexMs = Math.max(60_000L, periodMs / 5);
        JobInfo job = new JobInfo.Builder(WATCH_JOB_ID, new ComponentName(ctx, InboxWatchService.class))
            .setPeriodic(periodMs, flexMs)
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            .setPersisted(true)
            .build();
        js.schedule(job);
    }

    static void rescheduleFromPrefs(Context ctx) {
        SharedPreferences p = prefs(ctx);
        boolean enabled = p.getBoolean("watchEnabled", true);
        int interval = p.getInt("intervalMinutes", 30);
        scheduleWatchJob(ctx, enabled, interval);
    }

    public static JSONObject configureWatch(Context ctx, JSONObject args) throws Exception {
        if (!(args.opt("enabled") instanceof Boolean)) throw new Exception("invalid_args");
        if (!(args.opt("includeTitles") instanceof Boolean)) throw new Exception("invalid_args");
        boolean enabled = args.getBoolean("enabled");
        boolean includeTitles = args.getBoolean("includeTitles");
        int intervalMinutes = checkedInt(args, "intervalMinutes", 15, 1440);
        boolean runNow = args.optBoolean("runNow", false);
        JSONObject repo = args.optJSONObject("repo");
        if (repo == null) throw new Exception("invalid_args");
        String ownerRepo = repo.optString("ownerRepo", "");
        String branch = repo.optString("branch", "main");
        if ((!ownerRepo.isEmpty() && !ownerRepo.matches("^[^/\\s]+/[^/\\s]+$")) || branch.isEmpty() || branch.length() > 100 || branch.contains("\n") || branch.contains("\r")) {
            throw new Exception("invalid_args");
        }
        long expectedRepoId = -1L;
        if (repo.has("expectedRepoId") && !repo.isNull("expectedRepoId")) {
            Object rid = repo.opt("expectedRepoId");
            if (!(rid instanceof Number)) throw new Exception("invalid_args");
            double d = ((Number) rid).doubleValue();
            if (d != Math.floor(d) || d <= 0 || d > 9007199254740991d) throw new Exception("invalid_args");
            expectedRepoId = (long) d;
        }
        int effectiveInterval = Math.max(15, intervalMinutes);
        prefs(ctx).edit()
            .putBoolean("watchEnabled", enabled)
            .putInt("intervalMinutes", effectiveInterval)
            .putBoolean("includeTitles", includeTitles)
            .putString("repoOwner", ownerRepo)
            .putString("repoBranch", branch)
            .putLong("repoExpectedId", expectedRepoId)
            .commit();
        scheduleWatchJob(ctx, enabled, effectiveInterval);
        if (runNow) {
            return InboxWatchRunner.runOnce(ctx, true);
        }
        return status(ctx);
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
}
