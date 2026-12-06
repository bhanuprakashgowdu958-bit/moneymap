// Category metadata
export const CATEGORIES = {
  'food-delivery': {
    label: 'Food Delivery',
    icon: '🍕',
    color: '#ef4444',
    bgColor: '#fef2f2',
    textColor: '#dc2626',
    description: 'Swiggy, Zomato, UberEats'
  },
  'groceries': {
    label: 'Groceries',
    icon: '🛒',
    color: '#22c55e',
    bgColor: '#f0fdf4',
    textColor: '#16a34a',
    description: 'Supermarket, BigBasket, Blinkit'
  },
  'drinks-beverages': {
    label: 'Drinks & Beverages',
    icon: '🥤',
    color: '#06b6d4',
    bgColor: '#ecfeff',
    textColor: '#0891b2',
    description: 'Coffee, Juices, Alcohol'
  },
  'transport': {
    label: 'Transport',
    icon: '🚗',
    color: '#f59e0b',
    bgColor: '#fffbeb',
    textColor: '#d97706',
    description: 'Fuel, Uber, Metro, Bus'
  },
  'entertainment': {
    label: 'Entertainment',
    icon: '🎬',
    color: '#8b5cf6',
    bgColor: '#f5f3ff',
    textColor: '#7c3aed',
    description: 'Movies, Games, Events'
  },
  'health-wellness': {
    label: 'Health & Wellness',
    icon: '💊',
    color: '#ec4899',
    bgColor: '#fdf2f8',
    textColor: '#db2777',
    description: 'Medicine, Doctor, Gym'
  },
  'shopping': {
    label: 'Shopping',
    icon: '👔',
    color: '#f97316',
    bgColor: '#fff7ed',
    textColor: '#ea580c',
    description: 'Clothes, Electronics, Gadgets'
  },
  'subscriptions': {
    label: 'Subscriptions',
    icon: '📱',
    color: '#6366f1',
    bgColor: '#eef2ff',
    textColor: '#4f46e5',
    description: 'Netflix, Spotify, Apps, Gym'
  },
  'housing': {
    label: 'Housing',
    icon: '🏠',
    color: '#14b8a6',
    bgColor: '#f0fdfa',
    textColor: '#0d9488',
    description: 'Rent, Maintenance, Electricity'
  },
  'education': {
    label: 'Education',
    icon: '📚',
    color: '#3b82f6',
    bgColor: '#eff6ff',
    textColor: '#2563eb',
    description: 'Courses, Books, Stationery'
  },
  'gifts-social': {
    label: 'Gifts & Social',
    icon: '🎁',
    color: '#e11d48',
    bgColor: '#fff1f2',
    textColor: '#be123c',
    description: 'Parties, Gifts, Dining out'
  },
  'savings-investment': {
    label: 'Savings',
    icon: '💰',
    color: '#059669',
    bgColor: '#ecfdf5',
    textColor: '#047857',
    description: 'SIP, FD, Emergency Fund'
  },
  'other': {
    label: 'Other',
    icon: '📦',
    color: '#94a3b8',
    bgColor: '#f8fafc',
    textColor: '#64748b',
    description: 'Miscellaneous expenses'
  }
};

