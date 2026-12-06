package com.moneymap.app;

import android.app.Notification;
import android.os.Bundle;
import android.os.Parcelable;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;

import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

public class MoneyMapNotificationListener extends NotificationListenerService {
    private static final Set<String> PAYMENT_PACKAGES = new HashSet<>(Arrays.asList(
        "com.google.android.apps.nbu.paisa.user", // Google Pay
        "com.phonepe.app",                        // PhonePe
        "com.phonepe.app.business",               // PhonePe Business
        "net.one97.paytm",                        // Paytm
        "in.org.npci.upiapp",                     // BHIM
        "in.amazon.mShop.android.shopping",       // Amazon Pay
        "com.dreamplug.androidapp",               // CRED
        "com.naviapp",                            // Navi UPI
        "money.super.payments",                   // super.money
        "in.gokiwi.kiwitpap",                     // Kiwi UPI
        "com.nextbillion.groww",                  // Groww Pay / UPI
        "com.fampay.in",                          // FamPay
        "indwin.c3.shareapp",                     // Slice
        "com.tatadigital.tcp",                    // Tata Neu UPI
        "com.infrasofttech.centralbank",          // Cent Mobile
        "com.infrasoft.uboi"                      // Union Bank Vyom
    ));

    private static final Set<String> SMS_PACKAGES = new HashSet<>(Arrays.asList(
        "com.google.android.apps.messaging",      // Google Messages
        "com.samsung.android.messaging",          // Samsung Messages
        "com.android.mms",                        // Default SMS
        "com.oplus.mms",                          // OnePlus / Oppo / Realme Messages
        "com.coloros.mms",                        // ColorOS / RealmeUI Messages
        "com.oneplus.mms",                        // OnePlus Messages
        "com.xiaomi.mms",                         // Xiaomi Messages
        "com.miui.mms",                           // MIUI Messages
        "com.truecaller"                          // Truecaller SMS
    ));

    private static final Set<String> IGNORED_CHAT_PACKAGES = new HashSet<>(Arrays.asList(
        "com.whatsapp",
        "com.whatsapp.w4b",
        "org.telegram.messenger",
        "org.telegram.messenger.web",
        "com.instagram.android",
        "com.facebook.orca",
        "com.snapchat.android",
        "com.discord",
        "org.thoughtcrime.securesms",
        "com.Slack",
        "com.microsoft.teams"
    ));

    // Investment, commerce & food apps whose confirmed order/SIP push alerts enrich unnamed Bank SMS debits
    private static final Set<String> ENRICHMENT_APP_PACKAGES = new HashSet<>(Arrays.asList(
        "com.zerodha.coin",             // Zerodha Coin
        "in.indmoney",                  // INDmoney
        "com.etmoney",                  // ET Money
        "com.paytmmoney",               // Paytm Money
        "com.kuvera.app",               // Kuvera
        "com.msf.angelmobile",          // Angel One
        "com.upstox.app",               // Upstox
        "in.swiggy.android",            // Swiggy
        "com.application.zomato",       // Zomato
        "com.grofers.customerapp",      // Blinkit
        "com.zepto.consumerapp",        // Zepto
        "com.zeptoconsumerapp",         // Zepto alt package
        "com.flipkart.android",         // Flipkart
        "com.ubercab",                  // Uber
        "com.olacabs.customer",         // Ola
        "com.rapido.passenger",         // Rapido
        "cris.org.in.prs.ima"           // IRCTC
    ));

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        if (sbn == null) return;
        if (!MoneyMapPrefs.isAutoTrackEnabled(this)) return;

        String pkg = sbn.getPackageName();
        if (pkg == null || pkg.equals(getPackageName())) return;
        String lowerPkg = pkg.toLowerCase(Locale.ROOT);
        if (IGNORED_CHAT_PACKAGES.contains(lowerPkg)) return;

        boolean isSmsApp = SMS_PACKAGES.contains(lowerPkg);
        boolean isPaymentApp = PAYMENT_PACKAGES.contains(lowerPkg) || isKnownBankPackage(lowerPkg);
        boolean isEnrichmentApp = ENRICHMENT_APP_PACKAGES.contains(lowerPkg);
        if (!isSmsApp && !isPaymentApp && !isEnrichmentApp) return;

        Notification notification = sbn.getNotification();
        if (notification == null
            || (notification.flags & Notification.FLAG_ONGOING_EVENT) != 0
            || (notification.flags & Notification.FLAG_GROUP_SUMMARY) != 0) {
            return;
        }

        Bundle extras = notification.extras;
        if (extras == null) return;

        String title = charSeqToString(extras.getCharSequence(Notification.EXTRA_TITLE));
        String text = charSeqToString(extras.getCharSequence(Notification.EXTRA_BIG_TEXT));
        if (text.isEmpty()) {
            text = charSeqToString(extras.getCharSequence(Notification.EXTRA_TEXT));
        }
        String subText = charSeqToString(extras.getCharSequence(Notification.EXTRA_SUB_TEXT));
        if (!subText.isEmpty()
            && looksUsefulSubText(subText)
            && !text.toLowerCase(Locale.ROOT).contains(subText.toLowerCase(Locale.ROOT))
            && !title.toLowerCase(Locale.ROOT).contains(subText.toLowerCase(Locale.ROOT))) {
            text = (text + " " + subText).trim();
        }
        String combined = (!title.isEmpty() && text.toLowerCase(Locale.ROOT).startsWith(title.toLowerCase(Locale.ROOT)))
            ? text
            : (title + " " + text).trim();
        String senderForSmsCheck = title;

