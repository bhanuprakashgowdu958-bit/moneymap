package com.moneymap.app;

import android.content.Intent;
import android.graphics.Color;
import android.os.Bundle;
import android.view.View;
import androidx.core.content.ContextCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(MoneyMapNativePlugin.class);
        super.onCreate(savedInstanceState);

        View decorView = getWindow().getDecorView();
        decorView.setBackgroundColor(Color.WHITE);

        WindowInsetsControllerCompat controller =
            WindowCompat.getInsetsController(getWindow(), decorView);
        if (controller != null) {
            controller.setAppearanceLightStatusBars(true);
            controller.setAppearanceLightNavigationBars(true);
        }

        MoneyMapExpenseWebhook.registerNetworkCallback(this);
        MoneyMapNativePlugin.handleIncomingIntent(this, getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        MoneyMapNativePlugin.handleIncomingIntent(this, intent);
    }

    @Override
    public void onResume() {
        super.onResume();
        MoneyMapNativePlugin.requestNotificationListenerRebind(this);
        if (MoneyMapPrefs.isAppGuardEnabled(this) && MoneyMapNativePlugin.hasUsageStatsAccess(this)) {
            ContextCompat.startForegroundService(this, new Intent(this, AppGuardService.class));
        }
        MoneyMapExpenseWebhook.flushPendingAsync(this);
    }
}
