package com.moneymap.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Telephony;
import android.telephony.SmsMessage;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Receives incoming bank/UPI debit SMS directly from Android telephony
 * (works even when payment apps or Messages use App Lock with hidden notifications).
 */
public class MoneyMapSmsReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        if (!Telephony.Sms.Intents.SMS_RECEIVED_ACTION.equals(intent.getAction())) return;
        if (!MoneyMapPrefs.isSmsAutoTrackEnabled(context)) return;

        SmsMessage[] messages = Telephony.Sms.Intents.getMessagesFromIntent(intent);
        if (messages == null || messages.length == 0) return;

        // Reassemble multi-part SMS messages grouped by sender
        Map<String, StringBuilder> bySender = new LinkedHashMap<>();
        for (SmsMessage sms : messages) {
            if (sms == null) continue;
            String body = sms.getDisplayMessageBody();
            if (body == null || body.isEmpty()) body = sms.getMessageBody();
            if (body == null || body.isEmpty()) continue;

            String sender = sms.getOriginatingAddress();
            String key = sender != null ? sender : "unknown";
            bySender.computeIfAbsent(key, k -> new StringBuilder()).append(body);
        }

        if (bySender.isEmpty()) return;

        PendingResult pendingResult = goAsync();
        AtomicInteger remaining = new AtomicInteger(bySender.size());
        AtomicBoolean finished = new AtomicBoolean(false);
        Handler mainHandler = new Handler(Looper.getMainLooper());
        Runnable finishOnce = () -> {
            if (pendingResult != null && finished.compareAndSet(false, true)) {
                pendingResult.finish();
            }
        };
        // Guard against Android's ~10s BroadcastReceiver ANR timeout during slow network/queue flushes
        mainHandler.postDelayed(finishOnce, 7500L);

        for (Map.Entry<String, StringBuilder> entry : bySender.entrySet()) {
            String text = entry.getValue().toString().trim();
            String sender = entry.getKey();
            if (!MoneyMapExpenseWebhook.isTrustedBankSmsSender(sender)) {
                if (MoneyMapExpenseWebhook.looksLikeDebitExpense(text)) {
                    MoneyMapExpenseWebhook.appendDiagnosticLog(
                        context,
                        "SMS_BROADCAST:" + sender,
                        "IGNORED_PERSONAL_SENDER",
                        text
                    );
                }
                if (remaining.decrementAndGet() == 0) {
                    mainHandler.removeCallbacks(finishOnce);
                    finishOnce.run();
                }
                continue;
            }
            if (!MoneyMapExpenseWebhook.looksLikeDebitExpense(text)) {
                MoneyMapExpenseWebhook.recordFilteredEvent(context, "SMS_BROADCAST", sender, text);
            }
            MoneyMapExpenseWebhook.submitAsync(context, text, () -> {
                if (remaining.decrementAndGet() == 0) {
                    mainHandler.removeCallbacks(finishOnce);
                    finishOnce.run();
                }
            });
        }
    }
}
