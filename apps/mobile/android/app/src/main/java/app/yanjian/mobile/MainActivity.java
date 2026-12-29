package app.yanjian.mobile;

import android.app.Dialog;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.DocumentsContract;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.CompletableFuture;

public class MainActivity extends android.app.Activity {
    private static final String VIRTUAL_ORIGIN = "https://yanjian.local";
    private WebView mainWebView;
    private NativeBridge bridge;
    private Dialog oauthDialog;
    private WebView oauthWebView;
    private String pendingTargetHash = "";
    private java.util.concurrent.CompletableFuture<Boolean> notifPermFuture;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Window w = getWindow();
        w.setStatusBarColor(Color.WHITE);
        w.setNavigationBarColor(Color.WHITE);
        w.getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);

        FrameLayout root = new FrameLayout(this);
        applyInsets(root);
        mainWebView = new WebView(this);
        mainWebView.setBackgroundColor(Color.WHITE);
        configureWebSettings(mainWebView);
        mainWebView.setWebViewClient(new LocalClient());
        mainWebView.setWebChromeClient(new BackupChooser());
        mainWebView.addJavascriptInterface(bridge = new NativeBridge(this, mainWebView), "YanjianNative");
        root.addView(mainWebView, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(root);

        handleShareIntent(getIntent());
        handleTargetIntent(getIntent());
        NotificationBridge.scheduleTimesFromPrefs(this);
        mainWebView.loadUrl(VIRTUAL_ORIGIN + "/index.html");
    }

    private static final int OPEN_BACKUP = 5101;
    private ValueCallback<Uri[]> pendingBackup;

    private static final int SAVE_BACKUP = 5102;
    private CompletableFuture<Uri> pendingSave;

    void chooseBackupDestination(String filename, CompletableFuture<Uri> result) {
        if (!onBackupPage() || pendingBackup != null || pendingSave != null) {
            result.completeExceptionally(new IllegalStateException());
            return;
        }
        pendingSave = result;
        Intent create = new Intent(Intent.ACTION_CREATE_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE)
                .setType("application/json")
                .putExtra(Intent.EXTRA_TITLE, filename);
        try {
            startActivityForResult(create, SAVE_BACKUP);
        } catch (ActivityNotFoundException | SecurityException e) {
            pendingSave = null;
            result.completeExceptionally(e);
        }
    }

    private boolean isGrantedDocument(Intent data, Uri uri, int grant) {
        return uri != null && onBackupPage() && "content".equals(uri.getScheme())
                && DocumentsContract.isDocumentUri(this, uri) && (data.getFlags() & grant) != 0;
    }

    private void finishSave(int code, Intent data, Uri uri) {
        CompletableFuture<Uri> pending = pendingSave;
        pendingSave = null;
        if (pending == null) return;
        if (code == RESULT_CANCELED) pending.complete(null);
        else if (isGrantedDocument(data, uri, Intent.FLAG_GRANT_WRITE_URI_PERMISSION)) pending.complete(uri);
        else pending.completeExceptionally(new IllegalStateException());
    }

    boolean onBackupPage() {
        if (mainWebView == null) return false;
        String url = mainWebView.getUrl();
        if (url == null || !url.startsWith(VIRTUAL_ORIGIN + "/index.html#")) return false;
        String route = Uri.parse(url).getFragment();
        return route != null && route.matches("/?settings([?].*)?");
    }

    private final class BackupChooser extends WebChromeClient {
        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> reply, FileChooserParams params) {
            boolean json = false;
            for (String type : params.getAcceptTypes()) {
                if ("application/json".equalsIgnoreCase(type) || ".json".equalsIgnoreCase(type)) json = true;
            }
            if (view != mainWebView || !onBackupPage() || !json || params.isCaptureEnabled()
                    || params.getMode() != FileChooserParams.MODE_OPEN || pendingBackup != null || pendingSave != null) {
                return false;
            }
            pendingBackup = reply;
            Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("application/json");
            try {
                startActivityForResult(intent, OPEN_BACKUP);
            } catch (ActivityNotFoundException | SecurityException e) {
                finishBackup(null);
            }
            return true;
        }
    }

    private void finishBackup(Uri result) {
        ValueCallback<Uri[]> reply = pendingBackup;
        pendingBackup = null;
        if (reply != null) reply.onReceiveValue(result == null ? null : new Uri[]{result});
    }

    @Override
    protected void onActivityResult(int request, int code, Intent data) {
        super.onActivityResult(request, code, data);
        if (request != OPEN_BACKUP && request != SAVE_BACKUP) return;
        Uri uri = code == RESULT_OK && data != null && data.getClipData() == null ? data.getData() : null;
        if (request == SAVE_BACKUP) {
            finishSave(code, data, uri);
        } else {
            finishBackup(isGrantedDocument(data, uri, Intent.FLAG_GRANT_READ_URI_PERMISSION) ? uri : null);
        }
    }

    private void applyInsets(View v) {
        v.setOnApplyWindowInsetsListener((view, insets) -> {
            int top, bottom;
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars());
                top = bars.top; bottom = bars.bottom;
            } else {
                top = insets.getSystemWindowInsetTop();
                bottom = insets.getSystemWindowInsetBottom();
            }
            view.setPadding(0, top, 0, bottom);
            return insets;
        });
        v.requestApplyInsets();
    }

    private static void configureWebSettings(WebView wv) {
        WebSettings s = wv.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        if ((wv.getContext().getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            WebView.setWebContentsDebuggingEnabled(true);
        }
    }

    private void handleShareIntent(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction()) || bridge == null) return;
        CharSequence extra = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        if (extra != null) bridge.addSharedText(extra.toString());
        Uri data = intent.getData();
        if (data != null) bridge.addSharedText(data.toString());
        ClipData clip = intent.getClipData();
        if (clip != null) {
            for (int i = 0; i < clip.getItemCount(); i++) {
                CharSequence t = clip.getItemAt(i).getText();
                if (t != null) bridge.addSharedText(t.toString());
            }
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleShareIntent(intent);
        handleTargetIntent(intent);
    }

    private void handleTargetIntent(Intent intent) {
        if (intent == null) return;
        String t = intent.getStringExtra(NotificationBridge.EXTRA_TARGET);
        if (t != null && t.matches("^#[A-Za-z0-9/_-]{1,60}$")) {
            pendingTargetHash = t;
            applyPendingTargetHash();
        }
    }

    void applyPendingTargetHash() {
        if (pendingTargetHash.isEmpty() || mainWebView == null) return;
        String cur = mainWebView.getUrl();
        if (cur == null || !cur.startsWith(VIRTUAL_ORIGIN + "/index.html")) return;
        mainWebView.evaluateJavascript("window.location.hash = " + org.json.JSONObject.quote(pendingTargetHash), null);
        pendingTargetHash = "";
    }

    java.util.concurrent.CompletableFuture<Boolean> requestNotifPermission() {
        if (android.os.Build.VERSION.SDK_INT < 33 || NotificationBridge.isNotificationsEnabled(this)) {
            return java.util.concurrent.CompletableFuture.completedFuture(NotificationBridge.isNotificationsEnabled(this));
        }
        notifPermFuture = new java.util.concurrent.CompletableFuture<>();
        runOnUiThread(() -> requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, NotificationBridge.REQ_PERMISSION));
        return notifPermFuture;
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == NotificationBridge.REQ_PERMISSION && notifPermFuture != null) {
            boolean granted = grantResults.length > 0 && grantResults[0] == android.content.pm.PackageManager.PERMISSION_GRANTED;
            notifPermFuture.complete(granted || NotificationBridge.isNotificationsEnabled(this));
            notifPermFuture = null;
        }
    }

    void openExternalUrl(String url) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
        } catch (Exception ignored) {
            // No external handler installed.
        }
    }

    private static boolean isLocalPage(String url) {
        if (url == null) return false;
        Uri u = Uri.parse(url);
        String path = u.getPath();
        return "https".equals(u.getScheme()) && "yanjian.local".equals(u.getHost()) && (path == null || path.isEmpty() || path.equals("/") || path.equals("/index.html"));
    }

    private static WebResourceResponse statusResp(int code, String reason, String mime, byte[] data) {
        Map<String, String> h = new HashMap<>();
        h.put("Cache-Control", "no-store");
        h.put("X-Content-Type-Options", "nosniff");
        return new WebResourceResponse(mime, "utf-8", code, reason, h, new ByteArrayInputStream(data));
    }

    private WebResourceResponse localAssetResp(String pathPart) {
        String p = pathPart == null ? "" : pathPart;
        if (p.startsWith("/")) p = p.substring(1);
        if (!p.equals("index.html") && !p.matches("assets/[A-Za-z0-9_.-]+")) {
            return statusResp(403, "Forbidden", "text/plain", new byte[0]);
        }
        String mime = p.endsWith(".html") ? "text/html" : p.endsWith(".js") ? "application/javascript" : p.endsWith(".css") ? "text/css" : p.endsWith(".svg") ? "image/svg+xml" : p.endsWith(".json") ? "application/json" : "application/octet-stream";
        try {
            InputStream in = getAssets().open("mobile-web/" + p);
            Map<String, String> h = new HashMap<>();
            h.put("Cache-Control", "no-store");
            h.put("X-Content-Type-Options", "nosniff");
            return new WebResourceResponse(mime, "utf-8", 200, "OK", h, in);
        } catch (IOException e) {
            return statusResp(404, "Not Found", "text/plain", new byte[0]);
        }
    }

    private final class LocalClient extends WebViewClient {
        @Override
        public void onPageFinished(WebView view, String url) {
            super.onPageFinished(view, url);
            applyPendingTargetHash();
        }
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            return handleIntercept(request.getUrl().toString());
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, String url) {
            return handleIntercept(url);
        }

        private WebResourceResponse handleIntercept(String url) {
            if (url == null) return statusResp(403, "Forbidden", "text/plain", new byte[0]);
            if (url.startsWith(VIRTUAL_ORIGIN + "/")) return localAssetResp(Uri.parse(url).getPath());
            if (url.startsWith("https://") || url.startsWith("http://")) return statusResp(403, "Forbidden", "text/plain", new byte[0]);
            return null;
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            String u = request.getUrl().toString();
            if (isLocalPage(u)) return false;
            openExternalUrl(u);
            return true;
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, String url) {
            if (isLocalPage(url)) return false;
            openExternalUrl(url);
            return true;
        }
    }

    private boolean isCallbackMatch(String url, String prefix) {
        if (url == null || prefix == null || !url.startsWith(prefix)) return false;
        String rest = url.substring(prefix.length());
        return rest.isEmpty() || rest.startsWith("?") || rest.startsWith("/") || rest.startsWith("#");
    }

    private final class OAuthClient extends WebViewClient {
        private final String prefix;
        private final CompletableFuture<JSONObject> future;

        OAuthClient(String prefix, CompletableFuture<JSONObject> future) {
            this.prefix = prefix;
            this.future = future;
        }

        private boolean handleCallbackUrl(String url) {
            if (!isCallbackMatch(url, prefix)) return false;
            try {
                future.complete(new JSONObject().put("callbackUrl", url));
            } catch (Exception ignored) {}
            runOnUiThread(() -> dismissOAuthModalInternal());
            return true;
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            String url = request.getUrl().toString();
            if (request.isForMainFrame() && handleCallbackUrl(url)) {
                return statusResp(200, "OK", "text/html", new byte[0]);
            }
            return null;
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            return checkNav(request.getUrl().toString());
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, String url) {
            return checkNav(url);
        }

        private boolean checkNav(String url) {
            if (url == null) return true;
            if (handleCallbackUrl(url)) return true;
            if (url.startsWith("https://github.com/") || url.equals("https://github.com")) return false;
            openExternalUrl(url);
            return true;
        }
    }

    void openOAuthModal(String authorizeUrl, String callbackPrefix, CompletableFuture<JSONObject> future) {
        if (oauthDialog != null && oauthDialog.isShowing()) oauthDialog.dismiss();

        oauthDialog = new Dialog(this, android.R.style.Theme_Material_Light_NoActionBar);
        oauthDialog.requestWindowFeature(Window.FEATURE_NO_TITLE);
        Window win = oauthDialog.getWindow();
        if (win != null) {
            win.setBackgroundDrawable(new ColorDrawable(Color.WHITE));
            win.setStatusBarColor(Color.WHITE);
            win.setNavigationBarColor(Color.WHITE);
            win.getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        }

        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setBackgroundColor(Color.WHITE);
        applyInsets(col);

        LinearLayout bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(android.view.Gravity.CENTER_VERTICAL);
        bar.setPadding(dp(16), 0, dp(12), 0);

        TextView title = new TextView(this);
        title.setText("登录 GitHub 授权");
        title.setTextSize(16);
        title.setTextColor(Color.parseColor("#142033"));
        bar.addView(title, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));

        Button cancel = new Button(this);
        cancel.setText("取消");
        cancel.setTextSize(14);
        cancel.setTextColor(Color.parseColor("#215ADD"));
        cancel.setBackgroundTintList(ColorStateList.valueOf(Color.parseColor("#EEF4FE")));
        cancel.setOnClickListener(v -> dismissOAuthModalInternal());
        bar.addView(cancel, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        col.addView(bar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(52)));

        oauthWebView = new WebView(this);
        configureWebSettings(oauthWebView);
        oauthWebView.setWebViewClient(new OAuthClient(callbackPrefix, future));
        col.addView(oauthWebView, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));

        oauthDialog.setContentView(col);
        oauthDialog.setCancelable(true);
        oauthDialog.setCanceledOnTouchOutside(false);
        oauthDialog.setOnDismissListener(d -> {
            future.completeExceptionally(new Exception("user_denied"));
            cleanupOAuthWebView();
            oauthDialog = null;
        });
        oauthDialog.show();
        Window dw = oauthDialog.getWindow();
        if (dw != null) dw.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
        oauthWebView.loadUrl(authorizeUrl);
    }

    private void dismissOAuthModalInternal() {
        if (oauthDialog != null && oauthDialog.isShowing()) oauthDialog.dismiss();
    }

    void dismissOAuthModalExternal() {
        runOnUiThread(this::dismissOAuthModalInternal);
    }

    private void cleanupOAuthWebView() {
        if (oauthWebView != null) {
            try {
                oauthWebView.stopLoading();
                ViewGroup parent = (ViewGroup) oauthWebView.getParent();
                if (parent != null) parent.removeView(oauthWebView);
                oauthWebView.removeAllViews();
                oauthWebView.destroy();
            } catch (Exception ignored) {}
            oauthWebView = null;
        }
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

    @Override
    public void onBackPressed() {
        if (oauthDialog != null && oauthDialog.isShowing()) {
            oauthDialog.dismiss();
            return;
        }
        if (mainWebView != null && mainWebView.canGoBack()) {
            mainWebView.goBack();
            return;
        }
        super.onBackPressed();
    }

    @Override
    protected void onResume() {
        super.onResume();
        NotificationBridge.setAppForeground(true);
    }

    @Override
    protected void onPause() {
        NotificationBridge.setAppForeground(false);
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        if (bridge != null) bridge.cancelBackup();
        finishBackup(null);
        finishSave(RESULT_CANCELED, null, null);
        dismissOAuthModalInternal();
        cleanupOAuthWebView();
        if (mainWebView != null) {
            try { mainWebView.destroy(); } catch (Exception ignored) {}
            mainWebView = null;
        }
        super.onDestroy();
    }
}
