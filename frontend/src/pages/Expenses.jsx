import { useEffect, useMemo, useState } from 'react';
import { Users, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { applyExpenseFilters, subscribeToExpenses, updateExpense } from '../lib/firestore';
import {
  CATEGORIES,
  INCOME_CATEGORIES,
  UNLABELED_PARTY_NAMES,
  formatCurrency,
  getTransactionDisplay,
} from '../lib/constants';
import {
  findNameVariantGroups,
  isOpeningBalanceEntry,
  isReconciliationEntry,
  isSelfTransferEntry,
} from '../lib/balanceEngine';
import BankBalanceCard from '../components/BankBalanceCard';
import TransactionRow from '../components/TransactionRow';
import toast from 'react-hot-toast';

const DISMISSED_NAME_GROUPS_KEY = 'moneymap_dismissed_name_groups';

function readDismissedNameGroups() {
  try {
    const raw = JSON.parse(localStorage.getItem(DISMISSED_NAME_GROUPS_KEY) || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

export default function Expenses() {
  const { user, profile, currency, updateUserProfile } = useAuth();
  const [allExpenses, setAllExpenses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [dismissedGroups, setDismissedGroups] = useState(readDismissedNameGroups);
  const [customExactNames, setCustomExactNames] = useState({});
  const [unifyingGroup, setUnifyingGroup] = useState('');
  const [filter, setFilter] = useState(() => {
    const now = new Date();
    return {
      type: 'all',
      category: 'all',
      month: now.getMonth() + 1,
      year: now.getFullYear(),
    };
  });

  useEffect(() => {
    if (!user?.uid) return undefined;
    const unsub = subscribeToExpenses(
      user.uid,
      (items) => {
        setAllExpenses(items);
        setLoading(false);
      },
      () => {
        toast.error('Failed to load transactions');
        setLoading(false);
      }
    );
    return unsub;
  }, [user?.uid]);

  const { groups: nameVariantGroups, autoAliasMap } = useMemo(
    () => findNameVariantGroups(allExpenses, profile?.nameAliases, dismissedGroups),
    [allExpenses, profile?.nameAliases, dismissedGroups]
  );

  const effectiveNameAliases = useMemo(
    () => ({ ...autoAliasMap, ...(profile?.nameAliases || {}) }),
    [autoAliasMap, profile?.nameAliases]
  );

  const handleUnifyNameGroup = async (group) => {
    if (!user?.uid || !group) return;
    const exactName = String(customExactNames[group.groupKey] ?? group.recommendedExactName).trim();
    if (!exactName) return toast.error('Enter an exact name');

    setUnifyingGroup(group.groupKey);
    try {
      const nextAliases = { ...(profile?.nameAliases || {}) };
      for (const variant of group.variants) {
        const key = variant.name.trim().toLowerCase();
        if (key && variant.name !== exactName) {
          nextAliases[key] = exactName;
        }
      }
      await updateUserProfile({ nameAliases: nextAliases });

      const targetIds = new Set(group.allTxIds);
      const matchingTxs = allExpenses.filter((t) => targetIds.has(t.id));
      for (const tx of matchingTxs) {
        const { reason: updatedReason } = getTransactionDisplay(
          { ...tx, title: exactName, counterparty: exactName, reason: '' },
          nextAliases
        );
        await updateExpense(user.uid, tx.id, {
          title: exactName,
          counterparty: exactName,
          isContact: true,
          ...(tx.reason ? { reason: updatedReason } : {}),
        });
      }
      toast.success(`Unified ${matchingTxs.length} entries to "${exactName}"`);
    } catch (err) {
      toast.error(err?.message || 'Failed to unify names');
    } finally {
      setUnifyingGroup('');
    }
  };

  const handleDismissNameGroup = (groupKey) => {
    const next = Array.from(new Set([...dismissedGroups, groupKey]));
    setDismissedGroups(next);
    try {
      localStorage.setItem(DISMISSED_NAME_GROUPS_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage errors
    }
  };

  const expenses = useMemo(
    () => applyExpenseFilters(allExpenses, filter),
    [allExpenses, filter]
  );

  const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
  const expenseSum = round2(
    expenses
      .filter((e) => e.type !== 'income' && !isOpeningBalanceEntry(e) && !isReconciliationEntry(e) && !isSelfTransferEntry(e))
      .reduce((s, e) => s + (Number(e.amount) || 0), 0)
  );
  const incomeSum = round2(
    expenses
      .filter((e) => e.type === 'income' && !isOpeningBalanceEntry(e) && !isReconciliationEntry(e) && !isSelfTransferEntry(e))
      .reduce((s, e) => s + (Number(e.amount) || 0), 0)
  );
  const yearOptions = useMemo(() => {
    const curY = new Date().getFullYear();
    const yrs = new Set([curY - 2, curY - 1, curY, curY + 1, filter.year]);
    allExpenses.forEach((e) => {
      const y = new Date(e.date).getFullYear();
      if (Number.isFinite(y) && y >= 2020) yrs.add(y);
    });
    return Array.from(yrs).sort((a, b) => a - b);
  }, [allExpenses, filter.year]);
  const months = Array.from({ length: 12 }, (_, i) => ({
    value: i + 1,
    label: new Date(2000, i).toLocaleString('en-IN', { month: 'long' }),
  }));

  const categoryOptions = filter.type === 'income'
    ? INCOME_CATEGORIES
    : filter.type === 'expense'
      ? CATEGORIES
      : { ...CATEGORIES, ...INCOME_CATEGORIES };

  return (
    <div className="space-y-4 sm:space-y-6">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold text-gray-900">Expenses & Income</h1>
        <p className="text-gray-500 text-xs sm:text-sm mt-0.5">All money sent (expenses) and money received (income)</p>
      </div>

      {/* Live Available Bank Balance (Opening + Income - Expenses) */}
      <BankBalanceCard uid={user?.uid} allTransactions={allExpenses} currency={currency} />

      {/* Type Tabs */}
      <div className="grid grid-cols-3 gap-2 bg-white p-1.5 rounded-2xl shadow-card max-w-md">
        {[
          { value: 'all', label: 'All' },
          { value: 'expense', label: '💸 Expenses' },
          { value: 'income', label: '💰 Income' },
        ].map((tab) => (
          <button
            key={tab.value}
            type="button"
            onClick={() => setFilter({ ...filter, type: tab.value, category: 'all' })}
            className={`py-2 px-3 rounded-xl text-xs sm:text-sm font-semibold transition-all ${
              filter.type === tab.value
                ? tab.value === 'income'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'bg-blue-600 text-white shadow-sm'
                : 'text-gray-600 hover:bg-gray-50'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Filters & Totals */}
      <div className="card p-3.5 sm:p-4">
        <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2.5 sm:gap-3 items-center">
          <select
            className="input-field col-span-2 sm:w-auto text-sm py-2.5"
            value={filter.category}
            onChange={(e) => setFilter({ ...filter, category: e.target.value })}
          >
            <option value="all">All Categories</option>
            {Object.entries(categoryOptions).map(([k, v]) => (
              <option key={k} value={k}>{v.icon} {v.label}</option>
            ))}
          </select>
          <select
            className="input-field col-span-1 sm:w-auto text-sm py-2.5"
            value={filter.month}
            onChange={(e) => setFilter({ ...filter, month: Number(e.target.value) })}
          >
            {months.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
          </select>
          <select
            className="input-field col-span-1 sm:w-auto text-sm py-2.5"
            value={filter.year}
            onChange={(e) => setFilter({ ...filter, year: Number(e.target.value) })}
          >
            {yearOptions.map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
          <div className="col-span-2 sm:col-span-1 sm:ml-auto flex flex-wrap items-center justify-between sm:justify-end gap-3 pt-2 sm:pt-0 border-t sm:border-t-0 border-gray-100">
            {filter.type !== 'income' && (
              <div className="text-xs sm:text-sm">
                <span className="text-gray-500">Spent: </span>
                <span className="font-bold text-gray-900 tabular-nums">{formatCurrency(expenseSum, currency)}</span>
              </div>
            )}
            {filter.type !== 'expense' && (
              <div className="text-xs sm:text-sm">
                <span className="text-gray-500">Received: </span>
                <span className="font-bold text-emerald-600 tabular-nums">+{formatCurrency(incomeSum, currency)}</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {nameVariantGroups.length > 0 && (
        <div className="rounded-2xl bg-indigo-50/90 border border-indigo-200/80 p-3.5 sm:p-4 space-y-2.5">
          <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-indigo-950">
            <Users className="w-4 h-4 text-indigo-600 flex-shrink-0" />
            <span>Same person showing under different names? Unify into one exact name:</span>
          </div>
          <div className="space-y-2">
            {nameVariantGroups.slice(0, 3).map((group) => {
              const targetName = customExactNames[group.groupKey] ?? group.recommendedExactName;
              const isBusy = unifyingGroup === group.groupKey;
              return (
                <div
                  key={group.groupKey}
                  className="bg-white rounded-xl border border-indigo-100 p-2.5 flex flex-col sm:flex-row sm:items-center gap-2 justify-between"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1 text-[11px] text-gray-600">
                      {group.variants.map((v, i) => (
                        <span key={v.norm} className="inline-flex items-center gap-1">
                          {i > 0 && <span className="text-gray-300">·</span>}
                          <button
                            type="button"
                            onClick={() =>
                              setCustomExactNames((prev) => ({ ...prev, [group.groupKey]: v.name }))
                            }
                            className={`px-1.5 py-0.5 rounded font-medium transition-colors ${
                              targetName === v.name
                                ? 'bg-indigo-100 text-indigo-800'
                                : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                            }`}
                            title="Tap to use this exact name"
                          >
                            {v.name} ({v.count})
                          </button>
                        </span>
                      ))}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] text-gray-400">Exact name:</span>
                      <input
                        type="text"
                        value={targetName}
                        onChange={(e) =>
                          setCustomExactNames((prev) => ({
                            ...prev,
                            [group.groupKey]: e.target.value,
                          }))
                        }
                        className="text-xs font-semibold text-gray-900 border border-gray-200 rounded-lg px-2 py-1 w-full sm:w-64 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                      />
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 flex-shrink-0">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleUnifyNameGroup(group)}
                      className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold disabled:opacity-50"
                    >
                      {isBusy ? 'Saving...' : `Apply (${group.allTxIds.length})`}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDismissNameGroup(group.groupKey)}
                      className="p-1.5 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-100"
                      title="Keep as separate people"
                      aria-label="Keep separate"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {loading ? (
        <div className="card flex items-center justify-center h-48">
          <div className="w-8 h-8 border-4 border-blue-600 border-t-transparent rounded-full animate-spin"></div>
        </div>
      ) : expenses.length === 0 ? (
        <div className="card text-center py-12 sm:py-16">
          <div className="text-5xl mb-4">📋</div>
          <h3 className="text-lg font-semibold text-gray-700">No transactions found</h3>
          <p className="text-gray-400 text-sm mt-1">Try changing your filters or add a new entry</p>
        </div>
      ) : (
        <div className="card p-0 overflow-hidden">
          {expenses.map((e, idx) => (
            <TransactionRow
              key={e.id}
              transaction={e}
              currency={currency}
              nameAliases={effectiveNameAliases}
              showDivider={idx < expenses.length - 1}
              onUpdateDetails={
                user?.uid
                  ? async (tx, patch) => {
                      const { applyToAll, previousName, ...txPatch } = patch || {};
                      await updateExpense(user.uid, tx.id, txPatch);

                      const prevKey = String(previousName || '').trim().toLowerCase();
                      const isGenericPrev = !prevKey || UNLABELED_PARTY_NAMES.has(prevKey);

                      if (applyToAll && txPatch.title && (!isGenericPrev || tx.vpa)) {
                        const nextAliases = { ...(profile?.nameAliases || {}) };
                        if (!isGenericPrev && prevKey !== txPatch.title.toLowerCase()) {
                          nextAliases[prevKey] = txPatch.title;
                        }
                        if (tx.vpa) {
                          nextAliases[String(tx.vpa).trim().toLowerCase()] = txPatch.title;
                        }
                        await updateUserProfile({ nameAliases: nextAliases });

                        const others = allExpenses.filter((item) => {
                          if (!item || item.id === tx.id) return false;
                          const itemName = String(item.counterparty || item.title || '').trim().toLowerCase();
                          const samePrev = !isGenericPrev && prevKey && itemName === prevKey;
                          const sameVpa = tx.vpa && item.vpa && item.vpa.toLowerCase() === tx.vpa.toLowerCase();
                          return samePrev || sameVpa;
                        });
                        await updateExpense(user.uid, tx.id, { isContact: true });
                        for (const item of others) {
                          const { reason: refreshedReason } = getTransactionDisplay(
                            { ...item, title: txPatch.title, counterparty: txPatch.title, reason: '' },
                            nextAliases
                          );
                          await updateExpense(user.uid, item.id, {
                            title: txPatch.title,
                            counterparty: txPatch.title,
                            isContact: true,
                            ...(item.reason ? { reason: refreshedReason } : {}),
                          });
                        }
                        toast.success(`Updated exact name for ${others.length + 1} matching entries`);
                      } else {
                        toast.success('Updated transaction details');
                      }
                    }
                  : undefined
              }
            />
          ))}
        </div>
      )}
    </div>
  );
}
