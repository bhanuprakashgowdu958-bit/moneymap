package com.moneymap.app;

import android.content.Context;
import android.content.SharedPreferences;

public final class MoneyMapPrefs {
    private static final String PREF_NAME = "MoneyMapAutoTrackPrefs";
    private static final String KEY_WEBHOOK_URL = "webhook_url";
    private static final String KEY_BUDGET_CHECK_BASE = "budget_check_base";
    private static final String KEY_AUTO_TRACK = "auto_track_enabled";
    private static final String KEY_SMS_AUTO_TRACK = "sms_auto_track_enabled";
    private static final String KEY_APP_GUARD = "app_guard_enabled";
    private static final String KEY_LAST_GUARD_ALERTS = "last_guard_alerts";
    private static final String KEY_PENDING_WEBHOOKS = "pending_webhook_queue";
    private static final String KEY_RECENT_DEDUPE = "recent_dedupe_events";
    private static final String KEY_CAPTURE_LOGS = "capture_diagnostic_logs";
    private static final String KEY_CACHED_APK_VERSION = "cached_apk_version";
    private static final String KEY_CACHED_APK_URL = "cached_apk_url";
    private static final String KEY_CACHED_APK_BYTES = "cached_apk_bytes";

    private MoneyMapPrefs() {}

    private static SharedPreferences prefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE);
    }

    public static void setConfig(Context context, String webhookUrl, String budgetCheckBase) {
        SharedPreferences.Editor ed = prefs(context).edit();
        if (webhookUrl != null) ed.putString(KEY_WEBHOOK_URL, webhookUrl.trim());
        if (budgetCheckBase != null) ed.putString(KEY_BUDGET_CHECK_BASE, budgetCheckBase.trim());
        ed.apply();
    }

    public static String getWebhookUrl(Context context) {
        return prefs(context).getString(KEY_WEBHOOK_URL, "");
    }

    public static String getBudgetCheckBase(Context context) {
        return prefs(context).getString(KEY_BUDGET_CHECK_BASE, "");
    }

    public static boolean isAutoTrackEnabled(Context context) {
        return prefs(context).getBoolean(KEY_AUTO_TRACK, true);
    }

    public static void setAutoTrackEnabled(Context context, boolean enabled) {
        prefs(context).edit().putBoolean(KEY_AUTO_TRACK, enabled).apply();
    }

    public static boolean isSmsAutoTrackEnabled(Context context) {
        return prefs(context).getBoolean(KEY_SMS_AUTO_TRACK, true);
    }

    public static void setSmsAutoTrackEnabled(Context context, boolean enabled) {
        prefs(context).edit().putBoolean(KEY_SMS_AUTO_TRACK, enabled).apply();
    }

    public static boolean isAppGuardEnabled(Context context) {
        return prefs(context).getBoolean(KEY_APP_GUARD, false);
    }

    public static void setAppGuardEnabled(Context context, boolean enabled) {
        prefs(context).edit().putBoolean(KEY_APP_GUARD, enabled).apply();
    }

    public static long getLastGuardAlertTime(Context context, String pkg) {
        return prefs(context).getLong(KEY_LAST_GUARD_ALERTS + "_" + pkg, 0L);
    }

    public static void setLastGuardAlertTime(Context context, String pkg, long ts) {
        prefs(context).edit().putLong(KEY_LAST_GUARD_ALERTS + "_" + pkg, ts).apply();
    }

    public static String getPendingWebhooksJson(Context context) {
        return prefs(context).getString(KEY_PENDING_WEBHOOKS, "[]");
    }

    public static void setPendingWebhooksJson(Context context, String jsonArray) {
        prefs(context).edit().putString(KEY_PENDING_WEBHOOKS, jsonArray == null ? "[]" : jsonArray).commit();
    }

    public static String getRecentDedupeJson(Context context) {
        return prefs(context).getString(KEY_RECENT_DEDUPE, "{}");
    }

    public static void setRecentDedupeJson(Context context, String jsonObject) {
        prefs(context).edit().putString(KEY_RECENT_DEDUPE, jsonObject == null ? "{}" : jsonObject).apply();
    }

    public static String getCaptureLogsJson(Context context) {
        return prefs(context).getString(KEY_CAPTURE_LOGS, "[]");
    }

    public static void setCaptureLogsJson(Context context, String jsonArray) {
        prefs(context).edit().putString(KEY_CAPTURE_LOGS, jsonArray == null ? "[]" : jsonArray).apply();
    }

    public static void setCachedApkMeta(Context context, String version, String url, long bytes) {
        prefs(context).edit()
            .putString(KEY_CACHED_APK_VERSION, version == null ? "" : version)
            .putString(KEY_CACHED_APK_URL, url == null ? "" : url)
            .putLong(KEY_CACHED_APK_BYTES, bytes)
            .apply();
    }

    public static void clearCachedApkMeta(Context context) {
        prefs(context).edit()
            .remove(KEY_CACHED_APK_VERSION)
            .remove(KEY_CACHED_APK_URL)
            .remove(KEY_CACHED_APK_BYTES)
            .apply();
    }

    public static String getCachedApkVersion(Context context) {
        return prefs(context).getString(KEY_CACHED_APK_VERSION, "");
    }

    public static String getCachedApkUrl(Context context) {
        return prefs(context).getString(KEY_CACHED_APK_URL, "");
    }

    public static long getCachedApkBytes(Context context) {
        return prefs(context).getLong(KEY_CACHED_APK_BYTES, 0L);
    }
}
