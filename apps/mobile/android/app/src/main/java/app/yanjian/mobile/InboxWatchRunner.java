package app.yanjian.mobile;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

public final class InboxWatchRunner {
    private static final String PREF_KNOWN_NAMES = "knownInboxNames";
    private static final String MANIFEST = "knownInboxTreeV1";

    static String formatWatchBody(String bodyCountTpl, String bodyTitlesTpl, int totalNewItems, List<String> titles, boolean includeTitles) {
        String n = String.valueOf(totalNewItems);
        String body;
        if (includeTitles && !titles.isEmpty()) {
            StringBuilder sb = new StringBuilder(bodyTitlesTpl.replace("{n}", n));
            for (int i = 0; i < titles.size(); i++) {
                if (i > 0) sb.append(", ");
                sb.append(titles.get(i));
            }
            body = sb.toString();
        } else {
            body = bodyCountTpl.replace("{n}", n);
        }
        return body.length() > 200 ? body.substring(0, 200) : body;
    }

    private InboxWatchRunner() {}

    private static void putStatus(SharedPreferences p, long checkAt, String summary, int found, String detail) {
        int status = summary.equals("disabled") || summary.equals("credential-unavailable") ||
            summary.equals("not-configured") ? 0 : 200;
        WatchChecks.append(p, checkAt, summary, found, status, detail);
    }

    private static List<String> readKnown(SharedPreferences p) {
        List<String> out = new ArrayList<>();
        try {
            JSONArray arr = new JSONArray(p.getString(PREF_KNOWN_NAMES, "[]"));
            for (int i = 0; i < arr.length(); i++) out.add(arr.getString(i));
        } catch (Exception ignored) {
            return null; // A damaged list cannot prove which historical files are new.
        }
        return out;
    }

    private static List<InboxTree.Entry> cached(SharedPreferences p) {
        List<InboxTree.Entry> rows = new ArrayList<>();
        try {
            JSONArray saved = new JSONArray(p.getString(MANIFEST, "[]"));
            for (int i = 0; i < saved.length(); i++) {
                JSONArray e = saved.getJSONArray(i);
                rows.add(new InboxTree.Entry(e.getString(0), e.getString(1), e.getBoolean(2)));
            }
        } catch (Exception ex) { rows.clear(); }
        return rows;
    }

    private static void saveKnown(SharedPreferences p, String scope, InboxTree scan, Set<String> known) {
        JSONArray rows = new JSONArray();
        for (InboxTree.Entry e : scan.entries)
            rows.put(new JSONArray().put(e.path).put(e.sha).put(e.tree));
        Set<String> all = new LinkedHashSet<>(scan.names);
        if (known != null) all.addAll(known);
        p.edit().putString(PREF_KNOWN_NAMES, new JSONArray(all).toString())
            .putString("watchScope",scope).putString(MANIFEST,rows.toString()).commit();
    }

    private static boolean current(SharedPreferences p, String owner, String branch, long expected, boolean forced) {
        return owner.equals(p.getString("repoOwner","")) && branch.equals(p.getString("repoBranch","main")) &&
            p.getLong("repoExpectedId",-1L) == expected && (forced || p.getBoolean("watchEnabled",true));
    }

    static JSONObject httpGet(String url, String token, String accept) throws Exception {
        JSONObject headers = new JSONObject();
        headers.put("User-Agent", "Yanjian-Mobile/1.0");
        headers.put("Accept", accept);
        if (token != null && !token.isEmpty()) headers.put("Authorization", "token " + token);
        JSONObject args = new JSONObject();
        args.put("url", url);
        args.put("method", "GET");
        args.put("headers", headers);
        JSONObject raw = NativeHttp.request(args);
        int status = raw.getInt("status");
        byte[] bytes = Base64.decode(raw.getString("bodyBase64"), Base64.NO_WRAP);
        String text = new String(bytes, StandardCharsets.UTF_8);
        JSONObject out = new JSONObject();
        JSONObject h = raw.optJSONObject("headers");
        out.put("limited", h != null && ("0".equals(h.optString("x-ratelimit-remaining")) || h.has("retry-after")));
        out.put("status", status);
        out.put("text", text);
        return out;
    }

