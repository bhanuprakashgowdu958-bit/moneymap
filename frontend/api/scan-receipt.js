// Vercel Serverless Function: Authenticated Gemini Vision Receipt Scanner Proxy
// Keeps GEMINI_API_KEY strictly on the server so it is never bundled into public client JS.

import {
  applyCorsHeaders,
  checkRateLimit,
  getClientIp,
  verifyFirebaseIdToken,
} from './_budgetHelper.js';

const MAX_BASE64_LENGTH = 8 * 1024 * 1024;
const ALLOWED_IMAGE_MIME_RE = /^image\/(jpeg|jpg|png|webp|heic|heif)$/i;

const RECEIPT_PROMPT = `You are a financial receipt and transaction analyzer for an expense tracking app.
Examine this image carefully:
1. Determine if this image is a genuine financial document: an in-store receipt, restaurant bill, invoice, UPI payment confirmation, cashback notification, or bank transfer screenshot.
   If it is NOT a financial receipt/payment (for instance: a code editor screenshot, terminal error log, selfie, landscape, meme, chat message, or non-financial photo), set "isReceipt": false.
2. If it IS a receipt or payment screenshot:
   - "isReceipt": true
   - "amount": The actual monetary transaction/cashback amount as a clean number (e.g., 10, 176, 450.50). Do NOT extract account numbers, UPI IDs, UTRs, or phone numbers as the amount.
   - "title": Clean merchant name or sender name (e.g. "Paytm Cashback", "Amazon Fresh Groceries", "Zomato", "Starbucks"). Do not include UI navigation text like "Share" or "Help".
   - "category": Best matching category from: 'food-delivery', 'groceries', 'drinks-beverages', 'transport', 'shopping', 'entertainment', 'subscriptions', 'health-wellness', 'housing', 'education', 'gifts-social', 'savings-investment', 'other'. For cashback or refunds, use 'savings-investment'.
   - "paymentMethod": One of 'upi', 'card', 'cash', 'netbanking', 'other'.
   - "reference": Any UTR number, UPI transaction ID, or bill invoice number (or empty string if none).

Return ONLY a valid JSON object with NO markdown formatting, NO backticks, and NO conversational text:
{
  "isReceipt": boolean,
  "amount": number or null,
  "title": string,
  "category": string,
  "paymentMethod": string,
  "reference": string
}`;

export default async function handler(req, res) {
  applyCorsHeaders(req, res, {
    methods: 'POST, OPTIONS',
    allowHeaders: 'Content-Type, Authorization',
  });

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed. Use POST.' });
  }

  const authHeader = req.headers?.authorization || '';
  const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
  const idToken = bearerMatch ? bearerMatch[1].trim() : '';
  const verifiedUser = await verifyFirebaseIdToken(idToken);
  if (!verifiedUser) {
    return res.status(401).json({ error: 'Authentication required to scan receipts.' });
  }

  const rate = checkRateLimit(`scan:${verifiedUser.uid || getClientIp(req)}`, 20, 60_000);
  if (!rate.allowed) {
    res.setHeader('Retry-After', String(rate.retryAfterSec));
    return res.status(429).json({ error: 'Too many scan requests. Please wait a moment.' });
  }

  const apiKey = (process.env.GEMINI_API_KEY || process.env.VITE_GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    return res.status(503).json({ error: 'AI Vision is not configured on the server.' });
  }

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const base64Data = typeof body.base64Data === 'string' ? body.base64Data.trim() : '';
  const mimeType = typeof body.mimeType === 'string' ? body.mimeType.trim() : 'image/jpeg';

  if (!base64Data || base64Data.length > MAX_BASE64_LENGTH) {
    return res.status(400).json({ error: 'Invalid or oversized receipt image payload.' });
  }
  if (!ALLOWED_IMAGE_MIME_RE.test(mimeType)) {
    return res.status(400).json({ error: 'Unsupported receipt image MIME type.' });
  }

  try {
    const candidateModels = ['gemini-3.5-flash-lite', 'gemini-3.8-flash'];
    let resData = null;

    for (const model of candidateModels) {
      try {
        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  {
                    inline_data: {
                      mime_type: mimeType,
                      data: base64Data,
                    },
                  },
                  { text: RECEIPT_PROMPT },
                ],
              },
            ],
            generationConfig: {
              temperature: 0.1,
              responseMimeType: 'application/json',
            },
          }),
        });

        if (response.ok) {
          resData = await response.json();
          if (resData?.candidates?.[0]?.content?.parts?.[0]?.text) break;
        }
      } catch {
        // Try next candidate model
      }
    }

    const candidate = resData?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!candidate) {
      return res.status(502).json({ error: 'AI Vision could not analyze the receipt.' });
    }

    const parsed = JSON.parse(candidate);
    const rawCat = String(parsed.category || 'other').trim().toLowerCase();
    const normalizedCat = rawCat === 'savings' ? 'savings-investment' : rawCat;
    const rawPay = String(parsed.paymentMethod || 'upi').trim().toLowerCase();
    const normalizedPay = rawPay === 'net-banking' ? 'netbanking' : rawPay;
    return res.status(200).json({
      success: true,
      isReceipt: Boolean(parsed.isReceipt),
      amount: parsed.amount != null ? Number(parsed.amount) : '',
      title: parsed.title || 'Payment',
      category: normalizedCat || 'other',
      paymentMethod: normalizedPay || 'upi',
      reference: parsed.reference || '',
      rawText: candidate,
      isAiVision: true,
    });
  } catch (err) {
    console.error('[MoneyMap scan-receipt] Error:', err?.message);
    return res.status(500).json({ error: 'Failed to process receipt scan.' });
  }
}
