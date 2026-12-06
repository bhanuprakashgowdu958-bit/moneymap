import { useEffect, useRef, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Copy, MessageSquareText, Pencil, X } from 'lucide-react';
import toast from 'react-hot-toast';
import {
  CATEGORIES,
  INCOME_CATEGORIES,
  UNLABELED_PARTY_NAMES,
  formatCurrency,
  formatDate,
  getTransactionDisplay,
} from '../lib/constants';

const LONG_PRESS_MS = 450;
const MOVE_CANCEL_PX = 10;

const QUICK_EXPENSE_PRESETS = [
  { label: 'Mutual Fund / SIP', category: 'savings-investment', icon: '📈', reason: 'Mutual fund / SIP investment' },
  { label: 'ATM Cash Withdrawal', category: 'other', icon: '💵', reason: 'ATM cash withdrawal' },
  { label: 'Friend / Family', category: 'gifts-social', icon: '🤝', reason: 'Sent to friend / family' },
  { label: 'Food & Dining', category: 'food-delivery', icon: '🍽️', reason: 'Food & dining expense' },
  { label: 'Groceries', category: 'groceries', icon: '🛒', reason: 'Groceries & essentials' },
  { label: 'Fuel / Travel', category: 'transport', icon: '⛽', reason: 'Fuel / travel payment' },
  { label: 'Shopping', category: 'shopping', icon: '🛍️', reason: 'Shopping purchase' },
  { label: 'Rent / Bills', category: 'housing', icon: '🏠', reason: 'Rent / household bills' },
  { label: 'Medical', category: 'health-wellness', icon: '💊', reason: 'Medical / pharmacy' },
];

const QUICK_INCOME_PRESETS = [
  { label: 'Friend / Family', category: 'upi-received', icon: '🤝', reason: 'Money received from friend / family' },
  { label: 'Salary', category: 'salary', icon: '💼', reason: 'Monthly salary credited' },
  { label: 'Client / Business', category: 'freelance-business', icon: '💻', reason: 'Business / freelance payment' },
  { label: 'Refund / Cashback', category: 'refund-cashback', icon: '🎁', reason: 'Refund / cashback credited' },
];

/**
 * Shared PhonePe-style transaction row displaying clear direction arrows,
 * "Paid to" / "Received from" counterparty labels, "Debited from" / "Credited to" source,
 * concise debit/credit reason, and a long-press modal showing the exact bank SMS / UPI alert.
 */