    public static synchronized JSONObject runOnce(Context ctx, boolean forceRun) {
        Context app = ctx.getApplicationContext();
        SharedPreferences p = NotificationBridge.prefs(app);
        long now = System.currentTimeMillis();
        boolean enabled = p.getBoolean("watchEnabled", true);
        if (!forceRun && !enabled) {
            putStatus(p, now, "disabled", 0, "");
            return NotificationBridge.status(app);
        }

        String token = "";
        try {
            JSONObject slots = new SecureStore(app).readAll().optJSONObject("slots");
            JSONObject gh = slots != null ? slots.optJSONObject("github") : null;
            if (gh != null) token = gh.optString("token", "");
        } catch (Exception e) {
            putStatus(p, now, "credential-unavailable", 0, "");
            return NotificationBridge.status(app);
        }

        String ownerRepo = p.getString("repoOwner", "");
        String branch = p.getString("repoBranch", "main");
        if (branch == null || branch.isEmpty()) branch = "main";
        if (token.isEmpty() || ownerRepo == null || !ownerRepo.matches("^[^/\\s]+/[^/\\s]+$")) {
            putStatus(p, now, "not-configured", 0, "");
            return NotificationBridge.status(app);
        }

        InboxTree scan = new InboxTree();
        long expected = p.getLong("repoExpectedId", -1L);
        Set<String> known;
        String scope;
        try {
            WatchGitHub git = new WatchGitHub(ownerRepo,branch,expected,token);
            scope = git.scope;
            boolean previous = scope.equals(p.getString("watchScope",scope));
            List<String> saved = previous && p.contains(PREF_KNOWN_NAMES) ? readKnown(p) : null;
            known = saved == null ? null : new LinkedHashSet<>(saved);
            scan.scan(git.root, known == null ? new ArrayList<>() : cached(p), known, git);
        } catch (Exception e) {
            if (current(p,ownerRepo,branch,expected,forceRun)) {
                WatchChecks.Failure failure = e instanceof WatchChecks.Failure ? (WatchChecks.Failure)e : null;
                String result = failure != null ? failure.outcome : "incomplete";
                WatchChecks.append(p,now,result,scan.found,failure != null ? failure.status : 200,"");
            }
            return NotificationBridge.status(app);
        }
        // A settings change during network awaits must not leak the previous
        // workspace's notification or advance the new workspace's cursor.
        if (!current(p,ownerRepo,branch,expected,forceRun))
            return NotificationBridge.status(app);
        int totalNewItems = scan.found;
        List<String> titles = scan.titles;
        boolean includeTitles = p.getBoolean("includeTitles", false);
        if (known == null || totalNewItems == 0 || NotificationBridge.isAppForeground()) {
            saveKnown(p,scope,scan,known);
            putStatus(p,now,known == null ? "baseline" : totalNewItems == 0 ? "no-new" : "foreground-no-notify",totalNewItems,"");
            return NotificationBridge.status(app);
        }

        String labelTitle = p.getString("labelTitle", "研笺收件箱有新候选");
        String body = formatWatchBody(
            p.getString("labelBodyCount", "新增 {n} 条候选，点开同步查看"),
            p.getString("labelBodyTitles", "新增 {n} 条："),
            totalNewItems,
            titles,
            includeTitles
        );
        boolean posted;
        try {
            posted = NotificationBridge.postBasic(app, "inbox-watch", labelTitle, body, "#inbox");
        } catch (RuntimeException denied) {
            posted = false;
        }
        if (!current(p,ownerRepo,branch,expected,forceRun)) return NotificationBridge.status(app);
        if (posted) {
            saveKnown(p,scope,scan,known);
            p.edit().putLong("lastNotifyAt", now).commit();
            putStatus(p, now, "notified", totalNewItems, "");
        } else {
            putStatus(p, now, "notify-blocked", totalNewItems, "通知权限未开启或系统拒绝发布");
        }
        return NotificationBridge.status(app);
    }
}
