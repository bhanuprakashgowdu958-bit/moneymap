package com.moneymap.app;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.provider.ContactsContract;
import android.util.Log;
import androidx.core.content.ContextCompat;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Shared debit/credit detection, persisted cross-source deduplication, offline retry queue,
 * and webhook uploader used by both MoneyMapSmsReceiver and MoneyMapNotificationListener.
 */
public final class MoneyMapExpenseWebhook {
    private static final String TAG = "MoneyMapWebhook";
    private static final long DEDUPE_WINDOW_MS = 180_000L;
    private static final long EXACT_DEDUPE_WINDOW_MS = 15L * 60_000L;
    private static final long MAX_QUEUE_AGE_MS = 7L * 24L * 60L * 60L * 1000L;
    private static final int MAX_QUEUE_SIZE = 50;

    private enum SendResult {
        SUCCESS,
        DROP_PERMANENT,
        RETRY_TRANSIENT
    }

    private static final Pattern DEBIT_SIGNAL = Pattern.compile(
        "(?:debited|debit\\s+(?:of|from|in|for)|paid\\s+(?:to|for|at|by|via|rs|inr|₹|[0-9])|payment\\s+(?:of\\s+)?(?:rs|inr|₹|[0-9])|sent\\s+(?:to|via|rs|inr|₹|[0-9])|transferred(?:\\s+(?:to|from))?|transfer\\s+(?:of|to|from)|txn\\s+of|trf\\s+to|spent|withdrawn|deducted|charged|purchase|recharged?|bill\\s+(?:paid|payment)|dr\\.?\\s*(?:from|by|to|for|in|of|at|rs|inr|₹)|[0-9]\\s*dr\\.?\\b|you\\s+(?:have\\s+)?(?:paid|sent|transferred))",
        Pattern.CASE_INSENSITIVE
    );

    private static final Pattern CREDIT_SIGNAL = Pattern.compile(
        "(?:credited|received|deposited|paid\\s+you|sent\\s+you|(?:paid|sent|transferred|credited|deposited)\\s+(?:(?:rs\\.?|inr|₹)\\s*[0-9,]+(?:\\.[0-9]{1,2})?\\s+)?(?:to|in|into)\\s+(?:you\\b|your\\s+(?:[A-Za-z0-9&.'-]+\\s+){0,3}(?:a/c|ac\\.?|acct|account|bank|wallet)\\b)|(?:paid|sent|payment(?:\\s+of\\s+(?:rs\\.?|inr|₹)?\\s*[0-9,.]+)?)\\s+(?:by|from)\\s+(?!(?:card|upi|net\\s*banking|wallet|cash|your|a/c|ac\\.?|acct|account|self)\\b)[A-Za-z]+|credit\\s+(?:of|to|in)|(?:neft|imps|rtgs|upi|amt|amount|salary)\\s*[-/]?\\s*(?:cr\\.?|credit)\\b|cr\\.?\\s*(?:to|by|in|of|rs|inr|₹)|[0-9,.]+(?:/-)?\\s*cr\\.?\\b)",
        Pattern.CASE_INSENSITIVE
    );

    private static final Pattern EXPLICIT_OWN_CREDIT_SIGNAL = Pattern.compile(
        "\\b(?:(?:credited|deposited|sent|transferred|paid)\\s+(?:(?:rs\\.?|inr|₹)\\s*[0-9,.]+\\s+)?(?:to|in|into)\\s+(?:your\\s+(?:[A-Za-z0-9&.'-]+\\s+){0,3}(?:a/c|ac\\.?|acct|account|bank|wallet)\\b|you\\b)|(?:your\\s+(?:[A-Za-z0-9&.'-]+\\s+){0,3}(?:a/c|ac\\.?|acct|account|bank|wallet)\\s*(?:no\\.?)?\\s*(?:[*xX•]+\\d+|\\d+)?\\s*(?:is|has\\s+been)?\\s*(?:credited|deposited)))\\b",
        Pattern.CASE_INSENSITIVE
    );

    private static final Pattern YOUR_OWN_DEBIT_SIGNAL = Pattern.compile(
        "\\byour\\b[^.]{0,40}\\bdebited\\b|\\bdebited\\s+(?:from|by)\\s+your\\b",
        Pattern.CASE_INSENSITIVE
    );

    private static final Pattern ACCOUNT_DEBIT_SIGNAL = Pattern.compile(
        "\\b(?:(?:your\\s+)?(?:[A-Za-z]+\\s+){0,3}(?:a/c|ac\\.?|acct|account|card)\\s*(?:no\\.?)?\\s*(?:[*xX]+\\d+|\\d+)?\\s*(?:is|has\\s+been)?\\s*debited|debited\\s+(?:(?:from|by|for|with)\\s+(?:(?:[A-Za-z]+\\s+){0,3}(?:your|a/c|ac\\.?|acct|account|card)|(?:rs\\.?|inr|₹)?\\s*[0-9,.]+)|(?:rs\\.?|inr|₹)\\s*[0-9,.]+))\\b",
        Pattern.CASE_INSENSITIVE
    );