export const INCOME_CATEGORIES = {
  'upi-received': {
    label: 'UPI Received',
    icon: '📲',
    color: '#0284c7',
    bgColor: '#e0f2fe',
    textColor: '#0369a1',
    description: 'GPay, PhonePe, Paytm transfers received'
  },
  'salary': {
    label: 'Salary',
    icon: '💼',
    color: '#059669',
    bgColor: '#ecfdf5',
    textColor: '#047857',
    description: 'Monthly salary & payroll'
  },
  'freelance-business': {
    label: 'Freelance / Business',
    icon: '💻',
    color: '#7c3aed',
    bgColor: '#f5f3ff',
    textColor: '#6d28d9',
    description: 'Client payments, side income'
  },
  'refund-cashback': {
    label: 'Refund / Cashback',
    icon: '🎁',
    color: '#16a34a',
    bgColor: '#f0fdf4',
    textColor: '#15803d',
    description: 'Order refunds, rewards & cashback'
  },
  'investment-returns': {
    label: 'Returns / Interest',
    icon: '📈',
    color: '#0d9488',
    bgColor: '#f0fdfa',
    textColor: '#0f766e',
    description: 'Bank interest, dividends, mutual funds'
  },
  'other-income': {
    label: 'Other Income',
    icon: '💰',
    color: '#10b981',
    bgColor: '#ecfdf5',
    textColor: '#047857',
    description: 'Gifts, reimbursements & other credits'
  },
  'opening-balance': {
    label: 'Opening Balance',
    icon: '🏦',
    color: '#2563eb',
    bgColor: '#eff6ff',
    textColor: '#1d4ed8',
    description: 'Starting bank or wallet balance'
  }
};

export function getCategoryMeta(category, type = 'expense') {
  if (type === 'income') {
    return INCOME_CATEGORIES[category] || CATEGORIES[category] || INCOME_CATEGORIES['other-income'];
  }
  return CATEGORIES[category] || INCOME_CATEGORIES[category] || CATEGORIES.other;
}

export const PAYMENT_METHODS = [
  { value: 'upi', label: 'UPI', icon: '📲' },
  { value: 'card', label: 'Card', icon: '💳' },
  { value: 'cash', label: 'Cash', icon: '💵' },
  { value: 'netbanking', label: 'Net Banking', icon: '🏦' },
  { value: 'other', label: 'Other', icon: '💸' }
];

export const formatCurrency = (amount, currency = '₹') => {
  if (amount === undefined || amount === null) return `${currency}0`;
  return `${currency}${Number(amount).toLocaleString('en-IN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2
  })}`;
};

export const formatDate = (date) => {
  return new Date(date).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric'
  });
};

