// Shared Firestore REST helpers for SMS Webhook, App-Open Budget Guard, and AI Receipt Proxy

import crypto from 'node:crypto';

export const FIREBASE_PROJECT_ID =
  process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || 'moneymap-5c848';
export const FIREBASE_API_KEY =
  process.env.FIREBASE_API_KEY ||
  process.env.VITE_FIREBASE_API_KEY ||
  'AIzaSyC33XfyhiwYLeSEE5ERPhmBhtTxm_scSkg';

export const FIRESTORE_BASE = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents`;

const WEBHOOK_TOKEN_RE = /^mm_[a-zA-Z0-9_-]{16,128}$/;

let cachedServiceAccountToken = null;
let cachedServiceAccountExpiryMs = 0;
let warnedMissingServiceAccount = false;

const rateLimitStore = new Map();

function parseServiceAccountCredentials() {
  const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (rawJson && rawJson.trim()) {
    try {
      const trimmed = rawJson.trim();
      const decoded = trimmed.startsWith('{')
        ? trimmed
        : Buffer.from(trimmed, 'base64').toString('utf8');
      const parsed = JSON.parse(decoded);
      if (parsed?.client_email && parsed?.private_key) {
        return {
          clientEmail: parsed.client_email,
          privateKey: String(parsed.private_key).replace(/\\n/g, '\n'),
        };
      }
    } catch (err) {
      console.warn('[MoneyMap Security] Invalid FIREBASE_SERVICE_ACCOUNT JSON:', err?.message);
    }
  }

  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const privateKey = process.env.FIREBASE_PRIVATE_KEY;
  if (clientEmail && privateKey) {
    return {
      clientEmail: clientEmail.trim(),
      privateKey: privateKey.replace(/\\n/g, '\n'),
    };
  }

  return null;
}

async function getServiceAccountAccessToken() {
  const now = Date.now();
  if (cachedServiceAccountToken && now < cachedServiceAccountExpiryMs - 60_000) {
    return cachedServiceAccountToken;
  }

  const creds = parseServiceAccountCredentials();
  if (!creds) {
    if (!warnedMissingServiceAccount) {
      warnedMissingServiceAccount = true;
      console.warn(
        '[MoneyMap Security] FIREBASE_SERVICE_ACCOUNT is not configured. Falling back to unauthenticated Firestore REST key mode.'
      );
    }
    return null;
  }

  const iat = Math.floor(now / 1000);
  const exp = iat + 3600;
  const headerB64 = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const payloadB64 = Buffer.from(
    JSON.stringify({
      iss: creds.clientEmail,
      scope: 'https://www.googleapis.com/auth/datastore',
      aud: 'https://oauth2.googleapis.com/token',
      iat,
      exp,
    })
  ).toString('base64url');

  const signingInput = `${headerB64}.${payloadB64}`;
  const signature = crypto.createSign('RSA-SHA256').update(signingInput).sign(creds.privateKey, 'base64url');
  const assertion = `${signingInput}.${signature}`;

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }).toString(),
  });

  if (!tokenRes.ok) {
    throw new Error(`Failed to mint Firebase service account token (${tokenRes.status}).`);
  }

  const tokenData = await tokenRes.json();
  if (!tokenData?.access_token) {
    throw new Error('OAuth2 token response missing access_token.');
  }

  cachedServiceAccountToken = tokenData.access_token;
  cachedServiceAccountExpiryMs = now + Number(tokenData.expires_in || 3600) * 1000;
  return cachedServiceAccountToken;
}

/**
 * Authenticated Firestore REST wrapper.
 * Uses Service Account OAuth2 Bearer token when configured, with fallback to Web API key.
 */
export async function firestoreFetch(urlOrPath, init = {}) {
  let targetUrl = String(urlOrPath || '');
  if (!targetUrl.startsWith('https://')) {
    const cleanPath = targetUrl.startsWith('/') ? targetUrl : `/${targetUrl}`;
    targetUrl = `${FIRESTORE_BASE}${cleanPath}`;
  }

  const accessToken = await getServiceAccountAccessToken();
  const headers = new Headers(init.headers || {});

  if (accessToken) {
    headers.set('Authorization', `Bearer ${accessToken}`);
  } else if (!/[?&]key=/.test(targetUrl) && FIREBASE_API_KEY) {
    const sep = targetUrl.includes('?') ? '&' : '?';
    targetUrl = `${targetUrl}${sep}key=${encodeURIComponent(FIREBASE_API_KEY)}`;
  }

  return fetch(targetUrl, {
    ...init,
    headers,
  });
}

/**
 * Verify a Firebase client Auth ID token using Google Identity Toolkit.
 */
export async function verifyFirebaseIdToken(idToken) {
  if (!idToken || typeof idToken !== 'string' || idToken.length < 50 || idToken.length > 16384) {
    return null;
  }
  if (!FIREBASE_API_KEY) return null;

  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(FIREBASE_API_KEY)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!res.ok) return null;
    const data = await res.json();
    const user = data?.users?.[0];
    if (!user?.localId) return null;
    return {
      uid: user.localId,
      email: user.email || '',
    };
  } catch {
    return null;
  }
}

/**
 * Restrict browser CORS to MoneyMap web & Capacitor app origins.
 * Native HTTP clients (Android HttpURLConnection / Apple Shortcuts) without an Origin header are unaffected.
 */
export function applyCorsHeaders(
  req,
  res,
  { methods = 'GET, POST, OPTIONS', allowHeaders = 'Content-Type, Authorization, x-webhook-token' } = {}
) {
  const allowed = new Set([
    'https://moneymap-pl9w.vercel.app',
    'https://localhost',
    'http://localhost',
    'capacitor://localhost',
    'http://localhost:5173',
    'http://localhost:3000',
  ]);

  if (process.env.VERCEL_URL) {
    allowed.add(`https://${process.env.VERCEL_URL}`);
  }
  if (process.env.ALLOWED_ORIGINS) {
    for (const entry of process.env.ALLOWED_ORIGINS.split(',')) {
      const trimmed = entry.trim();
      if (trimmed) allowed.add(trimmed);
    }
  }

  const origin = req.headers?.origin;
  if (origin && allowed.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }

  res.setHeader('Access-Control-Allow-Methods', methods);
  res.setHeader('Access-Control-Allow-Headers', allowHeaders);
}

