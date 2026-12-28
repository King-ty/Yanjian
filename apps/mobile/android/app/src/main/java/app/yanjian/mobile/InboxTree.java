package app.yanjian.mobile;

import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.*;
import java.util.regex.Pattern;

// No Android dependencies. Notifications are committed by the caller only
// after the entire pinned directory and every new report have been read.
final class InboxTree {
    static final class Entry {
        final String path, sha;
        final boolean tree;
        Entry(String path, String sha, boolean tree) {
            this.path = path;
            this.sha = sha;
            this.tree = tree;
        }
    }
    static final class Page {
        final List<Entry> entries;
        final boolean truncated;
        Page(List<Entry> entries, boolean truncated) {
            this.entries = entries;
            this.truncated = truncated;
        }
    }
    interface Source {
        Page list(String sha) throws Exception;
        List<String> titles(String path, String name) throws Exception;
        boolean equivalent(String a, String b) throws Exception;
    }
    private static final Pattern DIR = Pattern.compile("inbox(?:/[0-9]{4}(?:/(?:0[1-9]|1[0-2])(?:/(?:0[1-9]|[12][0-9]|3[01]))?)?)?");
    private static final Pattern NAME = Pattern.compile("\\d{4}-\\d{2}-\\d{2}-(daily|weekly|start|agent-[a-z0-9][a-z0-9-]{0,23})\\.json");
    private static final Pattern DATE_DIR = Pattern.compile("^([0-9]{4})/([0-9]{2})/([0-9]{2})/");
    private static final Pattern SHA = Pattern.compile("[0-9a-f]{40}");

    final List<Entry> entries = new ArrayList<>();
    final List<String> names = new ArrayList<>();
    final List<String> titles = new ArrayList<>();
    int found;
    private final Map<String, Entry> files = new TreeMap<>();
    private final Map<String, String> previous = new HashMap<>();
    private final Map<String, List<Entry>> children = new HashMap<>();

    private static String logical(String path) {
        if (!path.startsWith("inbox/")) return "";
        String flat = DATE_DIR.matcher(path.substring(6)).replaceFirst("$1-$2-$3-");
        if (!NAME.matcher(flat).matches()) return "";
        try {
            LocalDate.parse(flat.substring(0, 10));
            return flat;
        } catch (DateTimeParseException e) {
            return "";
        }
    }

    void scan(String root, List<Entry> before, Set<String> known, Source source) throws Exception {
        for (Entry e : before) {
            if (e.tree) previous.put(e.path, e.sha);
            if (e.path.isEmpty()) continue;
            int i = e.path.lastIndexOf('/');
            String parent = i < 0 ? "" : e.path.substring(0, i);
            children.computeIfAbsent(parent, k -> new ArrayList<>())
                .add(new Entry(e.path.substring(i + 1), e.sha, e.tree));
        }
        walk(root, "", source);
        names.addAll(files.keySet());
        if (known == null) return;
        for (String name : names) {
            if (known.contains(name)) continue;
            List<String> items = source.titles(files.get(name).path, name);
            if (items.size() > 8) throw new Exception("invalid items");
            found += items.size();
            for (String title : items)
                if (!title.isEmpty() && titles.size() < 2 && !titles.contains(title)) titles.add(title);
        }
    }

    private void walk(String sha, String dir, Source source) throws Exception {
        if (!SHA.matcher(sha).matches()) throw new Exception("invalid tree");
        entries.add(new Entry(dir, sha, true));
        List<Entry> rows;
        if (sha.equals(previous.get(dir))) {
            rows = children.getOrDefault(dir, Collections.emptyList());
        } else {
            Page page = source.list(sha);
            if (page.truncated || page.entries == null) throw new Exception("incomplete tree");
            rows = page.entries;
        }
        Set<String> seen = new HashSet<>();
        for (Entry e : rows) {
            if (e.path.isEmpty() || e.path.contains("/") || e.path.contains("\\") ||
                e.path.equals(".") || e.path.equals("..") || !SHA.matcher(e.sha).matches() ||
                !seen.add(e.path)) throw new Exception("invalid entry");
            String path = dir.isEmpty() ? e.path : dir + "/" + e.path;
            if (e.tree) {
                if (DIR.matcher(path).matches()) walk(e.sha, path, source);
                continue;
            }
            String name = logical(path);
            if (name.isEmpty()) continue;
            Entry file = new Entry(path, e.sha, false);
            Entry other = files.get(name);
            if (other != null && !other.sha.equals(file.sha) && !source.equivalent(other.path, path))
                throw new Exception("report conflict");
            entries.add(file);
            files.put(name, file);
        }
    }
}
