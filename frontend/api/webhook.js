// Vercel Serverless Function: Real-Time Phone SMS / UPI Webhook
// Receives bank SMS or UPI notification text from the MoneyMap Android app or iOS Shortcuts,
// classifies income (credits) vs expense (debits), extracts counterparty name, account hint & category,
// saves it to Cloud Firestore, and triggers budgetAlert for expenses when over threshold.

import {
  applyCorsHeaders,
  checkRateLimit,
  evaluateCategoryBudget,
  firestoreFetch,
  getClientIp,
  getUserWebhookPrefs,
  resolveTokenUid,
} from './_budgetHelper.js';

const CATEGORY_KEYWORDS = {
  'food-delivery': [
    'zomato', 'swiggy', 'mcdonald', 'domino', 'pizza', 'biryani', 'kfc', 'burger king',
    'haldiram', 'subway', 'eatclub', 'box8', 'behrouz', 'faasos', 'restaurant', 'cafe',
    'bistro', 'diner', 'dhaba', 'food', 'lunch', 'dinner', 'breakfast', 'snack',
  ],
  groceries: [
    'blinkit', 'zepto', 'instamart', 'bigbasket', 'bb daily', 'dmart', 'd-mart', 'supermarket',
    'grocery', 'kirana', 'nature basket', 'reliance fresh', 'more retail', 'spencer',
  ],
  'drinks-beverages': [
    'starbucks', 'chai point', 'chaayos', 'barista', 'cafe coffee day', 'third wave',
    'blue tokai', 'coffee', 'tea', 'chai', 'beer', 'wine', 'liquor', 'pub', 'brewery',
  ],
  transport: [
    'uber', 'ola', 'rapido', 'namma yatri', 'metro', 'irctc', 'railway', 'train', 'flight',
    'indigo', 'air india', 'petrol', 'diesel', 'fuel', 'hpcl', 'bpcl', 'iocl', 'shell',
    'fastag', 'toll plaza', 'toll tax', 'nhai', 'parking', 'cab', 'autorickshaw', 'auto rickshaw',
  ],
  shopping: [
    'amazon', 'flipkart', 'myntra', 'ajio', 'nykaa', 'zara', 'h&m', 'meesho', 'tata cliq',
    'croma', 'reliance digital', 'ikea', 'decathlon', 'uniqlo',
  ],
  entertainment: [
    'bookmyshow', 'pvr', 'inox', 'cinepolis', 'movie', 'netflix', 'spotify', 'prime video',
    'hotstar', 'disney', 'youtube', 'gaming', 'steam', 'playstation',
  ],
  subscriptions: [
    'netflix', 'spotify', 'prime', 'youtube premium', 'apple', 'google one', 'gym',
    'cult.fit', 'cultfit', 'jio', 'airtel', 'vodafone', 'vi prepaid', 'vi postpaid',
    'vi recharge', 'bsnl', 'tata play', 'tatasky', 'dish tv', 'sun direct', 'd2h',
    'dth', 'recharge', 'recharged', 'prepaid', 'postpaid', 'subscription', 'membership', 'cloud',
  ],
  'health-wellness': [
    'apollo', 'pharmeasy', '1mg', 'netmeds', 'medplus', 'pharmacy', 'chemist',
    'hospital', 'clinic', 'doctor', 'diagnostic', 'lenskart', 'dentist',
  ],
  housing: [
    'bescom', 'tata power', 'adani power', 'tsspdcl', 'apspdcl', 'msedcl', 'mseb', 'bses',
    'tneb', 'kseb', 'uppcl', 'cesc', 'nbpdcl', 'sbpdcl', 'dgvcl', 'mgvcl', 'ugvcl', 'pgvcl',
    'torrent power', 'electricity', 'power bill', 'powerbill', 'eb bill', 'light bill',
    'water bill', 'piped gas', 'indane', 'hp gas', 'bharat gas', 'wifi', 'broadband',
    'act fibernet', 'bbps', 'bharat billpay', 'billdesk', 'rent', 'maintenance',
  ],
  education: ['coursera', 'udemy', 'unacademy', 'byju', 'school', 'college', 'tuition', 'books'],
  'savings-investment': [
    'iccl', 'indian clearing', 'bsemf', 'bsemfd', 'bse star', 'starmf', 'cams', 'kfintech',
    'karvy', 'mfu', 'mf utility', 'zerodha', 'coin', 'groww', 'upstox', 'angel one',
    'kuvera', 'et money', 'etmoney', 'indmoney', 'paytm money', 'mutual fund', 'sip',
    'parag parikh', 'ppfas', 'mirae', 'motilal', 'sbi mf', 'hdfc mf', 'icici pru',
  ],
};

const INVALID_PARTY_EXACT = new Set([
  'a/c', 'acct', 'account', 'card', 'upi', 'vpa', 'your', 'you', 'yours', 'yourself',
  'my', 'me', 'myself', 'self', 'the', 'bank', 'user', 'customer', 'dear', 'rs', 'inr',
  'rupees', 'money', 'payment', 'amount', 'google pay', 'gpay', 'phonepe', 'phonepe business',
  'paytm', 'bhim', 'amazon pay', 'cred', 'whatsapp pay', 'messages', 'sms', 'alert', 'info',
  'ref', 'refno', 'reference', 'na', 'null', 'unknown', 'received', 'credited', 'debited',
  'paid', 'sent', 'transferred', 'transaction', 'successful', 'money received', 'money sent',
  'payment received', 'payment successful', 'payment alert', 'debit alert', 'credit alert',
  'bank alert', 'transaction alert', 'upi alert', 'upi payment', 'upi transfer', 'debit',
  'credit', 'dr', 'cr', 'p2a', 'p2m', 'neft', 'imps', 'rtgs', 'pos', 'atm', 'branch',
  'india', 'sim 1', 'sim 2', 'sim1', 'sim2', 'mob bk', 'mobbk', 'bbps', 'sbi', 'hdfc',
  'hdfc bank', 'icici', 'icici bank', 'axis', 'axis bank', 'kotak', 'kotak bank',
  'union bank', 'union bank of india', 'state bank of india', 'canara', 'canara bank',
  'pnb', 'bob', 'bank of baroda', 'idfc', 'indusind', 'yes bank', 'federal bank',
  'block', 'block card', 'report', 'report fraud', 'check', 'check balance', 'know',
  'avail', 'view', 'click', 'here', 'link', 'call', 'visit', 'pay', 'balance',
  'know more', 'learn more', 'read more', 'click here', 'tap here', 'more details',
  'details', 'toll free', 'helpline', 'customer care', 'support', 'yono',
]);

const LEADING_NOTIFICATION_NOISE_RE =
  /^(?:google\s+pay|gpay|phonepe(?:\s+business)?|paytm|bhim|amazon\s+pay|cred|whatsapp\s+pay|money\s+received|money\s+sent|payment\s+received|received\s+money|payment\s+successful|upi\s+alert|upi\s+payment|transaction\s+alert|debit\s+alert|credit\s+alert|bank\s+alert|alert|update|dear\s+(?:sbi\s+|hdfc\s+|icici\s+|axis\s+)?(?:customer|user))\b[\s:!\-,]*/i;

const HARD_NOISE_REASON_PATTERNS = [
  { re: /\b(?:is\s+your\s+otp|otp\s+(?:is|for)|use\s+otp|enter\s+otp|one\s*time\s*password|verification\s*code)\b/i, reason: 'OTP / security message ignored' },
  { re: /\b(?:requested\s+(?:rs|inr|₹|money)|payment\s+request|has\s+requested|collect\s+request|approve\s+to\s+pay|mandate\s+(?:created|approved)|autopay\s+(?:created|registered)|bill\s+due|minimum\s+due|pre-?approved\s+loan)\b/i, reason: 'Payment request / reminder ignored' },
  { re: /\b(?:transaction\s+failed|payment\s+failed|failed|declined|unsuccessful|could\s+not\s+be\s+processed|cancelled|canceled|reversed\s+failure|will\s+be\s+credited|to\s+be\s+credited)\b/i, reason: 'Failed or declined transaction ignored' },
];

