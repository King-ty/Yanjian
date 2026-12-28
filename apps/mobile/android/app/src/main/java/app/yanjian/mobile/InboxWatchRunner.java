package app.yanjian.mobile;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

public final class InboxWatchRunner {
    private static final String PREF_KNOWN_NAMES = "knownInboxNames";
    private static final int MAX_DETAIL_FETCH = 12;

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
        p.edit()
            .putLong("lastCheckAt", checkAt)
            .putString("lastCheckSummary", summary)
            .putInt("lastFound", found)
            .putString("watchDetail", detail == null ? "" : detail)
            .commit();
    }

    private static List<String> readKnown(SharedPreferences p) {
        List<String> out = new ArrayList<>();
        try {
            JSONArray arr = new JSONArray(p.getString(PREF_KNOWN_NAMES, "[]"));
            for (int i = 0; i < arr.length(); i++) out.add(arr.getString(i));
        } catch (Exception ignored) {
        }
        return out;
    }

    private static void saveKnown(SharedPreferences p, List<String> names) {
        JSONArray arr = new JSONArray();
        for (String n : names) arr.put(n);
        p.edit().putString(PREF_KNOWN_NAMES, arr.toString()).commit();
    }

    private static JSONObject httpGet(String url, String token, String accept) throws Exception {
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
            putStatus(p, now, "credential-unavailable", 0, e.getMessage());
            return NotificationBridge.status(app);
        }

        String ownerRepo = p.getString("repoOwner", "");
        String branch = p.getString("repoBranch", "main");
        if (branch == null || branch.isEmpty()) branch = "main";
        if (token.isEmpty() || ownerRepo == null || !ownerRepo.matches("^[^/\\s]+/[^/\\s]+$")) {
            putStatus(p, now, "not-configured", 0, "");
            return NotificationBridge.status(app);
        }

        String baseUrl = "https://api.github.com/repos/" + ownerRepo;
        List<String> currentNames = new ArrayList<>();
        try {
            String ref = URLEncoder.encode(branch, "UTF-8");
            JSONObject dirResp = httpGet(baseUrl + "/contents/inbox?ref=" + ref, token, "application/vnd.github+json");
            int st = dirResp.getInt("status");
            if (st == 200) {
                JSONArray arr = new JSONArray(dirResp.getString("text"));
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject item = arr.optJSONObject(i);
                    if (item != null && "file".equals(item.optString("type", ""))) {
                        String name = item.optString("name", "");
                        if (!name.isEmpty()) currentNames.add(name);
                    }
                }
            } else if (st == 404) {
                // No inbox directory yet -> empty candidate set.
            } else {
                putStatus(p, now, "fetch-failed", 0, "http " + st);
                return NotificationBridge.status(app);
            }
        } catch (Exception e) {
            putStatus(p, now, "fetch-failed", 0, String.valueOf(e.getMessage()));
            return NotificationBridge.status(app);
        }

        boolean hadBaseline = p.contains(PREF_KNOWN_NAMES);
        List<String> known = hadBaseline ? readKnown(p) : new ArrayList<String>();
        Set<String> knownSet = new LinkedHashSet<>(known);
        if (!hadBaseline) {
            saveKnown(p, currentNames);
            putStatus(p, now, "baseline", 0, "");
            return NotificationBridge.status(app);
        }

        List<String> newNames = new ArrayList<>();
        for (String n : currentNames) if (!knownSet.contains(n)) newNames.add(n);
        if (newNames.isEmpty()) {
            saveKnown(p, currentNames);
            putStatus(p, now, "no-new", 0, "");
            return NotificationBridge.status(app);
        }

        int totalNewItems = 0;
        List<String> titles = new ArrayList<>();
        boolean includeTitles = p.getBoolean("includeTitles", false);
        int fetchCount = Math.min(newNames.size(), MAX_DETAIL_FETCH);
        try {
            String ref = URLEncoder.encode(branch, "UTF-8");
            for (int i = 0; i < fetchCount; i++) {
                String encName = URLEncoder.encode(newNames.get(i), "UTF-8").replace("+", "%20");
                JSONObject fileResp = httpGet(baseUrl + "/contents/inbox/" + encName + "?ref=" + ref, token, "application/vnd.github.raw");
                if (fileResp.getInt("status") != 200) {
                    putStatus(p, now, "fetch-failed", totalNewItems, "file http " + fileResp.getInt("status"));
                    return NotificationBridge.status(app);
                }
                try {
                    JSONObject obj = new JSONObject(fileResp.getString("text"));
                    JSONArray items = obj.optJSONArray("items");
                    int n = items != null && items.length() > 0 ? items.length() : 1;
                    totalNewItems += n;
                    for (int j = 0; j < (items != null ? items.length() : 0); j++) {
                        JSONObject it = items.optJSONObject(j);
                        String t = it != null ? it.optString("title", "").trim() : "";
                        if (includeTitles && !t.isEmpty() && titles.size() < 2 && !titles.contains(t)) titles.add(t);
                    }
                } catch (Exception parseErr) {
                    totalNewItems += 1;
                }
            }
            if (newNames.size() > fetchCount) {
                // Excess files beyond detail budget: count at least 1 per file conservatively.
                totalNewItems += (newNames.size() - fetchCount);
            }
        } catch (Exception e) {
            putStatus(p, now, "fetch-failed", totalNewItems, String.valueOf(e.getMessage()));
            return NotificationBridge.status(app);
        }

        if (NotificationBridge.isAppForeground()) {
            saveKnown(p, currentNames);
            p.edit().putLong("lastNotifyAt", p.getLong("lastNotifyAt", 0)).commit();
            putStatus(p, now, "foreground-no-notify", totalNewItems, "");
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
        boolean posted = NotificationBridge.postBasic(app, "inbox-watch", labelTitle, body, "#inbox");
        if (posted) {
            saveKnown(p, currentNames);
            p.edit().putLong("lastNotifyAt", now).commit();
            putStatus(p, now, "notified", totalNewItems, "");
        } else {
            putStatus(p, now, "notify-blocked", totalNewItems, "通知权限未开启或系统拒绝发布");
        }
        return NotificationBridge.status(app);
    }
}
