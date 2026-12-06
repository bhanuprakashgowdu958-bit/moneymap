// Shared ledger balance engine:
// Guarantees Opening Balance + Received - Spent === Available Balance across all bank/UPI accounts.
import { CORRUPTED_FOOTER_TITLES, UNLABELED_PARTY_NAMES } from './constants.js';
import { parseExpenseText } from './smsParser.js';

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export function isOpeningBalanceEntry(t) {
  return Boolean(t?.isOpeningBalance || t?.category === 'opening-balance');
}

export function isReconciliationEntry(t) {
  return Boolean(t?.isReconciliation || t?.source === 'reconciliation') && !isOpeningBalanceEntry(t);
}

export function isSelfTransferEntry(t) {
  return /^self\s+transfer/i.test(String(t?.title || '').trim());
}

export function isBankBalanceTransaction(t) {
  if (!t) return false;
  if (t.paymentMethod === 'cash') return false;
  if (t.isCreditCard) return false;
  return true;
}

export const UNASSIGNED_ACCOUNT_KEY = '__unassigned__';

export function canonicalAccountKey(accountHint) {
  const raw = String(accountHint || '').trim();
  if (!raw) return UNASSIGNED_ACCOUNT_KEY;
  if (/\b(?:a\/c|ac\.?|acct|account)\b/i.test(raw)) {
    const m = raw.match(/(\d{4})\b/);
    if (m && m[1]) return `A/c ••${m[1]}`;
  }
  if (/\bcard\b/i.test(raw)) {
    const m = raw.match(/(\d{4})\b/);
    if (m && m[1]) return `Card ••${m[1]}`;
  }
  return raw;
}

/**
 * Computes transparent ledger totals and per-account balances from all transactions.
 * Bank/UPI accounts stay strictly separate from Cash and Credit Card limits.
 */
export function computeAccountBalances(allTransactions = []) {
  let openingBalance = 0;
  let totalReceived = 0;
  let totalSpent = 0;
  let hasOpeningBalance = false;
  let cashNet = 0;

  const accountMap = new Map();

  const ensureAccount = (key) => {
    if (!accountMap.has(key)) {
      accountMap.set(key, {
        key,
        label: key === UNASSIGNED_ACCOUNT_KEY ? 'UPI / Other Bank' : key,
        isSpecificBank: /^A\/c\s*••\d{4}$/.test(key),
        opening: 0,
        received: 0,
        spent: 0,
        balance: 0,
        hasOpening: false,
        lastAvlBal: null,
        lastAvlBalAt: 0,
        txCount: 0,
      });
    }
    return accountMap.get(key);
  };

  for (const t of allTransactions) {
    const amt = Number(t?.amount);
    if (!Number.isFinite(amt) || (amt <= 0 && !isOpeningBalanceEntry(t))) continue;

    const isIncome = t.type === 'income';
    if (t.paymentMethod === 'cash') {
      cashNet += isIncome ? amt : -amt;
      continue;
    }
    if (!isBankBalanceTransaction(t)) continue;

    const isOpening = isOpeningBalanceEntry(t);
    const isSelf = isSelfTransferEntry(t);
    const acctKey = canonicalAccountKey(t.accountHint);
    const acct = ensureAccount(acctKey);
    acct.txCount += 1;

    if (isOpening) {
      hasOpeningBalance = true;
      acct.hasOpening = true;
      const signed = isIncome ? amt : -amt;
      openingBalance += signed;
      acct.opening += signed;
    } else {
      if (isIncome) {
        acct.received += amt;
        if (!isSelf) totalReceived += amt;
      } else {
        acct.spent += amt;
        if (!isSelf) totalSpent += amt;
      }
    }

    if (t.avlBalance !== undefined && t.avlBalance !== null && Number.isFinite(Number(t.avlBalance))) {
      const txMs = new Date(t.date || t.createdAt || 0).getTime();
      if (!Number.isNaN(txMs) && txMs >= acct.lastAvlBalAt) {
        acct.lastAvlBal = round2(Number(t.avlBalance));
        acct.lastAvlBalAt = txMs;
      }
    }
  }

  const accounts = Array.from(accountMap.values())
    .map((a) => ({
      ...a,
      opening: round2(a.opening),
      received: round2(a.received),
      spent: round2(a.spent),
      balance: round2(a.opening + a.received - a.spent),
    }))
    .sort((a, b) => {
      if (a.isSpecificBank !== b.isSpecificBank) return a.isSpecificBank ? -1 : 1;
      return b.txCount - a.txCount;
    });

  openingBalance = round2(openingBalance);
  totalReceived = round2(totalReceived);
  totalSpent = round2(totalSpent);
  const availableBalance = round2(openingBalance + totalReceived - totalSpent);

  return {
    openingBalance,
    totalReceived,
    totalSpent,
    availableBalance,
    hasOpeningBalance,
    cashNet: round2(cashNet),
    accounts,
  };
}

