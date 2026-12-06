package com.moneymap.app;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import androidx.core.app.NotificationCompat;

public final class MoneyMapNotifier {
    public static final String CHANNEL_ALERTS = "moneymap_budget_alerts";
    public static final String CHANNEL_GUARD_SERVICE = "moneymap_guard_service";
    public static final String CHANNEL_UPDATES = "moneymap_app_updates";
    private static final int UPDATE_NOTIFICATION_ID = 7701;

    private MoneyMapNotifier() {}

    public static void ensureChannels(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        NotificationChannel alertChannel = new NotificationChannel(
            CHANNEL_ALERTS,
            "Budget & Spend Alerts",
            NotificationManager.IMPORTANCE_HIGH
        );
        alertChannel.setDescription("Alerts when a category nears or exceeds its monthly budget limit");
        alertChannel.enableVibration(true);
        nm.createNotificationChannel(alertChannel);

        NotificationChannel serviceChannel = new NotificationChannel(
            CHANNEL_GUARD_SERVICE,
            "Food App Budget Guard",
            NotificationManager.IMPORTANCE_LOW
        );
        serviceChannel.setDescription("Monitors food and shopping app launches to warn before overspending");
        nm.createNotificationChannel(serviceChannel);

        NotificationChannel updatesChannel = new NotificationChannel(
            CHANNEL_UPDATES,
            "App Updates",
            NotificationManager.IMPORTANCE_DEFAULT
        );
        updatesChannel.setDescription("Notifications when MoneyMap finishes updating");
        nm.createNotificationChannel(updatesChannel);
    }

    public static void showBudgetAlert(Context context, String title, String message, int notificationId) {
        if (message == null || message.trim().isEmpty()) return;
        ensureChannels(context);

        Intent intent = new Intent(context, MainActivity.class);
        intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent pendingIntent = PendingIntent.getActivity(context, 0, intent, flags);

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_ALERTS)
            .setSmallIcon(android.R.drawable.ic_dialog_alert)
            .setContentTitle(title != null && !title.isEmpty() ? title : "MoneyMap Budget Alert")
            .setContentText(message)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(message))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(pendingIntent);

        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) {
            nm.notify(notificationId, builder.build());
        }
    }

    public static void showAppUpdatedNotification(Context context, String versionName) {
        ensureChannels(context);

        Intent intent = new Intent(context, MainActivity.class);
        intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent pendingIntent = PendingIntent.getActivity(context, UPDATE_NOTIFICATION_ID, intent, flags);

        String subtitle = (versionName != null && !versionName.isEmpty())
            ? "Updated to version " + versionName + " · Tap to open"
            : "Latest version installed · Tap to open";

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_UPDATES)
            .setSmallIcon(android.R.drawable.stat_sys_download_done)
            .setContentTitle("MoneyMap updated")
            .setContentText(subtitle)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setAutoCancel(true)
            .setContentIntent(pendingIntent);

        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) {
            nm.notify(UPDATE_NOTIFICATION_ID, builder.build());
        }
    }
}
