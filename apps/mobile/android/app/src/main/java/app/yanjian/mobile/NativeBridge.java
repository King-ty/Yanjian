package app.yanjian.mobile;

import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import org.json.JSONObject;

import java.io.IOException;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.regex.Pattern;

public final class NativeBridge {
    private static final Set<String> COMMANDS = new HashSet<>();
    private static final Set<String> ALLOWED_CODES = new HashSet<>();
    private static final Pattern URL_PATTERN = Pattern.compile("https://[^\\s\"'<>]+");
    static {
        for (String c : new String[]{
            "appInfo", "credentials.readAll", "credentials.write", "credentials.remove",
            "http.request", "oauth.authorize", "oauth.exchange", "openExternal",
            "share.consume", "exportText",
            "notifications.status", "notifications.requestPermission", "notifications.postLocal", "notifications.configureWatch"
        }) COMMANDS.add(c);
        for (String c : new String[]{
            "invalid_args", "unknown_command", "user_denied", "cancelled", "storage_unavailable",
            "network_failed", "auth_failed", "oauth_failed", "invalid_response", "timeout"
        }) ALLOWED_CODES.add(c);
    }

    private final MainActivity activity;
    private final WebView mainWebView;
    private final SecureStore store;
    private final BackupParts backupParts;
    private final ExecutorService pool = Executors.newFixedThreadPool(8);
    private final Handler main = new Handler(Looper.getMainLooper());
    private final List<String> sharedUrls = new ArrayList<>();
    private volatile String currentMainUrl = "https://yanjian.local/index.html";

    public NativeBridge(MainActivity activity, WebView mainWebView) {
        this.activity = activity;
        this.mainWebView = mainWebView;
        this.store = new SecureStore(activity);
        this.backupParts = new BackupParts(activity.getCacheDir(), main);
    }

    public void updateMainUrl(String url) {
        if (url != null) currentMainUrl = url;
    }

    private boolean trusted() {
        String u = currentMainUrl;
        return u != null && (u.equals("https://yanjian.local/index.html") || u.startsWith("https://yanjian.local/index.html#"));
    }

    public synchronized void addSharedText(String text) {
        if (text == null) return;
        java.util.regex.Matcher m = URL_PATTERN.matcher(text);
        while (m.find()) {
            String u = m.group().replaceAll("[.,;]+$", "");
            if (u.length() <= 2048 && !sharedUrls.contains(u) && sharedUrls.size() < 20) sharedUrls.add(u);
        }
    }

    @JavascriptInterface
    public void postMessage(String raw) {
        if (!trusted() || raw == null || raw.length() > 12 * 1024 * 1024) return;
        final String id;
        final String command;
        final JSONObject args;
        try {
            JSONObject req = new JSONObject(raw);
            id = req.optString("id", "");
            command = req.optString("command", "");
            args = req.optJSONObject("args");
        } catch (Exception e) {
            return;
        }
        if (!id.matches("^[0-9a-f-]{36}$") || !COMMANDS.contains(command) || args == null) return;

        pool.execute(() -> {
            try {
                Object data = execute(command, args);
                reply(id, true, data, "", "");
            } catch (Exception e) {
                String msg = e.getMessage() == null ? "" : e.getMessage();
                String code = ALLOWED_CODES.contains(msg) ? msg : "native_error";
                reply(id, false, null, code, code);
            }
        });
    }