    private static final Pattern GENERIC_BANK_SIGNAL = Pattern.compile(
        "(?:upi|vpa|a/c|acct|account|\\bac\\.?\\b|bbps|mob\\s*bk|self\\s+transfer)",
        Pattern.CASE_INSENSITIVE
    );

    private static final Pattern CONFIRMED_TXN_SIGNAL = Pattern.compile(
        "(?:\\b(?:debited|credited|deposited|withdrawn|deducted|charged|spent)\\b[\\s\\S]*(?:\\b(?:a/c|ac\\.?|acct|account|card|upi|vpa|mob\\s*bk|neft|imps|rtgs|trf|ref|rs\\.?|inr)\\b|₹)|\\b(?:paid|sent|transferred|received)\\s+(?:rs\\.?|inr|₹)?\\s*[0-9,]+(?:\\.[0-9]{1,2})?\\s+(?:to|via|from)\\b|\\breceived\\s+(?:rs\\.?|inr|₹)?\\s*[0-9,]+(?:\\.[0-9]{1,2})?\\s+from\\b|\\b(?:neft|imps|rtgs|upi|amt|amount|salary)\\s*[-/]?\\s*(?:cr\\.?|credit)\\b)",
        Pattern.CASE_INSENSITIVE
    );

    private static final Pattern HARD_IGNORE_SIGNAL = Pattern.compile(
        "\\b(?:is\\s+your\\s+otp|otp\\s+(?:is|for)|use\\s+otp|enter\\s+otp|one\\s+time\\s+password|verification\\s+code|payment\\s+request|collect\\s+request|has\\s+requested|requested\\s+(?:rs|inr|₹|money)|approve\\s+to\\s+pay|mandate\\s+(?:created|approved)|autopay\\s+(?:created|registered)|bill\\s+due|minimum\\s+due|transaction\\s+failed|payment\\s+failed|declined|unsuccessful|cancelled|canceled|will\\s+be\\s+credited|to\\s+be\\s+credited)\\b",
        Pattern.CASE_INSENSITIVE | Pattern.DOTALL
    );

    private static final Pattern PROMO_SIGNAL = Pattern.compile(
        "\\b(?:otp|mpin|cvv|pre-?approved|get\\s+(?:rs|inr|₹|up\\s*to|flat)|win\\s+(?:rs|inr|₹|up\\s*to)|earn\\s+(?:rs|inr|₹|up\\s*to)|avail\\s+(?:rs|inr|₹|up\\s*to)|unlock\\s+(?:rs|inr|₹)|claim\\s+(?:your|now)|chance\\s+to\\s+win|assured\\s+(?:cashback|reward)|up\\s*to\\s+(?:rs\\.?|inr|₹)|upto\\s+(?:rs\\.?|inr|₹)|flat\\s+(?:rs\\.?|inr|₹)?\\s*[0-9,.]+\\s*(?:off|cashback|discount)|scratch\\s+card|voucher|coupon|promo(?:\\s*code)?|use\\s+code|apply\\s+code|valid\\s+(?:till|until)|limited\\s+period|t&c\\s+apply|terms\\s+apply|congratulations|you(?:'ve|\\s+have)\\s+won|lucky\\s+draw|loan\\s+offer|credit\\s+limit|upgrade\\s+your\\s+card|apply\\s+now|shop\\s+(?:for|worth)|min(?:imum)?\\s+(?:spend|order)|cashback\\s+offer|special\\s+offer)\\b",
        Pattern.CASE_INSENSITIVE | Pattern.DOTALL
    );

    private static final Pattern ENRICHMENT_CONFIRMED_SIGNAL = Pattern.compile(
        "\\b(?:sip|mutual\\s*fund|allotted|allotment|units|invested|investment|mandate|executed|order\\s*(?:confirmed|placed|delivered|successful|completed)|payment\\s*(?:confirmed|successful|completed|received)|ride\\s*(?:completed|ended)|trip\\s*(?:completed|ended)|booking\\s*confirmed|ticket\\s*booked|purchased)\\b",
        Pattern.CASE_INSENSITIVE
    );

    // Supports: "Rs.35", "Rs:35.00", "INR 35", "₹35", "debited by 35.0", "paid 35", "35.00 Rs"
    private static final Pattern AMOUNT_SIGNAL_CURRENCY_PREFIX = Pattern.compile(
        "(?:rs\\.?|inr|₹)\\s*[:\\-]?\\s*([0-9,]+(?:\\.[0-9]{1,2})?)",
        Pattern.CASE_INSENSITIVE
    );

    private static final Pattern AMOUNT_SIGNAL_AFTER_VERB = Pattern.compile(
        "\\b(?:debited|credited|paid|sent|spent|withdrawn|deducted|charged|transferred|received|deposited|recharged?)(?:\\s+(?:by|for|of|with|amount|amt))?\\s*[:\\-]?\\s*(?:rs\\.?|inr|₹)?\\s*([0-9,]+(?:\\.[0-9]{1,2})?)",
        Pattern.CASE_INSENSITIVE
    );

