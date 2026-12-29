package app.yanjian.mobile;

import java.net.URLEncoder;
import java.util.*;
import org.json.JSONArray;
import org.json.JSONObject;

// All report paths come from InboxTree, and all GETs after discovery are
// pinned to the checked commit or its tree IDs. No API-provided URL is used.
final class WatchGitHub implements InboxTree.Source {
    private final String base;
    private final String token;
    final String root;
    final String head;
    final String scope;

    private String get(String suffix, boolean raw) throws Exception {
        JSONObject r;
        try {
            r = InboxWatchRunner.httpGet(base + suffix, token,
                raw ? "application/vnd.github.raw" : "application/vnd.github+json");
        } catch (Exception unavailable) {
            throw new WatchChecks.Failure(0, false);
        }
        if (r.getInt("status") != 200) throw new WatchChecks.Failure(r.getInt("status"),r.optBoolean("limited"));
        return r.getString("text");
    }

    WatchGitHub(String owner, String branch, long expected, String credential) throws Exception {
        if (!owner.matches("[a-zA-Z0-9-]+/[a-zA-Z0-9_.-]+") || branch.isEmpty() || branch.contains(".."))
            throw new Exception("invalid repository");
        token = credential;
        base = "https://api.github.com/repos/" + owner;
        JSONObject repo = new JSONObject(get("",false));
        long id = repo.getLong("id");
        if (id <= 0 || (expected > 0 && expected != id) || !repo.getBoolean("private") ||
            repo.getBoolean("archived") || !owner.equalsIgnoreCase(repo.getString("full_name")))
            throw new Exception("repository changed");
        scope = id + ":" + branch;
        String ref = URLEncoder.encode(branch, "UTF-8").replace("+","%20");
        head = new JSONObject(get("/git/ref/heads/" + ref,false)).getJSONObject("object").getString("sha");
        if (!head.matches("[0-9a-f]{40}")) throw new Exception("invalid head");
        JSONObject commit = new JSONObject(get("/git/commits/" + head,false));
        if (!head.equals(commit.getString("sha"))) throw new Exception("unexpected commit");
        root = commit.getJSONObject("tree").getString("sha");
    }

    public InboxTree.Page list(String sha) throws Exception {
        JSONObject page = new JSONObject(get("/git/trees/" + sha,false));
        if (!sha.equals(page.getString("sha")) || !Boolean.FALSE.equals(page.get("truncated")))
            throw new Exception("incomplete tree");
        JSONArray tree = page.getJSONArray("tree");
        List<InboxTree.Entry> rows = new ArrayList<>();
        for (int i=0; i<tree.length(); i++) {
            JSONObject item = tree.getJSONObject(i);
            String type = item.getString("type"), mode = item.getString("mode");
            boolean folder = "tree".equals(type) && "040000".equals(mode);
            if (!folder && !("blob".equals(type) && ("100644".equals(mode) || "100755".equals(mode)))) continue;
            rows.add(new InboxTree.Entry(item.getString("path"), item.getString("sha"), folder));
        }
        return new InboxTree.Page(rows,false);
    }

    private JSONObject report(String path) throws Exception {
        return new JSONObject(get("/contents/" + path + "?ref=" + head,true));
    }

    public boolean equivalent(String first, String second) throws Exception {
        return canonical(report(first)).equals(canonical(report(second)));
    }

    private static String canonical(Object v) throws Exception {
        if (v instanceof JSONObject) {
            JSONObject o = (JSONObject)v;
            List<String> keys = new ArrayList<>();
            o.keys().forEachRemaining(keys::add);
            Collections.sort(keys);
            StringBuilder s = new StringBuilder("{");
            for (String k : keys) s.append(JSONObject.quote(k)).append(':').append(canonical(o.get(k))).append(',');
            return s.append('}').toString();
        }
        if (v instanceof JSONArray) {
            JSONArray a = (JSONArray)v;
            StringBuilder s = new StringBuilder("[");
            for (int i=0; i<a.length(); i++) s.append(canonical(a.get(i))).append(',');
            return s.append(']').toString();
        }
        return v instanceof String ? JSONObject.quote((String)v) : String.valueOf(v);
    }

    public List<String> titles(String path, String name) throws Exception {
        JSONObject r = report(path);
        if (!name.equals(r.getString("date") + "-" + r.getString("task") + ".json"))
            throw new Exception("mismatched report");
        List<String> result = new ArrayList<>();
        JSONArray items = r.getJSONArray("items");
        for (int i=0; i<items.length(); i++) {
            Object title = items.getJSONObject(i).get("title");
            if (!(title instanceof String) || ((String)title).trim().isEmpty()) throw new Exception("invalid title");
            result.add(((String)title).trim());
        }
        return result;
    }
}
