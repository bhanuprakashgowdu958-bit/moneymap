package com.moneymap.app;

import android.Manifest;
import android.app.AppOpsManager;
import android.app.PendingIntent;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Process;
import android.provider.Settings;
import android.service.notification.NotificationListenerService;
import android.util.Base64;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.lang.ref.WeakReference;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(
    name = "MoneyMapNative",
    permissions = {
        @Permission(
            alias = "notifications",
            strings = { Manifest.permission.POST_NOTIFICATIONS }
        ),
        @Permission(
            alias = "sms",
            strings = { Manifest.permission.RECEIVE_SMS }
        ),
        @Permission(
            alias = "contacts",
            strings = { Manifest.permission.READ_CONTACTS }
        )
    }
)
public class MoneyMapNativePlugin extends Plugin {
    private static final ExecutorService APK_EXECUTOR = Executors.newSingleThreadExecutor();
    private static final int MAX_REDIRECTS = 6;
    private static final long MIN_APK_BYTES = 100 * 1024L;
    private static final int MAX_SHARED_IMAGE_BYTES = 8 * 1024 * 1024;
    private static final Object SHARE_LOCK = new Object();
    private static JSObject pendingSharePayload = null;
    private static WeakReference<MoneyMapNativePlugin> activePluginRef = new WeakReference<>(null);

    @Override
    public void load() {
        super.load();
        activePluginRef = new WeakReference<>(this);
        cleanupOldApkCache();
        requestNotificationListenerRebind(getContext());
        MoneyMapExpenseWebhook.registerNetworkCallback(getContext());
        MoneyMapExpenseWebhook.flushPendingAsync(getContext());
        if (MoneyMapPrefs.isAppGuardEnabled(getContext()) && hasUsageStatsAccess(getContext())) {
            Intent svc = new Intent(getContext(), AppGuardService.class);
            ContextCompat.startForegroundService(getContext(), svc);
        }
    }

    public static void handleIncomingIntent(Context ctx, Intent intent) {
        if (ctx == null || intent == null) return;
        if (!Intent.ACTION_SEND.equals(intent.getAction())) return;

        Context appCtx = ctx.getApplicationContext();
        APK_EXECUTOR.execute(() -> {
            JSObject payload = extractSharePayload(appCtx, intent);
            if (payload == null) return;
            synchronized (SHARE_LOCK) {
                pendingSharePayload = payload;
            }
            MoneyMapNativePlugin plugin = activePluginRef.get();
            if (plugin != null) {
                plugin.notifyListeners("sharedReceipt", payload);
            }
        });
    }