/**
 * Builds an explicit Opening Balance or Reconciliation transaction so that
 * Opening + Income - Expenses === targetBalance for the chosen account (or overall).
 */
export function buildBalanceSyncTransaction({
  targetBalance,
  accountKey = 'all',
  allTransactions = [],
}) {
  const target = round2(Number(targetBalance));
  if (!Number.isFinite(target)) return null;

  const summary = computeAccountBalances(allTransactions);

  let currentCalc = summary.availableBalance;
  let alreadyHasOpening = summary.hasOpeningBalance;
  let resolvedHint = '';
  let earliestMs = Date.now();

  const relevantTx = allTransactions.filter((t) => {
    if (!isBankBalanceTransaction(t)) return false;
    if (accountKey !== 'all') {
      return canonicalAccountKey(t.accountHint) === canonicalAccountKey(accountKey);
    }
    return true;
  });

  for (const t of relevantTx) {
    const ms = new Date(t.date || t.createdAt || Date.now()).getTime();
    if (!Number.isNaN(ms) && ms < earliestMs) earliestMs = ms;
  }

  if (accountKey !== 'all') {
    const acct = summary.accounts.find((a) => a.key === accountKey);
    currentCalc = acct ? acct.balance : 0;
    alreadyHasOpening = Boolean(acct?.hasOpening);
    resolvedHint = accountKey === UNASSIGNED_ACCOUNT_KEY ? '' : accountKey;
  }

  const diff = round2(target - currentCalc);
  if (Math.abs(diff) < 0.01) return null;

  const isOpening = !alreadyHasOpening;
  const labelSuffix = resolvedHint ? ` (${resolvedHint})` : '';
  const type = diff >= 0 ? 'income' : 'expense';

  return {
    type,
    amount: Math.abs(diff),
    title: isOpening
      ? `Opening Balance${labelSuffix}`
      : diff > 0
        ? `Balance Adjustment Credit${labelSuffix}`
        : `Balance Adjustment Debit${labelSuffix}`,
    counterparty: isOpening
      ? `Opening Balance${labelSuffix}`
      : `Balance Adjustment${labelSuffix}`,
    accountHint: resolvedHint,
    category: isOpening ? 'opening-balance' : (diff > 0 ? 'other-income' : 'other'),
    paymentMethod: 'netbanking',
    date: isOpening
      ? new Date(earliestMs - 1000).toISOString()
      : new Date().toISOString(),
    ...(isOpening ? { isOpeningBalance: true } : { isReconciliation: true }),
    note: isOpening
      ? `🏦 Starting balance synced to ${target.toLocaleString('en-IN')}`
      : `🔄 Reconciled to match actual balance (${target.toLocaleString('en-IN')})`,
    isRecurring: false,
    source: 'reconciliation',
  };
}

const DUPLICATE_WINDOW_MS = 3 * 60 * 1000;
const CROSS_CHANNEL_WINDOW_MS = 5 * 60 * 1000;
const GENERIC_DUPLICATE_NAMES = new Set([
  '',
  'expense',
  'income',
  'bank credit',
  'bank debit',
  'bank debit expense',
  'bank credit income',
  'upi payment',
  'upi money received',
  'upi qr merchant',
  'upi transfer',
  'atm cash withdrawal',
  'auto-debit / emi',
  'bank charges / fee',
  'cheque payment',
  'neft bank transfer',
  'imps bank transfer',
  'rtgs bank transfer',
  'mobile banking transfer',
  'card / pos purchase',
  'cashback received',
  'refund received',
  'know more',
  'self transfer',
  'unknown',
]);

function isGenericDuplicateParty(name) {
  return GENERIC_DUPLICATE_NAMES.has(name) || /^self\s+transfer\b/i.test(name);
}

