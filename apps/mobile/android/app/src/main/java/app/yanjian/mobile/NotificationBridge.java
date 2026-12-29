package app.yanjian.mobile;

import android.app.AlarmManager;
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

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Calendar;
import java.util.TreeSet;
import java.util.concurrent.CompletableFuture;

public final class NotificationBridge {
    static final String PREFS = "yanjian_notify_prefs";
    static final String CHANNEL_ID = "yanjian_inbox";
    static final String ACTION_OPEN_TARGET = "app.yanjian.mobile.OPEN_TARGET";
    static final String ACTION_CHECK_TIME = "app.yanjian.mobile.CHECK_TIME";
    static final String EXTRA_TARGET = "targetHash";
    static final String EXTRA_TIME_INDEX = "timeIndex";
    static final int TIME_REQ_BASE = 6300;
    static final int MAX_TIMES = 5;
    static final int RUN_NOW_JOB_ID = 6203;
    static final int REQ_PERMISSION = 6210;
    private static final String ID_RE = "^[A-Za-z0-9._-]{1,64}$";
    private static final String TARGET_RE = "^#[A-Za-z0-9/_-]{1,60}$";
    private static final String TIME_RE = "^([01]\\d|2[0-3]):[0-5]\\d$";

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

    private static PendingIntent timePendingIntent(Context ctx, int index, int flags) {
        Intent i = new Intent(ctx, ReminderReceiver.class);
        i.setAction(ACTION_CHECK_TIME);
        i.putExtra(EXTRA_TIME_INDEX, index);
        return PendingIntent.getBroadcast(ctx, TIME_REQ_BASE + index, i, flags);
    }

    static long nextMsForTime(String hhmm, long now) {
        String[] parts = hhmm.split(":");
        int hour = Integer.parseInt(parts[0]);
        int minute = Integer.parseInt(parts[1]);
        Calendar c = Calendar.getInstance();
        c.setTimeInMillis(now);
        c.set(Calendar.HOUR_OF_DAY, hour);
        c.set(Calendar.MINUTE, minute);
        c.set(Calendar.SECOND, 0);
        c.set(Calendar.MILLISECOND, 0);
        long t = c.getTimeInMillis();
        if (t <= now) t += 24L * 60 * 60 * 1000;
        return t;
    }

    static JSONArray readTimes(SharedPreferences p) {
        String raw = p.getString("watchTimes", "[\"09:00\",\"20:00\"]");
        try {
            JSONArray arr = new JSONArray(raw);
            if (arr.length() >= 1 && arr.length() <= MAX_TIMES) return arr;
        } catch (Exception ignored) {
        }
        return new JSONArray().put("09:00").put("20:00");
    }