/**
 * Lightweight in-memory sliding-window rate limiter per serverless instance.
 */
export function checkRateLimit(bucketKey, maxRequests = 60, windowMs = 60_000) {
  const now = Date.now();
  if (rateLimitStore.size > 500) {
    for (const [key, entry] of rateLimitStore.entries()) {
      if (now >= entry.resetAt) rateLimitStore.delete(key);
    }
  }

  const existing = rateLimitStore.get(bucketKey);
  if (!existing || now >= existing.resetAt) {
    rateLimitStore.set(bucketKey, { count: 1, resetAt: now + windowMs });
    return { allowed: true, remaining: maxRequests - 1 };
  }

  if (existing.count >= maxRequests) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    };
  }

  existing.count += 1;
  return { allowed: true, remaining: maxRequests - existing.count };
}

export function getClientIp(req) {
  const forwarded = req.headers?.['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

export const CATEGORY_LABELS = {
  'food-delivery': 'Food Delivery',
  groceries: 'Groceries',
  'drinks-beverages': 'Drinks & Beverages',
  transport: 'Transport',
  entertainment: 'Entertainment',
  'health-wellness': 'Health & Wellness',
  shopping: 'Shopping',
  subscriptions: 'Subscriptions',
  housing: 'Housing',
  education: 'Education',
  'gifts-social': 'Gifts & Social',
  'savings-investment': 'Savings',
  other: 'Other',
};

function readFirestoreNumber(field) {
  if (!field) return 0;
  if (field.doubleValue !== undefined) return Number(field.doubleValue) || 0;
  if (field.integerValue !== undefined) return Number(field.integerValue) || 0;
  return 0;
}

function readFirestoreValue(field) {
  if (!field) return null;
  if (field.stringValue !== undefined) return field.stringValue;
  if (field.timestampValue !== undefined) return field.timestampValue;
  return readFirestoreNumber(field);
}

/**
 * Resolve a personal mm_* webhook token into a Firebase uid.
 */
export async function resolveTokenUid(token) {
  if (!token || typeof token !== 'string' || !WEBHOOK_TOKEN_RE.test(token.trim())) {
    return { status: 401, error: 'Missing or invalid webhook token.' };
  }

  const tokenRes = await firestoreFetch(`/webhookTokens/${encodeURIComponent(token.trim())}`);

  if (!tokenRes.ok) {
    if (tokenRes.status === 403) {
      return {
        status: 403,
        error: 'Firestore permission denied or Cloud Firestore API is not enabled.',
      };
    }
    return { status: 401, error: 'Webhook token not found or revoked.' };
  }

  const tokenDoc = await tokenRes.json();
  const uid = tokenDoc?.fields?.uid?.stringValue;
  if (!uid) {
    return { status: 401, error: 'Invalid webhook token mapping.' };
  }

  return { status: 200, uid };
}

/**
 * Read the user's currency symbol and saved person name aliases from Firestore.
 */
export async function getUserWebhookPrefs(uid) {
  try {
    const res = await firestoreFetch(`/users/${encodeURIComponent(uid)}`);
    if (!res.ok) return { currency: '₹', nameAliases: {} };
    const docData = await res.json();
    const currency = docData?.fields?.currency?.stringValue || '₹';
    const rawAliases = docData?.fields?.nameAliases?.mapValue?.fields || {};
    const nameAliases = {};
    for (const [k, v] of Object.entries(rawAliases)) {
      const target = String(v?.stringValue || '').trim();
      const key = String(k || '').trim().toLowerCase();
      if (key && target) {
        nameAliases[key] = target;
      }
    }
    return { currency, nameAliases };
  } catch {
    return { currency: '₹', nameAliases: {} };
  }
}

/**
 * Read the user's preferred currency symbol from Firestore (defaults to ₹).
 */
export async function getUserCurrency(uid) {
  const { currency } = await getUserWebhookPrefs(uid);
  return currency;
}

function formatAmt(val, currency = '₹') {
  return `${currency}${Math.round(Number(val) || 0).toLocaleString('en-IN')}`;
}

/**
 * Evaluate a category's monthly spending against the user's configured budget.
 * Fetches expenses without composite indexes so it works on any Firestore setup.
 */
export async function evaluateCategoryBudget(uid, category, month, year, currency = '₹') {
  const label = CATEGORY_LABELS[category] || category;
  const budgetId = `${category}_${month}_${year}`;

  const budgetRes = await firestoreFetch(
    `/users/${encodeURIComponent(uid)}/budgets/${encodeURIComponent(budgetId)}`
  );

  if (budgetRes.status === 404) {
    return {
      category,
      label,
      hasBudget: false,
      spent: 0,
      limit: 0,
      remaining: 0,
      overBy: 0,
      percentage: 0,
      status: 'none',
      overLimit: false,
      shouldAlert: false,
      title: '',
      message: '',
    };
  }

  if (!budgetRes.ok) {
    throw new Error('Failed to fetch category budget from Firestore.');
  }

  const budgetDoc = await budgetRes.json();
  const fields = budgetDoc?.fields || {};
  const limit = readFirestoreNumber(fields.limit);
  const alertAt = readFirestoreNumber(fields.alertAt) || 80;

  if (limit <= 0) {
    return {
      category,
      label,
      hasBudget: false,
      spent: 0,
      limit: 0,
      remaining: 0,
      overBy: 0,
      percentage: 0,
      status: 'none',
      overLimit: false,
      shouldAlert: false,
      title: '',
      message: '',
    };
  }

  // Sum category expenses for the target month/year (paginate if needed)
  let spent = 0;
  let pageToken = '';
  for (let page = 0; page < 5; page++) {
    const tokenParam = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
    const expRes = await firestoreFetch(
      `/users/${encodeURIComponent(uid)}/expenses?pageSize=300${tokenParam}`
    );
    if (!expRes.ok) break;
    const expData = await expRes.json();
    const docs = expData?.documents || [];

    for (const d of docs) {
      const f = d.fields || {};
      if (readFirestoreValue(f.type) === 'income') continue;
      if (f.isOpeningBalance?.booleanValue || readFirestoreValue(f.category) === 'opening-balance') continue;
      if (f.isReconciliation?.booleanValue || readFirestoreValue(f.source) === 'reconciliation') continue;
      const expTitle = String(readFirestoreValue(f.title) || '');
      if (/^self\s+transfer/i.test(expTitle)) continue;
      const expCat = readFirestoreValue(f.category);
      if (expCat !== category) continue;

      const rawDate = readFirestoreValue(f.date);
      const parsedDate = rawDate ? new Date(rawDate) : null;
      if (!parsedDate || isNaN(parsedDate.getTime())) continue;

      // Shift UTC timestamp to IST (+05:30) so midnight IST transactions match the user's local month on UTC servers
      const istDate = new Date(parsedDate.getTime() + 330 * 60 * 1000);
      if (istDate.getUTCMonth() + 1 === Number(month) && istDate.getUTCFullYear() === Number(year)) {
        spent += readFirestoreNumber(f.amount);
      }
    }

    if (!expData?.nextPageToken) break;
    pageToken = expData.nextPageToken;
  }

  spent = Math.round(spent * 100) / 100;
  const percentage = Math.round((spent / limit) * 100);
  const remaining = Math.max(0, Math.round((limit - spent) * 100) / 100);
  const overBy = Math.max(0, Math.round((spent - limit) * 100) / 100);

  let status = 'ok';
  let title = `✅ ${label} On Track`;
  let message = `${label}: ${formatAmt(spent, currency)} / ${formatAmt(limit, currency)} (${formatAmt(remaining, currency)} left this month).`;

  if (spent > limit) {
    status = 'over';
    title = `🚨 ${label} Budget Exceeded!`;
    message = `${label} is ${formatAmt(overBy, currency)} OVER your ${formatAmt(limit, currency)} budget (${percentage}% used). Pause before ordering!`;
  } else if (spent === limit || percentage >= 100) {
    status = 'reached';
    title = `⚠️ ${label} Budget Limit Reached`;
    message = `You've used 100% of your ${label} budget (${formatAmt(spent, currency)} / ${formatAmt(limit, currency)}). ${currency}0 left this month.`;
  } else if (percentage >= alertAt) {
    status = 'near';
    title = `⚠️ ${label} Budget at ${percentage}%`;
    message = `Heads up: ${formatAmt(spent, currency)} spent of ${formatAmt(limit, currency)} on ${label}. Only ${formatAmt(remaining, currency)} left!`;
  }

  const shouldAlert = percentage >= alertAt || spent >= limit;

  return {
    category,
    label,
    hasBudget: true,
    spent,
    limit,
    alertAt,
    remaining,
    overBy,
    percentage,
    status,
    overLimit: spent >= limit,
    shouldAlert,
    title,
    message,
  };
}
