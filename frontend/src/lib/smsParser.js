// Magic SMS & Bank Alert Parser for Indian Banks & UPI transactions
// Supports HDFC, ICICI, SBI, Axis, Kotak, PNB, Bank of Baroda, Paytm, PhonePe, Google Pay, CRED, and freeform text.

const CATEGORY_KEYWORDS = {
  'food-delivery': [
    'zomato', 'swiggy', 'mcdonald', 'domino', 'pizza', 'biryani', 'kfc', 'burger king',
    'haldiram', 'subway', 'eatclub', 'box8', 'behrouz', 'faasos', 'restaurant', 'cafe',
    'bistro', 'diner', 'dhaba', 'food', 'lunch', 'dinner', 'breakfast', 'snack',
  ],
  groceries: [
    'blinkit', 'zepto', 'instamart', 'bigbasket', 'bb daily', 'dmart', 'd-mart', 'supermarket',
    'grocery', 'kirana', 'nature basket', 'reliance fresh', 'more retail', 'spencer',
    'milk', 'vegetables', 'fruits', 'ration',
  ],
  'drinks-beverages': [
    'starbucks', 'chai point', 'chaayos', 'barista', 'cafe coffee day', 'third wave',
    'blue tokai', 'coffee', 'tea', 'chai', 'beer', 'wine', 'liquor', 'alcohol', 'pub', 'brewery',
  ],
  transport: [
    'uber', 'ola', 'rapido', 'namma yatri', 'metro', 'irctc', 'railway', 'train', 'flight',
    'indigo', 'air india', 'petrol', 'diesel', 'fuel', 'hpcl', 'bpcl', 'iocl', 'shell',
    'fastag', 'toll plaza', 'toll tax', 'nhai', 'parking', 'cab', 'autorickshaw', 'auto rickshaw',
  ],
  shopping: [
    'amazon', 'flipkart', 'myntra', 'ajio', 'nykaa', 'zara', 'h&m', 'meesho', 'tata cliq',
    'croma', 'reliance digital', 'ikea', 'decathlon', 'uniqlo', 'clothes', 'shoes',
  ],
  entertainment: [
    'bookmyshow', 'pvr', 'inox', 'cinepolis', 'movie', 'netflix', 'spotify', 'prime video',
    'hotstar', 'disney', 'youtube', 'gaming', 'steam', 'playstation',
  ],
  subscriptions: [
    'netflix', 'spotify', 'prime', 'youtube premium', 'apple', 'google one', 'gym',
    'cult.fit', 'cultfit', 'gold gym', 'jio', 'airtel', 'vodafone', 'vi prepaid', 'vi postpaid',
    'vi recharge', 'bsnl', 'tata play', 'tatasky', 'dish tv', 'sun direct', 'd2h',
    'dth', 'recharge', 'recharged', 'prepaid', 'postpaid', 'subscription', 'membership', 'cloud',
  ],
  'health-wellness': [
    'apollo', 'pharmeasy', '1mg', 'tata 1mg', 'netmeds', 'medplus', 'pharmacy', 'chemist',
    'hospital', 'clinic', 'doctor', 'diagnostic', 'dr lal', 'lenskart', 'dentist',
  ],
  housing: [
    'bescom', 'tata power', 'adani power', 'tsspdcl', 'apspdcl', 'msedcl', 'mseb', 'bses',
    'tneb', 'kseb', 'uppcl', 'cesc', 'nbpdcl', 'sbpdcl', 'dgvcl', 'mgvcl', 'ugvcl', 'pgvcl',
    'torrent power', 'electricity', 'power bill', 'powerbill', 'eb bill', 'light bill',
    'water bill', 'piped gas', 'indane', 'hp gas', 'bharat gas', 'wifi', 'broadband',
    'act fibernet', 'airtel broadband', 'bbps', 'bharat billpay', 'billdesk', 'rent', 'maintenance',
  ],
  education: [
    'coursera', 'udemy', 'unacademy', 'byju', 'school', 'college', 'tuition', 'books', 'stationery',
  ],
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

const PROMO_NOISE_RE =
  /\b(?:get|win|earn|avail|enjoy|unlock|grab|claim(?:\s+your|\s+now)?|chance\s+to\s+win|assured\s+(?:cashback|reward)|up\s*to\s+(?:rs\.?|inr|₹)|upto\s+(?:rs\.?|inr|₹)|flat\s+(?:rs\.?|inr|₹)?\s*[0-9,.]+\s*(?:off|cashback|discount)|scratch\s+card|voucher|coupon|promo(?:\s*code)?|use\s+code|apply\s+code|valid\s+(?:till|until)|limited\s+period|t&c\s+apply|terms\s+apply|congratulations|you(?:'ve|\s+have)\s+won|lucky\s+draw|pre-?approved|loan\s+offer|credit\s+limit|upgrade\s+your\s+card|apply\s+now|shop\s+(?:for|worth)|min(?:imum)?\s+(?:spend|order)|cashback\s+offer|special\s+offer)\b/i;

const STRONG_INCOME_RE =
  /\b(?:(?:paid|sent|transferred|credited|deposited)\s+(?:(?:rs\.?|inr|₹)\s*[0-9,.]+\s+)?(?:to|in|into)\s+(?:you\b|your\s+(?:[A-Za-z0-9&.'-]+\s+){0,3}(?:a\/c|ac\.?|acct|account|bank|wallet)\b)|(?:paid|sent)\s+you\b|(?:paid|sent|payment(?:\s+of\s+(?:rs\.?|inr|₹)?\s*[0-9,.]+)?)\s+(?:by|from)\s+(?!(?:card|upi|net\s*banking|wallet|cash|your|a\/c|ac\.?|acct|account|self)\b)[A-Za-z]+|you\s+(?:have\s+)?received\b|received[!:,.\s]+(?:rs\.?|inr|₹|money|payment|from|in|into|to|via|on|by|for)\b|(?:rs\.?|inr|₹)\s*[0-9,.]+\s+received\b|(?:payment|amount)\s+(?:of\s+(?:rs\.?|inr|₹)\s*[0-9,.]+\s+)?received\b|money\s+received\b|credited\s+(?:to|in|into|with|by|for|rs\.?|inr|₹)|(?:has\s+been|is)\s+credited\b|credit\s+(?:of|to|in)\b|deposited\s+(?:in|to|into)\b|(?:neft|imps|rtgs|upi|amt|amount|salary)\s*[-/]?\s*(?:cr\.?|credit)\b|\bcr\.?\s*(?:to|by|in|of|rs\.?|inr|₹)\b|\b[0-9,.]+(?:\/-)?\s*cr\.?\b|\b(?:salary|freelance|income)\b|(?:cashback|refund|dividend|reimbursement)\s+(?:of\s+)?(?:(?:rs\.?|inr|₹)\s*[0-9,.]+\s+)?(?:credited|received|deposited|processed|issued)|(?:credited|received|deposited)\s+(?:rs\.?|inr|₹)?\s*[0-9,.]*\s*(?:as\s+)?(?:cashback|refund|salary|dividend|reimbursement))\b/i;

const EXPLICIT_OWN_CREDIT_RE =
  /\b(?:(?:credited|deposited|sent|transferred|paid)\s+(?:(?:rs\.?|inr|₹)\s*[0-9,.]+\s+)?(?:to|in|into)\s+(?:your\s+(?:[A-Za-z0-9&.'-]+\s+){0,3}(?:a\/c|ac\.?|acct|account|bank|wallet)\b|you\b)|(?:your\s+(?:[A-Za-z0-9&.'-]+\s+){0,3}(?:a\/c|ac\.?|acct|account|bank|wallet)\s*(?:no\.?)?\s*(?:[*xX•]+\d+|\d+)?\s*(?:is|has\s+been)?\s*(?:credited|deposited)))\b/i;

const DEBIT_ACCOUNT_RE =
  /\b(?:(?:your\s+)?(?:[A-Za-z]+\s+){0,3}(?:a\/c|ac\.?|acct|account|card)\s*(?:no\.?)?\s*(?:[*xX]+\d+|\d+)?\s*(?:is|has\s+been)?\s*debited|debited\s+(?:(?:from|by|for|with)\s+(?:(?:[A-Za-z]+\s+){0,3}(?:your|a\/c|ac\.?|acct|account|card)|(?:rs\.?|inr|₹)?\s*[0-9,.]+)|(?:rs\.?|inr|₹)\s*[0-9,.]+))\b/i;

function cleanText(text) {
  return text.replace(/\s+/g, ' ').trim();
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
  const cleaned = stripLeadingNoise(raw)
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
  {
    re: /(?:^|[:\-!]\s*)([A-Za-z][A-Za-z0-9&.'\- ]{1,40}?)\s+(?:has\s+)?(?:paid|sent|transferred)\s+(?:(?:rs\.?|inr|₹)\s*[0-9,.]+\s+)?(?:to\s+you|you)\b/i,
  },
  {
    re: /\b(?:from|by)\s+(?:vpa\s+)?[A-Za-z0-9._-]+@[A-Za-z0-9.-]+\s*\(\s*(?!upi\b|ref\b)([A-Za-z][A-Za-z0-9&.'\- ]{1,35}?)\s*\)/i,
  },
  {
    re: /\b(?:received(?:\s+(?:of\s+)?(?:rs\.?|inr|₹)\s*[0-9,.]+)?\s+from|transfer\s+from|transferred\s+from|paid\s+by)\s+(?!(?:rs\.?|inr|vpa)\b)([A-Za-z][A-Za-z0-9&.'\- ]{1,40}?)(?:\s*\(|\s+[A-Za-z0-9._-]+@|\s*(?:rs\.?|inr|₹)|\s+(?:on\b|via\b|ref|utr\b|using\b|through\b|in\s+your\b|in\s+a\/c\b|to\s+your\b|into\b|completed\b|successful\b)|[,.;/]|$)/i,
  },
  {
    re: /\b(?:credited\s+(?:by|from)|deposited\s+by)\s+(?!(?:rs\.?|inr|vpa|your|a\/c|acct|account|upi|mob\s*bk|neft|imps|rtgs)\b)([A-Za-z][A-Za-z0-9&.'\- ]{1,40}?)(?:\s*\(|\s+[A-Za-z0-9._-]+@|\s*(?:rs\.?|inr|₹)|\s+(?:on\b|via\b|ref|utr\b|using\b|through\b|in\s+your\b|in\s+a\/c\b|to\s+your\b|into\b|completed\b|successful\b)|[,.;/]|$)/i,
  },
  {
    re: /;\s*([A-Za-z][A-Za-z0-9&.'\- ]{1,35}?)\s+credited\b/i,
  },
  {
    re: /\binfo\s*[:-]\s*(?:upi\/(?:(?:cr|dr|p2a|p2m)\/)?(?:\d+\/)?(?:(?:cr|dr|p2a|p2m)\/)?)?([A-Za-z][A-Za-z0-9&.'\- ]{1,35}?)(?:[/,.;(]|$)/i,
  },
  {
    re: /\b(?:upi|imps|neft|rtgs)\/(?:(?:cr|dr|p2a|p2m)\/)?\d+\/(?:(?:cr|dr|p2a|p2m)\/)?([A-Za-z][A-Za-z0-9&.' ]{1,80}?)(?:[/,.;(]|$)/i,
  },
  {
    re: /\b(?:upi|neft(?:\s*cr)?|imps(?:\s*cr)?|rtgs(?:\s*cr)?)\s*-(?:[A-Za-z]{4}0[A-Za-z0-9]{6}|(?=[A-Za-z0-9]*\d)[A-Za-z0-9]{5,14})-([A-Za-z][A-Za-z0-9&.' ]{1,80}?)(?:[-/,.;(]|$)/i,
  },
  {
    re: /\b(?:neft(?:\s*cr)?|imps(?:\s*cr)?|rtgs(?:\s*cr)?)\s*-\s*([A-Za-z][A-Za-z0-9&.' ]{1,80}?)\s*(?:[-/,.;(]|$)/i,
  },
  {
    re: /\bupi-([A-Za-z][A-Za-z0-9&.'\- ]{1,35}?)-[A-Za-z0-9._-]+@/i,
  },
  {
    re: /\bfrom\s+(?!(?:rs\.?|inr|vpa|your|a\/c|acct|account|upi|sbi|hdfc|icici|axis|kotak|union|canara|pnb|bob|bank|neft|imps|rtgs)\b)([A-Za-z][A-Za-z0-9&.'\- ]{1,40}?)(?:\s*\(|\s+[A-Za-z0-9._-]+@|\s*(?:rs\.?|inr|₹)|\s+(?:on\b|via\b|ref|utr\b|using\b|through\b|in\s+your\b|in\s+a\/c\b|to\s+your\b|into\b|completed\b|successful\b)|[,.;/]|$)/i,
  },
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
  {
    re: /\b(?:to|towards)\s+(?:vpa\s+)?[A-Za-z0-9._-]+@[A-Za-z0-9.-]+\s*\(\s*(?!upi\b|ref\b)([A-Za-z][A-Za-z0-9&.'\- ]{1,35}?)\s*\)/i,
  },
  {
    re: /\b(?:transfer\s+to|transferred\s+to|trf\s+to|paid\s+to|sent\s+to|towards)\s+(?!(?:you|your|yours|a\/c|acct|account|self|vpa|rs\.?|inr|block|report|check|know|avail|view|click|pay|call|visit|upi|sbi|hdfc|icici|axis|kotak|union|bank)\b)([A-Za-z][A-Za-z0-9&.'\- ]{1,40}?)(?:\s*\(|\s+[A-Za-z0-9._-]+@|\s*(?:rs\.?|inr|₹)|\s+(?:on\b|via\b|ref|using\b|through\b|from\b|debited\b|credited\b|transfer\b|transaction\b|upi\b|utr\b|rrn\b|completed\b|successful\b|done\b|if\s+not\b|not\s+you\b)|[,.;/]|$)/i,
  },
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
  {
    re: /\bupi-([A-Za-z][A-Za-z0-9&.'\- ]{1,35}?)-[A-Za-z0-9._-]+@/i,
  },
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

function detectTransactionType(text) {
  if (PROMO_NOISE_RE.test(text)) {
    return 'expense';
  }
  const hasYourDebit =
    /\byour\b[^.]{0,40}\bdebited\b|\bdebited\s+(?:from|by)\s+your\b/i.test(text);
  if (EXPLICIT_OWN_CREDIT_RE.test(text) && !hasYourDebit) {
    return 'income';
  }
  if (STRONG_INCOME_RE.test(text) && !DEBIT_ACCOUNT_RE.test(text)) {
    return 'income';
  }
  return 'expense';
}

function extractAmount(text) {
  const searchText =
    String(text || '')
      .replace(
        /\b(?:avl\.?\s*bal(?:ance)?|avbl\.?\s*bal(?:ance)?|avail(?:able)?\s*bal(?:ance)?|clear\s*bal(?:ance)?|closing\s*bal(?:ance)?|total\s*bal(?:ance)?|ledger\s*bal(?:ance)?|updated?\s*bal(?:ance)?|rem(?:aining)?\s*bal(?:ance)?|net\s*bal(?:ance)?|curr(?:ent)?\s*bal(?:ance)?|acct\.?\s*bal(?:ance)?|a\/c\s*bal(?:ance)?|bal(?:ance)?\s*(?:is|:)|avl\.?\s*(?:credit\s*)?limit|available\s*(?:credit\s*)?limit)\b[\s\S]*$/i,
        ''
      )
      .trim() || text;

  const patterns = [
    /(?:rs\.?|inr|₹)\s*[:\-]?\s*([0-9,]+(?:\.[0-9]{1,2})?)/i,
    /\b(?:debited|credited|paid|sent|spent|withdrawn|deducted|charged|transferred|received|deposited|recharged?)(?:\s+(?:by|for|of|with|amount|amt))?\s*[:\-]?\s*(?:rs\.?|inr|₹)?\s*([0-9,]+(?:\.[0-9]{1,2})?)/i,
    /\b([0-9,]+(?:\.[0-9]{1,2})?)\s*(?:rs\.?|rupees|inr|bucks)\b/i,
  ];

  for (const regex of patterns) {
    const match = searchText.match(regex);
    if (match && match[1]) {
      const num = parseFloat(match[1].replace(/,/g, ''));
      if (!isNaN(num) && num > 0) return num;
    }
  }

  const tokens = searchText.split(/\s+/);
  for (const t of tokens) {
    const cleanNum = t.replace(/[₹,]/g, '');
    const num = parseFloat(cleanNum);
    if (!isNaN(num) && num > 0 && num < 10000000 && !t.includes(':') && !t.includes('/')) {
      return num;
    }
  }

  return null;
}

function isCreditCardTextClient(text) {
  const s = String(text || '');
  if (
    /\b(?:a\/c|ac\.?|acct|account)\s*(?:no\.?)?\s*(?:[*xX•]+\d+|\d+)?\s*(?:is|has\s+been)?\s*(?:debited|credited)|(?:debited|credited)\s+(?:from|to|in|into)\s+(?:your\s+)?(?:a\/c|ac\.?|acct|account)\b/i.test(s)
  ) {
    return false;
  }
  return /\b(?:credit\s*card|avl\.?\s*(?:credit\s*)?limit|available\s*(?:credit\s*)?limit|cr\.?\s*limit)\b/i.test(s);
}

function extractAccountHint(text) {
  const acctMatch = text.match(
    /\b(?:a\/c|ac\.?|acct|account)(?:\s+no\.?)?(?:\s+ending(?:\s+(?:with|in))?)?\s*[:\-]?\s*(?:[xX*•.\-]+\s*)*\d*(\d{4})\b/i
  );
  const cardMatch = text.match(
    /\bcard(?:\s+ending(?:\s+(?:with|in))?)?\s*(?:no\.?)?\s*[:\-]?\s*(?:[xX*•.\-]+\s*)*\d*(\d{4})\b/i
  );
  if (isCreditCardTextClient(text) && cardMatch?.[1]) {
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

function extractIncomeTitleAndCategory(text) {
  const lower = text.toLowerCase();
  const counterparty = matchPartyFromPatterns(text, INCOME_SENDER_PATTERNS);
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
  } else if (/\b(?:freelance|client|invoice)\b/i.test(lower)) {
    category = 'freelance-business';
    if (!title) title = 'Client Payment';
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
  if (/\bneft\b/i.test(lower)) return { title: 'NEFT Bank Transfer', vpa: '' };
  if (/\bimps\b/i.test(lower)) return { title: 'IMPS Bank Transfer', vpa: '' };
  if (/\brtgs\b/i.test(lower)) return { title: 'RTGS Bank Transfer', vpa: '' };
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

function extractMerchant(text) {
  const coreText = stripBankDisclaimerFooter(text) || text;
  const counterparty = matchPartyFromPatterns(coreText, EXPENSE_RECIPIENT_PATTERNS);
  if (counterparty) {
    if (/^(?:iccl|indian\s+clearing(?:\s+corp(?:oration)?)?)$/i.test(counterparty)) {
      return { title: 'ICCL (Mutual Fund / SIP)', counterparty: 'ICCL (Mutual Fund / SIP)', vpa: '' };
    }
    if (/^(?:bsemf|bsemfd|starmf|bse\s*starmf|cams|kfintech)$/i.test(counterparty)) {
      const label = `${counterparty.toUpperCase()} (Mutual Fund / SIP)`;
      return { title: label, counterparty: label, vpa: '' };
    }
    return { title: counterparty, counterparty, vpa: '' };
  }

  const fallback = inferFallbackExpenseTitle(coreText);
  let title = fallback.title;
  const lower = coreText.toLowerCase();
  for (const categoryKeywords of Object.values(CATEGORY_KEYWORDS)) {
    for (const kw of categoryKeywords) {
      if (matchesCategoryKeyword(lower, kw)) {
        if (title === 'Bank Debit Expense') {
          const kwTitle = formatPartyName(kw);
          return { title: kwTitle, counterparty: kwTitle, vpa: fallback.vpa || '' };
        }
      }
    }
  }

  return {
    title,
    counterparty: title !== 'Bank Debit Expense' ? title : '',
    vpa: fallback.vpa || '',
  };
}

function detectCategory(text, merchant = '') {
  const coreText = stripBankDisclaimerFooter(text) || text;
  const combined = `${coreText} ${merchant}`.toLowerCase();

  for (const [category, keywords] of Object.entries(CATEGORY_KEYWORDS)) {
    for (const kw of keywords) {
      if (matchesCategoryKeyword(combined, kw)) {
        return category;
      }
    }
  }

  return 'other';
}

function detectPaymentMethod(text) {
  const lower = text.toLowerCase();
  if (/\b(?:upi|gpay|phonepe|paytm|vpa)\b/.test(lower)) {
    return 'upi';
  }
  if (/\b(?:neft|imps|rtgs|net\s*banking|netbanking)\b/.test(lower)) {
    return 'netbanking';
  }
  if (/\b(?:card|pos|ending|debit\s+card|credit\s+card)\b/.test(lower)) {
    return 'card';
  }
  if (/\bcash\b/.test(lower)) {
    return 'cash';
  }
  return 'upi';
}

function formatLocalDateKey(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function extractDate(text) {
  const lower = text.toLowerCase();
  const now = new Date();

  if (lower.includes('yesterday')) {
    const yest = new Date();
    yest.setDate(now.getDate() - 1);
    return formatLocalDateKey(yest);
  }

  const datePatterns = [
    /(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})/,
    /(\d{1,2})\s*([A-Za-z]{3,9})\s*(\d{2,4})?/i,
  ];

  for (const regex of datePatterns) {
    const match = text.match(regex);
    if (match) {
      const parsed = new Date(match[0]);
      if (!isNaN(parsed.getTime())) {
        return formatLocalDateKey(parsed);
      }
    }
  }

  return formatLocalDateKey(now);
}

export function parseExpenseText(rawText) {
  if (!rawText || typeof rawText !== 'string') return null;

  const text = cleanText(rawText);
  const type = detectTransactionType(text);
  const amount = extractAmount(text);
  const paymentMethod = detectPaymentMethod(text);
  const accountHint = extractAccountHint(text);
  const date = extractDate(text);

  let title;
  let counterparty;
  let category;
  if (type === 'income') {
    const incomeDetails = extractIncomeTitleAndCategory(text);
    title = incomeDetails.title;
    counterparty = incomeDetails.counterparty;
    category = incomeDetails.category;
  } else {
    const expenseDetails = extractMerchant(text);
    title = expenseDetails.title;
    counterparty = expenseDetails.counterparty;
    category = detectCategory(text, title);
  }

  const isHardNoise =
    /\b(?:is\s+your\s+otp|otp\s+(?:is|for)|one\s*time\s*password|verification\s*code|payment\s+request|collect\s+request|has\s+requested|transaction\s+failed|payment\s+failed|declined|unsuccessful|cancelled|canceled)\b/i.test(text);
  const isConfirmed =
    /\b(?:(?:debited|credited|deposited|withdrawn|deducted|charged|spent)\b[\s\S]*(?:\b(?:a\/c|ac\.?|acct|account|card|upi|vpa|neft|imps|rtgs|trf|ref|rs\.?|inr)\b|₹)|(?:paid|sent|transferred|received)\s+(?:rs\.?|inr|₹)?\s*[0-9,]+(?:\.[0-9]{1,2})?\s+(?:to|via|from)\b|received\s+(?:rs\.?|inr|₹)?\s*[0-9,]+(?:\.[0-9]{1,2})?\s+from|(?:neft|imps|rtgs|upi|amt|amount|salary)\s*[-/]?\s*(?:cr\.?|credit)\b)/i.test(text);
  const isBankSms =
    !isHardNoise &&
    (!PROMO_NOISE_RE.test(text) || isConfirmed) &&
    /debited|credited|received|deposited|transferred|sent|paid|a\/c|ending|ref\s*no|avl\s*bal/i.test(text);

  const rawAlert = (stripBankDisclaimerFooter(text) || text)
    .replace(/\b(?:avl\.?\s*bal(?:ance)?|available\s*bal(?:ance)?|clear\s*bal(?:ance)?|bal(?:ance)?\s*(?:is|:))\s*(?:is\s*)?(?:[:\-]?\s*)(?:rs\.?|inr|₹)?\s*[0-9,.]+/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
  const numericRef = text.match(
    /(?:\b(?:upi\s*ref(?:\s*no)?|ref(?:\s*no)?|refno|utr|rrn|upi)\s*[:/\-\s#]*|\b(?:imps|neft|rtgs)\s*[:/\-\s#]*(?:[A-Za-z0-9&.' ]{1,30}-\s*)?|\b(?:upi|imps)\/(?:(?:cr|dr|p2a|p2m)\/)?)(\d{12})\b/i
  );
  const neftUtr = !numericRef
    ? text.match(/\b(?:neft|rtgs|imps|utr|ref(?:\s*no)?)\b[^\r\n.]{0,120}?[-:/\s]([A-Z]{4}[A-Z0-9]{1,3}\d{8,14})\b/i)
    : null;
  const upiRef = numericRef?.[1] || (neftUtr?.[1] ? neftUtr[1].toUpperCase() : '');
  const amtText = amount ? `₹${Number(amount).toLocaleString('en-IN', { maximumFractionDigits: 2 })}` : '';
  const railLabel = paymentMethod === 'card' ? 'Card' : paymentMethod === 'netbanking' ? 'NetBanking' : paymentMethod === 'cash' ? 'Cash' : 'UPI';
  const refSuffix = upiRef ? ` · Ref ${upiRef}` : '';
  let readableReason = '';
  if (amtText) {
    if (type === 'income') {
      readableReason = counterparty
        ? `Received ${amtText} from ${counterparty} via ${railLabel}${accountHint ? ` into ${accountHint}` : ''}${refSuffix}`
        : `Money credited: ${amtText}${accountHint ? ` into ${accountHint}` : ''} via ${railLabel}${refSuffix}`;
    } else {
      readableReason = counterparty
        ? `Paid ${amtText} to ${counterparty} via ${railLabel}${accountHint ? ` from ${accountHint}` : ''}${refSuffix}`
        : `Bank debit of ${amtText}${accountHint ? ` from ${accountHint}` : ''}${refSuffix}`;
    }
  }

  const isCreditCard = isCreditCardTextClient(text);

  return {
    type,
    amount: amount || '',
    title: title || (type === 'income' ? 'Income' : 'Expense'),
    counterparty: counterparty || '',
    accountHint,
    isCreditCard,
    category,
    paymentMethod,
    date,
    originalText: text,
    rawSms: text.slice(0, 500),
    rawAlert,
    reason: readableReason,
    isBankSms,
    confidence: amount ? (title ? 'high' : 'medium') : 'low',
  };
}