    private static JSObject extractSharePayload(Context ctx, Intent intent) {
        String type = intent.getType();
        if (type != null && type.startsWith("image/")) {
            Uri streamUri = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                ? intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri.class)
                : intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (streamUri != null) {
                try (InputStream in = ctx.getContentResolver().openInputStream(streamUri)) {
                    if (in != null) {
                        ByteArrayOutputStream bos = new ByteArrayOutputStream();
                        byte[] buf = new byte[16 * 1024];
                        int read;
                        int total = 0;
                        while ((read = in.read(buf)) != -1) {
                            total += read;
                            if (total > MAX_SHARED_IMAGE_BYTES) return null;
                            bos.write(buf, 0, read);
                        }
                        String resolvedMime = ctx.getContentResolver().getType(streamUri);
                        if (resolvedMime == null || !resolvedMime.startsWith("image/")) {
                            resolvedMime = type;
                        }
                        String b64 = Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP);
                        JSObject obj = new JSObject();
                        obj.put("hasShare", true);
                        obj.put("kind", "image");
                        obj.put("mimeType", resolvedMime);
                        obj.put("dataUrl", "data:" + resolvedMime + ";base64," + b64);
                        return obj;
                    }
                } catch (Exception ignored) {}
            }
        }

        String sharedText = intent.getStringExtra(Intent.EXTRA_TEXT);
        if (sharedText != null && !sharedText.trim().isEmpty()) {
            JSObject obj = new JSObject();
            obj.put("hasShare", true);
            obj.put("kind", "text");
            obj.put("text", sharedText.trim());
            return obj;
        }
        return null;
    }

    @PluginMethod
    public void consumePendingShare(PluginCall call) {
        JSObject out;
        synchronized (SHARE_LOCK) {
            out = pendingSharePayload;
            pendingSharePayload = null;
        }
        if (out == null) {
            JSObject empty = new JSObject();
            empty.put("hasShare", false);
            call.resolve(empty);
            return;
        }
        call.resolve(out);
    }

    @PluginMethod
    public void syncConfig(PluginCall call) {
        String webhookUrl = call.getString("webhookUrl", "");
        String budgetCheckBase = call.getString("budgetCheckBase", "");
        MoneyMapPrefs.setConfig(getContext(), webhookUrl, budgetCheckBase);
        MoneyMapExpenseWebhook.flushPendingAsync(getContext());
        call.resolve();
    }

    @PluginMethod
    @SuppressWarnings("deprecation")
    public void getStatus(PluginCall call) {
        Context ctx = getContext();
        JSObject ret = new JSObject();
        ret.put("isNative", true);
        ret.put("hasNotificationAccess", hasNotificationListenerAccess(ctx));
        ret.put("hasSmsPermission", hasSmsPermission(ctx));
        ret.put("hasContactsPermission", hasContactsPermission(ctx));
        ret.put("hasUsageAccess", hasUsageStatsAccess(ctx));
        ret.put("hasPostNotifications", hasPostNotificationPermission(ctx));
        ret.put("canRequestPackageInstalls", canInstallPackages(ctx));
        ret.put("autoTrackEnabled", MoneyMapPrefs.isAutoTrackEnabled(ctx));
        ret.put("smsAutoTrackEnabled", MoneyMapPrefs.isSmsAutoTrackEnabled(ctx));
        ret.put("appGuardEnabled", MoneyMapPrefs.isAppGuardEnabled(ctx));
        ret.put("sdkInt", Build.VERSION.SDK_INT);
        try {
            PackageInfo info = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
            if (info != null) {
                ret.put("appVersionName", info.versionName != null ? info.versionName : "");
                long vCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                    ? info.getLongVersionCode()
                    : info.versionCode;
                ret.put("appVersionCode", vCode);
            }
        } catch (Exception ignored) {}
        call.resolve(ret);
    }

    @PluginMethod
    public void downloadApkUpdate(PluginCall call) {
        String apkUrl = call.getString("apkUrl", "");
        String version = call.getString("version", "");
        if (!isAllowedApkUrl(apkUrl)) {
            call.reject("Invalid APK download URL.");
            return;
        }

        Context ctx = getContext().getApplicationContext();
        APK_EXECUTOR.execute(() -> {
            try {
                File cached = getCachedApkIfValid(ctx, apkUrl, version);
                if (cached != null) {
                    long len = cached.length();
                    emitDownloadProgress(100, len, len);
                    JSObject ret = new JSObject();
                    ret.put("downloaded", true);
                    ret.put("cached", true);
                    ret.put("totalBytes", len);
                    call.resolve(ret);
                    return;
                }

                File finalApk = downloadApkToCache(ctx, apkUrl, version);
                long len = finalApk.length();
                emitDownloadProgress(100, len, len);
                JSObject ret = new JSObject();
                ret.put("downloaded", true);
                ret.put("cached", false);
                ret.put("totalBytes", len);
                call.resolve(ret);
            } catch (Exception err) {
                call.reject("APK download failed: " + (err.getMessage() != null ? err.getMessage() : "unknown error"));
            }
        });
    }

    @PluginMethod
    public void installApkUpdate(PluginCall call) {
        String apkUrl = call.getString("apkUrl", "");
        String version = call.getString("version", "");
        if (!isAllowedApkUrl(apkUrl)) {
            call.reject("Invalid APK download URL.");
            return;
        }

        Context ctx = getContext();
        if (!canInstallPackages(ctx)) {
            Intent permIntent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES);
            permIntent.setData(Uri.parse("package:" + ctx.getPackageName()));
            permIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(permIntent);

            JSObject ret = new JSObject();
            ret.put("started", false);
            ret.put("needsPermission", true);
            call.resolve(ret);
            return;
        }

        Context appCtx = ctx.getApplicationContext();
        APK_EXECUTOR.execute(() -> downloadAndLaunchInstaller(appCtx, apkUrl, version, call));
    }

    private File getCachedApkIfValid(Context ctx, String apkUrl, String version) {
        File updatesDir = new File(ctx.getCacheDir(), "updates");
        File finalApk = new File(updatesDir, "MoneyMap-update.apk");
        if (!finalApk.exists() || !finalApk.isFile()) return null;

        long fileLen = finalApk.length();
        long expectedLen = MoneyMapPrefs.getCachedApkBytes(ctx);
        String cachedUrl = MoneyMapPrefs.getCachedApkUrl(ctx);
        String cachedVer = MoneyMapPrefs.getCachedApkVersion(ctx);

        if (fileLen < MIN_APK_BYTES || expectedLen <= 0 || fileLen != expectedLen) {
            return null;
        }
        if (version != null && !version.isEmpty() && !version.equals(cachedVer)) {
            return null;
        }
        if (!apkUrl.equals(cachedUrl)) {
            return null;
        }
        return finalApk;
    }

    private File downloadApkToCache(Context ctx, String apkUrl, String version) throws Exception {
        HttpURLConnection conn = null;
        File tempFile = null;
        try {
            File updatesDir = new File(ctx.getCacheDir(), "updates");
            if (!updatesDir.exists() && !updatesDir.mkdirs()) {
                throw new IllegalStateException("Could not create update cache folder.");
            }
            tempFile = new File(updatesDir, "MoneyMap-update.apk.tmp");
            File finalApk = new File(updatesDir, "MoneyMap-update.apk");

            conn = openWithRedirects(apkUrl);
            int code = conn.getResponseCode();
            if (code < 200 || code >= 300) {
                throw new IllegalStateException("APK download returned HTTP " + code);
            }

            long totalBytes = conn.getContentLengthLong();
            long downloaded = 0L;
            int lastPct = -1;
            long lastBytesEmit = 0L;

            try (InputStream in = conn.getInputStream();
                 FileOutputStream out = new FileOutputStream(tempFile, false)) {
                byte[] buffer = new byte[16 * 1024];
                int read;
                while ((read = in.read(buffer)) != -1) {
                    out.write(buffer, 0, read);
                    downloaded += read;
                    if (totalBytes > 0) {
                        int pct = (int) Math.min(99, (downloaded * 100L) / totalBytes);
                        if (pct != lastPct) {
                            lastPct = pct;
                            emitDownloadProgress(pct, downloaded, totalBytes);
                        }
                    } else if (downloaded - lastBytesEmit >= 128 * 1024L) {
                        lastBytesEmit = downloaded;
                        emitDownloadProgress(-1, downloaded, -1L);
                    }
                }
                out.flush();
            }

            if (downloaded < MIN_APK_BYTES) {
                if (tempFile.exists()) tempFile.delete();
                throw new IllegalStateException("Downloaded file is too small to be a valid APK.");
            }

            if (finalApk.exists()) finalApk.delete();
            if (!tempFile.renameTo(finalApk)) {
                throw new IllegalStateException("Failed to prepare APK file.");
            }

            MoneyMapPrefs.setCachedApkMeta(ctx, version, apkUrl, finalApk.length());
            return finalApk;
        } catch (Exception err) {
            if (tempFile != null && tempFile.exists()) tempFile.delete();
            throw err;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private void downloadAndLaunchInstaller(Context ctx, String apkUrl, String version, PluginCall call) {
        try {
            File finalApk = getCachedApkIfValid(ctx, apkUrl, version);
            if (finalApk == null) {
                finalApk = downloadApkToCache(ctx, apkUrl, version);
            }
            emitDownloadProgress(100, finalApk.length(), finalApk.length());

            String installMode = "session";
            try {
                installWithPackageInstaller(ctx, finalApk);
            } catch (Exception sessionErr) {
                installMode = "intent";
                // Fallback to legacy package installer intent on OEM ROMs if session fails
                Uri apkUri = FileProvider.getUriForFile(
                    ctx,
                    ctx.getPackageName() + ".fileprovider",
                    finalApk
                );
                Intent installIntent = new Intent(Intent.ACTION_VIEW);
                installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
                installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(installIntent);
            }

            JSObject ret = new JSObject();
            ret.put("started", true);
            ret.put("needsPermission", false);
            ret.put("mode", installMode);
            call.resolve(ret);
        } catch (Exception err) {
            call.reject("APK update failed: " + (err.getMessage() != null ? err.getMessage() : "unknown error"));
        }
    }

    private void installWithPackageInstaller(Context ctx, File apkFile) throws Exception {
        PackageInstaller installer = ctx.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams params =
            new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(ctx.getPackageName());
        params.setSize(apkFile.length());

        int sessionId = installer.createSession(params);
        try (PackageInstaller.Session session = installer.openSession(sessionId)) {
            try (InputStream in = new FileInputStream(apkFile);
                 OutputStream out = session.openWrite("moneymap_update.apk", 0, apkFile.length())) {
                byte[] buffer = new byte[32 * 1024];
                int read;
                while ((read = in.read(buffer)) != -1) {
                    out.write(buffer, 0, read);
                }
                session.fsync(out);
            }

            Intent statusIntent = new Intent(ctx, ApkInstallReceiver.class);
            statusIntent.setAction(ApkInstallReceiver.ACTION_INSTALL_STATUS);

            int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                piFlags |= PendingIntent.FLAG_MUTABLE;
            }
            PendingIntent pendingIntent = PendingIntent.getBroadcast(ctx, sessionId, statusIntent, piFlags);

            emitApkInstallState("installing", "");
            session.commit(pendingIntent.getIntentSender());
        }
    }

    private static boolean isAllowedApkUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.trim().isEmpty()) return false;
        try {
            Uri uri = Uri.parse(rawUrl.trim());
            if (!"https".equalsIgnoreCase(uri.getScheme())) return false;
            String host = uri.getHost();
            if (host == null) return false;
            String lowerHost = host.toLowerCase(Locale.US);
            return lowerHost.equals("github.com")
                || lowerHost.equals("objects.githubusercontent.com")
                || lowerHost.equals("release-assets.githubusercontent.com")
                || lowerHost.equals("moneymap-pl9w.vercel.app");
        } catch (Exception ignored) {
            return false;
        }
    }

    private static HttpURLConnection openWithRedirects(String rawUrl) throws Exception {
        String current = rawUrl;
        for (int i = 0; i < MAX_REDIRECTS; i++) {
            if (!isAllowedApkUrl(current)) {
                throw new IllegalStateException("Blocked disallowed APK URL host.");
            }
            HttpURLConnection conn = (HttpURLConnection) new URL(current).openConnection();
            try {
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(30000);
                conn.setRequestProperty("User-Agent", "MoneyMap-Android-Updater");
                int code = conn.getResponseCode();
                if (code == HttpURLConnection.HTTP_MOVED_PERM
                    || code == HttpURLConnection.HTTP_MOVED_TEMP
                    || code == HttpURLConnection.HTTP_SEE_OTHER
                    || code == 307
                    || code == 308) {
                    String location = conn.getHeaderField("Location");
                    conn.disconnect();
                    if (!isAllowedApkUrl(location)) {
                        throw new IllegalStateException("Invalid redirect target.");
                    }
                    current = location;
                    continue;
                }
                return conn;
            } catch (Exception ex) {
                conn.disconnect();
                throw ex;
            }
        }
        throw new IllegalStateException("Too many redirects while downloading APK.");
    }

    private void emitDownloadProgress(int percent, long downloadedBytes, long totalBytes) {
        JSObject data = new JSObject();
        data.put("percent", percent);
        data.put("downloadedBytes", downloadedBytes);
        data.put("totalBytes", totalBytes);
        notifyListeners("apkDownloadProgress", data);
    }

    public static void emitApkInstallState(String state, String message) {
        MoneyMapNativePlugin plugin = activePluginRef.get();
        if (plugin == null) return;
        JSObject data = new JSObject();
        data.put("state", state);
        if (message != null && !message.isEmpty()) {
            data.put("message", message);
        }
        plugin.notifyListeners("apkInstallState", data);
    }

    private void cleanupOldApkCache() {
        try {
            File updatesDir = new File(getContext().getCacheDir(), "updates");
            if (!updatesDir.isDirectory()) return;
            File[] files = updatesDir.listFiles();
            if (files == null) return;
            long cutoff = System.currentTimeMillis() - (2 * 60 * 60 * 1000L);
            for (File f : files) {
                if (f.getName().endsWith(".tmp") || f.lastModified() < cutoff) {
                    f.delete();
                }
            }
        } catch (Exception ignored) {}
    }

    @PluginMethod
    public void setAutoTrackEnabled(PluginCall call) {
        boolean enabled = call.getBoolean("enabled", true);
        MoneyMapPrefs.setAutoTrackEnabled(getContext(), enabled);
        call.resolve();
    }

    @PluginMethod
    public void setSmsAutoTrackEnabled(PluginCall call) {
        boolean enabled = call.getBoolean("enabled", true);
        MoneyMapPrefs.setSmsAutoTrackEnabled(getContext(), enabled);
        call.resolve();
    }

    @PluginMethod
    public void setAppGuardEnabled(PluginCall call) {
        boolean enabled = call.getBoolean("enabled", false);
        MoneyMapPrefs.setAppGuardEnabled(getContext(), enabled);
        Intent svc = new Intent(getContext(), AppGuardService.class);
        if (enabled && hasUsageStatsAccess(getContext())) {
            ContextCompat.startForegroundService(getContext(), svc);
        } else {
            getContext().stopService(svc);
        }
        call.resolve();
    }

    @PluginMethod
    public void openNotificationAccessSettings(PluginCall call) {
        Intent intent = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
        call.resolve();
    }

    @PluginMethod
    public void openUsageAccessSettings(PluginCall call) {
        Intent intent = new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
        call.resolve();
    }

    @PluginMethod
    public void openAppInfoSettings(PluginCall call) {
        Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
        intent.setData(Uri.fromParts("package", getContext().getPackageName(), null));
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
        call.resolve();
    }

    @PluginMethod
    public void requestNotificationPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || hasPostNotificationPermission(getContext())) {
            JSObject ret = new JSObject();
            ret.put("granted", true);
            call.resolve(ret);
            return;
        }
        requestPermissionForAlias("notifications", call, "notificationPermCallback");
    }

    @PermissionCallback
    private void notificationPermCallback(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", getPermissionState("notifications") == PermissionState.GRANTED);
        call.resolve(ret);
    }

    @PluginMethod
    public void requestSmsPermission(PluginCall call) {
        if (hasSmsPermission(getContext())) {
            JSObject ret = new JSObject();
            ret.put("granted", true);
            call.resolve(ret);
            return;
        }
        requestPermissionForAlias("sms", call, "smsPermCallback");
    }

    @PermissionCallback
    private void smsPermCallback(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", getPermissionState("sms") == PermissionState.GRANTED || hasSmsPermission(getContext()));
        call.resolve(ret);
    }

    @PluginMethod
    public void requestContactsPermission(PluginCall call) {
        if (hasContactsPermission(getContext())) {
            JSObject ret = new JSObject();
            ret.put("granted", true);
            call.resolve(ret);
            return;
        }
        requestPermissionForAlias("contacts", call, "contactsPermCallback");
    }

    @PermissionCallback
    private void contactsPermCallback(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", getPermissionState("contacts") == PermissionState.GRANTED || hasContactsPermission(getContext()));
        call.resolve(ret);
    }

    @PluginMethod
    public void getDiagnostics(PluginCall call) {
        Context ctx = getContext();
        JSObject ret = new JSObject();
        String webhookUrl = MoneyMapPrefs.getWebhookUrl(ctx);
        ret.put("hasWebhookUrl", webhookUrl != null && !webhookUrl.isEmpty());
        ret.put("hasSmsPermission", hasSmsPermission(ctx));
        ret.put("hasNotificationAccess", hasNotificationListenerAccess(ctx));
        ret.put("autoTrackEnabled", MoneyMapPrefs.isAutoTrackEnabled(ctx));
        ret.put("smsAutoTrackEnabled", MoneyMapPrefs.isSmsAutoTrackEnabled(ctx));
        ret.put("pendingQueueCount", MoneyMapExpenseWebhook.getPendingQueueCount(ctx));
        ret.put("logsJson", MoneyMapPrefs.getCaptureLogsJson(ctx));
        call.resolve(ret);
    }

    public static void requestNotificationListenerRebind(Context context) {
        if (context == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return;
        if (!hasNotificationListenerAccess(context)) return;
        try {
            NotificationListenerService.requestRebind(
                new ComponentName(context, MoneyMapNotificationListener.class)
            );
        } catch (Exception ignored) {}
    }

    private static boolean canInstallPackages(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return true;
        return context.getPackageManager().canRequestPackageInstalls();
    }

    private static boolean hasSmsPermission(Context context) {
        return ContextCompat.checkSelfPermission(context, Manifest.permission.RECEIVE_SMS)
            == PackageManager.PERMISSION_GRANTED;
    }

    private static boolean hasContactsPermission(Context context) {
        return ContextCompat.checkSelfPermission(context, Manifest.permission.READ_CONTACTS)
            == PackageManager.PERMISSION_GRANTED;
    }

    private static boolean hasPostNotificationPermission(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return true;
        return ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS)
            == PackageManager.PERMISSION_GRANTED;
    }

    private static boolean hasNotificationListenerAccess(Context context) {
        String flat = Settings.Secure.getString(context.getContentResolver(), "enabled_notification_listeners");
        if (flat == null || flat.isEmpty()) return false;
        ComponentName cn = new ComponentName(context, MoneyMapNotificationListener.class);
        return flat.contains(cn.flattenToString()) || flat.contains(cn.flattenToShortString());
    }

    private static boolean hasUsageStatsAccess(Context context) {
        AppOpsManager appOps = (AppOpsManager) context.getSystemService(Context.APP_OPS_SERVICE);
        if (appOps == null) return false;
        int mode;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            mode = appOps.unsafeCheckOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), context.getPackageName());
        } else {
            mode = appOps.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), context.getPackageName());
        }
        return mode == AppOpsManager.MODE_ALLOWED;
    }
}