    private static final Pattern AMOUNT_SIGNAL_CURRENCY_SUFFIX = Pattern.compile(
        "\\b([0-9,]+(?:\\.[0-9]{1,2})?)\\s*(?:rs\\.?|rupees|inr)\\b",
        Pattern.CASE_INSENSITIVE
    );

    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor();
    private static final Object DEDUPE_LOCK = new Object();
    private static final Object QUEUE_LOCK = new Object();
    private static final AtomicBoolean NETWORK_CALLBACK_REGISTERED = new AtomicBoolean(false);

    private static final Pattern PHONE_NUMBER_SENDER = Pattern.compile(
        "^(?:\\+?\\d[\\d\\s\\-()]{7,18}\\d)$"
    );

    private static final Pattern DLT_ALPHANUM_HEADER = Pattern.compile(
        "^(?:[A-Z]{2}-[A-Z0-9-]{3,14}|[A-Z0-9]{6,12}|\\d{3,8})$"
    );

    private static final Pattern BANK_OR_FINTECH_NAME = Pattern.compile(
        "\\b(?:bank|upi|paytm|phonepe|gpay|google\\s*pay|bhim|amazon\\s*pay|cred|sbi|hdfc|icici|axis|kotak|union\\s*bank|uboi|unionb|canara|baroda|bob|pnb|indusind|idfc|federal|yes\\s*bank|rbl|hsbc|citi|au\\s*small|slice|jupiter|mobikwik|freecharge|airtel\\s*payments|jio\\s*payments|bbps|npci|visa|mastercard|rupay|amex|epfo|lic|nsdl|cards?)\\b",
        Pattern.CASE_INSENSITIVE
    );

    private MoneyMapExpenseWebhook() {}

    /**
     * Returns true only for official carrier/DLT sender IDs or short codes,
     * filtering out normal personal 10-digit mobile numbers from friends.
     */
    public static boolean isTrustedBankSmsSender(String sender) {
        if (sender == null) return false;
        String trimmed = sender.trim();
        if (trimmed.isEmpty()) return false;
        if (PHONE_NUMBER_SENDER.matcher(trimmed).matches()) {
            String digitsOnly = trimmed.replaceAll("\\D", "");
            return digitsOnly.length() >= 3 && digitsOnly.length() <= 8;
        }
        return true;
    }

    /**
     * Returns true when an SMS-app notification title/sender represents a bank, DLT header,
     * short code, or payment brand rather than a personal friend contact.
     */
    public static boolean isTrustedSmsNotificationSender(String senderTitle) {
        if (senderTitle == null) return false;
        String cleaned = senderTitle.trim();
        if (cleaned.isEmpty()) return false;
        if (PHONE_NUMBER_SENDER.matcher(cleaned).matches()) {
            String digitsOnly = cleaned.replaceAll("\\D", "");
            return digitsOnly.length() >= 3 && digitsOnly.length() <= 8;
        }
        if (DLT_ALPHANUM_HEADER.matcher(cleaned).matches()) return true;
        return BANK_OR_FINTECH_NAME.matcher(cleaned).find();
    }

    public static boolean looksLikeDebitExpense(String text) {
        if (text == null || text.trim().length() < 6) return false;
        if (HARD_IGNORE_SIGNAL.matcher(text).find()) return false;
        if (PROMO_SIGNAL.matcher(text).find() && !CONFIRMED_TXN_SIGNAL.matcher(text).find()) {
            return false;
        }
        boolean hasSignal = DEBIT_SIGNAL.matcher(text).find()
            || CREDIT_SIGNAL.matcher(text).find()
            || GENERIC_BANK_SIGNAL.matcher(text).find();
        return hasSignal && extractAmountString(text) != null;
    }