    private Object execute(String command, JSONObject args) throws Exception {
        switch (command) {
            case "appInfo": {
                JSONObject o = new JSONObject();
                o.put("platform", "android");
                o.put("version", "0.9.0");
                o.put("protocolVersion", 1);
                return o;
            }
            case "credentials.readAll":
                return store.readAll();
            case "credentials.write":
                store.write(args.optString("slot", ""), args.optJSONObject("value"));
                return new JSONObject().put("ok", true);
            case "credentials.remove":
                store.remove(args.optString("slot", ""));
                return new JSONObject().put("ok", true);
            case "http.request":
                return NativeHttp.request(args);
            case "oauth.exchange":
                return NativeHttp.exchange(args);
            case "oauth.authorize": {
                String authorizeUrl = args.optString("authorizeUrl", "");
                String prefix = args.optString("callbackUrlPrefix", "");
                if (!authorizeUrl.startsWith("https://github.com/") || prefix.isEmpty()) throw new Exception("invalid_args");
                CompletableFuture<JSONObject> future = new CompletableFuture<>();
                main.post(() -> activity.openOAuthModal(authorizeUrl, prefix, future));
                try {
                    return future.get(270, TimeUnit.SECONDS);
                } catch (TimeoutException te) {
                    main.post(activity::dismissOAuthModalExternal);
                    throw new Exception("timeout");
                } catch (InterruptedException ie) {
                    Thread.currentThread().interrupt();
                    throw new Exception("cancelled");
                } catch (java.util.concurrent.ExecutionException ee) {
                    Throwable c = ee.getCause();
                    throw new Exception(c != null && c.getMessage() != null ? c.getMessage() : "user_denied");
                }
            }
            case "openExternal": {
                String url = args.optString("url", "");
                if (!url.startsWith("https://") && !url.startsWith("zotero://") && !url.startsWith("obsidian://")) throw new Exception("invalid_args");
                main.post(() -> activity.openExternalUrl(url));
                return new JSONObject().put("ok", true);
            }
            case "notifications.status":
                return NotificationBridge.status(activity);
            case "notifications.requestPermission":
                return NotificationBridge.requestPermission(activity).get(125, TimeUnit.SECONDS);
            case "notifications.postLocal":
                return NotificationBridge.postLocal(activity, args);
            case "notifications.configureWatch":
                return NotificationBridge.configureWatch(activity, args);
            case "share.consume": {
                List<String> urls = new ArrayList<>();
                synchronized (sharedUrls) {
                    urls.addAll(sharedUrls);
                    sharedUrls.clear();
                }
                org.json.JSONArray arr = new org.json.JSONArray();
                for (String u : urls) arr.put(u);
                return new JSONObject().put("urls", arr).put("texts", new org.json.JSONArray());
            }
            case "exportText": {
                boolean staged = args.has("phase");
                if (staged && !"save".equals(args.optString("phase"))) {
                    if (!"abort".equals(args.optString("phase"))) {
                        CompletableFuture<Boolean> allowed = new CompletableFuture<>();
                        main.post(() -> allowed.complete(activity.onBackupPage()));
                        if (!allowed.get(10, TimeUnit.SECONDS)) throw new Exception("invalid_args");
                    }
                    return backupParts.part(args);
                }
                String name = args.optString(staged ? "exportName" : "filename");
                if (!name.matches("[A-Za-z0-9_-][A-Za-z0-9._-]{0,74}\\.json")) throw new Exception("invalid_args");
                if (!staged) {
                    if (!(args.opt("content") instanceof String)) throw new Exception("invalid_args");
                    byte[] bytes = args.getString("content").getBytes(StandardCharsets.UTF_8);
                    if (bytes.length == 0 || bytes.length > 5 * 1024 * 1024) throw new Exception("invalid_args");
                    return saveBackup(name, bytes, null);
                }
                try (RandomAccessFile source = backupParts.take(args)) {
                    return saveBackup(name, null, source);
                }
            }
            default:
                throw new Exception("unknown_command");
        }
    }

    void cancelBackup() {
        backupParts.clear();
    }

    private JSONObject saveBackup(String name, byte[] bytes, RandomAccessFile source) throws Exception {
        CompletableFuture<Uri> choice = new CompletableFuture<>();
        main.post(() -> activity.chooseBackupDestination(name, choice));
        Uri uri;
        try {
            uri = choice.get(270, TimeUnit.SECONDS);
        } catch (TimeoutException te) {
            choice.cancel(false);
            throw new Exception("timeout");
        } catch (InterruptedException ie) {
            choice.cancel(false);
            Thread.currentThread().interrupt();
            throw new Exception("cancelled");
        } catch (java.util.concurrent.ExecutionException ee) {
            throw new Exception("storage_unavailable");
        }
        if (uri == null) throw new Exception("cancelled");
        // The system grants this one document. Never pass its URI back into page scripts.
        try (OutputStream stream = activity.getContentResolver().openOutputStream(uri, "wt")) {
            if (stream == null) throw new IOException();
            if (source == null) {
                stream.write(bytes);
            } else {
                byte[] buffer = new byte[64 * 1024];
                int n;
                while ((n = source.read(buffer)) != -1) stream.write(buffer, 0, n);
            }
            stream.flush();
        } catch (IOException | RuntimeException e) {
            throw new Exception("storage_unavailable");
        }
        return new JSONObject().put("ok", true);
    }

    private void reply(String id, boolean ok, Object data, String code, String message) {
        try {
            JSONObject o = new JSONObject();
            o.put("id", id);
            o.put("ok", ok);
            o.put("data", data == null ? JSONObject.NULL : data);
            o.put("code", code);
            o.put("message", message);
            String json = o.toString();
            String b64 = Base64.encodeToString(json.getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP);
            String js = "window.dispatchEvent(new CustomEvent('yanjian-native-result',{detail:JSON.parse(new TextDecoder().decode(Uint8Array.from(atob('" + b64 + "'),function(c){return c.charCodeAt(0);})))}));";
            main.post(() -> { if (mainWebView != null) mainWebView.evaluateJavascript(js, null); });
        } catch (Exception ignored) {
            // Never crash JavaBridge thread on reply serialization.
        }
    }
}