    static void scheduleTimesFromPrefs(Context ctx) {
        SharedPreferences p = prefs(ctx);
        boolean enabled = p.getBoolean("watchEnabled", true);
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am != null) {
            for (int i = 0; i < MAX_TIMES; i++) {
                PendingIntent existing = timePendingIntent(ctx, i, PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE);
                if (existing != null) {
                    am.cancel(existing);
                    existing.cancel();
                }
            }
        }
        if (enabled) {
            JSONArray times = readTimes(p);
            for (int i = 0; i < times.length(); i++) scheduleSingleTime(ctx, i, times.optString(i, "09:00"));
        }
        updateNextTriggerPref(ctx);
    }

    static void scheduleSingleTimeFromPrefs(Context ctx, int index) {
        SharedPreferences p = prefs(ctx);
        JSONArray times = readTimes(p);
        if (!p.getBoolean("watchEnabled", true) || index < 0 || index >= times.length()) return;
        scheduleSingleTime(ctx, index, times.optString(index, "09:00"));
        updateNextTriggerPref(ctx);
    }

    private static void scheduleSingleTime(Context ctx, int index, String hhmm) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        long nextMs = nextMsForTime(hhmm, System.currentTimeMillis());
        am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, nextMs, timePendingIntent(ctx, index, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
    }

    private static void updateNextTriggerPref(Context ctx) {
        SharedPreferences p = prefs(ctx);
        long minNext = 0L;
        if (p.getBoolean("watchEnabled", true)) {
            long now = System.currentTimeMillis();
            JSONArray times = readTimes(p);
            for (int i = 0; i < times.length(); i++) {
                long t = nextMsForTime(times.optString(i, "09:00"), now);
                if (minNext == 0L || t < minNext) minNext = t;
            }
        }
        p.edit().putLong("nextTriggerAt", minNext).commit();
    }

    public static void scheduleImmediateCheckJob(Context ctx) {
        JobScheduler js = (JobScheduler) ctx.getApplicationContext().getSystemService(Context.JOB_SCHEDULER_SERVICE);
        if (js == null) return;
        JobInfo job = new JobInfo.Builder(RUN_NOW_JOB_ID, new ComponentName(ctx, InboxWatchService.class))
            .setMinimumLatency(0)
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            .build();
        js.schedule(job);
    }

    public static JSONObject status(Context ctx) {
        SharedPreferences p = prefs(ctx);
        boolean enabled = p.getBoolean("watchEnabled", true);
        JSONArray times = readTimes(p);
        int scheduledCount = 0;
        if (enabled) {
            for (int i = 0; i < times.length(); i++) {
                PendingIntent pi = timePendingIntent(ctx, i, PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE);
                if (pi != null) scheduledCount++;
            }
        }
        long nextMs = enabled ? p.getLong("nextTriggerAt", 0L) : 0L;
        JSONObject o = new JSONObject();
        try {
            o.put("permissionEnabled", isNotificationsEnabled(ctx));
            o.put("watchScheduled", enabled && scheduledCount > 0);
            o.put("reminderMode", "alarm-pull");
            o.put("nextTriggerAt", nextMs);
            o.put("scheduledCount", scheduledCount);
            WatchChecks.addTo(p,o);
            o.put("lastCheckAt", p.getLong("lastCheckAt", 0L));
            o.put("lastFound", p.getInt("lastFound", 0));
            o.put("lastCheckSummary", p.getString("lastCheckSummary", "never"));
            String d = p.getString("watchDetail", "");
            if (d != null && !d.isEmpty()) o.put("detail", d);
        } catch (Exception ignored) {
        }
        return o;
    }

    public static JSONObject configureWatch(Context ctx, JSONObject args) throws Exception {
        if (!(args.opt("enabled") instanceof Boolean) || !(args.opt("includeTitles") instanceof Boolean)) throw new Exception("invalid_args");
        JSONArray rawTimes = args.optJSONArray("times");
        if (rawTimes == null || rawTimes.length() < 1 || rawTimes.length() > MAX_TIMES) throw new Exception("invalid_args");
        TreeSet<String> unique = new TreeSet<>();
        for (int i = 0; i < rawTimes.length(); i++) {
            Object item = rawTimes.get(i);
            if (!(item instanceof String) || !((String) item).matches(TIME_RE)) throw new Exception("invalid_args");
            unique.add((String) item);
        }
        JSONArray times = new JSONArray();
        for (String t : unique) times.put(t);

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
        boolean enabled = args.getBoolean("enabled");
        String labelTitle = null;
        String labelBodyCount = null;
        String labelBodyTitles = null;
        if (args.has("labels") && !args.isNull("labels")) {
            Object rawLabels = args.opt("labels");
            if (!(rawLabels instanceof JSONObject)) throw new Exception("invalid_args");
            JSONObject labels = (JSONObject) rawLabels;
            labelTitle = labels.optString("title", "");
            labelBodyCount = labels.optString("bodyCount", "");
            labelBodyTitles = labels.optString("bodyTitles", "");
            if (!validLabelText(labelTitle) || !validLabelTpl(labelBodyCount) || !validLabelTpl(labelBodyTitles)) {
                throw new Exception("invalid_args");
            }
        }
        android.content.SharedPreferences.Editor editor = prefs(ctx).edit()
            .putBoolean("watchEnabled", enabled)
            .putString("watchTimes", times.toString())
            .putBoolean("includeTitles", args.getBoolean("includeTitles"))
            .putString("repoOwner", ownerRepo)
            .putString("repoBranch", branch)
            .putLong("repoExpectedId", expectedRepoId);
        SharedPreferences previous = prefs(ctx);
        if (!ownerRepo.equalsIgnoreCase(previous.getString("repoOwner","")) ||
            !branch.equals(previous.getString("repoBranch","main")) ||
            (previous.getLong("repoExpectedId",-1L)>0 && previous.getLong("repoExpectedId",-1L)!=expectedRepoId)) {
            WatchChecks.reset(editor);
            editor.remove("knownInboxNames").remove("watchScope").remove("knownInboxTreeV1")
                .remove("lastFound").remove("lastCheckAt").remove("lastCheckSummary").remove("watchDetail");
        }
        if (labelTitle != null) {
            editor.putString("labelTitle", labelTitle)
                .putString("labelBodyCount", labelBodyCount)
                .putString("labelBodyTitles", labelBodyTitles);
        }
        editor.commit();
        scheduleTimesFromPrefs(ctx);
        if (args.optBoolean("runNow", false)) {
            return InboxWatchRunner.runOnce(ctx, true);
        }
        return status(ctx);
    }

    private static boolean validLabelText(String s) {
        return s != null && !s.trim().isEmpty() && s.length() <= 120 && !s.contains("\n") && !s.contains("\r");
    }

    private static boolean validLabelTpl(String s) {
        return validLabelText(s) && s.contains("{n}");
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