    /**
     * Registers a default network callback so offline-queued SMS/notifications
     * automatically upload as soon as mobile data or Wi-Fi reconnects.
     */
    public static void registerNetworkCallback(Context context) {
        if (context == null) return;
        if (!NETWORK_CALLBACK_REGISTERED.compareAndSet(false, true)) return;

        Context appCtx = context.getApplicationContext();
        try {
            ConnectivityManager cm = (ConnectivityManager) appCtx.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) {
                NETWORK_CALLBACK_REGISTERED.set(false);
                return;
            }
            cm.registerDefaultNetworkCallback(new ConnectivityManager.NetworkCallback() {
                @Override
                public void onAvailable(Network network) {
                    flushPendingAsync(appCtx);
                }
            });
        } catch (Exception e) {
            NETWORK_CALLBACK_REGISTERED.set(false);
            Log.w(TAG, "Network callback registration skipped: " + e.getMessage());
        }
    }

    /**
     * Attempts to flush any queued offline transactions if a network connection is active.
     */
    public static void flushPendingAsync(Context context) {
        if (context == null) return;
        Context appCtx = context.getApplicationContext();
        EXECUTOR.execute(() -> flushPendingInternal(appCtx));
    }

    /**
     * Enqueues a transaction upload if the same direction + amount has not already been
     * processed within DEDUPE_WINDOW_MS (prevents double-logging when both SMS and
     * notification listeners fire for the same transaction).
     */
    public static void submitAsync(Context context, String rawText, Runnable onComplete) {
        submitNotificationAsync(context, null, rawText, null, onComplete);
    }

    /**
     * Enqueues a notification/SMS upload while preserving separate notification title,
     * body text, and source package, and persisting to an offline retry queue when offline.
     */
    public static void submitNotificationAsync(
        Context context,
        String notificationTitle,
        String notificationText,
        String sourcePackage,
        Runnable onComplete
    ) {
        String safeTitle = notificationTitle == null ? "" : notificationTitle.trim();
        String safeBody = notificationText == null ? "" : notificationText.trim();
        String rawText = (safeTitle + " " + safeBody).trim();

        if (context == null || !looksLikeDebitExpense(rawText)) {
            if (onComplete != null) onComplete.run();
            return;
        }

        Context appCtx = context.getApplicationContext();
        String sourceTag = (sourcePackage != null && !sourcePackage.isEmpty()) ? sourcePackage : "SMS_BROADCAST";
        long now = System.currentTimeMillis();
        String dedupeKey = buildDedupeKey(rawText, sourcePackage);
        String exactKey = buildExactFingerprintKey(rawText);
        if (isDuplicateAndRecord(appCtx, dedupeKey, exactKey, now)) {
            appendDiagnosticLog(appCtx, sourceTag, "DEDUPED_LIVE", rawText);
            if (onComplete != null) onComplete.run();
            return;
        }

        JSONObject payload = buildPayload(rawText, safeTitle, safeBody, sourcePackage, now, false);
        if (payload == null) {
            if (onComplete != null) onComplete.run();
            return;
        }

        enqueueAndPostAsync(appCtx, payload, sourceTag, rawText, safeTitle, safeBody, sourcePackage, false, onComplete);
    }

    /**
     * Submits a non-bank app confirmation push notification (e.g. Zerodha Coin SIP,
     * Swiggy, Zepto, Uber) solely to enrich an existing unlabeled Bank SMS entry
     * with the real merchant/fund name — never creates a standalone duplicate entry.
     */
    public static void submitEnrichmentNotificationAsync(
        Context context,
        String notificationTitle,
        String notificationText,
        String sourcePackage,
        Runnable onComplete
    ) {
        String safeTitle = notificationTitle == null ? "" : notificationTitle.trim();
        String safeBody = notificationText == null ? "" : notificationText.trim();
        String rawText = (safeTitle + " " + safeBody).trim();

        if (context == null
            || rawText.length() < 8
            || HARD_IGNORE_SIGNAL.matcher(rawText).find()
            || (PROMO_SIGNAL.matcher(rawText).find() && !CONFIRMED_TXN_SIGNAL.matcher(rawText).find())
            || !ENRICHMENT_CONFIRMED_SIGNAL.matcher(rawText).find()
            || extractAmountString(rawText) == null) {
            if (onComplete != null) onComplete.run();
            return;
        }

        Context appCtx = context.getApplicationContext();
        String amt = extractAmountString(rawText);
        long now = System.currentTimeMillis();
        String exactFp = buildExactFingerprintKey(rawText);
        // Key by exact text hash so multiple distinct same-amount SIP notifications (e.g. 2x Rs.1000 funds) both enrich
        String enrichKey = exactFp != null
            ? "enr:" + exactFp
            : "enr:" + (sourcePackage == null ? "" : sourcePackage.toLowerCase(Locale.ROOT)) + ":" + amt + ":" + rawText.hashCode();
        if (isDuplicateAndRecord(appCtx, enrichKey, exactFp, now)) {
            if (onComplete != null) onComplete.run();
            return;
        }

        JSONObject payload = buildPayload(rawText, safeTitle, safeBody, sourcePackage, now, true);
        if (payload == null) {
            if (onComplete != null) onComplete.run();
            return;
        }

        enqueueAndPostAsync(appCtx, payload, "ENRICH:" + sourcePackage, rawText, safeTitle, safeBody, sourcePackage, true, onComplete);
    }

    private static void enqueueAndPostAsync(
        Context appCtx,
        JSONObject payload,
        String sourceTag,
        String rawText,
        String safeTitle,
        String safeBody,
        String sourcePackage,
        boolean enrichmentOnly,
        Runnable onComplete
    ) {
        registerNetworkCallback(appCtx);

        EXECUTOR.execute(() -> {
            try {
                if (!enrichmentOnly) {
                    String matchedContact = resolvePhoneContactName(appCtx, rawText, safeTitle, safeBody, sourcePackage);
                    if (matchedContact != null && !matchedContact.isEmpty()) {
                        try {
                            payload.put("contactName", matchedContact);
                        } catch (Exception ignored) {}
                    }
                }

                String webhookUrl = MoneyMapPrefs.getWebhookUrl(appCtx);
                if (webhookUrl == null || webhookUrl.isEmpty()) {
                    enqueuePending(appCtx, payload);
                    appendDiagnosticLog(appCtx, sourceTag, "QUEUED_NO_WEBHOOK", rawText);
                    return;
                }
                if (!isNetworkAvailable(appCtx)) {
                    enqueuePending(appCtx, payload);
                    appendDiagnosticLog(appCtx, sourceTag, "QUEUED_OFFLINE", rawText);
                    return;
                }

                flushPendingInternal(appCtx);

                SendResult result = postPayload(appCtx, webhookUrl, payload, sourceTag);
                if (result == SendResult.RETRY_TRANSIENT) {
                    enqueuePending(appCtx, payload);
                    appendDiagnosticLog(appCtx, sourceTag, "QUEUED_RETRY", rawText);
                }
            } finally {
                if (onComplete != null) onComplete.run();
            }
        });
    }

    private static final Pattern BALANCE_TAIL_STRIP = Pattern.compile(
        "\\b(?:avl\\.?\\s*bal(?:ance)?|avbl\\.?\\s*bal(?:ance)?|avail(?:able)?\\s*bal(?:ance)?|clear\\s*bal(?:ance)?|closing\\s*bal(?:ance)?|total\\s*bal(?:ance)?|ledger\\s*bal(?:ance)?|updated?\\s*bal(?:ance)?|rem(?:aining)?\\s*bal(?:ance)?|net\\s*bal(?:ance)?|curr(?:ent)?\\s*bal(?:ance)?|avl\\.?\\s*(?:credit\\s*)?limit|available\\s*(?:credit\\s*)?limit)\\b[\\s\\S]*$",
        Pattern.CASE_INSENSITIVE
    );

    private static String extractFirstAmountMatch(String input) {
        if (input == null || input.isEmpty()) return null;
        Pattern[] patterns = {
            AMOUNT_SIGNAL_CURRENCY_PREFIX,
            AMOUNT_SIGNAL_AFTER_VERB,
            AMOUNT_SIGNAL_CURRENCY_SUFFIX
        };
        for (Pattern p : patterns) {
            Matcher m = p.matcher(input);
            if (m.find() && m.group(1) != null) {
                try {
                    String raw = m.group(1).replace(",", "");
                    double val = Double.parseDouble(raw);
                    if (val > 0) {
                        return raw.replaceAll("\\.0+$", "");
                    }
                } catch (NumberFormatException ignored) {}
            }
        }
        return null;
    }

    private static String extractAmountString(String text) {
        String searchText = text == null ? "" : BALANCE_TAIL_STRIP.matcher(text).replaceFirst("").trim();
        if (searchText.isEmpty()) searchText = text == null ? "" : text;
        String found = extractFirstAmountMatch(searchText);
        if (found != null) return found;

        // Allow standalone bank balance summary SMS (e.g. "Dear Customer, Available Balance in A/c XX7607 is Rs.15,677.50")
        if (text != null
            && !DEBIT_SIGNAL.matcher(text).find()
            && !CREDIT_SIGNAL.matcher(text).find()
            && GENERIC_BANK_SIGNAL.matcher(text).find()
            && BALANCE_TAIL_STRIP.matcher(text).find()) {
            return extractFirstAmountMatch(text);
        }
        return null;
    }

    private static boolean isDuplicateAndRecord(Context context, String dedupeKey, String exactKey, long now) {
        synchronized (DEDUPE_LOCK) {
            try {
                JSONObject map = new JSONObject(MoneyMapPrefs.getRecentDedupeJson(context));
                JSONObject pruned = new JSONObject();
                Iterator<String> keys = map.keys();
                while (keys.hasNext()) {
                    String k = keys.next();
                    long ts = map.optLong(k, 0L);
                    long retention = k.startsWith("fp:") ? EXACT_DEDUPE_WINDOW_MS : DEDUPE_WINDOW_MS * 2;
                    if ((now - ts) < retention) {
                        pruned.put(k, ts);
                    }
                }

                long previousChannel = pruned.optLong(dedupeKey, 0L);
                long previousExact = exactKey != null ? pruned.optLong(exactKey, 0L) : 0L;
                if ((previousChannel > 0L && (now - previousChannel) < DEDUPE_WINDOW_MS)
                    || (previousExact > 0L && (now - previousExact) < EXACT_DEDUPE_WINDOW_MS)) {
                    MoneyMapPrefs.setRecentDedupeJson(context, pruned.toString());
                    return true;
                }

                pruned.put(dedupeKey, now);
                if (exactKey != null) {
                    pruned.put(exactKey, now);
                }
                MoneyMapPrefs.setRecentDedupeJson(context, pruned.toString());
                return false;
            } catch (Exception e) {
                return false;
            }
        }
    }

    private static final Pattern UPI_REF_12_PATTERN = Pattern.compile("\\b(\\d{12})\\b");

    private static String buildExactFingerprintKey(String rawText) {
        if (rawText == null) return null;
        Matcher m = UPI_REF_12_PATTERN.matcher(rawText);
        if (m.find() && m.group(1) != null) {
            return "fp:utr:" + m.group(1);
        }
        String normalized = rawText.replaceAll("\\s+", " ").trim().toLowerCase(Locale.ROOT);
        if (normalized.length() < 10) return null;
        return "fp:txt:" + normalized.hashCode() + ":" + normalized.length();
    }

    private static JSONObject buildPayload(
        String smsText,
        String notificationTitle,
        String notificationText,
        String sourcePackage,
        long occurredAtMs,
        boolean enrichmentOnly
    ) {
        try {
            JSONObject body = new JSONObject();
            body.put("text", smsText);
            body.put("occurredAt", occurredAtMs);
            if (enrichmentOnly) {
                body.put("enrichmentOnly", true);
            }
            if (notificationTitle != null && !notificationTitle.isEmpty()) {
                body.put("notificationTitle", notificationTitle);
            }
            if (notificationText != null && !notificationText.isEmpty()) {
                body.put("notificationText", notificationText);
            }
            if (sourcePackage != null && !sourcePackage.isEmpty()) {
                body.put("sourcePackage", sourcePackage);
            }
            return body;
        } catch (Exception e) {
            return null;
        }
    }

    private static String resolvePhoneContactName(
        Context context,
        String rawText,
        String notificationTitle,
        String notificationText,
        String sourcePackage
    ) {
        if (context == null || rawText == null) return null;
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.READ_CONTACTS)
            != PackageManager.PERMISSION_GRANTED) {
            return null;
        }

        boolean isSms = isSmsChannel(sourcePackage);
        String hayLower = rawText.replaceAll("\\s+", " ").trim().toLowerCase(Locale.ROOT);
        String titleLower = notificationTitle == null
            ? ""
            : notificationTitle.replaceAll("\\s+", " ").trim().toLowerCase(Locale.ROOT);
        String bodyLower = notificationText == null
            ? ""
            : notificationText.replaceAll("\\s+", " ").trim().toLowerCase(Locale.ROOT);

        List<String> exactMatches = new ArrayList<>();
        List<String> prefixMatches = new ArrayList<>();

        try (Cursor cursor = context.getContentResolver().query(
            ContactsContract.Contacts.CONTENT_URI,
            new String[] { ContactsContract.Contacts.DISPLAY_NAME_PRIMARY },
            null,
            null,
            null
        )) {
            if (cursor == null) return null;
            int idx = cursor.getColumnIndex(ContactsContract.Contacts.DISPLAY_NAME_PRIMARY);
            if (idx < 0) return null;

            while (cursor.moveToNext()) {
                String name = cursor.getString(idx);
                if (name == null) continue;
                String cleaned = name.replaceAll("\\s+", " ").trim();
                if (cleaned.length() < 3) continue;
                String lowerName = cleaned.toLowerCase(Locale.ROOT);

                // Exact whole-phrase match in title or body (works for "Tharun PG Chennai" or "Tharu")
                if ((!isSms && !titleLower.isEmpty() && titleLower.equals(lowerName))
                    || hayLower.contains(" " + lowerName + " ")
                    || hayLower.endsWith(" " + lowerName)
                    || (!bodyLower.isEmpty() && bodyLower.contains(lowerName))) {
                    if (!exactMatches.contains(cleaned)) {
                        exactMatches.add(cleaned);
                    }
                    continue;
                }

                // Unambiguous first-name / prefix token match against Bank SMS KYC name (e.g. "Tharun PG Chennai" vs "THARUN KUMAR REDDY BOBIT")
                String[] cWords = lowerName.split("\\s+");
                String first = cWords.length > 0 ? cWords[0].replaceAll("[^a-z0-9]", "") : "";
                if (first.length() >= 4 && hayLower.matches(".*\\b" + Pattern.quote(first) + "[a-z0-9]*\\b.*")) {
                    if (!prefixMatches.contains(cleaned)) {
                        prefixMatches.add(cleaned);
                    }
                }
            }
        } catch (Exception ignored) {
            return null;
        }

        if (exactMatches.size() == 1) {
            return exactMatches.get(0);
        }
        if (exactMatches.size() > 1) {
            // Prefer the most specific (longest) exact contact match
            String best = exactMatches.get(0);
            for (String m : exactMatches) {
                if (m.length() > best.length()) best = m;
            }
            return best;
        }
        if (prefixMatches.size() == 1) {
            return prefixMatches.get(0);
        }
        return null;
    }

    private static boolean isNetworkAvailable(Context context) {
        try {
            ConnectivityManager cm = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return false;
            Network active = cm.getActiveNetwork();
            if (active == null) return false;
            NetworkCapabilities caps = cm.getNetworkCapabilities(active);
            return caps != null && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
        } catch (Exception e) {
            return false;
        }
    }

    private static void enqueuePending(Context context, JSONObject payload) {
        synchronized (QUEUE_LOCK) {
            try {
                List<JSONObject> list = readQueueLocked(context);
                list.add(payload);
                while (list.size() > MAX_QUEUE_SIZE) {
                    list.remove(0);
                }
                writeQueueLocked(context, list);
            } catch (Exception e) {
                Log.w(TAG, "Failed to enqueue offline transaction: " + e.getMessage());
            }
        }
    }

    private static void flushPendingInternal(Context context) {
        String webhookUrl = MoneyMapPrefs.getWebhookUrl(context);
        if (webhookUrl == null || webhookUrl.isEmpty() || !isNetworkAvailable(context)) {
            return;
        }

        List<JSONObject> snapshot;
        synchronized (QUEUE_LOCK) {
            snapshot = readQueueLocked(context);
        }
        if (snapshot.isEmpty()) return;

        List<JSONObject> remaining = new ArrayList<>();
        boolean hitTransientFailure = false;

        for (int i = 0; i < snapshot.size(); i++) {
            JSONObject item = snapshot.get(i);
            if (hitTransientFailure) {
                remaining.add(item);
                continue;
            }
            SendResult result = postPayload(context, webhookUrl, item, "QUEUE_FLUSH");
            if (result == SendResult.RETRY_TRANSIENT) {
                hitTransientFailure = true;
                remaining.add(item);
            }
        }

        synchronized (QUEUE_LOCK) {
            List<JSONObject> current = readQueueLocked(context);
            List<JSONObject> newlyAdded = new ArrayList<>();
            for (JSONObject item : current) {
                long ts = item.optLong("occurredAt", 0L);
                boolean wasInSnapshot = false;
                for (JSONObject oldItem : snapshot) {
                    if (oldItem.optLong("occurredAt", -1L) == ts &&
                        oldItem.optString("text", "").equals(item.optString("text", ""))) {
                        wasInSnapshot = true;
                        break;
                    }
                }
                if (!wasInSnapshot) {
                    newlyAdded.add(item);
                }
            }
            remaining.addAll(newlyAdded);
            while (remaining.size() > MAX_QUEUE_SIZE) {
                remaining.remove(0);
            }
            writeQueueLocked(context, remaining);
        }
    }

    private static List<JSONObject> readQueueLocked(Context context) {
        List<JSONObject> items = new ArrayList<>();
        long cutoff = System.currentTimeMillis() - MAX_QUEUE_AGE_MS;
        try {
            JSONArray arr = new JSONArray(MoneyMapPrefs.getPendingWebhooksJson(context));
            for (int i = 0; i < arr.length(); i++) {
                JSONObject obj = arr.optJSONObject(i);
                if (obj == null) continue;
                long ts = obj.optLong("occurredAt", System.currentTimeMillis());
                if (ts >= cutoff) {
                    items.add(obj);
                }
            }
        } catch (Exception ignored) {}
        return items;
    }

    private static void writeQueueLocked(Context context, List<JSONObject> items) {
        JSONArray arr = new JSONArray();
        for (JSONObject obj : items) {
            arr.put(obj);
        }
        MoneyMapPrefs.setPendingWebhooksJson(context, arr.toString());
    }

    private static final int MAX_DIAGNOSTIC_LOGS = 20;
    private static final Object LOG_LOCK = new Object();

    private static boolean isSmsChannel(String sourcePackage) {
        if (sourcePackage == null || sourcePackage.isEmpty()) return true;
        String lower = sourcePackage.toLowerCase(Locale.ROOT);
        return lower.contains("messaging") || lower.contains(".mms") || lower.contains("truecaller");
    }

    private static String buildDedupeKey(String text, String sourcePackage) {
        boolean hasIncomeSignal = CREDIT_SIGNAL.matcher(text).find();
        boolean hasExplicitOwnCredit = EXPLICIT_OWN_CREDIT_SIGNAL.matcher(text).find();
        boolean hasYourDebit = YOUR_OWN_DEBIT_SIGNAL.matcher(text).find();
        boolean hasAccountDebit = ACCOUNT_DEBIT_SIGNAL.matcher(text).find();
        boolean isIncome = (hasExplicitOwnCredit && !hasYourDebit) || (hasIncomeSignal && !hasAccountDebit);
        String dir = isIncome ? "cr:" : "dr:";
        String channel = isSmsChannel(sourcePackage) ? "sms:" : "app:";
        String amt = extractAmountString(text);
        if (amt != null) {
            return channel + dir + "amt:" + amt;
        }
        return channel + dir + "txt:" + text.trim().toLowerCase(Locale.ROOT);
    }

    public static void recordFilteredEvent(Context context, String source, String pkgOrSender, String rawText) {
        if (context == null || rawText == null) return;
        String trimmed = rawText.trim();
        // Only record non-matching events that look payment/bank related so personal chats are not stored
        boolean hasFinancialHint = DEBIT_SIGNAL.matcher(trimmed).find()
            || CREDIT_SIGNAL.matcher(trimmed).find()
            || GENERIC_BANK_SIGNAL.matcher(trimmed).find()
            || extractAmountString(trimmed) != null;
        if (!hasFinancialHint) return;
        String outcome = HARD_IGNORE_SIGNAL.matcher(trimmed).find()
            ? "IGNORED_OTP_OR_REQ"
            : PROMO_SIGNAL.matcher(trimmed).find()
                ? "IGNORED_PROMO"
                : extractAmountString(trimmed) == null
                    ? "SKIPPED_NO_AMOUNT"
                    : "SKIPPED_NO_SIGNAL";
        appendDiagnosticLog(context, source + ":" + (pkgOrSender == null ? "" : pkgOrSender), outcome, trimmed);
    }

    public static void appendDiagnosticLog(Context context, String source, String outcome, String rawText) {
        if (context == null) return;
        synchronized (LOG_LOCK) {
            try {
                JSONArray existing = new JSONArray(MoneyMapPrefs.getCaptureLogsJson(context));
                JSONArray next = new JSONArray();
                String cleanSnippet = (rawText == null ? "" : rawText).replaceAll("\\s+", " ").trim();
                if (cleanSnippet.length() > 140) {
                    cleanSnippet = cleanSnippet.substring(0, 140) + "...";
                }
                JSONObject item = new JSONObject();
                item.put("ts", System.currentTimeMillis());
                item.put("source", source == null ? "UNKNOWN" : source);
                item.put("outcome", outcome == null ? "UNKNOWN" : outcome);
                item.put("snippet", cleanSnippet);
                next.put(item);
                for (int i = 0; i < Math.min(existing.length(), MAX_DIAGNOSTIC_LOGS - 1); i++) {
                    next.put(existing.get(i));
                }
                MoneyMapPrefs.setCaptureLogsJson(context, next.toString());
            } catch (Exception ignored) {}
        }
    }

    public static int getPendingQueueCount(Context context) {
        if (context == null) return 0;
        synchronized (QUEUE_LOCK) {
            return readQueueLocked(context).size();
        }
    }

    private static SendResult postPayload(Context context, String webhookUrl, JSONObject body, String sourceTag) {
        HttpURLConnection conn = null;
        try {
            Uri parsed = Uri.parse(webhookUrl);
            if (!"https".equalsIgnoreCase(parsed.getScheme())) {
                return SendResult.DROP_PERMANENT;
            }
            String tokenParam = parsed.getQueryParameter("token");
            String cleanUrl = webhookUrl;
            if (tokenParam != null && !tokenParam.isEmpty()) {
                Uri.Builder builder = parsed.buildUpon().clearQuery();
                for (String key : parsed.getQueryParameterNames()) {
                    if (!"token".equals(key)) {
                        for (String val : parsed.getQueryParameters(key)) {
                            builder.appendQueryParameter(key, val);
                        }
                    }
                }
                cleanUrl = builder.build().toString();
            }

            URL url = new URL(cleanUrl);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(10000);
            conn.setReadTimeout(20000);
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
            if (tokenParam != null && !tokenParam.isEmpty()) {
                conn.setRequestProperty("x-webhook-token", tokenParam);
            }

            byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(bytes);
            }

            int code = conn.getResponseCode();
            if (code >= 200 && code < 300) {
                StringBuilder sb = new StringBuilder();
                try (BufferedReader br = new BufferedReader(
                    new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
                    String line;
                    while ((line = br.readLine()) != null) {
                        sb.append(line);
                    }
                }
                JSONObject res = new JSONObject(sb.toString());
                boolean serverIgnored = res.optBoolean("ignored", false);
                String diagOutcome = res.optBoolean("enriched", false)
                    ? "ENRICHED_OK"
                    : (res.optBoolean("merged", false)
                        ? "MERGED_OK"
                        : (serverIgnored ? "WEBHOOK_IGNORED" : "LOGGED_OK"));
                appendDiagnosticLog(
                    context,
                    sourceTag,
                    diagOutcome,
                    body.optString("text", "")
                );
                if (!serverIgnored) {
                    String budgetAlert = res.optString("budgetAlert", "");
                    if (!budgetAlert.isEmpty() && !"null".equalsIgnoreCase(budgetAlert)) {
                        MoneyMapNotifier.showBudgetAlert(
                            context,
                            "MoneyMap Budget Alert",
                            budgetAlert,
                            (int) (System.currentTimeMillis() % 100000)
                        );
                    }
                    JSONObject expenseObj = res.optJSONObject("expense");
                    if (expenseObj != null && expenseObj.optBoolean("isUnlabeled", false)) {
                        double amtVal = expenseObj.optDouble("amount", 0.0);
                        String acctHint = expenseObj.optString("accountHint", "");
                        MoneyMapNotifier.showIdentifyTransactionPrompt(context, amtVal, acctHint, null);
                    } else if (expenseObj != null) {
                        double amtVal = expenseObj.optDouble("amount", 0.0);
                        String acctHint = expenseObj.optString("accountHint", "");
                        MoneyMapNotifier.cancelIdentifyTransactionPrompt(context, amtVal, acctHint);
                    }
                } else if (res.optBoolean("merged", false) && res.optBoolean("mergedHasLabel", false)) {
                    double amtVal = res.optDouble("amount", 0.0);
                    String acctHint = res.optString("accountHint", "");
                    MoneyMapNotifier.cancelIdentifyTransactionPrompt(context, amtVal, acctHint);
                }
                return SendResult.SUCCESS;
            }

            appendDiagnosticLog(context, sourceTag, "HTTP_" + code, body.optString("text", ""));
            if (code == 429 || code >= 500) {
                return SendResult.RETRY_TRANSIENT;
            }
            return SendResult.DROP_PERMANENT;
        } catch (Exception e) {
            Log.w(TAG, "Webhook sync failed (queued for retry): " + e.getMessage());
            appendDiagnosticLog(context, sourceTag, "NET_ERR", e.getMessage());
            return SendResult.RETRY_TRANSIENT;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }
}
