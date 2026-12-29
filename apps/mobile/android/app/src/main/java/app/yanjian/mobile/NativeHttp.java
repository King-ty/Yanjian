package app.yanjian.mobile;

import android.util.Base64;

import org.json.JSONException;
import org.json.JSONObject;
import org.json.JSONTokener;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Locale;
import java.util.Map;

public final class NativeHttp {
    private NativeHttp() {}

    private static URI checkUri(String url) throws Exception {
        URI u = new URI(url);
        String scheme = u.getScheme();
        if (scheme == null || !scheme.equalsIgnoreCase("https")) throw new Exception("invalid_args");
        if (u.getHost() == null || u.getHost().isEmpty() || u.getUserInfo() != null) throw new Exception("invalid_args");
        return u;
    }

    private static byte[] readLimited(InputStream in) throws Exception {
        if (in == null) return new byte[0];
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        byte[] buf = new byte[16384];
        int total = 0;
        int n;
        try {
            while ((n = in.read(buf)) != -1) {
                total += n;
                if (total > 16 * 1024 * 1024) throw new Exception("invalid_response");
                bos.write(buf, 0, n);
            }
        } finally {
            try { in.close(); } catch (Exception ignored) {}
        }
        return bos.toByteArray();
    }

    private static JSONObject doConn(String url, String method, JSONObject headers, String body, boolean hasBody, String forcedOrigin) throws Exception {
        checkUri(url);
        HttpURLConnection conn = (HttpURLConnection) new URI(url).toURL().openConnection();
        try {
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(30000);
            conn.setReadTimeout(30000);
            String m = method.toUpperCase(Locale.ROOT);
            if (!m.equals("GET") && !m.equals("POST") && !m.equals("PUT") && !m.equals("PATCH") && !m.equals("DELETE") && !m.equals("HEAD")) m = "GET";
            conn.setRequestMethod(m);
            conn.setUseCaches(false);

            if (headers != null) {
                String host = URI.create(url).getHost().toLowerCase(Locale.ROOT);
                boolean uploadPack = m.equals("POST") && url.matches("https://github[.]com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+[.]git/git-upload-pack");
                java.util.Iterator<String> it = headers.keys();
                while (it.hasNext()) {
                    String k = it.next();
                    String lk = k.toLowerCase(Locale.ROOT);
                    if (lk.equals("origin") || lk.equals("host") || lk.equals("content-length")) continue;
                    Object vo = headers.opt(k);
                    if (!(vo instanceof String)) continue;
                    String v = (String) vo;
                    if (lk.equals("authorization") && !host.equals("api.github.com") && !host.equals("api.zotero.org") && !uploadPack) throw new Exception("invalid_args");
                    conn.setRequestProperty(k, v);
                }
            }
            if (forcedOrigin != null) {
                conn.setRequestProperty("Origin", forcedOrigin);
                conn.setRequestProperty("Content-Type", "application/json");
                conn.setRequestProperty("Accept", "application/json");
                conn.setRequestProperty("User-Agent", "Yanjian-Mobile/1");
            }
            if (hasBody && !m.equals("GET") && !m.equals("HEAD") && body != null) {
                byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
                conn.setDoOutput(true);
                OutputStream os = conn.getOutputStream();
                try { os.write(bytes); os.flush(); } finally { os.close(); }
            }

            int code = conn.getResponseCode();
            InputStream stream = code >= 400 ? conn.getErrorStream() : conn.getInputStream();
            byte[] respBytes = readLimited(stream);
            JSONObject outH = new JSONObject();
            Map<String, List<String>> hmap = conn.getHeaderFields();
            if (hmap != null) {
                for (Map.Entry<String, List<String>> e : hmap.entrySet()) {
                    String k = e.getKey();
                    List<String> vals = e.getValue();
                    if (k == null || vals == null || vals.isEmpty() || vals.get(0) == null) continue;
                    outH.put(k.toLowerCase(Locale.ROOT), vals.get(0));
                }
            }
            JSONObject out = new JSONObject();
            out.put("status", code);
            out.put("headers", outH);
            out.put("bodyBase64", Base64.encodeToString(respBytes, Base64.NO_WRAP));
            return out;
        } catch (java.net.SocketTimeoutException e) {
            throw new Exception("timeout");
        } catch (java.net.UnknownHostException | java.net.ConnectException e) {
            throw new Exception("network_failed");
        } catch (java.io.IOException e) {
            throw new Exception("network_failed");
        } finally {
            conn.disconnect();
        }
    }

    public static JSONObject request(JSONObject args) throws Exception {
        String url = args.optString("url", "");
        String method = args.optString("method", "GET");
        JSONObject headers = args.optJSONObject("headers");
        boolean hasBody = args.has("body") && !args.isNull("body");
        String body = hasBody ? args.optString("body", "") : "";
        return doConn(url, method, headers, body, hasBody, null);
    }

    public static JSONObject exchange(JSONObject args) throws Exception {
        String gw = args.optString("gatewayUrl", "").replaceAll("/+$", "");
        String code = args.optString("code", "");
        String cv = args.optString("codeVerifier", "");
        String ru = args.optString("redirectUri", "");
        if (!code.matches("^[-_a-zA-Z0-9.]{1,512}$")) throw new Exception("invalid_args");
        if (!cv.matches("^[A-Za-z0-9._~-]{43,128}$")) throw new Exception("invalid_args");
        if (!ru.startsWith("https://")) throw new Exception("invalid_args");
        checkUri(gw);
        JSONObject payload = new JSONObject();
        payload.put("code", code);
        payload.put("code_verifier", cv);
        payload.put("redirect_uri", ru);
        JSONObject raw = doConn(gw + "/auth/oauth/exchange", "POST", null, payload.toString(), true, "https://king-ty.github.io");
        Object bodyObj;
        try {
            String decoded = new String(Base64.decode(raw.getString("bodyBase64"), Base64.NO_WRAP), StandardCharsets.UTF_8);
            bodyObj = new JSONTokener(decoded).nextValue();
        } catch (Exception e) {
            bodyObj = new JSONObject().put("error", "Non-JSON gateway response");
        }
        JSONObject out = new JSONObject();
        out.put("status", raw.getInt("status"));
        out.put("body", bodyObj == null ? JSONObject.NULL : bodyObj);
        return out;
    }
}