const PROMO_NOISE_PATTERNS = [
  { re: /\b(?:otp|mpin|cvv)\b/i, reason: 'OTP / security message ignored' },
  {
    re: /\b(?:get|win|earn|avail|enjoy|unlock|grab|claim(?:\s+your|\s+now)?|chance\s+to\s+win|assured\s+(?:cashback|reward)|up\s*to\s+(?:rs\.?|inr|₹)|upto\s+(?:rs\.?|inr|₹)|flat\s+(?:rs\.?|inr|₹)?\s*[0-9,.]+\s*(?:off|cashback|discount)|scratch\s+card|voucher|coupon|promo(?:\s*code)?|use\s+code|apply\s+code|valid\s+(?:till|until)|limited\s+period|t&c\s+apply|terms\s+apply|congratulations|you(?:'ve|\s+have)\s+won|lucky\s+draw|pre-?approved|loan\s+offer|credit\s+limit|upgrade\s+your\s+card|apply\s+now|shop\s+(?:for|worth)|min(?:imum)?\s+(?:spend|order)|cashback\s+offer|special\s+offer)\b/i,
    reason: 'Promotional / offer message ignored',
  },
];

const CONFIRMED_TXN_RE =
  /\b(?:(?:debited|credited|deposited|withdrawn|deducted|charged|spent)\b[\s\S]*(?:\b(?:a\/c|ac\.?|acct|account|card|upi|vpa|mob\s*bk|neft|imps|rtgs|trf|ref|rs\.?|inr)\b|₹)|(?:paid|sent|transferred|received)\s+(?:rs\.?|inr|₹)?\s*[0-9,]+(?:\.[0-9]{1,2})?\s+(?:to|via|from)\b|received\s+(?:rs\.?|inr|₹)?\s*[0-9,]+(?:\.[0-9]{1,2})?\s+from|(?:neft|imps|rtgs|upi|amt|amount|salary)\s*[-/]?\s*(?:cr\.?|credit)\b)/i;

const STRONG_DEBIT_RE =
  /\b(?:debited|debit\s+(?:of|from|in|for)|withdrawn|spent|deducted|charged|recharged?|bill\s+(?:paid|payment)|payment\s+of\s+(?:rs\.?|inr|₹)?\s*[0-9,.]+\s+(?:to|for|successful|completed)|purchase\s+(?:of|at|on)|dr\.?\s*(?:from|by|to|for|in|of|at|rs|inr|₹)|[0-9,.]+\s*dr\.?\b|you\s+(?:have\s+)?(?:paid|sent|transferred)|(?:transfer|txn)\s+(?:of|to|from)\s+(?:rs\.?|inr|₹)?\s*[0-9,.]+|(?:paid|sent|transferred|trf)\s+(?:rs\.?|inr|₹)?\s*[0-9,.]*(?:\s+(?:to|via)\s+(?!you\b|your\b))?|amt\s+sent)\b/i;

const STRONG_INCOME_RE =
  /\b(?:(?:paid|sent|transferred|credited|deposited)\s+(?:(?:rs\.?|inr|₹)\s*[0-9,.]+\s+)?(?:to|in|into)\s+(?:you\b|your\s+(?:[A-Za-z0-9&.'-]+\s+){0,3}(?:a\/c|ac\.?|acct|account|bank|wallet)\b)|(?:paid|sent)\s+you\b|(?:paid|sent|payment(?:\s+of\s+(?:rs\.?|inr|₹)?\s*[0-9,.]+)?)\s+(?:by|from)\s+(?!(?:card|upi|net\s*banking|wallet|cash|your|a\/c|ac\.?|acct|account|self)\b)[A-Za-z]+|you\s+(?:have\s+)?received\b|received[!:,.\s]+(?:rs\.?|inr|₹|money|payment|from|in|into|to|via|on|by|for)\b|(?:rs\.?|inr|₹)\s*[0-9,.]+\s+received\b|(?:payment|amount)\s+(?:of\s+(?:rs\.?|inr|₹)\s*[0-9,.]+\s+)?received\b|money\s+received\b|credited\s+(?:to|in|into|with|by|for|rs\.?|inr|₹)|(?:has\s+been|is)\s+credited\b|credit\s+(?:of|to|in)\b|deposited\s+(?:in|to|into)\b|(?:neft|imps|rtgs|upi|amt|amount|salary)\s*[-/]?\s*(?:cr\.?|credit)\b|\bcr\.?\s*(?:to|by|in|of|rs\.?|inr|₹)\b|\b[0-9,.]+(?:\/-)?\s*cr\.?\b|(?:cashback|refund|salary|dividend|reimbursement)\s+(?:of\s+)?(?:(?:rs\.?|inr|₹)\s*[0-9,.]+\s+)?(?:credited|received|deposited|processed|issued)|(?:credited|received|deposited)\s+(?:rs\.?|inr|₹)?\s*[0-9,.]*\s*(?:as\s+)?(?:cashback|refund|salary|dividend|reimbursement))\b/i;

const EXPLICIT_OWN_CREDIT_RE =
  /\b(?:(?:credited|deposited|sent|transferred|paid)\s+(?:(?:rs\.?|inr|₹)\s*[0-9,.]+\s+)?(?:to|in|into)\s+(?:your\s+(?:[A-Za-z0-9&.'-]+\s+){0,3}(?:a\/c|ac\.?|acct|account|bank|wallet)\b|you\b)|(?:your\s+(?:[A-Za-z0-9&.'-]+\s+){0,3}(?:a\/c|ac\.?|acct|account|bank|wallet)\s*(?:no\.?)?\s*(?:[*xX•]+\d+|\d+)?\s*(?:is|has\s+been)?\s*(?:credited|deposited)))\b/i;

const OWN_ACCOUNT_DEBIT_RE =
  /\b(?:(?:your\s+)?(?:[A-Za-z]+\s+){0,3}(?:a\/c|ac\.?|acct|account|card)\s*(?:no\.?)?\s*(?:[*xX]+\d+|\d+)?\s*(?:is|has\s+been)?\s*debited|debited\s+(?:(?:from|by|for|with)\s+(?:(?:[A-Za-z]+\s+){0,3}(?:your|a\/c|ac\.?|acct|account|card)|(?:rs\.?|inr|₹)?\s*[0-9,.]+)|(?:rs\.?|inr|₹)\s*[0-9,.]+))\b/i;

const GENERIC_TXN_VERB_RE =
  /\b(?:debited|credited|paid|sent|received|spent|withdrawn|deposited|transferred|trf|deducted|charged|recharged?|bill\s+payment|purchase|refund|cashback|salary)\b/i;

function collapseRepeatedPhrase(words) {
  if (words.length >= 2 && words.length % 2 === 0) {
    const half = words.length / 2;
    const first = words.slice(0, half).join(' ');
    const second = words.slice(half).join(' ');
    if (first.toLowerCase() === second.toLowerCase()) {
      return first;
    }
  }
  return words.join(' ');
}

const PRESERVE_ACRONYMS = new Set([
  'PG', 'HR', 'IT', 'UK', 'US', 'TV', 'HP', 'BP', 'LIC', 'SBI', 'HDFC', 'ICICI', 'KFC', 'PVR', 'ATM',
]);

function formatPartyName(str) {
  const rawWords = String(str || '').split(/\s+/).filter(Boolean);
  const hasMixedCaseElsewhere = rawWords.some((w) => /[A-Z]/.test(w) && /[a-z]/.test(w));
  const words = rawWords.map((w) => {
    const upper = w.toUpperCase();
    if (PRESERVE_ACRONYMS.has(upper)) return upper;
    if (hasMixedCaseElsewhere && w.length >= 2 && w.length <= 3 && /^[A-Z]+$/.test(w)) {
      return w;
    }
    const hasUpper = /[A-Z]/.test(w);
    const hasLower = /[a-z]/.test(w);
    if (hasUpper && hasLower) return w;
    return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
  });
  return collapseRepeatedPhrase(words);
}

function stripLeadingNoise(raw) {
  let out = String(raw || '').trim();
  for (let i = 0; i < 3; i++) {
    const next = out.replace(LEADING_NOTIFICATION_NOISE_RE, '').trim();
    if (next === out) break;
    out = next;
  }
  return out;
}

function cleanPartyCandidate(raw) {
  if (!raw) return '';
  let cleaned = stripLeadingNoise(raw)
    .replace(/^(?:dr|cr|p2a|p2m)\s*\/\s*/i, '')
    .replace(/(?:\s*(?:rs\.?|inr|₹)\s*[0-9,.]+|\b(?:via|using|through|on\s+(?:\d|date\b)|in\s+your|in\s+a\/c|into|to\s+your|to\s+a\/c|ref(?:\s*no)?|refno|upi\s*ref|utr|rrn|txn|transaction\s+id|transfer\s+details|debited\s+from|credited\s+to|if\s+not\s+u|if\s+not\s+done|not\s+you|to\s+block|call\s+1800|completed|successful|done|share\s+receipt|avl\.?\s*bal|bal(?:ance)?)\b).*$/i, '')
    .replace(/\b(?:at|from|to)\s+(?=\d|your\b|a\/c\b|acct\b|account\b|vpa\b|upi\b|block\b|report\b|check\b).*$/i, '')
    .replace(/^(?:mr|mrs|ms|miss|shri|dr)\.?\s+/i, '')
    .replace(/[^\w\s&.'-]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^['.\-]+|['.\-]+$/g, '')
    .trim();
  return stripLeadingNoise(cleaned);
}

function isInvalidPartyName(candidate) {
  if (!candidate) return true;
  const trimmed = candidate.trim();
  const lower = trimmed.toLowerCase();
  if (trimmed.length < 2) return true;
  if (/^[*xX\d\s\-/.+]+$/.test(trimmed)) return true;
  if (/^(?:x+|\*+)\d{2,}$/i.test(trimmed)) return true;
  if (/^[A-Z]{2}-[A-Z0-9-]{3,14}$/i.test(trimmed)) return true;
  if (INVALID_PARTY_EXACT.has(lower)) return true;
  if (/\b(?:debited|credited|received|paid|sent|transferred|deposited|withdrawn|upi\s*ref|refno|available|balance|fraud|unauthori[sz]ed|dispute|helpline|toll\s*free)\b/i.test(trimmed)) return true;
  if (/[₹]/.test(trimmed)) return true;
  return false;
}

function extractNameFromVpa(vpa) {
  if (!vpa) return '';
  const local = String(vpa).split('@')[0] || '';
  if (!local || /^\d+$/.test(local)) return '';
  const spaced = local
    .replace(/[._-]+/g, ' ')
    .replace(/\b\d{4,}\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const cleaned = cleanPartyCandidate(spaced);
  return isInvalidPartyName(cleaned) ? '' : formatPartyName(cleaned);
}

function matchPartyFromPatterns(text, patterns) {
  for (const entry of patterns) {
    const m = text.match(entry.re);
    if (!m || !m[1]) continue;
    const candidate = entry.isVpa ? extractNameFromVpa(m[1]) : cleanPartyCandidate(m[1]);
    if (!isInvalidPartyName(candidate)) {
      return formatPartyName(candidate);
    }
  }
  return '';
}

const INCOME_SENDER_PATTERNS = [
  // "Rahul Sharma paid ₹100 to you", "Leelu Bro has sent ₹1,000 to you", "Tharu paid you ₹500"
  {
    re: /(?:^|[:\-!]\s*)([A-Za-z][A-Za-z0-9&.'\- ]{1,40}?)\s+(?:has\s+)?(?:paid|sent|transferred)\s+(?:(?:rs\.?|inr|₹)\s*[0-9,.]+\s+)?(?:to\s+you|you)\b/i,
  },
  // "from VPA rahul99@okicici (Rahul Sharma)" -> prefer name inside parentheses
  {
    re: /\b(?:from|by)\s+(?:vpa\s+)?[A-Za-z0-9._-]+@[A-Za-z0-9.-]+\s*\(\s*(?!upi\b|ref\b)([A-Za-z][A-Za-z0-9&.'\- ]{1,35}?)\s*\)/i,
  },
  // "Received ₹100 from Rahul Sharma (rahul@okaxis)", "transfer from RAHUL SHARMA", "paid by Rahul Sharma"
  {
    re: /\b(?:received(?:\s+(?:of\s+)?(?:rs\.?|inr|₹)\s*[0-9,.]+)?\s+from|transfer\s+from|transferred\s+from|paid\s+by)\s+(?!(?:rs\.?|inr|vpa)\b)([A-Za-z][A-Za-z0-9&.'\- ]{1,40}?)(?:\s*\(|\s+[A-Za-z0-9._-]+@|\s*(?:rs\.?|inr|₹)|\s+(?:on\b|via\b|ref|utr\b|using\b|through\b|in\s+your\b|in\s+a\/c\b|to\s+your\b|into\b|completed\b|successful\b)|[,.;/]|$)/i,
  },
  // "credited by RAHUL", "deposited by RAHUL"
  {
    re: /\b(?:credited\s+(?:by|from)|deposited\s+by)\s+(?!(?:rs\.?|inr|vpa|your|a\/c|acct|account|upi|mob\s*bk|neft|imps|rtgs)\b)([A-Za-z][A-Za-z0-9&.'\- ]{1,40}?)(?:\s*\(|\s+[A-Za-z0-9._-]+@|\s*(?:rs\.?|inr|₹)|\s+(?:on\b|via\b|ref|utr\b|using\b|through\b|in\s+your\b|in\s+a\/c\b|to\s+your\b|into\b|completed\b|successful\b)|[,.;/]|$)/i,
  },
  // ICICI style: "Acct XX123 credited with Rs 100 on ...; RAHUL SHARMA credited."
  {
    re: /;\s*([A-Za-z][A-Za-z0-9&.'\- ]{1,35}?)\s+credited\b/i,
  },
  // Info: UPI/RAHUL SHARMA or Info- UPI/P2A/123456/RAHUL SHARMA or UPI/123456/CR/RAHUL SHARMA
  {
    re: /\binfo\s*[:-]\s*(?:upi\/(?:(?:cr|dr|p2a|p2m)\/)?(?:\d+\/)?(?:(?:cr|dr|p2a|p2m)\/)?)?([A-Za-z][A-Za-z0-9&.'\- ]{1,35}?)(?:[/,.;(]|$)/i,
  },
  // Slash-delimited UPI/IMPS/NEFT/RTGS narration: UPI/CR/123456/RAHUL SHARMA or IMPS/P2A/123456/SETU
  {
    re: /\b(?:upi|imps|neft|rtgs)\/(?:(?:cr|dr|p2a|p2m)\/)?\d+\/(?:(?:cr|dr|p2a|p2m)\/)?([A-Za-z][A-Za-z0-9&.' ]{1,80}?)(?:[/,.;(]|$)/i,
  },
  // Hyphenated UPI/NEFT/IMPS/RTGS with IFSC / bank code (e.g. "NEFT Cr-SCBL0036001-CAPGEMINI TECHNOLOGY SERVICES INDIA-...")
  {
    re: /\b(?:upi|neft(?:\s*cr)?|imps(?:\s*cr)?|rtgs(?:\s*cr)?)\s*-(?:[A-Za-z]{4}0[A-Za-z0-9]{6}|(?=[A-Za-z0-9]*\d)[A-Za-z0-9]{5,14})-([A-Za-z][A-Za-z0-9&.' ]{1,80}?)(?:[-/,.;(]|$)/i,
  },
  // Hyphenated IMPS/NEFT/RTGS without IFSC (e.g. "For IMPS -SETU- 632415127591")
  {
    re: /\b(?:neft(?:\s*cr)?|imps(?:\s*cr)?|rtgs(?:\s*cr)?)\s*-\s*([A-Za-z][A-Za-z0-9&.' ]{1,80}?)\s*(?:[-/,.;(]|$)/i,
  },
  {
    re: /\bupi-([A-Za-z][A-Za-z0-9&.'\- ]{1,35}?)-[A-Za-z0-9._-]+@/i,
  },
  // Bare "from RAHUL" fallback (skipping bank/rail names)
  {
    re: /\bfrom\s+(?!(?:rs\.?|inr|vpa|your|a\/c|acct|account|upi|sbi|hdfc|icici|axis|kotak|union|canara|pnb|bob|bank|neft|imps|rtgs)\b)([A-Za-z][A-Za-z0-9&.'\- ]{1,40}?)(?:\s*\(|\s+[A-Za-z0-9._-]+@|\s*(?:rs\.?|inr|₹)|\s+(?:on\b|via\b|ref|utr\b|using\b|through\b|in\s+your\b|in\s+a\/c\b|to\s+your\b|into\b|completed\b|successful\b)|[,.;/]|$)/i,
  },
  // VPA handle fallback: "from VPA rahul.sharma@okicici" or "VPA: rahul@ybl"
  {
    re: /\b(?:from\s+(?:vpa\s+)?|vpa\s*[:/\s]\s*)([A-Za-z0-9._-]+@[A-Za-z0-9.-]+)/i,
    isVpa: true,
  },
  {
    re: /\bvpa\s*[:/]\s*([A-Za-z0-9&.'\- ]{2,25}?)(?:[/,.;(]|$)/i,
  },
];

const EXPENSE_RECIPIENT_PATTERNS = [
  {
    re: /\bfv\.?\s*([A-Za-z0-9&.'\- ]{2,35}?)(?:,|\s+bal|\s+on|\(|$)/i,
  },
  // "to VPA rahul99@okicici (Rahul Sharma)" -> prefer name inside parentheses
  {
    re: /\b(?:to|towards)\s+(?:vpa\s+)?[A-Za-z0-9._-]+@[A-Za-z0-9.-]+\s*\(\s*(?!upi\b|ref\b)([A-Za-z][A-Za-z0-9&.'\- ]{1,35}?)\s*\)/i,
  },
  // Strong explicit recipient verbs FIRST (never stolen by an earlier bare "at POS" or "to block")
  {
    re: /\b(?:transfer\s+to|transferred\s+to|trf\s+to|paid\s+to|sent\s+to|towards)\s+(?!(?:you|your|yours|a\/c|acct|account|self|vpa|rs\.?|inr|block|report|check|know|avail|view|click|pay|call|visit|upi|sbi|hdfc|icici|axis|kotak|union|bank)\b)([A-Za-z][A-Za-z0-9&.'\- ]{1,40}?)(?:\s*\(|\s+[A-Za-z0-9._-]+@|\s*(?:rs\.?|inr|₹)|\s+(?:on\b|via\b|ref|using\b|through\b|from\b|debited\b|credited\b|transfer\b|transaction\b|upi\b|utr\b|rrn\b|completed\b|successful\b|done\b|if\s+not\b|not\s+you\b)|[,.;/]|$)/i,
  },
  // ICICI debit SMS: "Acct XX123 debited for Rs 500 on 06-Dec-26; RAHUL SHARMA credited."
  {
    re: /;\s*([A-Za-z][A-Za-z0-9&.'\- ]{1,35}?)\s+credited\b/i,
  },
  {
    re: /\b(?:bill\s+(?:paid|payment)|recharged?)\b.*?\bfor\s+(?!(?:rs\.?|inr|your|a\/c|acct|account)\b)([A-Za-z][A-Za-z0-9&.'\- ]{1,35}?)(?:\s*\(|\s+on|\s+via|\s+ref|\s+successful|\s+completed|[,.;/]|$)/i,
  },
  {
    re: /\binfo\s*[:-]\s*(?:upi\/(?:(?:cr|dr|p2a|p2m)\/)?(?:\d+\/)?(?:(?:cr|dr|p2a|p2m)\/)?)?([A-Za-z][A-Za-z0-9&.'\- ]{1,35}?)(?:[/,.;(]|$)/i,
  },
  {
    re: /\b(?:upi|imps)\/(?:(?:cr|dr|p2a|p2m)\/)?\d+\/(?:(?:cr|dr|p2a|p2m)\/)?([A-Za-z][A-Za-z0-9&.'\- ]{1,35}?)(?:[/,.;(]|$)/i,
  },
  // Hyphenated UPI narration: UPI-RAHUL SHARMA-rahul@ybl
  {
    re: /\bupi-([A-Za-z][A-Za-z0-9&.'\- ]{1,35}?)-[A-Za-z0-9._-]+@/i,
  },
  // Bare "to" / "at" fallback AFTER stronger patterns
  {
    re: /\b(?:to|at)\s+(?!(?:you|your|yours|a\/c|acct|account|self|vpa|rs\.?|inr|block|report|check|know|avail|view|click|pay|call|visit|pos|atm|branch|sbi|hdfc|icici|axis|kotak|union|bank|upi|neft|imps|rtgs)\b)([A-Za-z][A-Za-z0-9&.'\- ]{1,40}?)(?:\s*\(|\s+[A-Za-z0-9._-]+@|\s*(?:rs\.?|inr|₹)|\s+(?:on\b|via\b|ref|using\b|through\b|from\b|debited\b|credited\b|transfer\b|transaction\b|upi\b|utr\b|rrn\b|completed\b|successful\b|done\b|if\s+not\b|not\s+you\b)|[,.;/]|$)/i,
  },
  {
    re: /\b(?:to\s+(?:vpa\s+)?|vpa\s*[:/\s]\s*|upi\s*[:/]\s*)([A-Za-z0-9._-]+@[A-Za-z0-9.-]+)/i,
    isVpa: true,
  },
  {
    re: /\b(?:vpa|upi)\s*[:/]\s*([A-Za-z0-9&.'\- ]{2,25}?)(?:[/,.;(]|$)/i,
  },
];

const SMS_OR_EMAIL_PACKAGES = new Set([
  'gmail',
  'com.google.android.gm',
  'com.google.android.apps.messaging',
  'com.samsung.android.messaging',
  'com.android.mms',
  'com.oplus.mms',
  'com.coloros.mms',
  'com.oneplus.mms',
  'com.xiaomi.mms',
  'com.miui.mms',
  'com.truecaller',
]);

function extractPartyWithMeta(text, patterns, meta = {}) {
  const body = String(meta.notificationText || '').replace(/\s+/g, ' ').trim();
  const notifTitle = String(meta.notificationTitle || '').replace(/\s+/g, ' ').trim();
  const pkg = String(meta.sourcePackage || '').toLowerCase();
  const isUpiOrBankApp = Boolean(pkg) && !SMS_OR_EMAIL_PACKAGES.has(pkg);

  if (body) {
    const fromBody = matchPartyFromPatterns(body, patterns);
    if (fromBody) return fromBody;
  }

  // Only treat notificationTitle as a contact/merchant name for UPI/payment apps,
  // never for SMS apps (where title is DLT sender/bank) or Gmail (email subject).
  if (isUpiOrBankApp && notifTitle) {
    const fromNotifTitle = matchPartyFromPatterns(notifTitle, patterns);
    if (fromNotifTitle) return fromNotifTitle;

    if (!/[0-9₹]/.test(notifTitle)) {
      const cleanedTitle = cleanPartyCandidate(notifTitle);
      if (!isInvalidPartyName(cleanedTitle)) {
        return formatPartyName(cleanedTitle);
      }
    }
  }

  return matchPartyFromPatterns(text, patterns);
}

function classifyTransaction(text) {
  for (const item of HARD_NOISE_REASON_PATTERNS) {
    if (item.re.test(text)) {
      return { action: 'ignore', reason: item.reason };
    }
  }

  const isConfirmedTxn = CONFIRMED_TXN_RE.test(text);
  if (!isConfirmedTxn) {
    for (const item of PROMO_NOISE_PATTERNS) {
      if (item.re.test(text)) {
        return { action: 'ignore', reason: item.reason };
      }
    }
  }

  // Standalone balance alerts without any actual debit/credit verb:
  // if we have both A/c ••XXXX and a valid Avl Bal, sync the account balance directly!
  if (
    /\b(?:avl\.?\s*bal|avbl\.?\s*bal|avail(?:able)?\s*bal(?:ance)?|clear\s*bal|curr(?:ent)?\s*bal(?:ance)?|closing\s*bal(?:ance)?|total\s*bal(?:ance)?|ledger\s*bal(?:ance)?|updated?\s*bal(?:ance)?)\b/i.test(text) &&
    !GENERIC_TXN_VERB_RE.test(text)
  ) {
    const syncBal = extractAvlBalance(text);
    const syncAcct = extractAccountHint(text);
    if (syncBal !== null && /^A\/c\s*••\d{4}$/.test(syncAcct)) {
      return { action: 'balance_sync' };
    }
    return { action: 'ignore', reason: 'Balance summary without transaction ignored' };
  }

  const hasIncomeSignal = STRONG_INCOME_RE.test(text);
  const hasExplicitOwnCredit = EXPLICIT_OWN_CREDIT_RE.test(text);
  const hasYourDebit =
    /\byour\b[^.]{0,40}\bdebited\b|\bdebited\s+(?:from|by)\s+your\b/i.test(text);
  const hasDebitSignal = STRONG_DEBIT_RE.test(text);

  // If explicit credit to user's own account/wallet is present (e.g. "debited from Rahul's A/c and credited to your A/c")
  // and user's own account was not debited, treat as income.
  if (hasExplicitOwnCredit && !hasYourDebit) {
    return { action: 'income' };
  }

  // If explicit credit signal is present without account debit, it's income.
  if (hasIncomeSignal && !OWN_ACCOUNT_DEBIT_RE.test(text)) {
    return { action: 'income' };
  }

  if (hasDebitSignal || /\b(?:debited|spent|paid|sent|transferred|trf|charged|withdrawn)\b/i.test(text)) {
    return { action: 'expense' };
  }

  return { action: 'ignore', reason: 'Non-transaction message ignored' };
}

function extractAccountHint(text) {
  const acctMatch = text.match(
    /\b(?:a\/c|ac\.?|acct|account)(?:\s+no\.?)?(?:\s+ending(?:\s+(?:with|in))?)?\s*[:\-]?\s*(?:[xX*•.\-]+\s*)*\d*(\d{4})\b/i
  );
  const cardMatch = text.match(
    /\bcard(?:\s+ending(?:\s+(?:with|in))?)?\s*(?:no\.?)?\s*[:\-]?\s*(?:[xX*•.\-]+\s*)*\d*(\d{4})\b/i
  );
  if (isCreditCardText(text) && cardMatch?.[1]) {
    return `Card ••${cardMatch[1]}`;
  }
  if (acctMatch && acctMatch[1]) {
    return `A/c ••${acctMatch[1]}`;
  }
  if (cardMatch && cardMatch[1]) {
    return `Card ••${cardMatch[1]}`;
  }
  return '';
}

function extractIncomeDetails(text, meta = {}) {
  const lower = text.toLowerCase();
  const counterparty = extractPartyWithMeta(text, INCOME_SENDER_PATTERNS, meta);
  let title = counterparty;

  let category = 'upi-received';
  if (/\b(?:salary|payroll|stipend|wages)\b/i.test(lower)) {
    category = 'salary';
    if (!title) title = 'Monthly Salary';
  } else if (/\b(?:refund|cashback|reward|reversal)\b/i.test(lower)) {
    category = 'refund-cashback';
    if (!title) title = /\bcashback\b/i.test(lower) ? 'Cashback Received' : 'Refund Received';
  } else if (/\b(?:interest|dividend|mutual\s*fund)\b/i.test(lower)) {
    category = 'investment-returns';
    if (!title) title = 'Interest / Returns';
  } else if (!title) {
    title = lower.includes('upi') || lower.includes('gpay') || lower.includes('phonepe') || lower.includes('paytm')
      ? 'UPI Money Received'
      : 'Bank Credit';
  }

  return { title, counterparty, category };
}

function matchesCategoryKeyword(lowerText, keyword) {
  const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\b${escaped}\\b`, 'i').test(lowerText);
}

function extractUpiRef(text) {
  const str = String(text || '');
  const numericRef = str.match(
    /(?:\b(?:upi\s*ref(?:\s*no)?|ref(?:\s*no)?|refno|utr|rrn|upi)\s*[:/\-\s#]*|\b(?:imps|neft|rtgs)\s*[:/\-\s#]*(?:[A-Za-z0-9&.' ]{1,30}-\s*)?|\b(?:upi|imps)\/(?:(?:cr|dr|p2a|p2m)\/)?)(\d{12})\b/i
  );
  if (numericRef && numericRef[1]) return numericRef[1];

  const neftUtr = str.match(
    /\b(?:neft|rtgs|imps|utr|ref(?:\s*no)?)\b[^\r\n.]{0,120}?[-:/\s]([A-Z]{4}[A-Z0-9]{1,3}\d{8,14})\b/i
  );
  return neftUtr && neftUtr[1] ? neftUtr[1].toUpperCase() : '';
}

function resolveSourceChannel(sourcePackage) {
  const pkg = String(sourcePackage || '').toLowerCase();
  if (pkg === 'gmail' || pkg === 'com.google.android.gm') return 'gmail';
  if (UPI_APP_PACKAGES.has(pkg)) return 'upi_app';
  return 'bank_sms';
}

function isCreditCardText(text) {
  const s = String(text || '');
  // If a bank A/c is explicitly debited/credited (e.g. "A/c XX7607 debited towards Credit Card XX1234"),
  // it is a bank-account movement and must NOT be excluded as a credit-card-limit spend.
  if (
    /\b(?:a\/c|ac\.?|acct|account)\s*(?:no\.?)?\s*(?:[*xX•]+\d+|\d+)?\s*(?:is|has\s+been)?\s*(?:debited|credited)|(?:debited|credited)\s+(?:from|to|in|into)\s+(?:your\s+)?(?:a\/c|ac\.?|acct|account)\b/i.test(s)
  ) {
    return false;
  }
  return /\b(?:credit\s*card|avl\.?\s*(?:credit\s*)?limit|available\s*(?:credit\s*)?limit|cr\.?\s*limit)\b/i.test(s);
}

function extractAvlBalance(text) {
  if (!text || isCreditCardText(text)) return null;
  const s = String(text);
  const m = s.match(
    /\b(?:avl\.?\s*bal(?:ance)?|avbl\.?\s*bal(?:ance)?|avail(?:able)?\s*bal(?:ance)?|clear\s*bal(?:ance)?|closing\s*bal(?:ance)?|total\s*bal(?:ance)?|ledger\s*bal(?:ance)?|updated?\s*bal(?:ance)?|rem(?:aining)?\s*bal(?:ance)?|net\s*bal(?:ance)?|curr(?:ent)?\s*bal(?:ance)?|acct\.?\s*bal(?:ance)?|a\/c\s*bal(?:ance)?|bal(?:ance)?(?:\s*(?:is\b|[:\-]))?)\s*(?:is\b\s*)?(?:[:\-]?\s*)(?:rs\.?|inr|₹)?\s*([0-9,]+(?:\.[0-9]{1,2})?)/i
  );
  let rawNum = m?.[1] || '';
  if (
    !rawNum &&
    /\b(?:avl\.?\s*bal|avbl\.?\s*bal|avail(?:able)?\s*bal(?:ance)?|clear\s*bal|curr(?:ent)?\s*bal(?:ance)?|closing\s*bal(?:ance)?)\b/i.test(s) &&
    !GENERIC_TXN_VERB_RE.test(s)
  ) {
    const currMatch = s.match(/(?:rs\.?|inr|₹)\s*[:\-]?\s*([0-9,]+(?:\.[0-9]{1,2})?)/i);
    rawNum = currMatch?.[1] || '';
  }
  if (!rawNum) return null;
  const val = parseFloat(rawNum.replace(/,/g, ''));
  if (Number.isNaN(val) || val < 0) return null;
  return Math.round(val * 100) / 100;
}

function stripBankDisclaimerFooter(raw) {
  return String(raw || '')
    .replace(
      /\b(?:if\s+not\s+(?:u|you|done\s+by\s+you)|not\s+you\??|to\s+know\s+more|know\s+more|for\s+(?:more\s+)?details|call\s+toll[\s-]*free|toll[\s-]*free|sms\s+block|to\s+block|if\s+unauthorized)\b[\s\S]*$/i,
      ''
    )
    .trim();
}

function inferFallbackExpenseTitle(coreText) {
  const lower = coreText.toLowerCase();
  const vpaMatch = coreText.match(/\b([A-Za-z0-9._-]{3,40}@[A-Za-z0-9.-]{2,20})\b/);
  if (vpaMatch && vpaMatch[1]) {
    const vpa = vpaMatch[1];
    if (/^paytmqr|^bharatpe|^phonepe|^gpay/i.test(vpa)) {
      return { title: 'UPI QR Merchant', vpa };
    }
    return { title: `UPI (${vpa})`, vpa };
  }
  if (/\b(?:iccl|indian\s+clearing|bsemfd?|bse\s*star|starmf|cams|kfintech|mutual\s*fund|sip)\b/i.test(lower)) {
    return { title: 'Mutual Fund / SIP', vpa: '' };
  }
  if (/\b(?:atm\s*(?:wdl|withdrawal|cash)?|cash\s*withdrawal)\b/i.test(lower)) {
    return { title: 'ATM Cash Withdrawal', vpa: '' };
  }
  if (/\b(?:nach|ecs|autopay|auto[\s-]*debit|standing\s+instruction|mandate|emi)\b/i.test(lower)) {
    return { title: 'Auto-Debit / EMI', vpa: '' };
  }
  if (/\b(?:sms\s+charge|annual\s+fee|maintenance\s+charge|service\s+charge|charges|penalty|min\.?\s*bal|folio)\b/i.test(lower)) {
    return { title: 'Bank Charges / Fee', vpa: '' };
  }
  if (/\b(?:cheque|chq)\b/i.test(lower)) {
    return { title: 'Cheque Payment', vpa: '' };
  }
  if (/\bneft\b/i.test(lower)) {
    return { title: 'NEFT Bank Transfer', vpa: '' };
  }
  if (/\bimps\b/i.test(lower)) {
    return { title: 'IMPS Bank Transfer', vpa: '' };
  }
  if (/\brtgs\b/i.test(lower)) {
    return { title: 'RTGS Bank Transfer', vpa: '' };
  }
  if (/\b(?:mob\s*bk|mobile\s*banking|yono|vyom|net\s*banking)\b/i.test(lower)) {
    return { title: 'Mobile Banking Transfer', vpa: '' };
  }
  if (/\b(?:pos|ecom|swipe|debit\s+card|credit\s+card|\bcard\b)\b/i.test(lower)) {
    return { title: 'Card / POS Purchase', vpa: '' };
  }
  if (/\b(?:upi|vpa)\b/i.test(lower)) {
    return { title: 'UPI Payment', vpa: '' };
  }
  return { title: 'Bank Debit Expense', vpa: '' };
}

function resolveSourceLabel(sourcePackage) {
  const pkg = String(sourcePackage || '').toLowerCase();
  if (pkg === 'gmail' || pkg === 'com.google.android.gm') return 'Bank Email';
  if (pkg.includes('phonepe')) return 'PhonePe';
  if (pkg.includes('paisa')) return 'Google Pay';
  if (pkg.includes('paytm')) return 'Paytm';
  if (pkg.includes('upiapp')) return 'BHIM';
  if (pkg.includes('amazon')) return 'Amazon Pay';
  if (pkg.includes('dreamplug')) return 'CRED';
  if (pkg.includes('navi')) return 'Navi UPI';
  if (pkg && !SMS_OR_EMAIL_PACKAGES.has(pkg)) return 'UPI / Bank App';
  return 'Bank SMS';
}

function cleanAlertSnippet(rawText) {
  const withoutFooter = stripBankDisclaimerFooter(String(rawText || '').replace(/\s+/g, ' ').trim());
  const cleaned = (withoutFooter || String(rawText || ''))
    .replace(/\b(?:avl\.?\s*bal(?:ance)?|available\s*bal(?:ance)?|clear\s*bal(?:ance)?|bal(?:ance)?\s*(?:is|:))\s*(?:is\s*)?(?:[:\-]?\s*)(?:rs\.?|inr|₹)?\s*[0-9,.]+/gi, '')
    .replace(/\s+/g, ' ')
    .replace(/[.;,\s]+$/, '')
    .trim();
  return cleaned.length > 200 ? `${cleaned.slice(0, 197)}...` : cleaned;
}

function formatInrAmount(amount) {
  const num = Number(amount);
  if (!Number.isFinite(num) || num <= 0) return '';
  return `₹${num.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

function buildTransactionReason({
  type = 'expense',
  amount,
  title,
  counterparty,
  category,
  vpa,
  upiRef,
  accountHint,
  paymentMethod = 'upi',
  sourcePackage,
}) {
  const amtStr = formatInrAmount(amount);
  const sourceLabel = resolveSourceLabel(sourcePackage);
  const railWord =
    sourceLabel !== 'Bank SMS' && sourceLabel !== 'Bank Email'
      ? sourceLabel
      : paymentMethod === 'card'
        ? 'Card'
        : paymentMethod === 'netbanking'
          ? 'NetBanking'
          : 'UPI';
  const fromClause = accountHint ? ` from ${accountHint}` : '';
  const intoClause = accountHint ? ` into ${accountHint}` : '';
  const refSuffix = upiRef ? ` · Ref ${upiRef}` : '';

  if (type === 'income') {
    if (category === 'salary') {
      const fromWho = counterparty && !isGenericParty(counterparty) ? ` from ${counterparty}` : '';
      return `Salary credited: ${amtStr}${fromWho}${intoClause}${refSuffix}`;
    }
    if (category === 'refund-cashback') {
      const fromWho = counterparty && !isGenericParty(counterparty) ? ` from ${counterparty}` : '';
      return `Refund / cashback of ${amtStr}${fromWho} credited${intoClause}${refSuffix}`;
    }
    if (category === 'investment-returns') {
      return `Interest / investment return of ${amtStr} credited${intoClause}${refSuffix}`;
    }
    if (counterparty && !isGenericParty(counterparty)) {
      return `Received ${amtStr} from ${counterparty} via ${railWord}${intoClause}${refSuffix}`;
    }
    return `Money credited: ${amtStr}${intoClause} via ${railWord}${refSuffix}`;
  }

  const lowerTitle = String(title || '').toLowerCase();
  if (vpa || lowerTitle.startsWith('upi (')) {
    const targetVpa = vpa || String(title).replace(/^upi\s*\(|\)$/gi, '');
    return `Sent ${amtStr} to UPI ID ${targetVpa}${fromClause}${refSuffix}`;
  }
  if (lowerTitle === 'atm cash withdrawal') {
    return `ATM cash withdrawal of ${amtStr}${fromClause}${refSuffix}`;
  }
  if (lowerTitle === 'auto-debit / emi') {
    return `Automatic debit / EMI of ${amtStr}${fromClause}${refSuffix}`;
  }
  if (lowerTitle === 'bank charges / fee') {
    return `Bank charges / fee of ${amtStr} debited${fromClause}${refSuffix}`;
  }
  if (lowerTitle === 'cheque payment') {
    return `Cheque payment of ${amtStr} debited${fromClause}${refSuffix}`;
  }
  if (lowerTitle === 'neft bank transfer' || lowerTitle === 'imps bank transfer' || lowerTitle === 'rtgs bank transfer') {
    return `${title} of ${amtStr}${fromClause}${refSuffix}`;
  }
  if (lowerTitle === 'mobile banking transfer') {
    return `Mobile banking debit of ${amtStr}${fromClause}${refSuffix}`;
  }
  if (lowerTitle === 'card / pos purchase') {
    return `Card / POS purchase of ${amtStr}${fromClause}${refSuffix}`;
  }
  if (lowerTitle === 'upi payment') {
    return `UPI payment of ${amtStr}${fromClause}${refSuffix}`;
  }
  if (lowerTitle === 'upi qr merchant') {
    return `UPI QR merchant payment of ${amtStr}${fromClause}${refSuffix}`;
  }
  if (counterparty && !isGenericParty(counterparty)) {
    return `Paid ${amtStr} to ${counterparty} via ${railWord}${fromClause}${refSuffix}`;
  }
  return `Bank debit of ${amtStr}${fromClause}${refSuffix || ' (recipient name not in bank alert)'}`;
}

function extractExpenseDetails(text, meta = {}) {
  const coreText = stripBankDisclaimerFooter(text) || text;
  const coreMeta = meta?.notificationText
    ? { ...meta, notificationText: stripBankDisclaimerFooter(meta.notificationText) || meta.notificationText }
    : meta;

  const counterparty = extractPartyWithMeta(coreText, EXPENSE_RECIPIENT_PATTERNS, coreMeta);
  const fallback = counterparty ? { title: counterparty, vpa: '' } : inferFallbackExpenseTitle(coreText);
  let title = fallback.title;
  let expandedCounterparty = counterparty;

  if (/^(?:iccl|indian\s+clearing(?:\s+corp(?:oration)?)?)$/i.test(String(title || '').trim())) {
    title = 'ICCL (Mutual Fund / SIP)';
    expandedCounterparty = title;
  } else if (/^(?:bsemf|bsemfd|starmf|bse\s*starmf|cams|kfintech)$/i.test(String(title || '').trim())) {
    title = `${String(title).trim().toUpperCase()} (Mutual Fund / SIP)`;
    expandedCounterparty = title;
  } else if (/^(?:nsdl|cdsl)$/i.test(String(title || '').trim())) {
    title = `${title.toUpperCase()} (Investment)`;
    expandedCounterparty = title;
  }

  const lower = `${coreText} ${title}`.toLowerCase();
  let category = 'other';
  for (const [cat, keywords] of Object.entries(CATEGORY_KEYWORDS)) {
    const matchedKw = keywords.find((kw) => matchesCategoryKeyword(lower, kw));
    if (matchedKw) {
      if (!counterparty && title === 'Bank Debit Expense') {
        title = formatPartyName(matchedKw);
      }
      category = cat;
      break;
    }
  }

  return {
    title,
    counterparty: expandedCounterparty || (title !== 'Bank Debit Expense' ? title : ''),
    vpa: fallback.vpa || '',
    category,
  };
}

function resolveOccurredAtIso(occurredAt) {
  if (occurredAt !== undefined && occurredAt !== null && occurredAt !== '') {
    const parsed = new Date(typeof occurredAt === 'number' || /^\d+$/.test(String(occurredAt))
      ? Number(occurredAt)
      : String(occurredAt));
    const ms = parsed.getTime();
    const minValidMs = Date.UTC(2020, 0, 1);
    const maxValidMs = Date.now() + 24 * 60 * 60 * 1000;
    if (!Number.isNaN(ms) && ms >= minValidMs && ms <= maxValidMs) {
      return parsed.toISOString();
    }
  }
  return new Date().toISOString();
}

export function parseTransactionSms(rawText, meta = {}) {
  const text = String(rawText || '').replace(/\s+/g, ' ').trim();
  if (!text) return null;

  const classification = classifyTransaction(text);
  if (classification.action === 'ignore') {
    return { ignored: true, reason: classification.reason };
  }
  if (classification.action === 'balance_sync') {
    return {
      ignored: false,
      balanceSyncOnly: true,
      accountHint: extractAccountHint(text),
      avlBalance: extractAvlBalance(text),
      isCreditCard: false,
      dateIso: resolveOccurredAtIso(meta.occurredAt),
    };
  }

  // Extract transaction amount (strip trailing Avl Bal / Limit clause first so balance is never mistaken for tx amount)
  const amountSearchText =
    text
      .replace(
        /\b(?:avl\.?\s*bal(?:ance)?|avbl\.?\s*bal(?:ance)?|avail(?:able)?\s*bal(?:ance)?|clear\s*bal(?:ance)?|closing\s*bal(?:ance)?|total\s*bal(?:ance)?|ledger\s*bal(?:ance)?|updated?\s*bal(?:ance)?|rem(?:aining)?\s*bal(?:ance)?|net\s*bal(?:ance)?|curr(?:ent)?\s*bal(?:ance)?|acct\.?\s*bal(?:ance)?|a\/c\s*bal(?:ance)?|bal(?:ance)?\s*(?:is|:)|avl\.?\s*(?:credit\s*)?limit|available\s*(?:credit\s*)?limit)\b[\s\S]*$/i,
        ''
      )
      .trim() || text;

  let amount = null;
  const amountPatterns = [
    /(?:rs\.?|inr|₹)\s*[:\-]?\s*([0-9,]+(?:\.[0-9]{1,2})?)/i,
    /\b(?:debited|credited|paid|sent|spent|withdrawn|deducted|charged|transferred|received|deposited|recharged?)(?:\s+(?:by|for|of|with|amount|amt))?\s*[:\-]?\s*(?:rs\.?|inr|₹)?\s*([0-9,]+(?:\.[0-9]{1,2})?)/i,
    /\b([0-9,]+(?:\.[0-9]{1,2})?)\s*(?:rs\.?|rupees|inr)\b/i,
  ];
  for (const regex of amountPatterns) {
    const m = amountSearchText.match(regex);
    if (m && m[1]) {
      const val = parseFloat(m[1].replace(/,/g, ''));
      if (!isNaN(val) && val > 0) {
        amount = val;
        break;
      }
    }
  }
  if (!amount) return null;

  const isIncome = classification.action === 'income';
  const details = isIncome ? extractIncomeDetails(text, meta) : extractExpenseDetails(text, meta);
  const rawContact = String(meta.contactName || '').replace(/\s+/g, ' ').trim();
  const resolvedContactName =
    rawContact && !isInvalidPartyName(cleanPartyCandidate(rawContact))
      ? formatPartyName(rawContact)
      : '';
  const finalTitle = resolvedContactName || details.title;
  const finalCounterparty = resolvedContactName || details.counterparty || '';
  const isContact = Boolean(resolvedContactName);

  const lower = text.toLowerCase();
  let paymentMethod = 'upi';
  if (/\b(?:card|pos|ending)\b/.test(lower)) paymentMethod = 'card';
  else if (/\b(?:neft|imps|rtgs)\b/.test(lower)) paymentMethod = 'netbanking';

  const vpaMatch = text.match(/\b([A-Za-z0-9._-]{3,40}@[A-Za-z0-9.-]{2,20})\b/);
  const extractedVpa = details.vpa || (vpaMatch?.[1] ? vpaMatch[1].toLowerCase() : '');

  const accountHint = extractAccountHint(text);
  const upiRef = extractUpiRef(text);
  const sourceChannel = resolveSourceChannel(meta.sourcePackage);
  const isCreditCard = isCreditCardText(text);
  const avlBalance = isCreditCard ? null : extractAvlBalance(text);
  const rawAlert = cleanAlertSnippet(text);
  const rawSms = text.slice(0, 500);
  const reason = buildTransactionReason({
    type: isIncome ? 'income' : 'expense',
    amount,
    title: finalTitle,
    counterparty: finalCounterparty,
    category: details.category,
    vpa: extractedVpa,
    upiRef,
    accountHint,
    paymentMethod,
    sourcePackage: meta.sourcePackage,
  });

  return {
    ignored: false,
    type: isIncome ? 'income' : 'expense',
    amount,
    title: finalTitle,
    counterparty: finalCounterparty,
    isContact,
    vpa: extractedVpa,
    accountHint,
    upiRef,
    sourceChannel,
    isCreditCard,
    avlBalance,
    reason,
    rawAlert,
    rawSms,
    category: details.category,
    paymentMethod,
    dateIso: resolveOccurredAtIso(meta.occurredAt),
  };
}

const UPI_APP_PACKAGES = new Set([
  'com.phonepe.app',
  'com.phonepe.app.business',
  'com.google.android.apps.nbu.paisa.user',
  'net.one97.paytm',
  'in.org.npci.upiapp',
  'in.amazon.mShop.android.shopping',
  'com.dreamplug.androidapp',
  'com.naviapp',
  'money.super.payments',
  'in.gokiwi.kiwitpap',
  'com.nextbillion.groww',
  'com.fampay.in',
  'indwin.c3.shareapp',
  'com.tatadigital.tcp',
  'com.infrasofttech.centralbank',
  'com.infrasoft.uboi',
]);

function extractTransferSideHint(segment) {
  if (!segment) return '';
  const digitsMatch = segment.match(/(?:[xX*•]+|no\.?\s*|-)?\s*(\d{4})\b/);
  if (digitsMatch && digitsMatch[1]) {
    return `A/c ••${digitsMatch[1]}`;
  }
  const cleanedBank = segment
    .replace(/\b(?:bank\s+of\s+india|of\s+india)\b/gi, '')
    .replace(/[^A-Za-z0-9\s&.-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleanedBank.length >= 2 && cleanedBank.length <= 28) {
    return formatPartyName(cleanedBank);
  }
  return '';
}

/**
 * When a confirmation screen represents a Self-Transfer between the user's own
 * primary and secondary bank accounts, returns both the debit (expense) leg
 * and credit (income) leg so both accounts stay accurate even without SMS alerts.
 */
export function buildSelfTransferLegs(rawText, parsed, meta = {}) {
  if (!parsed || parsed.ignored || !parsed.amount) return null;
  const text = String(rawText || '').replace(/\s+/g, ' ').trim();
  if (!text) return null;

  const pkg = String(meta.sourcePackage || '').toLowerCase();
  const isExplicitSelf = /\b(?:self\s+transfer|to\s+self|own\s+account|transferred\s+to\s+self)\b/i.test(text);
  const hasBothDirections = /\bdebited\s+from\b/i.test(text) && /\bcredited\s+to\b/i.test(text);
  if (!isExplicitSelf && !(UPI_APP_PACKAGES.has(pkg) && hasBothDirections)) {
    return null;
  }

  const debitedSeg = text.match(
    /\bdebited\s+from\s+(.{2,45}?)(?=\b(?:credited\s+to|utr|upi\s+ref|transaction\s+id|transfer\s+details|done|share|check\s+balance)\b|$)/i
  )?.[1];
  const creditedSeg = text.match(
    /\bcredited\s+to\s+(.{2,45}?)(?=\b(?:debited\s+from|utr|upi\s+ref|transaction\s+id|transfer\s+details|done|share|check\s+balance)\b|$)/i
  )?.[1];

  const fromHint = extractTransferSideHint(debitedSeg) || parsed.accountHint || 'Primary Account';
  const toHint = extractTransferSideHint(creditedSeg) || 'Secondary Account';
  const resolvedFrom = fromHint === 'Primary Account' ? '' : fromHint;
  const resolvedTo = toHint === 'Secondary Account' ? '' : toHint;

  const debitLeg = {
    ignored: false,
    type: 'expense',
    amount: parsed.amount,
    title: `Self Transfer (${toHint})`,
    counterparty: `Self Transfer (${toHint})`,
    accountHint: resolvedFrom,
    upiRef: parsed.upiRef || '',
    sourceChannel: parsed.sourceChannel || 'bank_sms',
    isCreditCard: Boolean(parsed.isCreditCard),
    avlBalance:
      parsed.avlBalance !== null &&
      parsed.avlBalance !== undefined &&
      (!resolvedFrom || resolvedFrom === parsed.accountHint)
        ? parsed.avlBalance
        : null,
    category: 'other',
    paymentMethod: parsed.paymentMethod || 'upi',
    dateIso: parsed.dateIso,
  };

  const creditLeg = {
    ignored: false,
    type: 'income',
    amount: parsed.amount,
    title: `Self Transfer (${fromHint})`,
    counterparty: `Self Transfer (${fromHint})`,
    accountHint: resolvedTo,
    upiRef: parsed.upiRef || '',
    sourceChannel: parsed.sourceChannel || 'bank_sms',
    isCreditCard: false,
    avlBalance:
      parsed.avlBalance !== null &&
      parsed.avlBalance !== undefined &&
      resolvedTo &&
      resolvedTo === parsed.accountHint &&
      resolvedTo !== resolvedFrom
        ? parsed.avlBalance
        : null,
    category: 'upi-received',
    paymentMethod: parsed.paymentMethod || 'upi',
    dateIso: parsed.dateIso,
  };

  return [debitLeg, creditLeg];
}

const GENERIC_PARTY_NAMES = new Set([
  '',
  'bank credit',
  'bank credit income',
  'bank debit',
  'bank debit expense',
  'bank transfer',
  'bank / upi credit',
  'card payment',
  'upi money received',
  'upi payment',
  'upi qr merchant',
  'upi transfer',
  'unlabeled bank debit',
  'unlabeled bank credit',
  'unlabeled card debit',
  'atm cash withdrawal',
  'auto-debit / emi',
  'bank charges / fee',
  'cheque payment',
  'neft bank transfer',
  'imps bank transfer',
  'rtgs bank transfer',
  'mobile banking transfer',
  'card / pos purchase',
  'other',
  'expense',
  'income',
  'cashback received',
  'refund received',
]);

function isGenericParty(name) {
  const lower = String(name || '').trim().toLowerCase();
  return GENERIC_PARTY_NAMES.has(lower) || /^self\s+transfer\b/i.test(lower);
}

function shareSignificantPartyToken(aName, bName) {
  const stop = new Set(['mr', 'mrs', 'ms', 'dr', 'shri', 'sri', 'upi', 'pay', 'to', 'from']);
  const tokensA = String(aName || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !stop.has(w));
  const tokensB = String(bName || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !stop.has(w));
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

function partyWordCount(name) {
  return String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
}

/**
 * Picks the canonical name when merging two alerts for the same transaction.
 * Priority:
 * 1) Confirmed phone contact / saved alias (`isContact === true`, e.g. "Tharun PG Chennai")
 * 2) Official Bank SMS KYC name (`bank_sms` / `gmail`, e.g. "Tharun Kumar Reddy Bobit")
 * 3) Unverified UPI app handle / nickname (`upi_app` when NOT in contacts)
 * Non-generic always beats generic placeholders.
 */
function shouldIncomingReplaceParty(
  existingTitle,
  existingChannel,
  existingIsContact,
  incomingTitle,
  incomingChannel,
  incomingIsContact
) {
  if (!incomingTitle || isGenericParty(incomingTitle)) return false;
  if (isGenericParty(existingTitle)) return true;

  // Tier 1: Verified Contact / Saved Alias always beats non-contact
  if (incomingIsContact && !existingIsContact) return true;
  if (existingIsContact && !incomingIsContact) return false;

  const existWords = partyWordCount(existingTitle);
  const incWords = partyWordCount(incomingTitle);

  if (incomingIsContact && existingIsContact) {
    return incWords > existWords;
  }

  // Tier 2 (Neither in Contacts): Official Bank KYC name beats unverified UPI handles/nicknames
  const incomingIsBank = incomingChannel !== 'upi_app';
  const existingIsBank = existingChannel !== 'upi_app';
  if (incomingIsBank && !existingIsBank && incWords >= 2) return true;
  if (existingIsBank && !incomingIsBank && existWords >= 2) return false;

  if (shareSignificantPartyToken(existingTitle, incomingTitle) && incWords > existWords) {
    return true;
  }
  return false;
}

/**
 * Resolves payees using:
 * 1) Saved Contact Aliases / Android Phone Contact match (`isContact = true`)
 * 2) History match with verified contacts or official Bank KYC names when NOT in contacts
 */
function resolveExactPartyForLeg(leg, nameAliases = {}, recentDocs = [], sourcePackage = '') {
  if (!leg || /^self\s+transfer\b/i.test(String(leg.title || ''))) return leg;
  const aliases = nameAliases || {};
  const vpaKey = String(leg.vpa || '').trim().toLowerCase();
  const titleKey = String(leg.counterparty || leg.title || '').trim().toLowerCase();

  let resolvedName = '';
  let resolvedIsContact = Boolean(leg.isContact);

  if (vpaKey && aliases[vpaKey]) {
    resolvedName = aliases[vpaKey];
    resolvedIsContact = true;
  } else if (titleKey && aliases[titleKey]) {
    resolvedName = aliases[titleKey];
    resolvedIsContact = true;
  } else if (!leg.isContact && Array.isArray(recentDocs) && recentDocs.length > 0) {
    // 1. Exact VPA match from recent history (verified contact > Bank KYC > UPI profile)
    if (vpaKey) {
      const vpaDocs = recentDocs.filter((d) => {
        const f = d.fields || {};
        const docVpa = String(f.vpa?.stringValue || '').trim().toLowerCase();
        const docName = String(f.counterparty?.stringValue || f.title?.stringValue || '').trim();
        return docVpa && docVpa === vpaKey && docName && !isGenericParty(docName);
      });
      const contactDoc = vpaDocs.find((d) => Boolean(d.fields?.isContact?.booleanValue));
      const bankDoc = vpaDocs.find((d) => d.fields?.sourceChannel?.stringValue !== 'upi_app');
      const chosenVpaDoc = contactDoc || bankDoc || vpaDocs[0];
      if (chosenVpaDoc) {
        const vf = chosenVpaDoc.fields || {};
        const histName = String(vf.counterparty?.stringValue || vf.title?.stringValue || '').trim();
        const histIsContact = Boolean(vf.isContact?.booleanValue);
        const histIsBank = vf.sourceChannel?.stringValue !== 'upi_app';
        if (
          isGenericParty(leg.title) ||
          histIsContact ||
          (histIsBank && leg.sourceChannel === 'upi_app') ||
          partyWordCount(histName) > partyWordCount(leg.title)
        ) {
          resolvedName = histName;
          resolvedIsContact = histIsContact;
        }
      }
    }

    // 2. Look up matching verified contact or unambiguous Bank KYC name in recent history
    const incomingWords = partyWordCount(leg.title);
    if (!resolvedName && titleKey && titleKey.length >= 4 && !isGenericParty(titleKey)) {
      const matchingContacts = new Set();
      const matchingBankNames = new Set();
      for (const d of recentDocs) {
        const f = d.fields || {};
        const docName = String(f.counterparty?.stringValue || f.title?.stringValue || '').trim();
        const docChannel = String(f.sourceChannel?.stringValue || '').trim();
        const docIsContact = Boolean(f.isContact?.booleanValue);
        if (!docName || isGenericParty(docName)) continue;
        if (shareSignificantPartyToken(titleKey, docName)) {
          if (docIsContact) {
            matchingContacts.add(docName);
          } else if (docChannel !== 'upi_app' && partyWordCount(docName) >= 2) {
            matchingBankNames.add(docName);
          }
        }
      }
      if (matchingContacts.size === 1) {
        resolvedName = Array.from(matchingContacts)[0];
        resolvedIsContact = true;
      } else if (
        (leg.sourceChannel === 'upi_app' || incomingWords === 1) &&
        matchingBankNames.size === 1
      ) {
        resolvedName = Array.from(matchingBankNames)[0];
      }
    }
  }

  if (!resolvedName || (resolvedName === leg.title && resolvedIsContact === Boolean(leg.isContact))) {
    return leg;
  }

  const updatedReason = buildTransactionReason({
    type: leg.type,
    amount: leg.amount,
    title: resolvedName,
    counterparty: resolvedName,
    category: leg.category,
    vpa: leg.vpa || '',
    upiRef: leg.upiRef,
    accountHint: leg.accountHint,
    paymentMethod: leg.paymentMethod,
    sourcePackage,
  });

  return {
    ...leg,
    title: resolvedName,
    counterparty: resolvedName,
    isContact: resolvedIsContact,
    reason: updatedReason,
  };
}

function normalizeAcctForMatch(hint) {
  const raw = String(hint || '').trim();
  if (!raw) return '';
  const m = raw.match(/(\d{4})\b/);
  return m ? m[1] : raw.toLowerCase();
}

async function fetchRecentExpenseDocs(uid, pageSize = 150) {
  const paths = [
    `/users/${encodeURIComponent(uid)}/expenses?pageSize=${pageSize}&orderBy=${encodeURIComponent('date desc')}`,
    `/users/${encodeURIComponent(uid)}/expenses?pageSize=${pageSize}&orderBy=${encodeURIComponent('createdAt desc')}`,
    `/users/${encodeURIComponent(uid)}/expenses?pageSize=300`,
  ];
  for (const path of paths) {
    const res = await firestoreFetch(path);
    if (res.ok) {
      const data = await res.json();
      return data?.documents || [];
    }
  }
  return null;
}

function isMatchingDuplicateDoc(d, parsed, excludeDocName = '') {
  if (!d || (excludeDocName && d.name === excludeDocName)) return null;
  const f = d.fields || {};
  const existingType = f.type?.stringValue === 'income' ? 'income' : 'expense';
  if (existingType !== parsed.type) return null;

  const existingAmt = Number(f.amount?.doubleValue ?? f.amount?.integerValue ?? 0);
  if (Math.abs(existingAmt - Number(parsed.amount)) >= 0.01) return null;

  const incomingUpiRef = String(parsed.upiRef || '').trim();
  const existingUpiRef = String(f.upiRef?.stringValue || '').trim();
  if (incomingUpiRef && existingUpiRef && incomingUpiRef !== existingUpiRef) {
    return null;
  }
  const sameUpiRef = Boolean(incomingUpiRef && existingUpiRef && incomingUpiRef === existingUpiRef);

  const incomingChannel = parsed.sourceChannel || 'bank_sms';
  const existingChannel = String(f.sourceChannel?.stringValue || '').trim();
  const involvesGmail = incomingChannel === 'gmail' || existingChannel === 'gmail';

  const targetMs = new Date(parsed.dateIso).getTime();
  const rawExistingDate = f.date?.timestampValue || f.createdAt?.timestampValue;
  const existingMs = rawExistingDate ? new Date(rawExistingDate).getTime() : NaN;
  const timeDiffMs = Math.abs(targetMs - existingMs);
  const maxWindowMs = sameUpiRef ? 86_400_000 : involvesGmail ? 900_000 : 180_000;
  if (Number.isNaN(existingMs) || timeDiffMs > maxWindowMs) return null;

  const incomingName = String(parsed.counterparty || parsed.title || '').trim().toLowerCase();
  const existingTitle = String(f.title?.stringValue || '').trim();
  const existingCounterparty = String(f.counterparty?.stringValue || '').trim();
  const existingName = (existingCounterparty || existingTitle).toLowerCase();
  const existingAcc = String(f.accountHint?.stringValue || '').trim();

  const bothNamedAndDistinct =
    !isGenericParty(existingName) &&
    !isGenericParty(incomingName) &&
    !existingName.includes(incomingName) &&
    !incomingName.includes(existingName) &&
    !shareSignificantPartyToken(existingName, incomingName);

  const normExistingAcc = normalizeAcctForMatch(existingAcc);
  const normIncomingAcc = normalizeAcctForMatch(parsed.accountHint);
  const accountsConflict =
    Boolean(normExistingAcc && normIncomingAcc && normExistingAcc !== normIncomingAcc);
  const crossChannelWindowMs = involvesGmail ? 900_000 : 300_000;
  const isCrossChannelPair =
    !accountsConflict &&
    timeDiffMs <= crossChannelWindowMs &&
    ((existingChannel === 'upi_app' && incomingChannel !== 'upi_app') ||
      (incomingChannel === 'upi_app' && existingChannel !== 'upi_app') ||
      (involvesGmail && existingChannel !== incomingChannel) ||
      (!existingChannel && !existingAcc && Boolean(parsed.accountHint)) ||
      (!existingChannel && Boolean(existingAcc) && incomingChannel === 'upi_app'));

  if (bothNamedAndDistinct && !sameUpiRef && !isCrossChannelPair) return null;
  return d;
}

async function mergeIntoExistingDoc(d, parsed, nowIso) {
  const f = d.fields || {};
  const existingTitle = String(f.title?.stringValue || '').trim();
  const existingCounterparty = String(f.counterparty?.stringValue || '').trim();
  const existingChannel = String(f.sourceChannel?.stringValue || '').trim();
  const existingIsContact = Boolean(f.isContact?.booleanValue);
  const existingAcc = String(f.accountHint?.stringValue || '').trim();
  const existingUpiRef = String(f.upiRef?.stringValue || '').trim();
  const incomingChannel = parsed.sourceChannel || 'bank_sms';
  const incomingIsContact = Boolean(parsed.isContact);
  const incomingUpiRef = String(parsed.upiRef || '').trim();

  const patchFields = {};
  const fieldPaths = [];

  const shouldPreferIncomingParty = shouldIncomingReplaceParty(
    existingTitle,
    existingChannel,
    existingIsContact,
    parsed.title,
    incomingChannel,
    incomingIsContact
  );

  if (shouldPreferIncomingParty) {
    if (parsed.title !== existingTitle) {
      patchFields.title = { stringValue: parsed.title };
      fieldPaths.push('title');
    }
    if (parsed.counterparty && parsed.counterparty !== existingCounterparty) {
      patchFields.counterparty = { stringValue: parsed.counterparty };
      fieldPaths.push('counterparty');
    }
    if (parsed.reason) {
      patchFields.reason = { stringValue: parsed.reason };
      fieldPaths.push('reason');
    }
    if (incomingIsContact && !existingIsContact) {
      patchFields.isContact = { booleanValue: true };
      fieldPaths.push('isContact');
    }
    if (incomingChannel === 'upi_app' && existingChannel !== 'upi_app' && incomingIsContact) {
      patchFields.sourceChannel = { stringValue: 'upi_app' };
      fieldPaths.push('sourceChannel');
    }
  } else if (isGenericParty(existingCounterparty) && parsed.counterparty && !isGenericParty(parsed.counterparty)) {
    patchFields.counterparty = { stringValue: parsed.counterparty };
    fieldPaths.push('counterparty');
  }

  const existingVpa = String(f.vpa?.stringValue || '').trim();
  if (!existingVpa && parsed.vpa) {
    patchFields.vpa = { stringValue: parsed.vpa };
    fieldPaths.push('vpa');
  }

  if (!existingAcc && parsed.accountHint) {
    patchFields.accountHint = { stringValue: parsed.accountHint };
    fieldPaths.push('accountHint');
  }
  if (!existingUpiRef && incomingUpiRef) {
    patchFields.upiRef = { stringValue: incomingUpiRef };
    fieldPaths.push('upiRef');
  }
  if (
    parsed.avlBalance !== null &&
    parsed.avlBalance !== undefined &&
    f.avlBalance === undefined
  ) {
    patchFields.avlBalance = { doubleValue: Number(parsed.avlBalance) };
    fieldPaths.push('avlBalance');
  }
  const existingCategory = String(f.category?.stringValue || '').trim();
  if (existingCategory === 'other' && parsed.category && parsed.category !== 'other') {
    patchFields.category = { stringValue: parsed.category };
    fieldPaths.push('category');
  }
  const existingReason = String(f.reason?.stringValue || '').trim();
  if (!existingReason && parsed.reason) {
    patchFields.reason = { stringValue: parsed.reason };
    fieldPaths.push('reason');
  }
  const existingRawAlert = String(f.rawAlert?.stringValue || '').trim();
  if ((!existingRawAlert || (incomingUpiRef && !existingRawAlert.includes(incomingUpiRef))) && parsed.rawAlert) {
    patchFields.rawAlert = { stringValue: parsed.rawAlert };
    fieldPaths.push('rawAlert');
  }
  const existingRawSms = String(f.rawSms?.stringValue || '').trim();
  if (
    parsed.rawSms &&
    (!existingRawSms ||
      (incomingChannel === 'bank_sms' && existingChannel === 'upi_app') ||
      (incomingUpiRef && !existingRawSms.includes(incomingUpiRef)))
  ) {
    patchFields.rawSms = { stringValue: parsed.rawSms };
    fieldPaths.push('rawSms');
  }

  if (fieldPaths.length > 0 && d.name) {
    patchFields.updatedAt = { timestampValue: nowIso };
    fieldPaths.push('updatedAt');
    const maskParams = fieldPaths
      .map((p) => `updateMask.fieldPaths=${encodeURIComponent(p)}`)
      .join('&');
    await firestoreFetch(
      `https://firestore.googleapis.com/v1/${d.name}?${maskParams}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fields: patchFields }),
      }
    ).catch(() => {});
  }

  return fieldPaths.length > 0;
}

/**
 * Checks recent Firestore expenses for an identical transaction logged by another channel
 * (e.g. Bank SMS + PhonePe notification + Gmail) and merges missing metadata instead
 * of creating a duplicate entry.
 */
async function findAndMergeDuplicateTransaction(uid, parsed, nowIso, preloadedDocs = null) {
  try {
    const docs = preloadedDocs || (await fetchRecentExpenseDocs(uid, 150));
    if (!docs) return { duplicate: false };

    for (const d of docs) {
      const matched = isMatchingDuplicateDoc(d, parsed);
      if (!matched) continue;
      const merged = await mergeIntoExistingDoc(matched, parsed, nowIso);
      return { duplicate: true, merged };
    }
  } catch {
    // Non-blocking fallback: continue writing if lookup fails
  }
  return { duplicate: false };
}

/**
 * Deterministic tie-breaker when two channels (e.g. PhonePe + Bank SMS) hit Firestore
 * simultaneously before either finishes writing: keeps the earlier doc and removes the clone.
 */
async function resolveConcurrentDuplicateRace(uid, createdDoc, leg, nowIso) {
  if (!createdDoc?.name) return { lostRace: false };
  try {
    await new Promise((r) => setTimeout(r, 120));
    const docs = await fetchRecentExpenseDocs(uid, 40);
    if (!docs) return { lostRace: false };

    const ourCreatedMs = new Date(createdDoc.fields?.createdAt?.timestampValue || nowIso).getTime();
    for (const d of docs) {
      const matched = isMatchingDuplicateDoc(d, leg, createdDoc.name);
      if (!matched || !matched.name) continue;

      const otherCreatedMs = new Date(matched.fields?.createdAt?.timestampValue || nowIso).getTime();
      const isOtherWinner =
        otherCreatedMs < ourCreatedMs ||
        (otherCreatedMs === ourCreatedMs && matched.name < createdDoc.name);

      if (isOtherWinner) {
        const merged = await mergeIntoExistingDoc(matched, leg, nowIso);
        await firestoreFetch(
          `https://firestore.googleapis.com/v1/${createdDoc.name}`,
          { method: 'DELETE' }
        ).catch(() => {});
        return { lostRace: true, merged };
      }
    }
  } catch {
    // Non-blocking
  }
  return { lostRace: false };
}

async function persistTransactionLeg(uid, legInput, nowIso, sourcePackage = '', { nameAliases = {} } = {}) {
  const recentDocs = await fetchRecentExpenseDocs(uid, 150).catch(() => null);
  const leg = resolveExactPartyForLeg(legInput, nameAliases, recentDocs || [], sourcePackage);
  const dedupeCheck = await findAndMergeDuplicateTransaction(uid, leg, nowIso, recentDocs);
  if (dedupeCheck.duplicate) {
    return {
      saved: false,
      deduplicated: true,
      merged: Boolean(dedupeCheck.merged),
      reason: dedupeCheck.merged
        ? 'Merged duplicate SMS/UPI alert into existing transaction'
        : 'Duplicate transaction ignored',
    };
  }

  const isGmailSource = sourcePackage === 'gmail' || sourcePackage === 'com.google.android.gm';
  const noteText = isGmailSource
    ? (leg.type === 'income'
        ? '📧 Auto-logged Income via Bank Email'
        : '📧 Auto-logged Expense via Bank Email')
    : (leg.type === 'income'
        ? '💰 Auto-logged Income via Phone SMS / UPI'
        : '📱 Auto-logged Expense via Phone SMS / UPI');

  const firestorePayload = {
    fields: {
      type: { stringValue: leg.type },
      title: { stringValue: leg.title },
      counterparty: { stringValue: leg.counterparty || '' },
      ...(leg.isContact ? { isContact: { booleanValue: true } } : {}),
      ...(leg.vpa ? { vpa: { stringValue: leg.vpa } } : {}),
      accountHint: { stringValue: leg.accountHint || '' },
      upiRef: { stringValue: leg.upiRef || '' },
      sourceChannel: { stringValue: leg.sourceChannel || resolveSourceChannel(sourcePackage) },
      ...(leg.isCreditCard ? { isCreditCard: { booleanValue: true } } : {}),
      ...(leg.avlBalance !== null && leg.avlBalance !== undefined
        ? { avlBalance: { doubleValue: Number(leg.avlBalance) } }
        : {}),
      ...(leg.reason ? { reason: { stringValue: leg.reason } } : {}),
      ...(leg.rawAlert ? { rawAlert: { stringValue: leg.rawAlert } } : {}),
      ...(leg.rawSms ? { rawSms: { stringValue: leg.rawSms } } : {}),
      amount: { doubleValue: Number(leg.amount) },
      category: { stringValue: leg.category },
      date: { timestampValue: leg.dateIso },
      paymentMethod: { stringValue: leg.paymentMethod },
      note: { stringValue: noteText },
      isRecurring: { booleanValue: false },
      source: { stringValue: 'webhook' },
      createdAt: { timestampValue: nowIso },
      updatedAt: { timestampValue: nowIso },
    },
  };

  const docIdParam = leg.upiRef
    ? `?documentId=${encodeURIComponent(`tx_${leg.type}_${leg.upiRef}`)}`
    : '';
  const writeRes = await firestoreFetch(
    `/users/${encodeURIComponent(uid)}/expenses${docIdParam}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(firestorePayload),
    }
  );

  if (writeRes.status === 409) {
    const conflictMerge = await findAndMergeDuplicateTransaction(uid, leg, nowIso);
    return {
      saved: false,
      deduplicated: true,
      merged: Boolean(conflictMerge.merged),
      reason: 'Merged concurrent duplicate UTR transaction',
    };
  }

  if (!writeRes.ok) {
    const errBody = await writeRes.text();
    throw new Error(errBody || 'Failed to save transaction to Firestore.');
  }

  const createdDoc = await writeRes.json().catch(() => null);
  const raceOutcome = await resolveConcurrentDuplicateRace(uid, createdDoc, leg, nowIso);
  if (raceOutcome.lostRace) {
    return {
      saved: false,
      deduplicated: true,
      merged: Boolean(raceOutcome.merged),
      reason: 'Merged concurrent cross-channel duplicate transaction',
    };
  }

  return { saved: true, deduplicated: false, merged: false, leg };
}

/**
 * Keeps Opening Balance + Income - Expenses strictly aligned with Bank SMS Avl Bal
 * for the given accountHint, creating an Opening Balance on first Avl Bal seen or a
 * reconciliation adjustment when silent bank fees/credits occur.
 */
async function reconcileAccountBalance(uid, leg, nowIso, { allowEmptyLedger = false } = {}) {
  if (
    leg.avlBalance === null ||
    leg.avlBalance === undefined ||
    leg.isCreditCard ||
    !/^A\/c\s*••\d{4}$/.test(String(leg.accountHint || ''))
  ) {
    return;
  }

  try {
    const allDocs = [];
    let pageToken = '';
    for (let page = 0; page < 4; page++) {
      const tokenParam = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
      const res = await firestoreFetch(
        `/users/${encodeURIComponent(uid)}/expenses?pageSize=300${tokenParam}`
      );
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data?.documents)) allDocs.push(...data.documents);
      if (!data?.nextPageToken) break;
      pageToken = data.nextPageToken;
    }

    const targetAcctNorm = normalizeAcctForMatch(leg.accountHint);
    const acctDocs = allDocs.filter((d) => {
      const f = d.fields || {};
      if (normalizeAcctForMatch(f.accountHint?.stringValue) !== targetAcctNorm) return false;
      if (f.isCreditCard?.booleanValue) return false;
      if (f.paymentMethod?.stringValue === 'cash') return false;
      return true;
    });
    if (acctDocs.length === 0 && !allowEmptyLedger) return;

    const legMs = new Date(leg.dateIso).getTime();
    // Skip reconciliation if this is a delayed/backfilled alert older than an already-recorded Avl Bal
    const hasNewerAnchor = acctDocs.some((d) => {
      const f = d.fields || {};
      if (f.avlBalance === undefined) return false;
      const dMs = new Date(f.date?.timestampValue || f.createdAt?.timestampValue || 0).getTime();
      return !Number.isNaN(dMs) && dMs > legMs + 5000;
    });
    if (hasNewerAnchor) return;

    let hasOpening = false;
    let netTotal = 0;
    let earliestMs = legMs;

    for (const d of acctDocs) {
      const f = d.fields || {};
      const cat = f.category?.stringValue || '';
      if (cat === 'opening-balance' || f.isOpeningBalance?.booleanValue) {
        hasOpening = true;
      }
      const amt = Number(f.amount?.doubleValue ?? f.amount?.integerValue ?? 0);
      if (f.type?.stringValue === 'income') netTotal += amt;
      else netTotal -= amt;

      const dMs = new Date(f.date?.timestampValue || f.createdAt?.timestampValue || legMs).getTime();
      if (!Number.isNaN(dMs) && dMs < earliestMs) earliestMs = dMs;
    }

    const diff = Math.round((Number(leg.avlBalance) - netTotal) * 100) / 100;
    if (Math.abs(diff) < 0.01) return;

    const isOpening = !hasOpening;
    const entryType = diff >= 0 ? 'income' : 'expense';
    const entryTitle = isOpening
      ? `Opening Balance (${leg.accountHint})`
      : diff > 0
        ? `Unlogged Bank Credit (${leg.accountHint})`
        : `Unlogged Bank Debit / Charge (${leg.accountHint})`;
    const entryDateIso = isOpening
      ? new Date(earliestMs - 1000).toISOString()
      : new Date(Math.max(0, legMs - 500)).toISOString();

    const adjustPayload = {
      fields: {
        type: { stringValue: entryType },
        title: { stringValue: entryTitle },
        counterparty: { stringValue: entryTitle },
        accountHint: { stringValue: leg.accountHint },
        amount: { doubleValue: Math.abs(diff) },
        category: { stringValue: isOpening ? 'opening-balance' : (diff > 0 ? 'other-income' : 'other') },
        date: { timestampValue: entryDateIso },
        paymentMethod: { stringValue: 'netbanking' },
        ...(isOpening ? { isOpeningBalance: { booleanValue: true } } : { isReconciliation: { booleanValue: true } }),
        note: {
          stringValue: isOpening
            ? `🏦 Auto-synced Opening Balance from Bank Avl Bal`
            : `🔄 Auto-reconciled to match Bank Avl Bal (${leg.avlBalance})`,
        },
        isRecurring: { booleanValue: false },
        source: { stringValue: 'reconciliation' },
        createdAt: { timestampValue: nowIso },
        updatedAt: { timestampValue: nowIso },
      },
    };

    await firestoreFetch(
      `/users/${encodeURIComponent(uid)}/expenses`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(adjustPayload),
      }
    ).catch(() => {});
  } catch {
    // Non-blocking: never fail transaction logging if balance reconciliation fails
  }
}

const ENRICHMENT_APP_CATALOG = {
  'com.zerodha.coin': { title: 'Zerodha Coin (Mutual Fund / SIP)', category: 'savings-investment' },
  'in.indmoney': { title: 'INDmoney (Mutual Fund / SIP)', category: 'savings-investment' },
  'com.etmoney': { title: 'ET Money (Mutual Fund / SIP)', category: 'savings-investment' },
  'com.paytmmoney': { title: 'Paytm Money (Mutual Fund / SIP)', category: 'savings-investment' },
  'com.kuvera.app': { title: 'Kuvera (Mutual Fund / SIP)', category: 'savings-investment' },
  'com.msf.angelmobile': { title: 'Angel One (Mutual Fund / SIP)', category: 'savings-investment' },
  'com.upstox.app': { title: 'Upstox (Investment / SIP)', category: 'savings-investment' },
  'com.nextbillion.groww': { title: 'Groww (Mutual Fund / SIP)', category: 'savings-investment' },
  'in.swiggy.android': { title: 'Swiggy', category: 'food-delivery' },
  'com.application.zomato': { title: 'Zomato', category: 'food-delivery' },
  'com.grofers.customerapp': { title: 'Blinkit', category: 'groceries' },
  'com.zepto.consumerapp': { title: 'Zepto', category: 'groceries' },
  'com.zeptoconsumerapp': { title: 'Zepto', category: 'groceries' },
  'com.flipkart.android': { title: 'Flipkart', category: 'shopping' },
  'com.ubercab': { title: 'Uber', category: 'transport' },
  'com.olacabs.customer': { title: 'Ola', category: 'transport' },
  'com.rapido.passenger': { title: 'Rapido', category: 'transport' },
  'cris.org.in.prs.ima': { title: 'IRCTC', category: 'transport' },
};

async function enrichTransactionFromAppNotification(uid, { text, sourcePackage, occurredAt }) {
  const pkg = String(sourcePackage || '').toLowerCase();
  const appMeta = ENRICHMENT_APP_CATALOG[pkg];
  if (!appMeta || !text) {
    return { enriched: false, reason: 'Unsupported enrichment source' };
  }

  const amtMatch =
    String(text).match(/(?:rs\.?|inr|₹)\s*[:\-]?\s*([0-9,]+(?:\.[0-9]{1,2})?)/i) ||
    String(text).match(/\b([0-9,]+(?:\.[0-9]{1,2})?)\s*(?:rs\.?|rupees|inr)\b/i);
  const amount = amtMatch?.[1] ? parseFloat(amtMatch[1].replace(/,/g, '')) : NaN;
  if (!Number.isFinite(amount) || amount <= 0) {
    return { enriched: false, reason: 'No amount in app notification' };
  }

  const docs = await fetchRecentExpenseDocs(uid, 60).catch(() => null);
  if (!Array.isArray(docs) || docs.length === 0) {
    return { enriched: false, reason: 'No recent transactions to enrich' };
  }

  const targetMs = new Date(resolveOccurredAtIso(occurredAt)).getTime();
  const candidates = [];
  for (const d of docs) {
    const f = d.fields || {};
    if (f.type?.stringValue === 'income') continue;
    const docAmt = Number(f.amount?.doubleValue ?? f.amount?.integerValue ?? 0);
    if (Math.abs(docAmt - amount) >= 0.01) continue;
    const docMs = new Date(f.date?.timestampValue || f.createdAt?.timestampValue || 0).getTime();
    const diffMs = Math.abs(targetMs - docMs);
    if (Number.isNaN(docMs) || diffMs > 900_000) continue;
    const docTitle = String(f.counterparty?.stringValue || f.title?.stringValue || '').trim();
    if (!docTitle || isGenericParty(docTitle)) {
      candidates.push({ doc: d, diffMs });
    }
  }
  candidates.sort((a, b) => a.diffMs - b.diffMs);
  const matched = candidates[0]?.doc;

  if (!matched?.name) {
    return { enriched: false, reason: 'No matching unlabeled bank debit within 15m' };
  }

  const f = matched.fields || {};
  const existingAcct = String(f.accountHint?.stringValue || '').trim();
  const existingRef = String(f.upiRef?.stringValue || '').trim();
  const existingCat = String(f.category?.stringValue || '').trim();
  const reason = buildTransactionReason({
    type: 'expense',
    amount,
    title: appMeta.title,
    counterparty: appMeta.title,
    category: appMeta.category,
    upiRef: existingRef,
    accountHint: existingAcct,
    paymentMethod: f.paymentMethod?.stringValue || 'upi',
    sourcePackage: pkg,
  });

  const nowIso = new Date().toISOString();
  const patchFields = {
    title: { stringValue: appMeta.title },
    counterparty: { stringValue: appMeta.title },
    reason: { stringValue: reason },
    updatedAt: { timestampValue: nowIso },
  };
  const fieldPaths = ['title', 'counterparty', 'reason', 'updatedAt'];
  if (!existingCat || existingCat === 'other') {
    patchFields.category = { stringValue: appMeta.category };
    fieldPaths.push('category');
  }
  const snippet = cleanAlertSnippet(text);
  if (snippet && !f.rawAlert?.stringValue) {
    patchFields.rawAlert = { stringValue: snippet };
    fieldPaths.push('rawAlert');
  }

  const maskParams = fieldPaths.map((p) => `updateMask.fieldPaths=${encodeURIComponent(p)}`).join('&');
  await firestoreFetch(
    `https://firestore.googleapis.com/v1/${matched.name}?${maskParams}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: patchFields }),
    }
  ).catch(() => {});

  return {
    enriched: true,
    amount,
    accountHint: existingAcct,
    title: appMeta.title,
    category: appMeta.category,
  };
}

export default async function handler(req, res) {
  applyCorsHeaders(req, res, {
    methods: 'POST, OPTIONS',
    allowHeaders: 'Content-Type, Authorization, x-webhook-token',
  });

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed. Use POST.' });
  }

  const token = req.headers['x-webhook-token'] || req.query?.token;
  const rateKey = `webhook:${typeof token === 'string' && token.length > 8 ? token.slice(0, 16) : getClientIp(req)}`;
  const rate = checkRateLimit(rateKey, 120, 60_000);
  if (!rate.allowed) {
    res.setHeader('Retry-After', String(rate.retryAfterSec));
    return res.status(429).json({ error: 'Too many requests. Please slow down.' });
  }

  const tokenCheck = await resolveTokenUid(token);
  if (tokenCheck.error) {
    return res.status(tokenCheck.status).json({ error: tokenCheck.error });
  }
  const uid = tokenCheck.uid;

  let smsText = '';
  let notificationTitle = '';
  let notificationText = '';
  let sourcePackage = '';
  let contactName = '';
  let enrichmentOnly = false;
  let occurredAt = null;
  if (typeof req.body === 'string') {
    smsText = req.body;
  } else if (req.body && typeof req.body === 'object') {
    smsText = req.body.text || req.body.message || req.body.sms || req.body.body || '';
    notificationTitle = req.body.notificationTitle || '';
    notificationText = req.body.notificationText || '';
    sourcePackage = req.body.sourcePackage || '';
    contactName = req.body.contactName || '';
    enrichmentOnly = Boolean(req.body.enrichmentOnly);
    occurredAt = req.body.occurredAt ?? null;
    if (!smsText && (notificationTitle || notificationText)) {
      smsText = `${notificationTitle} ${notificationText}`.trim();
    }
  }

  if (!smsText.trim()) {
    return res.status(400).json({ error: 'Empty SMS/notification text.' });
  }
  if (smsText.length > 8000) {
    return res.status(413).json({ error: 'Webhook payload too large.' });
  }

  if (enrichmentOnly) {
    try {
      const enrichRes = await enrichTransactionFromAppNotification(uid, {
        text: smsText,
        notificationTitle,
        notificationText,
        sourcePackage,
        occurredAt,
      });
      return res.status(200).json({
        success: true,
        ignored: true,
        deduplicated: true,
        enriched: Boolean(enrichRes.enriched),
        merged: Boolean(enrichRes.enriched),
        ...(enrichRes.enriched
          ? {
              mergedHasLabel: true,
              amount: enrichRes.amount,
              accountHint: enrichRes.accountHint || '',
            }
          : {}),
        reason: enrichRes.reason || (enrichRes.enriched ? `Enriched as ${enrichRes.title}` : 'Skipped enrichment'),
      });
    } catch (err) {
      console.error('[MoneyMap webhook enrichment] Error:', err?.message);
      return res.status(500).json({ error: 'Failed to process app enrichment' });
    }
  }

  try {
    const parsed = parseTransactionSms(smsText, {
      notificationTitle,
      notificationText,
      sourcePackage,
      contactName,
      occurredAt,
    });
    if (!parsed) {
      return res.status(422).json({ error: 'Could not extract a valid transaction amount from text.' });
    }
    if (parsed.ignored) {
      return res.status(200).json({ success: true, ignored: true, reason: parsed.reason });
    }

    const nowIso = new Date().toISOString();
    if (parsed.balanceSyncOnly) {
      await reconcileAccountBalance(uid, parsed, nowIso, { allowEmptyLedger: true });
      return res.status(200).json({
        success: true,
        balanceSynced: true,
        accountHint: parsed.accountHint,
        avlBalance: parsed.avlBalance,
      });
    }

    const userPrefs = await getUserWebhookPrefs(uid).catch(() => ({ currency: '₹', nameAliases: {} }));
    const selfLegs = buildSelfTransferLegs(smsText, parsed, {
      notificationTitle,
      notificationText,
      sourcePackage,
    });
    const legsToProcess = selfLegs || [parsed];

    let savedCount = 0;
    let mergedAny = false;
    let lastReason = '';
    const resolvedLegs = [];
    for (const rawLeg of legsToProcess) {
      const leg = resolveExactPartyForLeg(rawLeg, userPrefs.nameAliases, [], sourcePackage);
      const outcome = await persistTransactionLeg(uid, leg, nowIso, sourcePackage, {
        nameAliases: userPrefs.nameAliases,
      });
      const finalLeg = outcome.leg || leg;
      resolvedLegs.push(finalLeg);
      if (outcome.saved) savedCount++;
      if (outcome.merged) mergedAny = true;
      if (outcome.reason) lastReason = outcome.reason;
      if (outcome.saved || outcome.merged) {
        await reconcileAccountBalance(uid, finalLeg, nowIso);
      }
    }

    if (savedCount === 0) {
      const mergedLeg = resolvedLegs[0] || legsToProcess[0];
      const mergedHasLabel = Boolean(
        mergedLeg &&
        !isGenericParty(mergedLeg.title) &&
        mergedLeg.counterparty &&
        !isGenericParty(mergedLeg.counterparty)
      );
      return res.status(200).json({
        success: true,
        ignored: true,
        deduplicated: true,
        merged: mergedAny,
        ...(mergedAny ? { mergedHasLabel, amount: mergedLeg?.amount, accountHint: mergedLeg?.accountHint || '' } : {}),
        reason: lastReason || 'Duplicate transaction within 3 minutes ignored',
      });
    }

    // Only check category spending budgets for expenses (never for incoming credits)
    let budget = null;
    const primaryExpense = legsToProcess.find((l) => l.type === 'expense');
    if (primaryExpense) {
      try {
        const expMs = new Date(primaryExpense.dateIso || Date.now()).getTime();
        const istRef = new Date((Number.isNaN(expMs) ? Date.now() : expMs) + 330 * 60 * 1000);
        const currency = userPrefs.currency || '₹';
        budget = await evaluateCategoryBudget(
          uid,
          primaryExpense.category,
          istRef.getUTCMonth() + 1,
          istRef.getUTCFullYear(),
          currency
        );
      } catch {
        budget = null;
      }
    }

    const summaryLeg = resolvedLegs[0] || legsToProcess[0];
    const isUnlabeled =
      summaryLeg.type === 'expense' &&
      (isGenericParty(summaryLeg.title) || !summaryLeg.counterparty || isGenericParty(summaryLeg.counterparty));
    return res.status(200).json({
      success: true,
      legsSaved: savedCount,
      expense: {
        type: summaryLeg.type,
        title: summaryLeg.title,
        counterparty: summaryLeg.counterparty,
        accountHint: summaryLeg.accountHint,
        amount: summaryLeg.amount,
        category: summaryLeg.category,
        paymentMethod: summaryLeg.paymentMethod,
        isUnlabeled,
        reason: summaryLeg.reason || '',
        rawAlert: summaryLeg.rawAlert || '',
        rawSms: summaryLeg.rawSms || '',
      },
      budget,
      budgetAlert: budget?.shouldAlert ? budget.message : null,
    });
  } catch (err) {
    console.error('[MoneyMap webhook] Error:', err?.message);
    return res.status(500).json({ error: 'Internal server error' });
  }
}
