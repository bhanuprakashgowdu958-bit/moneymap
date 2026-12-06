// Vercel Serverless Function: App-Open Pre-Order Budget Guard
// Called by the MoneyMap Android App Guard service or Apple Shortcuts ("When App Opens")
// before the user places an order on food delivery / shopping apps.

import {
  CATEGORY_LABELS,
  applyCorsHeaders,
  checkRateLimit,
  evaluateCategoryBudget,
  getClientIp,
  getUserCurrency,
  resolveTokenUid,
} from './_budgetHelper.js';

export default async function handler(req, res) {
  applyCorsHeaders(req, res, {
    methods: 'GET, POST, OPTIONS',
    allowHeaders: 'Content-Type, Authorization, x-webhook-token',
  });

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed. Use GET or POST.' });
  }

  const token = req.headers['x-webhook-token'] || req.query?.token || req.body?.token;
  const rateKey = `budget:${typeof token === 'string' && token.length > 8 ? token.slice(0, 16) : getClientIp(req)}`;
  const rate = checkRateLimit(rateKey, 90, 60_000);
  if (!rate.allowed) {
    res.setHeader('Retry-After', String(rate.retryAfterSec));
    return res.status(429).json({ error: 'Too many requests. Please slow down.' });
  }

  const rawCategory = req.query?.category || req.body?.category || 'food-delivery';
  const category = CATEGORY_LABELS[rawCategory] ? rawCategory : 'food-delivery';
  const format = req.query?.format || req.body?.format || 'json';

  try {
    const resolved = await resolveTokenUid(token);
    if (resolved.error) {
      return res.status(resolved.status).json({ error: resolved.error });
    }

    const now = new Date();
    const month = now.getMonth() + 1;
    const year = now.getFullYear();

    const currency = await getUserCurrency(resolved.uid);
    const budget = await evaluateCategoryBudget(resolved.uid, category, month, year, currency);

    if (format === 'text') {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      return res.status(200).send(budget.shouldAlert ? budget.message : '');
    }

    return res.status(200).json({
      success: true,
      ...budget,
    });
  } catch (err) {
    console.error('[MoneyMap budget-check] Error:', err?.message);
    return res.status(500).json({ error: 'Internal server error' });
  }
}