function getTxTimestampMs(tx) {
  if (!tx) return { ms: NaN, precise: false };
  const c = tx.createdAt;
  if (c && typeof c.toMillis === 'function') {
    const ms = c.toMillis();
    if (Number.isFinite(ms)) return { ms, precise: true };
  }
  if (c && typeof c.seconds === 'number') {
    return { ms: c.seconds * 1000, precise: true };
  }
  if (typeof c === 'string' || typeof c === 'number') {
    const ms = new Date(c).getTime();
    if (Number.isFinite(ms)) return { ms, precise: true };
  }
  if (typeof tx.date === 'string' && tx.date.includes('T')) {
    const ms = new Date(tx.date).getTime();
    if (Number.isFinite(ms)) return { ms, precise: true };
  }
  const fallback = new Date(tx.date || 0).getTime();
  return { ms: fallback, precise: false };
}

function normPartyLabel(tx) {
  return String(tx?.counterparty || tx?.title || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normUpiRefValue(tx) {
  return String(tx?.upiRef || '')
    .replace(/[^a-zA-Z0-9]/g, '')
    .trim()
    .toUpperCase();
}

function normAcctKey(tx) {
  const raw = String(tx?.accountHint || '').trim();
  if (!raw) return UNASSIGNED_ACCOUNT_KEY;
  const digitsMatch = raw.match(/(\d{4})\b/);
  return digitsMatch ? `acct_${digitsMatch[1]}` : raw.toLowerCase();
}

function isAutoLoggedTx(tx) {
  if (!tx) return false;
  const src = String(tx.source || '').toLowerCase();
  if (src === 'webhook' || src === 'sms' || src === 'notification' || src === 'gmail') {
    return true;
  }
  if (tx.rawSms || tx.rawAlert || tx.upiRef) return true;
  return /auto-logged/i.test(String(tx.note || ''));
}

function shareSignificantToken(aName, bName) {
  const stop = new Set(['mr', 'mrs', 'ms', 'dr', 'shri', 'sri', 'upi', 'pay', 'to', 'from']);
  const tokensA = aName.split(' ').filter((w) => w.length >= 3 && !stop.has(w));
  const tokensB = bName.split(' ').filter((w) => w.length >= 3 && !stop.has(w));
  for (const wa of tokensA) {
    for (const wb of tokensB) {
      if (wa === wb) return true;
      if (wa.length >= 4 && wb.length >= 4 && (wa.startsWith(wb) || wb.startsWith(wa))) {
        return true;
      }
    }
  }
  return false;
}

function areCompatibleDuplicates(a, b) {
  if (!a || !b || a.id === b.id) return null;
  if (a.type !== b.type) return null;
  const amtA = Math.round(Number(a.amount || 0) * 100);
  const amtB = Math.round(Number(b.amount || 0) * 100);
  if (amtA <= 0 || amtA !== amtB) return null;

  const refA = normUpiRefValue(a);
  const refB = normUpiRefValue(b);
  if (refA && refB && refA !== refB) {
    return null;
  }

  const acctA = normAcctKey(a);
  const acctB = normAcctKey(b);
  if (
    acctA !== UNASSIGNED_ACCOUNT_KEY &&
    acctB !== UNASSIGNED_ACCOUNT_KEY &&
    acctA !== acctB
  ) {
    return null;
  }

  const tsA = getTxTimestampMs(a);
  const tsB = getTxTimestampMs(b);
  const diffMs = Math.abs(tsA.ms - tsB.ms);

  if (refA && refB && refA === refB) {
    if (!Number.isFinite(diffMs) || diffMs <= 24 * 60 * 60 * 1000) {
      return 'Matching UPI Ref';
    }
    return null;
  }

  if (!isAutoLoggedTx(a) || !isAutoLoggedTx(b)) return null;
  if (!tsA.precise || !tsB.precise || !Number.isFinite(diffMs)) return null;

  const chA = String(a.sourceChannel || '').toLowerCase();
  const chB = String(b.sourceChannel || '').toLowerCase();
  const isCrossChannel =
    (chA && chB && chA !== chB) ||
    (acctA === UNASSIGNED_ACCOUNT_KEY) !== (acctB === UNASSIGNED_ACCOUNT_KEY);

  const partyA = normPartyLabel(a);
  const partyB = normPartyLabel(b);
  const genericA = isGenericDuplicateParty(partyA);
  const genericB = isGenericDuplicateParty(partyB);

  if (partyA === partyB && diffMs <= DUPLICATE_WINDOW_MS) {
    return 'Repeated auto-logged entry';
  }
  if (shareSignificantToken(partyA, partyB) && diffMs <= CROSS_CHANNEL_WINDOW_MS) {
    return 'Same person across SMS & UPI app';
  }
  if ((genericA || genericB) && isCrossChannel && diffMs <= 2 * 60 * 1000) {
    return 'Duplicate alert (generic + named)';
  }
  if (isCrossChannel && diffMs <= 90 * 1000) {
    return 'Cross-channel SMS + UPI app duplicate';
  }

  return null;
}

function scoreKeeperPriority(tx) {
  let score = 0;
  const party = normPartyLabel(tx);
  const words = party ? party.split(' ').filter(Boolean) : [];
  if (party && !isGenericDuplicateParty(party)) {
    score += 20;
    if (words.length >= 2) score += 10;
  }
  const ch = String(tx?.sourceChannel || '').toLowerCase();
  // Tier 1: Confirmed Contact > Tier 2: Official Bank KYC > Tier 3: Unverified UPI alert
  if (tx?.isContact && !isGenericDuplicateParty(party)) {
    score += 36;
  } else if (ch !== 'upi_app' && words.length >= 2 && !isGenericDuplicateParty(party)) {
    score += 22;
  } else if (ch === 'upi_app' && words.length >= 2 && !isGenericDuplicateParty(party)) {
    score += 12;
  }
  if (normAcctKey(tx) !== UNASSIGNED_ACCOUNT_KEY) score += 8;
  if (normUpiRefValue(tx)) score += 6;
  if (tx?.rawSms) score += 5;
  if (tx?.rawAlert) score += 2;
  if (tx?.avlBalance !== null && tx?.avlBalance !== undefined) score += 3;
  if (tx?.reason && !/auto-logged/i.test(tx.reason)) score += 2;
  return score;
}

/**
 * Finds duplicate auto-logged transactions in the ledger so users can
 * inspect and remove repeated entries cleanly with 1 tap.
 */
export function findDuplicateTransactionPairs(allTransactions = []) {
  const candidates = (allTransactions || [])
    .filter((tx) => {
      if (!tx || !tx.id) return false;
      if (tx.category === 'opening-balance' || tx.isOpeningBalance || tx.isReconciliation) {
        return false;
      }
      return Number(tx.amount) > 0;
    })
    .map((tx) => ({ tx, ts: getTxTimestampMs(tx).ms }))
    .sort((a, b) => a.ts - b.ts);

  const n = candidates.length;
  const visited = new Array(n).fill(false);
  const pairs = [];

  for (let i = 0; i < n; i++) {
    if (visited[i]) continue;
    const cluster = [candidates[i].tx];
    let reason = '';
    visited[i] = true;

    for (let j = i + 1; j < n; j++) {
      if (visited[j]) continue;
      // Since candidates are sorted by timestamp, we can break once far outside window (unless no ref check)
      const timeGap = Math.abs(candidates[j].ts - candidates[i].ts);
      if (timeGap > 24 * 60 * 60 * 1000) break;

      const matchReason = cluster.reduce(
        (found, member) => found || areCompatibleDuplicates(member, candidates[j].tx),
        null
      );
      if (matchReason) {
        visited[j] = true;
        cluster.push(candidates[j].tx);
        if (!reason) reason = matchReason;
      }
    }

    if (cluster.length <= 1) continue;

    // Pick highest priority keeper; break ties by earliest timestamp
    const ranked = [...cluster].sort((a, b) => {
      const diff = scoreKeeperPriority(b) - scoreKeeperPriority(a);
      if (diff !== 0) return diff;
      return getTxTimestampMs(a).ms - getTxTimestampMs(b).ms;
    });

    const keeper = ranked[0];
    const duplicates = ranked.slice(1);

    // Aggregate useful metadata missing on keeper from its duplicates
    const mergedFields = {};
    for (const dup of duplicates) {
      if (
        !mergedFields.accountHint &&
        normAcctKey(keeper) === UNASSIGNED_ACCOUNT_KEY &&
        normAcctKey(dup) !== UNASSIGNED_ACCOUNT_KEY
      ) {
        mergedFields.accountHint = dup.accountHint;
      }
      if (!mergedFields.upiRef && !normUpiRefValue(keeper) && normUpiRefValue(dup)) {
        mergedFields.upiRef = dup.upiRef;
      }
      if (!mergedFields.rawSms && !keeper.rawSms && dup.rawSms) {
        mergedFields.rawSms = dup.rawSms;
      }
      if (!mergedFields.rawAlert && !keeper.rawAlert && dup.rawAlert) {
        mergedFields.rawAlert = dup.rawAlert;
      }
    }

    duplicates.forEach((duplicate, idx) => {
      pairs.push({
        keeper,
        duplicate,
        mergedFields: idx === 0 && Object.keys(mergedFields).length > 0 ? mergedFields : null,
        reason: reason || 'Repeated auto-logged entry',
      });
    });
  }

  return pairs;
}

const KNOWN_MERCHANT_EXACT_NAMES = new Set([
  'zomato', 'swiggy', 'uber', 'ola', 'rapido', 'amazon', 'flipkart', 'myntra',
  'bigbasket', 'blinkit', 'zepto', 'instamart', 'netflix', 'spotify', 'jio',
  'airtel', 'vi', 'bsnl', 'irctc', 'bookmyshow', 'redbus', 'phonepe', 'gpay',
  'google pay', 'paytm', 'cred', 'groww', 'zerodha', 'apollo', 'pharmeasy',
  'dmart', 'starbucks', 'dominos', 'kfc', 'mcdonalds', 'pvr', 'inox',
]);

function normalizeContactCasing(name) {
  return String(name || '')
    .trim()
    .replace(/\bPg\b/g, 'PG');
}

function applySavedAlias(tx, savedAliases = {}) {
  const aliases = savedAliases || {};
  const vpaKey = String(tx?.vpa || '').trim().toLowerCase();
  if (vpaKey && aliases[vpaKey]) return aliases[vpaKey];
  const raw = String(tx?.counterparty || tx?.title || '').trim();
  const key = raw.toLowerCase();
  if (key && aliases[key]) return aliases[key];
  return normalizeContactCasing(raw);
}

function pickRecommendedExactName(variantEntries) {
  const scored = [...variantEntries].sort((a, b) => {
    const scoreOf = (entry) => {
      const words = entry.norm.split(' ').filter(Boolean);
      let s = 0;
      // Tier 1: Confirmed phone contact (`isContact`)
      // Tier 2: Official Bank KYC legal name (`bankBackedCount`) when NOT in contacts
      if (entry.contactCount > 0) s += 40;
      if (entry.bankBackedCount > 0 && words.length >= 2) s += 24;
      if (words.length >= 2) s += 16;
      if (words.length >= 3) s += 6;
      s += Math.min(entry.txIds.length, 5) * 2;
      s += Math.min(entry.display.length, 40) * 0.1;
      return s;
    };
    return scoreOf(b) - scoreOf(a);
  });
  return scored[0]?.display || variantEntries[0]?.display || '';
}

/**
 * Finds groups of variant names likely referring to the same person:
 * - If a confirmed Phone Contact / saved alias exists in the group, recommends & auto-maps to Contact Name.
 * - If NOT in contacts, recommends the Bank SMS official KYC account holder name.
 */
export function findNameVariantGroups(
  allTransactions = [],
  savedAliases = {},
  dismissedKeys = []
) {
  const byNorm = new Map();

  for (const tx of allTransactions || []) {
    if (!tx || !tx.id) continue;
    if (isOpeningBalanceEntry(tx) || isReconciliationEntry(tx) || isSelfTransferEntry(tx)) continue;

    const display = applySavedAlias(tx, savedAliases).trim();
    const norm = display
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (!norm || norm.length < 3 || isGenericDuplicateParty(norm) || KNOWN_MERCHANT_EXACT_NAMES.has(norm)) {
      continue;
    }
    if (/^\d+$/.test(norm) || norm.startsWith('upi ')) continue;

    if (!byNorm.has(norm)) {
      byNorm.set(norm, {
        norm,
        display,
        txIds: [],
        contactCount: 0,
        bankBackedCount: 0,
      });
    }
    const bucket = byNorm.get(norm);
    bucket.txIds.push(tx.id);
    if (tx.isContact) {
      bucket.contactCount += 1;
    }
    if (tx.sourceChannel === 'bank_sms' || tx.sourceChannel === 'gmail' || tx.accountHint) {
      bucket.bankBackedCount += 1;
    }
  }

  const entries = Array.from(byNorm.values());
  const visited = new Array(entries.length).fill(false);
  const dismissedSet = new Set(dismissedKeys || []);
  const groups = [];
  const autoAliasMap = {};

  for (let i = 0; i < entries.length; i++) {
    if (visited[i]) continue;
    visited[i] = true;
    const cluster = [entries[i]];

    let expanded = true;
    while (expanded) {
      expanded = false;
      for (let j = 0; j < entries.length; j++) {
        if (visited[j]) continue;
        const matchesCluster = cluster.some((m) => shareSignificantToken(m.norm, entries[j].norm));
        if (matchesCluster) {
          visited[j] = true;
          cluster.push(entries[j]);
          expanded = true;
        }
      }
    }

    if (cluster.length < 2) continue;

    const recommendedExactName = pickRecommendedExactName(cluster);
    const recommendedNorm = recommendedExactName.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();

    // Auto-resolve to unambiguous confirmed Contact (`isContact`) if present, else unambiguous multi-word Bank KYC name for 1-word nicknames
    const confirmedContacts = cluster.filter((c) => c.contactCount > 0);
    const fullBankCandidates = cluster.filter(
      (c) => c.bankBackedCount > 0 && c.norm.split(' ').filter(Boolean).length >= 2
    );

    if (confirmedContacts.length === 1) {
      const targetContact = confirmedContacts[0].display;
      for (const c of cluster) {
        if (c.display !== targetContact) {
          autoAliasMap[c.display.toLowerCase()] = targetContact;
        }
      }
    } else if (confirmedContacts.length === 0 && fullBankCandidates.length === 1) {
      const targetKyc = fullBankCandidates[0].display;
      for (const c of cluster) {
        const words = c.norm.split(' ').filter(Boolean);
        if (words.length === 1 && c.norm.length >= 4 && c.display !== targetKyc) {
          autoAliasMap[c.display.toLowerCase()] = targetKyc;
        }
      }
    }

    const variantKeys = cluster.map((c) => c.norm).sort();
    const groupKey = variantKeys.join('|');
    if (dismissedSet.has(groupKey)) continue;

    groups.push({
      groupKey,
      recommendedExactName,
      recommendedNorm,
      variants: cluster
        .map((c) => ({
          name: c.display,
          norm: c.norm,
          count: c.txIds.length,
          txIds: c.txIds,
        }))
        .sort((a, b) => b.count - a.count),
      allTxIds: cluster.flatMap((c) => c.txIds),
    });
  }

  return { groups, autoAliasMap };
}

/**
 * Finds historical transactions corrupted by bank-SMS disclaimers ("Know More", "Toll Free",
 * etc. with false "transport" category) and computes clean repair patches.
 */
export function findCorruptedLegacyEntries(allTransactions = []) {
  const repairs = [];
  for (const tx of allTransactions || []) {
    if (!tx || !tx.id) continue;
    if (isOpeningBalanceEntry(tx) || isReconciliationEntry(tx) || isSelfTransferEntry(tx)) continue;

    const titleNorm = String(tx.title || '').trim().toLowerCase();
    const cpNorm = String(tx.counterparty || '').trim().toLowerCase();
    const isCorruptedTitle =
      CORRUPTED_FOOTER_TITLES.has(titleNorm) || CORRUPTED_FOOTER_TITLES.has(cpNorm);
    if (!isCorruptedTitle) continue;

    const rawText = String(tx.rawSms || tx.rawAlert || '').trim();
    const reparsed = rawText ? parseExpenseText(rawText) : null;
    const isIncome = tx.type === 'income';
    const defaultTitle = isIncome ? 'Bank Credit' : 'Bank Debit Expense';

    const reparsedTitleNorm = String(reparsed?.title || '').trim().toLowerCase();
    const cleanTitle =
      reparsed?.title && !CORRUPTED_FOOTER_TITLES.has(reparsedTitleNorm)
        ? reparsed.title
        : defaultTitle;
    const cleanCounterparty =
      reparsed?.counterparty &&
      !CORRUPTED_FOOTER_TITLES.has(String(reparsed.counterparty).trim().toLowerCase())
        ? reparsed.counterparty
        : '';
    const cleanCategory =
      reparsed?.category || (tx.category === 'transport' ? 'other' : tx.category || 'other');
    const cleanReason =
      reparsed?.reason && !/\b(?:know more|toll free|click here|tap here)\b/i.test(reparsed.reason)
        ? reparsed.reason
        : '';

    repairs.push({
      id: tx.id,
      patch: {
        title: cleanTitle,
        counterparty: cleanCounterparty,
        category: cleanCategory,
        reason: cleanReason,
      },
    });
  }
  return repairs;
}

const SIP_ANCHOR_NAME_RE =
  /\b(?:iccl|indian\s+clearing|bsemfd?|starmf|mutual\s*fund|sip|cams|kfintech|zerodha|groww|coin|kuvera|et\s*money|etmoney|indmoney|paytm\s*money)\b/i;

function toLocalDayKey(dateVal) {
  const d = new Date(dateVal);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function isUnlabeledTransactionRecord(tx) {
  if (!tx) return false;
  const titleNorm = String(tx.title || '').trim().toLowerCase();
  const cpNorm = String(tx.counterparty || '').trim().toLowerCase();
  const effective = cpNorm || titleNorm;
  return (
    !effective ||
    UNLABELED_PARTY_NAMES.has(effective) ||
    CORRUPTED_FOOTER_TITLES.has(effective)
  );
}

/**
 * Automatically infers labels & categories for unlabeled bank debits using ONLY on-device /
 * ledger context (no email required):
 * 1) Same-morning investment/SIP clearing batch with a known anchor (e.g. ICCL / BSEMF / Coin)
 * 2) SMS / alert mandate & recharge clues (NACH / ACH / AutoPay / Prepaid)
 * 3) Unambiguous recurring exact-amount matches across months
 */
export function findSmartLabelInferences(allTransactions = []) {
  const sipAnchorDays = new Map();
  const recurringBuckets = new Map();

  for (const tx of allTransactions || []) {
    if (!tx || !tx.id) continue;
    if (isOpeningBalanceEntry(tx) || isReconciliationEntry(tx) || isSelfTransferEntry(tx)) continue;

    const amt = Number(tx.amount);
    if (!Number.isFinite(amt) || amt <= 0) continue;

    const acct = canonicalAccountKey(tx.accountHint);
    const label = String(tx.counterparty || tx.title || '').trim();
    const labelNorm = label.toLowerCase();
    const dayKey = toLocalDayKey(tx.date);

    const isSipAnchor =
      tx.type !== 'income' &&
      (tx.category === 'savings-investment' || SIP_ANCHOR_NAME_RE.test(label));
    if (isSipAnchor && dayKey) {
      if (!sipAnchorDays.has(dayKey)) sipAnchorDays.set(dayKey, new Set());
      sipAnchorDays.get(dayKey).add(acct);
    }

    if (!isUnlabeledTransactionRecord(tx) && label) {
      const bucketKey = `${tx.type || 'expense'}::${acct}::${Math.round(amt * 100)}`;
      if (!recurringBuckets.has(bucketKey)) {
        recurringBuckets.set(bucketKey, new Map());
      }
      const variants = recurringBuckets.get(bucketKey);
      if (!variants.has(labelNorm)) {
        variants.set(labelNorm, {
          title: label,
          category: tx.category || 'other',
          count: 0,
          hasContact: false,
          daysOfMonth: [],
        });
      }
      const entry = variants.get(labelNorm);
      entry.count += 1;
      if (tx.isContact) entry.hasContact = true;
      const d = new Date(tx.date);
      if (!Number.isNaN(d.getTime())) entry.daysOfMonth.push(d.getDate());
    }
  }

  const inferences = [];

  for (const tx of allTransactions || []) {
    if (!tx || !tx.id || tx.isAutoInferred) continue;
    if (isOpeningBalanceEntry(tx) || isReconciliationEntry(tx) || isSelfTransferEntry(tx)) continue;
    if (!isUnlabeledTransactionRecord(tx)) continue;

    const amt = Number(tx.amount);
    if (!Number.isFinite(amt) || amt <= 0) continue;

    const d = new Date(tx.date);
    const validDate = !Number.isNaN(d.getTime());
    const minsOfDay = validDate ? d.getHours() * 60 + d.getMinutes() : -1;
    const dayKey = validDate ? toLocalDayKey(d) : '';
    const acct = canonicalAccountKey(tx.accountHint);
    const acctLabel = acct !== UNASSIGNED_ACCOUNT_KEY ? ` from ${acct}` : '';
    const timeStr =
      validDate && (d.getHours() !== 0 || d.getMinutes() !== 0)
        ? ` at ${d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true })}`
        : '';
    const amtStr = `₹${amt.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

    // 1. Same-morning Investment / SIP clearing batch alongside a confirmed SIP anchor (8:00 AM – 11:30 AM)
    const dayAnchors = dayKey ? sipAnchorDays.get(dayKey) : null;
    const hasSameDaySipAnchor = Boolean(
      dayAnchors && (dayAnchors.has(acct) || dayAnchors.has(UNASSIGNED_ACCOUNT_KEY) || acct === UNASSIGNED_ACCOUNT_KEY)
    );
    if (
      tx.type !== 'income' &&
      hasSameDaySipAnchor &&
      minsOfDay >= 8 * 60 &&
      minsOfDay <= 11 * 60 + 30 &&
      amt >= 500 &&
      amt % 100 === 0
    ) {
      inferences.push({
        id: tx.id,
        patch: {
          title: 'Mutual Fund / SIP',
          counterparty: 'Mutual Fund / SIP',
          category: 'savings-investment',
          isAutoInferred: true,
          reason: `${amtStr} debited${acctLabel}${timeStr} · Auto-detected Mutual Fund / SIP (same-morning investment batch)`,
        },
      });
      continue;
    }

    // 2. Mandate / NACH / Recharge keywords preserved inside stored rawSms / rawAlert
    const rawText = String(tx.rawSms || tx.rawAlert || '');
    if (tx.type !== 'income' && rawText) {
      if (/\b(?:nach|ach|e-?mandate|mandate|standing\s*instruction|autopay)\b/i.test(rawText)) {
        const looksSipWindow =
          validDate && d.getDate() <= 15 && minsOfDay >= 8 * 60 && minsOfDay <= 11 * 60 + 30 && amt >= 500 && amt % 100 === 0;
        const inferredCat = looksSipWindow
          ? 'savings-investment'
          : amt <= 1500
            ? 'subscriptions'
            : 'other';
        const inferredTitle = looksSipWindow ? 'Mutual Fund / SIP' : 'Auto-Debit / Mandate';
        inferences.push({
          id: tx.id,
          patch: {
            title: inferredTitle,
            counterparty: inferredTitle,
            category: inferredCat,
            isAutoInferred: true,
            reason: `${amtStr} auto-debited${acctLabel}${timeStr} · Matched NACH / Mandate alert`,
          },
        });
        continue;
      }
      if (/\b(?:recharge|prepaid|dth|jio|airtel|vodafone|bsnl|tata\s*play)\b/i.test(rawText)) {
        inferences.push({
          id: tx.id,
          patch: {
            title: 'Mobile / DTH Recharge',
            counterparty: 'Mobile / DTH Recharge',
            category: 'subscriptions',
            isAutoInferred: true,
            reason: `${amtStr} recharge${acctLabel}${timeStr}`,
          },
        });
        continue;
      }
    }

    // 3. Unambiguous recurring exact-amount match on the same account & day-of-month window
    const bucketKey = `${tx.type || 'expense'}::${acct}::${Math.round(amt * 100)}`;
    const variants = recurringBuckets.get(bucketKey);
    if (variants && variants.size === 1 && validDate) {
      const candidate = Array.from(variants.values())[0];
      const dom = d.getDate();
      const closeDayOfMonth = candidate.daysOfMonth.some((otherDom) => {
        const diff = Math.abs(otherDom - dom);
        return diff <= 3 || diff >= 27;
      });
      if (
        closeDayOfMonth &&
        (candidate.category === 'savings-investment' || candidate.hasContact || candidate.count >= 2)
      ) {
        inferences.push({
          id: tx.id,
          patch: {
            title: candidate.title,
            counterparty: candidate.title,
            category: candidate.category,
            isAutoInferred: true,
            reason: `${amtStr} debited${acctLabel}${timeStr} · Auto-matched recurring ${candidate.title}`,
          },
        });
      }
    }
  }

  return inferences;
}
