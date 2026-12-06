import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Eye, EyeOff, Landmark, RefreshCw, Trash2, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { addExpense, deleteExpense, updateExpense } from '../lib/firestore';
import { formatCurrency } from '../lib/constants';
import {
  buildBalanceSyncTransaction,
  computeAccountBalances,
  findCorruptedLegacyEntries,
  findDuplicateTransactionPairs,
  findSmartLabelInferences,
  UNASSIGNED_ACCOUNT_KEY,
} from '../lib/balanceEngine';

const HIDE_BALANCE_KEY = 'moneymap_hide_balance';
const processedDuplicateKeys = new Set();
const inFlightUsers = new Map();
const repairedLegacyKeys = new Set();
const inFlightRepairs = new Map();
const inferredLabelKeys = new Set();
const inFlightInferences = new Map();

function readHiddenPref() {
  try {
    return localStorage.getItem(HIDE_BALANCE_KEY) === 'true';
  } catch {
    return false;
  }
}

export default function BankBalanceCard({
  uid,
  allTransactions = [],
  currency = '₹',
  compact = false,
  onAccountSelect,
}) {
  const [hidden, setHidden] = useState(readHiddenPref);
  const [syncOpen, setSyncOpen] = useState(false);
  const [selectedAccount, setSelectedAccount] = useState('all');
  const [balanceInput, setBalanceInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [dupModalOpen, setDupModalOpen] = useState(false);
  const [deduping, setDeduping] = useState(false);

  const summary = useMemo(
    () => computeAccountBalances(allTransactions),
    [allTransactions]
  );

  const duplicatePairs = useMemo(
    () => findDuplicateTransactionPairs(allTransactions),
    [allTransactions]
  );

  const duplicateExtraSpent = useMemo(
    () =>
      Math.round(
        duplicatePairs
          .filter((p) => p.duplicate?.type === 'expense')
          .reduce((sum, p) => sum + Number(p.duplicate?.amount || 0), 0) * 100
      ) / 100,
    [duplicatePairs]
  );

  const duplicateExtraIncome = useMemo(
    () =>
      Math.round(
        duplicatePairs
          .filter((p) => p.duplicate?.type === 'income')
          .reduce((sum, p) => sum + Number(p.duplicate?.amount || 0), 0) * 100
      ) / 100,
    [duplicatePairs]
  );

  const removeDuplicatePairs = async (pairsToRemove) => {
    if (!uid || !Array.isArray(pairsToRemove) || pairsToRemove.length === 0) return;
    setDeduping(true);
    try {
      for (const pair of pairsToRemove) {
        if (pair.mergedFields && Object.keys(pair.mergedFields).length > 0 && pair.keeper?.id) {
          await updateExpense(uid, pair.keeper.id, pair.mergedFields);
        }
        if (pair.duplicate?.id) {
          await deleteExpense(uid, pair.duplicate.id);
        }
      }
      toast.success(
        pairsToRemove.length === 1
          ? 'Removed 1 duplicate entry'
          : `Cleaned up ${pairsToRemove.length} duplicate entries`
      );
      if (pairsToRemove.length >= duplicatePairs.length) {
        setDupModalOpen(false);
      }
    } catch (err) {
      toast.error(err?.message || 'Failed to clean duplicate entries');
    } finally {
      setDeduping(false);
    }
  };

  // Automatically eliminate existing duplicate transactions in the background
  useEffect(() => {
    if (!uid || duplicatePairs.length === 0 || inFlightUsers.get(uid)) return;

    const pendingPairs = duplicatePairs.filter((pair) => {
      const dupId = pair?.duplicate?.id;
      return dupId && !processedDuplicateKeys.has(`${uid}:${dupId}`);
    });
    if (pendingPairs.length === 0) return;

    let cancelled = false;
    pendingPairs.forEach((p) => processedDuplicateKeys.add(`${uid}:${p.duplicate.id}`));

    inFlightUsers.set(uid, true);
    const runAutoDedupe = async () => {
      let cleanedCount = 0;
      let restoredAmount = 0;
      try {
        for (const pair of pendingPairs) {
          if (pair.mergedFields && Object.keys(pair.mergedFields).length > 0 && pair.keeper?.id) {
            await updateExpense(uid, pair.keeper.id, pair.mergedFields);
          }
          if (pair.duplicate?.id) {
            await deleteExpense(uid, pair.duplicate.id);
            cleanedCount += 1;
            restoredAmount += Number(pair.duplicate.amount || 0);
          }
        }
        if (cleanedCount > 0 && !cancelled) {
          toast.success(
            cleanedCount === 1
              ? `Auto-removed 1 duplicate entry (${formatCurrency(restoredAmount, currency)})`
              : `Auto-removed ${cleanedCount} duplicate entries (${formatCurrency(Math.round(restoredAmount * 100) / 100, currency)})`
          );
        }
      } catch {
        // Allow retry if a deletion fails transiently
        pendingPairs.forEach((p) => {
          if (p?.duplicate?.id) processedDuplicateKeys.delete(`${uid}:${p.duplicate.id}`);
        });
      } finally {
        inFlightUsers.delete(uid);
      }
    };

    runAutoDedupe();
    return () => {
      cancelled = true;
    };
  }, [uid, duplicatePairs, currency]);

  const pendingDupIds = useMemo(
    () => new Set(duplicatePairs.map((p) => p?.duplicate?.id).filter(Boolean)),
    [duplicatePairs]
  );

  const smartInferences = useMemo(
    () =>
      findSmartLabelInferences(allTransactions).filter(
        (entry) => entry?.id && !pendingDupIds.has(entry.id)
      ),
    [allTransactions, pendingDupIds]
  );

  const smartInferIds = useMemo(
    () => new Set(smartInferences.map((entry) => entry.id)),
    [smartInferences]
  );

  const corruptedEntries = useMemo(
    () =>
      findCorruptedLegacyEntries(allTransactions).filter(
        (entry) => entry?.id && !pendingDupIds.has(entry.id) && !smartInferIds.has(entry.id)
      ),
    [allTransactions, pendingDupIds, smartInferIds]
  );

  // Automatically clean historical corrupted bank-SMS footer records ("Know More" / false "Transport")
  useEffect(() => {
    if (!uid || corruptedEntries.length === 0 || inFlightRepairs.get(uid)) return;

    const pending = corruptedEntries.filter(
      (entry) => entry?.id && !repairedLegacyKeys.has(`${uid}:${entry.id}`)
    );
    if (pending.length === 0) return;

    let cancelled = false;
    pending.forEach((entry) => repairedLegacyKeys.add(`${uid}:${entry.id}`));
    inFlightRepairs.set(uid, true);

    const runAutoRepair = async () => {
      let repairedCount = 0;
      try {
        for (const entry of pending) {
          await updateExpense(uid, entry.id, entry.patch);
          repairedCount += 1;
        }
        if (repairedCount > 0 && !cancelled) {
          toast.success(
            repairedCount === 1
              ? 'Fixed 1 mislabeled bank SMS entry'
              : `Fixed ${repairedCount} mislabeled bank SMS entries`
          );
        }
      } catch {
        pending.forEach((entry) => {
          if (entry?.id) repairedLegacyKeys.delete(`${uid}:${entry.id}`);
        });
      } finally {
        inFlightRepairs.delete(uid);
      }
    };

    runAutoRepair();
    return () => {
      cancelled = true;
    };
  }, [uid, corruptedEntries]);

  // Automatically identify unlabeled debits using on-device SIP clusters, mandates & recurring history
  useEffect(() => {
    if (!uid || smartInferences.length === 0 || inFlightInferences.get(uid)) return;

    const pending = smartInferences.filter(
      (entry) => entry?.id && !inferredLabelKeys.has(`${uid}:${entry.id}`)
    );
    if (pending.length === 0) return;

    let cancelled = false;
    pending.forEach((entry) => inferredLabelKeys.add(`${uid}:${entry.id}`));
    inFlightInferences.set(uid, true);

    const runSmartInference = async () => {
      let appliedCount = 0;
      try {
        for (const entry of pending) {
          await updateExpense(uid, entry.id, entry.patch);
          appliedCount += 1;
        }
        if (appliedCount > 0 && !cancelled) {
          toast.success(
            appliedCount === 1
              ? 'Auto-identified 1 unlabeled bank debit'
              : `Auto-identified ${appliedCount} unlabeled bank debits`
          );
        }
      } catch {
        pending.forEach((entry) => {
          if (entry?.id) inferredLabelKeys.delete(`${uid}:${entry.id}`);
        });
      } finally {
        inFlightInferences.delete(uid);
      }
    };

    runSmartInference();
    return () => {
      cancelled = true;
    };
  }, [uid, smartInferences]);

  const hasBankAnchor = useMemo(
    () => summary.accounts.some((a) => a.lastAvlBal !== null),
    [summary.accounts]
  );

  const syncedAccounts = useMemo(
    () =>
      summary.accounts.filter(
        (a) => a.isSpecificBank && (a.hasOpening || a.lastAvlBal !== null)
      ),
    [summary.accounts]
  );

  const toggleHidden = () => {
    setHidden((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(HIDE_BALANCE_KEY, String(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  const openSyncModal = (accountKey = 'all') => {
    setSelectedAccount(accountKey);
    if (accountKey === 'all') {
      setBalanceInput(summary.hasOpeningBalance ? String(summary.availableBalance) : '');
    } else {
      const acct = summary.accounts.find((a) => a.key === accountKey);
      setBalanceInput(acct && acct.hasOpening ? String(acct.balance) : '');
    }
    setSyncOpen(true);
  };

  const maskVal = (formatted) => (hidden ? `${currency}•••••` : formatted);

  const handleSaveSync = async (e) => {
    e.preventDefault();
    const numeric = Number(balanceInput);
    if (balanceInput === '' || !Number.isFinite(numeric) || numeric < 0) {
      toast.error('Enter a valid bank balance amount');
      return;
    }

    const txPayload = buildBalanceSyncTransaction({
      targetBalance: numeric,
      accountKey: selectedAccount,
      allTransactions,
    });

    if (!txPayload) {
      toast.success('Balance already matches!');
      setSyncOpen(false);
      return;
    }

    setSaving(true);
    try {
      await addExpense(uid, txPayload);
      toast.success('Bank balance synced! Opening + Income − Expenses now matches.');
      setSyncOpen(false);
    } catch (err) {
      toast.error(err?.message || 'Failed to sync balance');
    } finally {
      setSaving(false);
    }
  };

  const selectedAcctObj =
    selectedAccount === 'all'
      ? null
      : summary.accounts.find((a) => a.key === selectedAccount);
  const currentForSelected =
    selectedAccount === 'all'
      ? summary.availableBalance
      : selectedAcctObj?.balance || 0;
  const previewNumeric = Number(balanceInput);
  const previewDiff =
    balanceInput !== '' && Number.isFinite(previewNumeric)
      ? Math.round((previewNumeric - currentForSelected) * 100) / 100
      : null;

  const netIncomeMinusExpense = Math.round((summary.totalReceived - summary.totalSpent) * 100) / 100;
  const displayedBalance = summary.hasOpeningBalance
    ? summary.availableBalance
    : netIncomeMinusExpense;

  const headerTitle = summary.hasOpeningBalance
    ? 'Available Bank Balance'
    : netIncomeMinusExpense >= 0
      ? 'Remaining Balance'
      : 'Net Balance (Received − Spent)';

  return (
    <>
      <div className="rounded-2xl bg-gradient-to-br from-slate-900 via-slate-900 to-blue-950 text-white p-4 sm:p-5 shadow-card border border-slate-800/80">
        {/* Top Row */}
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-200">
                <Landmark className="w-3.5 h-3.5" />
                {headerTitle}
              </span>
              {hasBankAnchor && (
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                  ✓ Auto-Synced via Bank SMS
                </span>
              )}
            </div>

            <div className="flex items-baseline gap-2.5 mt-1.5">
              <p className="text-2xl sm:text-3xl font-extrabold tracking-tight tabular-nums">
                {maskVal(formatCurrency(displayedBalance, currency))}
              </p>
              <button
                type="button"
                onClick={toggleHidden}
                aria-label={hidden ? 'Show balance' : 'Hide balance'}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors"
              >
                {hidden ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={() => openSyncModal('all')}
            aria-label="Sync bank balance manually"
            title="Optional: Adjust balance manually"
            className="p-2 rounded-xl bg-white/10 hover:bg-white/20 active:scale-95 text-xs font-semibold text-slate-200 flex items-center gap-1.5 transition-all flex-shrink-0 border border-white/10"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Transparent Equation Row */}
        <div
          className={`mt-3 pt-3 border-t border-white/10 grid gap-2 text-[11px] sm:text-xs ${
            summary.hasOpeningBalance ? 'grid-cols-3' : 'grid-cols-2'
          }`}
        >
          {summary.hasOpeningBalance && (
            <div className="bg-white/5 rounded-xl px-2.5 py-1.5">
              <span className="text-slate-400 block text-[10px]">Starting</span>
              <span className="font-semibold text-white tabular-nums">
                {maskVal(formatCurrency(summary.openingBalance, currency))}
              </span>
            </div>
          )}
          <div className="bg-white/5 rounded-xl px-2.5 py-1.5">
            <span className="text-slate-400 block text-[10px]">
              {summary.hasOpeningBalance ? '+ Received' : '+ All-Time Received'}
            </span>
            <span className="font-semibold text-emerald-300 tabular-nums">
              +{maskVal(formatCurrency(summary.totalReceived, currency))}
            </span>
          </div>
          <div className="bg-white/5 rounded-xl px-2.5 py-1.5">
            <span className="text-slate-400 block text-[10px]">
              {summary.hasOpeningBalance ? '− Spent' : '− All-Time Spent'}
            </span>
            <span className="font-semibold text-rose-300 tabular-nums">
              −{maskVal(formatCurrency(summary.totalSpent, currency))}
            </span>
          </div>
        </div>

        {!compact && duplicatePairs.length > 0 && (
          <div className="mt-2.5 flex items-center justify-between gap-2 rounded-xl bg-amber-500/15 border border-amber-400/30 px-3 py-2 text-[11px] text-amber-100">
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-300 flex-shrink-0" />
              <span className="truncate">
                {duplicatePairs.length} duplicate {duplicatePairs.length === 1 ? 'entry' : 'entries'} inflating totals
                {duplicateExtraSpent > 0 ? ` (+${formatCurrency(duplicateExtraSpent, currency)} spent)` : ''}
                {duplicateExtraIncome > 0 ? ` (+${formatCurrency(duplicateExtraIncome, currency)} received)` : ''}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setDupModalOpen(true)}
              className="px-2.5 py-1 rounded-lg bg-amber-400 text-slate-950 font-bold hover:bg-amber-300 transition-colors flex-shrink-0"
            >
              Review &amp; Fix
            </button>
          </div>
        )}

        {!hasBankAnchor && (
          <p className="mt-2.5 text-[11px] text-slate-300/80 leading-relaxed">
            Auto-syncs to your exact Bank Balance automatically when your next Bank SMS arrives — no setup needed.
          </p>
        )}

        {/* Per-account breakdown pills (only synced bank accounts) */}
        {!compact && (syncedAccounts.length > 0 || summary.cashNet !== 0) && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {syncedAccounts.map((acct) => (
              <button
                key={acct.key}
                type="button"
                onClick={() =>
                  onAccountSelect ? onAccountSelect(acct) : openSyncModal(acct.key)
                }
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/10 hover:bg-white/15 text-[11px] font-medium text-slate-100 transition-colors"
                title="Synced Bank Account Balance"
              >
                <span>🏦</span>
                <span>{acct.label}:</span>
                <span className="font-bold tabular-nums">
                  {maskVal(formatCurrency(acct.balance, currency))}
                </span>
              </button>
            ))}
            {summary.cashNet !== 0 && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/5 text-[11px] text-slate-300">
                💵 Cash Net:{' '}
                <strong className="tabular-nums">
                  {maskVal(formatCurrency(summary.cashNet, currency))}
                </strong>
              </span>
            )}
          </div>
        )}
      </div>

      {/* Sync / Set Current Bank Balance Modal */}
      {syncOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/55 backdrop-blur-sm px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="sync-balance-title"
        >
          <div className="w-full max-w-sm bg-white text-gray-900 rounded-2xl shadow-2xl border border-gray-100 p-5 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 id="sync-balance-title" className="text-base font-bold text-gray-900">
                  Sync Bank Balance
                </h3>
                <p className="text-xs text-gray-500 mt-0.5">
                  Enter what your bank / PhonePe / GPay shows right now. MoneyMap aligns Opening + Income − Expenses to match it.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSyncOpen(false)}
                className="p-1.5 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-100"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveSync} className="space-y-3">
              {summary.accounts.length > 0 && (
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">
                    Account
                  </label>
                  <select
                    className="input-field text-sm py-2"
                    value={selectedAccount}
                    onChange={(e) => {
                      const val = e.target.value;
                      setSelectedAccount(val);
                      if (val === 'all') {
                        setBalanceInput(summary.hasOpeningBalance ? String(summary.availableBalance) : '');
                      } else {
                        const a = summary.accounts.find((x) => x.key === val);
                        setBalanceInput(a && a.hasOpening ? String(a.balance) : '');
                      }
                    }}
                  >
                    <option value="all">All Bank Accounts (Total)</option>
                    {summary.accounts.map((a) => (
                      <option key={a.key} value={a.key}>
                        {a.key === UNASSIGNED_ACCOUNT_KEY ? 'UPI / Other Bank' : a.label} (Current: {formatCurrency(a.balance, currency)})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">
                  Actual Available Balance ({currency})
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  placeholder="e.g. 25400"
                  className="input-field text-base font-bold tabular-nums"
                  value={balanceInput}
                  onChange={(e) => setBalanceInput(e.target.value)}
                  autoFocus
                />
              </div>

              {previewDiff !== null && Math.abs(previewDiff) >= 0.01 && (
                <div className="bg-blue-50 border border-blue-100 rounded-xl px-3 py-2 text-xs text-blue-800">
                  Will add a{' '}
                  <strong>
                    {(selectedAccount === 'all' ? !summary.hasOpeningBalance : !selectedAcctObj?.hasOpening)
                      ? 'Starting Balance'
                      : 'Balance Adjustment'}
                  </strong>{' '}
                  of <strong>{formatCurrency(Math.abs(previewDiff), currency)}</strong> so your ledger equals{' '}
                  <strong>{formatCurrency(previewNumeric, currency)}</strong>.
                </div>
              )}

              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setSyncOpen(false)}
                  className="btn-secondary flex-1 text-sm"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="btn-primary flex-1 text-sm"
                >
                  {saving ? 'Syncing...' : 'Save Balance'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Duplicate Cleanup Review Modal */}
      {dupModalOpen && duplicatePairs.length > 0 && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/55 backdrop-blur-sm px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="dup-cleanup-title"
        >
          <div className="w-full max-w-md bg-white text-gray-900 rounded-2xl shadow-2xl border border-gray-100 p-5 space-y-4 max-h-[85vh] flex flex-col">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 id="dup-cleanup-title" className="text-base font-bold text-gray-900">
                  Review Duplicate Entries ({duplicatePairs.length})
                </h3>
                <p className="text-xs text-gray-500 mt-0.5">
                  The same payment was recorded twice (for example, once from Bank SMS and once from your UPI app). Removing extras restores your accurate balance without touching real entries.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDupModalOpen(false)}
                disabled={deduping}
                className="p-1.5 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-100"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2.5 overflow-y-auto pr-1 flex-1">
              {duplicatePairs.map((pair) => {
                const keepName = pair.keeper?.counterparty || pair.keeper?.title || 'Kept entry';
                const dupName = pair.duplicate?.counterparty || pair.duplicate?.title || 'Duplicate entry';
                const amt = formatCurrency(pair.duplicate?.amount || 0, currency);
                const dateLabel = String(pair.duplicate?.date || '').slice(0, 10);
                return (
                  <div
                    key={pair.duplicate.id}
                    className="rounded-xl border border-gray-200 bg-gray-50/70 p-3 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0 text-xs space-y-0.5">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-bold text-gray-900">{amt}</span>
                        <span className="text-gray-400">·</span>
                        <span className="text-gray-500">{dateLabel}</span>
                        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">
                          {pair.reason}
                        </span>
                      </div>
                      <p className="text-gray-700 truncate">
                        <span className="text-emerald-700 font-semibold">Keep:</span> {keepName}
                        {pair.keeper?.accountHint ? ` (${pair.keeper.accountHint})` : ''}
                      </p>
                      <p className="text-gray-500 truncate">
                        <span className="text-rose-600 font-semibold">Remove:</span> {dupName}
                        {pair.duplicate?.accountHint ? ` (${pair.duplicate.accountHint})` : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={deduping}
                      onClick={() => removeDuplicatePairs([pair])}
                      className="px-2.5 py-1.5 rounded-lg bg-rose-50 text-rose-700 hover:bg-rose-100 text-xs font-semibold flex items-center gap-1 flex-shrink-0 border border-rose-200 disabled:opacity-50"
                      title="Remove duplicate copy"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Remove
                    </button>
                  </div>
                );
              })}
            </div>

            <div className="flex gap-2 pt-1 border-t border-gray-100">
              <button
                type="button"
                onClick={() => setDupModalOpen(false)}
                disabled={deduping}
                className="btn-secondary flex-1 text-sm"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deduping}
                onClick={() => removeDuplicatePairs(duplicatePairs)}
                className="btn-primary flex-1 text-sm"
              >
                {deduping ? 'Cleaning...' : `Fix All (${duplicatePairs.length})`}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