        // Check ONLY the newest MessagingStyle message (never scan older thread messages when OTP arrives)
        if (!MoneyMapExpenseWebhook.looksLikeDebitExpense(combined)) {
            Parcelable[] msgs = extras.getParcelableArray(Notification.EXTRA_MESSAGES);
            if (msgs != null && msgs.length > 0 && msgs[msgs.length - 1] instanceof Bundle) {
                Bundle msgBundle = (Bundle) msgs[msgs.length - 1];
                long msgTime = msgBundle.getLong("time", 0L);
                boolean isFresh = msgTime <= 0L || (System.currentTimeMillis() - msgTime) <= 120_000L;
                if (isFresh) {
                    String msgBody = charSeqToString(msgBundle.getCharSequence("text"));
                    String msgSender = charSeqToString(msgBundle.getCharSequence("sender"));
                    String msgCombined = (msgSender + " " + msgBody).trim();
                    if (MoneyMapExpenseWebhook.looksLikeDebitExpense(msgCombined)) {
                        title = msgSender;
                        senderForSmsCheck = !msgSender.isEmpty() ? msgSender : title;
                        text = msgBody;
                        combined = msgCombined;
                    }
                }
            }
        }

        // Check ONLY the newest InboxStyle line if still not matched
        if (!MoneyMapExpenseWebhook.looksLikeDebitExpense(combined)) {
            CharSequence[] lines = extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES);
            if (lines != null && lines.length > 0) {
                String line = charSeqToString(lines[lines.length - 1]);
                if (MoneyMapExpenseWebhook.looksLikeDebitExpense(line)) {
                    int colonIdx = line.indexOf(':');
                    if (isSmsApp && colonIdx > 0 && colonIdx < 24) {
                        senderForSmsCheck = line.substring(0, colonIdx).trim();
                    }
                    title = "";
                    text = line;
                    combined = line;
                }
            }
        }
        if (combined.length() < 6) return;

        if (isSmsApp && !MoneyMapExpenseWebhook.isTrustedSmsNotificationSender(senderForSmsCheck)) {
            if (MoneyMapExpenseWebhook.looksLikeDebitExpense(combined)) {
                MoneyMapExpenseWebhook.appendDiagnosticLog(
                    this,
                    "NOTIFICATION:" + pkg,
                    "IGNORED_PERSONAL_SENDER",
                    (senderForSmsCheck + ": " + combined).trim()
                );
            }
            return;
        }

        if (isEnrichmentApp && !isPaymentApp && !isSmsApp) {
            MoneyMapExpenseWebhook.submitEnrichmentNotificationAsync(this, title, text, pkg, null);
            return;
        }

        if (!MoneyMapExpenseWebhook.looksLikeDebitExpense(combined)) {
            if ("com.nextbillion.groww".equals(lowerPkg)) {
                MoneyMapExpenseWebhook.submitEnrichmentNotificationAsync(this, title, text, pkg, null);
                return;
            }
            MoneyMapExpenseWebhook.recordFilteredEvent(this, "NOTIFICATION", pkg, combined);
            return;
        }

        MoneyMapExpenseWebhook.submitNotificationAsync(this, title, text, pkg, null);
    }

    private static boolean isKnownBankPackage(String lowerPkg) {
        return lowerPkg.contains("bank")
            || lowerPkg.contains("upi")
            || lowerPkg.contains("sbi")
            || lowerPkg.contains("hdfc")
            || lowerPkg.contains("icici")
            || lowerPkg.contains("axis")
            || lowerPkg.contains("kotak")
            || lowerPkg.contains("union")
            || lowerPkg.contains("vyom")
            || lowerPkg.contains("canara")
            || lowerPkg.contains("payzapp")
            || lowerPkg.contains("paisa")
            || lowerPkg.contains("bharatpe")
            || lowerPkg.contains("jupiter")
            || lowerPkg.contains("mobikwik")
            || lowerPkg.contains("freecharge")
            || lowerPkg.contains("slice")
            || lowerPkg.contains("navi")
            || lowerPkg.contains("super.payments")
            || lowerPkg.contains("kiwi")
            || lowerPkg.contains("groww")
            || lowerPkg.contains("fampay")
            || lowerPkg.contains("tatadigital");
    }

    private static boolean looksUsefulSubText(String subText) {
        String lower = subText.toLowerCase(Locale.ROOT);
        return lower.contains("₹")
            || lower.contains("rs")
            || lower.contains("inr")
            || lower.contains("a/c")
            || lower.contains("acct")
            || lower.contains("card")
            || lower.contains("upi")
            || lower.contains("••••");
    }

    private static String charSeqToString(CharSequence cs) {
        return cs == null ? "" : cs.toString().trim();
    }
}
