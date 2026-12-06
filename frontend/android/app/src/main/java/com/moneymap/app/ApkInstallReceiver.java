package com.moneymap.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.os.Build;

import java.io.File;

public class ApkInstallReceiver extends BroadcastReceiver {
    public static final String ACTION_INSTALL_STATUS = "com.moneymap.app.ACTION_APK_INSTALL_STATUS";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        String action = intent.getAction();

        if (Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) {
            cleanupUpdateCache(context);
            String versionName = readAppVersionName(context);
            MoneyMapNotifier.showAppUpdatedNotification(context, versionName);
            return;
        }

        if (!ACTION_INSTALL_STATUS.equals(action)) return;

        int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            Intent confirmIntent = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                ? intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent.class)
                : intent.getParcelableExtra(Intent.EXTRA_INTENT);
            if (confirmIntent != null) {
                confirmIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                try {
                    context.startActivity(confirmIntent);
                    MoneyMapNativePlugin.emitApkInstallState("confirming", "");
                } catch (Exception err) {
                    MoneyMapNativePlugin.emitApkInstallState("failed", err.getMessage());
                }
            } else {
                MoneyMapNativePlugin.emitApkInstallState("failed", "Install prompt could not be opened.");
            }
            return;
        }

        if (status == PackageInstaller.STATUS_SUCCESS) {
            cleanupUpdateCache(context);
            MoneyMapNativePlugin.emitApkInstallState("installed", "");
            return;
        }

        if (status == PackageInstaller.STATUS_FAILURE_ABORTED) {
            MoneyMapNativePlugin.emitApkInstallState("cancelled", "Update cancelled.");
            return;
        }

        String msg = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
        if (msg == null || msg.trim().isEmpty()) {
            msg = "Install failed (status " + status + ").";
        }
        MoneyMapNativePlugin.emitApkInstallState("failed", msg);
    }

    static void cleanupUpdateCache(Context context) {
        try {
            MoneyMapPrefs.clearCachedApkMeta(context);
            File updatesDir = new File(context.getCacheDir(), "updates");
            if (!updatesDir.isDirectory()) return;
            File[] files = updatesDir.listFiles();
            if (files == null) return;
            for (File f : files) {
                f.delete();
            }
        } catch (Exception ignored) {}
    }

    @SuppressWarnings("deprecation")
    private static String readAppVersionName(Context context) {
        try {
            PackageInfo info = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
            return info != null && info.versionName != null ? info.versionName : "";
        } catch (Exception ignored) {
            return "";
        }
    }
}
