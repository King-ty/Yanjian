package app.yanjian.mobile;

import android.content.SharedPreferences;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Device-local metadata only. Never persist repository names, credentials or error text. */
final class WatchChecks {
    private WatchChecks() {}
    private static final String HISTORY = "watchChecksV1";
    private static final String SUCCESS = "lastSuccessfulCheck";
    static final class Failure extends Exception {
        final int status;
        final String outcome;
        Failure(int code, boolean limited) {
            status = code;
            outcome = limited || code == 429 ? "limited" :
                code == 401 || code == 403 || code == 404 ? "unauthorized" : "fetch-failed";
        }
    }
    static void reset(SharedPreferences.Editor edit) {
        edit.remove(HISTORY).remove(SUCCESS);
    }
    private static JSONArray history(SharedPreferences prefs) {
        try {
            return new JSONArray(prefs.getString(HISTORY, "[]"));
        } catch (JSONException | ClassCastException ignored) {
            return new JSONArray();
        }
    }
    static void append(SharedPreferences prefs, long started, String result, int found, int code, String detail) {
        long end = System.currentTimeMillis();
        boolean ok = result.equals("baseline") || result.equals("no-new") ||
                result.equals("foreground-no-notify") || result.equals("notified");
        JSONArray prior = history(prefs);
        try {
            JSONObject row = new JSONObject()
                .put("at", end).put("ms", Math.min(86400000L, Math.max(0L, end - started)))
                .put("result", result).put("found", found).put("status", code);
            JSONArray list = new JSONArray().put(row);
            for (int i=0; i<prior.length() && list.length()<20; i++) {
                if (prior.optJSONObject(i) != null) list.put(prior.optJSONObject(i));
            }
            SharedPreferences.Editor edit = prefs.edit()
                .putString(HISTORY, list.toString())
                .putLong("lastCheckAt", end).putInt("lastFound", found)
                .putString("lastCheckSummary", result).putString("watchDetail", detail);
            if (ok) edit.putLong(SUCCESS, end);
            edit.commit();
        } catch (JSONException impossible) {
            throw new IllegalStateException("Invalid check metadata");
        }
    }
    static void addTo(SharedPreferences prefs, JSONObject out) throws JSONException {
        out.put("checks", history(prefs));
        out.put("lastSuccessAt", prefs.getLong(SUCCESS, 0L));
    }
}