export default function TransactionRow({
  transaction,
  currency = '₹',
  compact = false,
  showDivider = false,
  className = '',
  nameAliases = null,
  onUpdateDetails,
}) {
  const {
    isIncome,
    isUnlabeled,
    formattedTime,
    cat,
    paymentMeta,
    directionLabel,
    railLabel,
    railSource,
    displayName,
    reason,
  } = getTransactionDisplay(transaction, nameAliases);

  const [showSmsModal, setShowSmsModal] = useState(false);
  const [editing, setEditing] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [reasonDraft, setReasonDraft] = useState('');
  const [categoryDraft, setCategoryDraft] = useState(transaction?.category || 'other');
  const [applyToAll, setApplyToAll] = useState(true);
  const [saving, setSaving] = useState(false);

  const timerRef = useRef(null);
  const startPosRef = useRef({ x: 0, y: 0 });
  const didMoveRef = useRef(false);

  const exactSmsText = transaction?.rawSms || transaction?.rawAlert || '';
  const primaryReason = reason || transaction?.note || '';
  const presets = isIncome ? QUICK_INCOME_PRESETS : QUICK_EXPENSE_PRESETS;
  const categoryOptions = isIncome ? INCOME_CATEGORIES : CATEGORIES;
  const rawStoredName = String(transaction?.counterparty || transaction?.title || '').trim().toLowerCase();
  const canApplyToAll = Boolean(transaction?.vpa) || (!isUnlabeled && rawStoredName && !UNLABELED_PARTY_NAMES.has(rawStoredName));

  const datePart = compact
    ? new Date(transaction.date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
    : formatDate(transaction.date);
  const dateText = formattedTime ? `${datePart} · ${formattedTime}` : datePart;

  const clearPressTimer = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  useEffect(() => clearPressTimer, []);

  const openSmsModal = (startInIdentifyMode = false) => {
    clearPressTimer();
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(15);
      } catch {
        // Ignore vibration unsupported
      }
    }
    if (startInIdentifyMode && onUpdateDetails) {
      setTitleDraft(isUnlabeled ? '' : (displayName || transaction?.title || ''));
      setReasonDraft(isUnlabeled ? '' : (transaction?.reason || ''));
      setCategoryDraft(transaction?.category || (isIncome ? 'upi-received' : 'other'));
      setApplyToAll(canApplyToAll);
      setEditing(true);
    } else {
      setEditing(false);
    }
    setShowSmsModal(true);
  };

  const handleTouchStart = (e) => {
    didMoveRef.current = false;
    if (e.touches && e.touches.length === 1) {
      startPosRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    }
    clearPressTimer();
    timerRef.current = setTimeout(() => openSmsModal(false), LONG_PRESS_MS);
  };

  const handleTouchMove = (e) => {
    if (!e.touches || e.touches.length !== 1) return;
    const dx = Math.abs(e.touches[0].clientX - startPosRef.current.x);
    const dy = Math.abs(e.touches[0].clientY - startPosRef.current.y);
    if (dx > MOVE_CANCEL_PX || dy > MOVE_CANCEL_PX) {
      didMoveRef.current = true;
      clearPressTimer();
    }
  };

  const handleMouseDown = (e) => {
    if (e.button !== 0) return;
    didMoveRef.current = false;
    startPosRef.current = { x: e.clientX, y: e.clientY };
    clearPressTimer();
    timerRef.current = setTimeout(() => openSmsModal(false), LONG_PRESS_MS);
  };

  const handleMouseMove = (e) => {
    const dx = Math.abs(e.clientX - startPosRef.current.x);
    const dy = Math.abs(e.clientY - startPosRef.current.y);
    if (dx > MOVE_CANCEL_PX || dy > MOVE_CANCEL_PX) {
      didMoveRef.current = true;
      clearPressTimer();
    }
  };

  const handleRowClick = () => {
    if (didMoveRef.current) return;
    if (isUnlabeled && onUpdateDetails) {
      openSmsModal(true);
    }
  };

  const handleCopyText = async (val, okMsg) => {
    if (!val) return;
    try {
      await navigator.clipboard.writeText(val);
      toast.success(okMsg);
    } catch {
      toast.error('Could not copy');
    }
  };

  const startEdit = () => {
    setTitleDraft(isUnlabeled ? '' : (displayName || transaction?.title || ''));
    setReasonDraft(isUnlabeled ? '' : (transaction?.reason || ''));
    setCategoryDraft(transaction?.category || (isIncome ? 'upi-received' : 'other'));
    setApplyToAll(canApplyToAll);
    setEditing(true);
  };

  const applyPreset = (preset) => {
    setTitleDraft(preset.label);
    setCategoryDraft(preset.category);
    if (!reasonDraft.trim()) {
      const timePiece = formattedTime ? ` at ${formattedTime}` : '';
      const acctPiece = transaction?.accountHint ? ` from ${transaction.accountHint}` : '';
      setReasonDraft(`${preset.reason} (${formatCurrency(transaction?.amount || 0, currency)}${acctPiece}${timePiece})`);
    }
  };

  const handleSaveEdit = async (e) => {
    e.preventDefault();
    if (!onUpdateDetails || saving) return;
    const cleanTitle = titleDraft.trim() || displayName;
    const cleanReason = reasonDraft.trim();
    const previousName = (transaction?.counterparty || transaction?.title || displayName || '').trim();
    const nameChanged = cleanTitle.toLowerCase() !== previousName.toLowerCase();
    setSaving(true);
    try {
      await onUpdateDetails(transaction, {
        title: cleanTitle,
        counterparty: cleanTitle,
        category: categoryDraft || transaction?.category || 'other',
        reason: cleanReason,
        ...(nameChanged && canApplyToAll && applyToAll ? { applyToAll: true, previousName } : {}),
      });
      setEditing(false);
      setShowSmsModal(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={clearPressTimer}
        onTouchCancel={clearPressTimer}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={clearPressTimer}
        onMouseLeave={clearPressTimer}
        onClick={handleRowClick}
        onContextMenu={(e) => {
          e.preventDefault();
          openSmsModal(false);
        }}
        title={isUnlabeled ? 'Tap to view details or edit label' : 'Long press or right-click to view exact SMS'}
        className={`select-none flex items-start gap-3 sm:gap-3.5 ${
          compact ? 'px-3 py-2.5 rounded-xl' : 'px-3.5 py-3.5 sm:px-5 sm:py-4'
        } hover:bg-gray-50/90 active:bg-gray-100/80 transition-colors cursor-pointer ${
          showDivider ? 'border-b border-gray-100' : ''
        } ${className}`}
      >
        {/* Pure direction arrow circle */}
        <div
          className={`${
            compact ? 'w-9 h-9' : 'w-10 h-10 sm:w-11 sm:h-11'
          } rounded-full flex items-center justify-center flex-shrink-0 mt-0.5 ${
            isIncome
              ? 'bg-emerald-50 text-emerald-600 ring-1 ring-emerald-100'
              : 'bg-gray-100 text-gray-700 ring-1 ring-gray-200/70'
          }`}
          aria-hidden="true"
        >
          {isIncome ? (
            <ArrowDownLeft className={compact ? 'w-4 h-4' : 'w-5 h-5'} strokeWidth={2.25} />
          ) : (
            <ArrowUpRight className={compact ? 'w-4 h-4' : 'w-5 h-5'} strokeWidth={2.25} />
          )}
        </div>

        {/* Direction label + Counterparty name + Reason + Date/Category */}
        <div className="flex-1 min-w-0">
          <p className="text-[11px] sm:text-xs font-medium text-gray-400 leading-tight">
            {directionLabel}
          </p>
          <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
            <p className={`font-semibold ${compact ? 'text-sm' : 'text-sm sm:text-base'} text-gray-900 truncate leading-snug`}>
              {displayName}
            </p>
            {!compact && transaction.isRecurring && (
              <span className="badge-blue text-[10px] sm:text-xs">🔄 Recurring</span>
            )}
            {!compact && transaction.receiptUrl && (
              <a
                href={transaction.receiptUrl}
                target="_blank"
                rel="noreferrer"
                onClick={(e) => e.stopPropagation()}
                className="text-xs text-blue-500 hover:underline flex items-center gap-0.5"
              >
                📷 Receipt
              </a>
            )}
          </div>

          <div className="flex items-center gap-1.5 mt-0.5 flex-wrap text-[11px] sm:text-xs">
            <span className="text-gray-400">{dateText}</span>
            <span className="text-gray-300">·</span>
            <span className="font-medium truncate" style={{ color: cat?.textColor }}>
              {cat?.icon} {cat?.label}
            </span>
          </div>

          {!compact && primaryReason && (
            <p className="text-[11px] text-gray-500 mt-1 leading-snug line-clamp-2">
              {primaryReason}
            </p>
          )}
        </div>

        {/* Amount + Debited from / Credited to */}
        <div className="text-right flex-shrink-0">
          <p
            className={`font-bold ${compact ? 'text-sm' : 'text-sm sm:text-base'} tabular-nums leading-snug ${
              isIncome ? 'text-emerald-600' : 'text-gray-900'
            }`}
          >
            {isIncome ? '+ ' : ''}
            {formatCurrency(transaction.amount, currency)}
          </p>
          <p className="text-[10px] sm:text-[11px] text-gray-400 mt-0.5 flex items-center justify-end gap-1 whitespace-nowrap">
            <span>{railLabel}</span>
            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-gray-100 text-gray-700 font-semibold text-[10px]">
              <span>{paymentMeta.icon}</span>
              <span>{railSource}</span>
            </span>
          </p>
        </div>
      </div>

      {/* Long-Press Exact SMS / Alert Modal */}
      {showSmsModal && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/55 backdrop-blur-sm px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="sms-detail-title"
          onClick={() => setShowSmsModal(false)}
        >
          <div
            className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-gray-100 p-5 space-y-4 select-text"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center flex-shrink-0">
                  <MessageSquareText className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 id="sms-detail-title" className="text-sm font-bold text-gray-900 truncate">
                    {displayName}
                  </h3>
                  <p className="text-xs text-gray-500">
                    {isIncome ? '+' : ''}{formatCurrency(transaction.amount, currency)} · {railSource} · {formatDate(transaction.date)}{formattedTime ? ` at ${formattedTime}` : ''}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowSmsModal(false)}
                className="p-1.5 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-100"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-gray-400 block mb-1">
                {isIncome ? 'Reason for Credit / Income' : 'Reason for Debit / Expense'}
              </span>
              <div className="bg-blue-50/70 border border-blue-100 rounded-xl p-3 text-xs font-medium text-gray-900 leading-relaxed">
                {primaryReason}
              </div>
            </div>

            {exactSmsText && (
              <div>
                <div className="flex items-center justify-between mb-1">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-gray-400">
                    Exact SMS / Notification
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopyText(exactSmsText, 'Copied SMS text')}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 hover:text-blue-700"
                  >
                    <Copy className="w-3 h-3" />
                    Copy
                  </button>
                </div>
                <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-3 text-xs font-mono text-slate-700 leading-relaxed break-words max-h-40 overflow-y-auto">
                  {exactSmsText}
                </div>
              </div>
            )}

            {transaction.upiRef && (
              <div className="flex items-center justify-between gap-2 text-xs text-gray-500 bg-gray-50 rounded-xl px-3 py-2 border border-gray-100">
                <span className="truncate">
                  UTR / Ref No: <span className="font-mono font-semibold text-gray-800">{transaction.upiRef}</span>
                </span>
                <button
                  type="button"
                  onClick={() => handleCopyText(transaction.upiRef, 'Copied UPI Ref No — search in PhonePe/Bank app')}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 hover:text-blue-700 flex-shrink-0"
                >
                  <Copy className="w-3 h-3" />
                  Copy Ref
                </button>
              </div>
            )}

            {!onUpdateDetails && (
              <div className="flex justify-end pt-1 border-t border-gray-100">
                <button
                  type="button"
                  onClick={() => setShowSmsModal(false)}
                  className="btn-secondary text-xs py-1.5 px-3"
                >
                  Close
                </button>
              </div>
            )}

            {onUpdateDetails && !editing && (
              <div className="flex items-center justify-between pt-1 border-t border-gray-100">
                <button
                  type="button"
                  onClick={startEdit}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600 hover:text-blue-700"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  {transaction.reason ? 'Edit label / reason' : 'Add label / reason'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowSmsModal(false)}
                  className="btn-secondary text-xs py-1.5 px-3"
                >
                  Close
                </button>
              </div>
            )}

            {onUpdateDetails && editing && (
              <form onSubmit={handleSaveEdit} className="space-y-3 pt-2 border-t border-gray-100">
                <div>
                  <span className="block text-[11px] font-semibold text-gray-500 mb-1.5">
                    Quick identify
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {presets.map((p) => {
                      const active = titleDraft.trim().toLowerCase() === p.label.toLowerCase();
                      return (
                        <button
                          key={p.label}
                          type="button"
                          onClick={() => applyPreset(p)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-colors ${
                            active
                              ? 'bg-blue-600 text-white border-blue-600'
                              : 'bg-gray-50 text-gray-700 border-gray-200 hover:bg-blue-50 hover:border-blue-200'
                          }`}
                        >
                          <span>{p.icon}</span>
                          <span>{p.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-semibold text-gray-600 mb-0.5">
                      Who / What was this for?
                    </label>
                    <input
                      type="text"
                      className="input-field text-xs py-2"
                      value={titleDraft}
                      onChange={(e) => setTitleDraft(e.target.value)}
                      placeholder="e.g. ATM Cash, Dad, Kiran, Bike Repair"
                      autoFocus
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-gray-600 mb-0.5">
                      Category
                    </label>
                    <select
                      className="input-field text-xs py-2"
                      value={categoryDraft}
                      onChange={(e) => setCategoryDraft(e.target.value)}
                    >
                      {Object.entries(categoryOptions).map(([k, v]) => (
                        <option key={k} value={k}>
                          {v.icon} {v.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                {canApplyToAll &&
                  titleDraft.trim() &&
                  titleDraft.trim().toLowerCase() !==
                    (transaction?.counterparty || transaction?.title || displayName || '').trim().toLowerCase() && (
                    <label className="flex items-start gap-2 text-[11px] text-gray-600 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={applyToAll}
                        onChange={(e) => setApplyToAll(e.target.checked)}
                        className="mt-0.5 accent-blue-600 rounded"
                      />
                      <span>
                        Always show <strong>{titleDraft.trim()}</strong> for all matching past &amp; future alerts
                      </span>
                    </label>
                  )}
                <div>
                  <label className="block text-[11px] font-semibold text-gray-600 mb-0.5">
                    Reason / Note
                  </label>
                  <input
                    type="text"
                    className="input-field text-xs py-2"
                    value={reasonDraft}
                    onChange={(e) => setReasonDraft(e.target.value)}
                    placeholder="Why was this debited? (optional)"
                  />
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setEditing(false)}
                    className="btn-secondary flex-1 text-xs py-2"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="btn-primary flex-1 text-xs py-2"
                  >
                    {saving ? 'Saving...' : 'Save Label'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </>
  );
}