export const formatTransactionTime = (date) => {
  if (!date) return '';
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  if (d.getHours() === 0 && d.getMinutes() === 0 && d.getSeconds() === 0) return '';
  return d.toLocaleTimeString('en-IN', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
};

export const getMonthName = (month) => {
  return new Date(2000, month - 1).toLocaleString('en-IN', { month: 'long' });
};

export const getBudgetStatus = (percentage) => {
  if (percentage >= 100) return { label: 'Over Budget', color: 'text-red-600', bg: 'bg-red-500' };
  if (percentage >= 80) return { label: 'Near Limit', color: 'text-amber-600', bg: 'bg-amber-500' };
  if (percentage >= 50) return { label: 'Moderate', color: 'text-blue-600', bg: 'bg-blue-500' };
  return { label: 'On Track', color: 'text-emerald-600', bg: 'bg-emerald-500' };
};

function collapseRepeatedPhrase(value) {
  const words = String(value || '').trim().split(/\s+/).filter(Boolean);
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

/**
 * Normalizes a transaction (expense or income, including legacy webhook records)
 * into clean counterparty display metadata for UI rows.
 */
export const CORRUPTED_FOOTER_TITLES = new Set([
  'know more',
  'learn more',
  'read more',
  'click here',
  'tap here',
  'more details',
  'details',
  'toll free',
  'helpline',
  'customer care',
  'support',
  'block card',
  'report fraud',
  'check balance',
]);

export const UNLABELED_PARTY_NAMES = new Set([
  'bank debit expense',
  'bank debit',
  'bank credit',
  'bank credit income',
  'upi payment',
  'upi transfer',
  'upi money received',
  'bank / upi credit',
  'card payment',
  'bank transfer',
  'expense',
  'income',
  'other',
  'unknown',
  'unlabeled bank debit',
  'unlabeled bank credit',
  'unlabeled card debit',
]);

const KNOWN_CRYPTIC_DISPLAY_NAMES = {
  iccl: { label: 'ICCL (Mutual Fund / SIP)', category: 'savings-investment' },
  'indian clearing': { label: 'ICCL (Mutual Fund / SIP)', category: 'savings-investment' },
  bsemf: { label: 'BSEMF (Mutual Fund / SIP)', category: 'savings-investment' },
  bsemfd: { label: 'BSEMFD (Mutual Fund / SIP)', category: 'savings-investment' },
  starmf: { label: 'BSE StarMF (Mutual Fund / SIP)', category: 'savings-investment' },
  cams: { label: 'CAMS (Mutual Fund / SIP)', category: 'savings-investment' },
  kfintech: { label: 'KFintech (Mutual Fund / SIP)', category: 'savings-investment' },
  nsdl: { label: 'NSDL (Depository / Investment)', category: 'savings-investment' },
  cdsl: { label: 'CDSL (Depository / Investment)', category: 'savings-investment' },
};

export function getTransactionDisplay(transaction, nameAliases = null) {
  const isIncome = transaction?.type === 'income';
  const isOpening = transaction?.category === 'opening-balance' || Boolean(transaction?.isOpeningBalance);
  const paymentMeta = PAYMENT_METHODS.find((p) => p.value === transaction?.paymentMethod) || PAYMENT_METHODS[0];
  const formattedTime = !isOpening ? formatTransactionTime(transaction?.date) : '';

  let rawName = collapseRepeatedPhrase(transaction?.counterparty || transaction?.title || '');
  if (isIncome && !isOpening) {
    rawName = collapseRepeatedPhrase(rawName.replace(/^from\s+/i, '').trim());
  }
  rawName = rawName.replace(/\bPg\b/g, 'PG');
  const lowerTrimmed = rawName.trim().toLowerCase();
  const isCorruptedFooterTitle = CORRUPTED_FOOTER_TITLES.has(lowerTrimmed);

  let effectiveCategory =
    isCorruptedFooterTitle && transaction?.category === 'transport'
      ? 'other'
      : transaction?.category;

  const crypticMeta = KNOWN_CRYPTIC_DISPLAY_NAMES[lowerTrimmed];
  if (crypticMeta && !isOpening) {
    rawName = crypticMeta.label;
    if (!effectiveCategory || effectiveCategory === 'other') {
      effectiveCategory = crypticMeta.category;
    }
  }

  const isExplicitlyUnlabeled =
    !isOpening &&
    !/^self\s+transfer/i.test(rawName) &&
    (isCorruptedFooterTitle ||
      UNLABELED_PARTY_NAMES.has(lowerTrimmed) ||
      !rawName ||
      ['you', 'your', 'yours'].includes(lowerTrimmed));

  const cat = getCategoryMeta(effectiveCategory, transaction?.type);

  if (isExplicitlyUnlabeled) {
    if (isIncome) {
      rawName = 'Bank / UPI Credit';
    } else if (transaction?.paymentMethod === 'card') {
      rawName = 'Card Payment';
    } else if (transaction?.paymentMethod === 'netbanking') {
      rawName = 'Bank Transfer';
    } else {
      rawName = 'UPI Transfer';
    }
  }

  const originalName = rawName;
  if (nameAliases && !isOpening && !isExplicitlyUnlabeled && !/^self\s+transfer/i.test(rawName)) {
    const vpaKey = String(transaction?.vpa || '').trim().toLowerCase();
    const rawKey = rawName.trim().toLowerCase();
    const aliased = (vpaKey && nameAliases[vpaKey]) || (rawKey && nameAliases[rawKey]);
    if (aliased) {
      rawName = aliased.replace(/\bPg\b/g, 'PG');
    }
  }

  const wasAliased = Boolean(originalName && rawName && originalName !== rawName);
  const staleReason =
    isCorruptedFooterTitle ||
    isExplicitlyUnlabeled ||
    (crypticMeta && (!transaction?.reason || /^paid\s+.*to\s+(?:iccl|indian clearing|bsemfd?|starmf|cams|kfintech|nsdl|cdsl)\b/i.test(transaction.reason))) ||
    (transaction?.reason && /\b(?:know more|toll free|click here|tap here|recipient name was not included|recipient name not in bank alert|omitted payee)\b/i.test(transaction.reason));
  return {
    isIncome,
    isOpening,
    isUnlabeled: isExplicitlyUnlabeled,
    formattedTime,
    cat,
    paymentMeta,
    directionLabel: isOpening
      ? 'Starting Balance'
      : isExplicitlyUnlabeled
        ? (isIncome
            ? 'Received via'
            : transaction?.paymentMethod === 'card'
              ? 'Card Spend'
              : transaction?.paymentMethod === 'netbanking'
                ? 'Bank Transfer'
                : 'Sent via UPI')
        : (isIncome ? 'Received from' : 'Paid to'),
    railLabel: isOpening ? 'Account' : (isIncome ? 'Credited to' : 'Debited from'),
    railSource: transaction?.accountHint || (isOpening ? 'Bank / UPI' : paymentMeta.label),
    displayName: rawName,
    reason: buildReadableTransactionReason(
      wasAliased || staleReason
        ? { ...transaction, category: effectiveCategory, reason: '' }
        : transaction,
      {
        isIncome,
        isOpening,
        isUnlabeled: isExplicitlyUnlabeled,
        formattedTime,
        cat,
        paymentMeta,
        displayName: rawName,
      }
    ),
  };
}

function buildReadableTransactionReason(
  tx,
  { isIncome, isOpening, isUnlabeled = false, formattedTime = '', cat, paymentMeta, displayName }
) {
  if (tx?.reason && String(tx.reason).trim()) {
    return String(tx.reason).trim();
  }
  const amtText = formatCurrency(tx?.amount || 0);
  const rail = paymentMeta?.label || 'UPI';
  const acct = tx?.accountHint || '';
  const timeClause = formattedTime ? ` at ${formattedTime}` : '';
  const refSuffix = tx?.upiRef ? ` · Ref ${tx.upiRef}` : '';

  if (isOpening) {
    return `Starting bank balance${acct ? ` for ${acct}` : ''}: ${amtText}`;
  }
  if (/^self\s+transfer/i.test(displayName)) {
    return `Self transfer of ${amtText}${acct ? ` (${isIncome ? 'to' : 'from'} ${acct})` : ''}`;
  }

  const lowerName = String(displayName || '').toLowerCase();
  const isGeneric =
    isUnlabeled ||
    UNLABELED_PARTY_NAMES.has(lowerName);

  if (isIncome) {
    if (tx?.category === 'salary') {
      return `Salary credited: ${amtText}${acct ? ` into ${acct}` : ''}${timeClause}${refSuffix}`;
    }
    if (tx?.category === 'refund-cashback') {
      return `Refund / cashback of ${amtText} credited${acct ? ` into ${acct}` : ''}${timeClause}${refSuffix}`;
    }
    if (tx?.category === 'investment-returns') {
      return `Interest / return of ${amtText} credited${acct ? ` into ${acct}` : ''}${timeClause}${refSuffix}`;
    }
    return isGeneric
      ? `${amtText} credited${acct ? ` to ${acct}` : ''}${timeClause} via ${rail}${refSuffix}`
      : `Received ${amtText} from ${displayName} via ${rail}${acct ? ` into ${acct}` : ''}${timeClause}${refSuffix}`;
  }

  if (isGeneric) {
    return `${amtText} paid via ${rail}${acct ? ` from ${acct}` : ''}${timeClause}${refSuffix}`;
  }
  const catHint = cat?.label && tx?.category !== 'other' ? ` (${cat.label})` : '';
  return `Paid ${amtText} to ${displayName}${catHint} via ${rail}${acct ? ` from ${acct}` : ''}${timeClause}${refSuffix}`;
}
