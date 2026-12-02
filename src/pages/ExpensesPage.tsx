import { useMemo, useState } from 'react';
import {
  Calendar,
  Car,
  Check,
  Download,
  Edit3,
  FileSpreadsheet,
  FileText,
  Info,
  Package,
  Pause,
  Play,
  Plus,
  Receipt,
  Repeat,
  Search,
  Trash2,
  Zap,
} from 'lucide-react';
import { ConfirmModal } from '@/components/ui/ConfirmModal';
import { EmptyState } from '@/components/ui/EmptyState';
import { Modal } from '@/components/ui/Modal';
import { StatusPill } from '@/components/ui/StatusPill';
import { buildCsv, buildHmrcTaxYearSummary, triggerFileDownload } from '@/lib/csv';
import {
  addDaysIso,
  formatUkDate,
  formatUkShortDate,
  getUkTaxYearRange,
  listUkTaxYears,
  todayIso,
} from '@/lib/dates';
import {
  calcMileageExpensePence,
  calcNetSaleRevenuePence,
  calcOrderProfitPence,
  calcSalePromotionCostPence,
  calcUnrecoveredReturnCostPence,
  formatGBP,
  formatPercent,
  fromPence,
  isCompletedSale,
  isRefundedOrder,
  toPence,
} from '@/lib/money';
import { ExpenseFormSchema } from '@/lib/schemas';
import { useStockFlowStore } from '@/store/useStockFlowStore';
import type { ExpenseRecord } from '@/types/domain';

type PeriodMode = 'tax-year' | 'all' | 'custom';

const EXPENSE_CATEGORIES = [
  'Packaging',
  'Postage',
  'Mileage',
  'Storage',
  'Supplies',
  'Software & Tools',
  'Cleaning & Repairs',
  'Photography',
  'Other',
];

const UK_QUICK_PRESETS: Array<{ label: string; name: string; category: string; amount: number }> = [
  { label: 'Poly mailers (£12.99)', name: 'Poly Mailers Pack', category: 'Packaging', amount: 12.99 },
  { label: 'Thermal labels (£9.49)', name: 'Thermal Shipping Labels', category: 'Packaging', amount: 9.49 },
  { label: 'Packing tape (£6.50)', name: 'Parcel Packing Tape', category: 'Packaging', amount: 6.5 },
  { label: 'Royal Mail postage (£3.39)', name: 'Royal Mail Tracked 48 Postage', category: 'Postage', amount: 3.39 },
];

interface ExpenseFormState {
  id: string | null;
  date: string;
  name: string;
  category: string;
  amount: string;
  notes: string;
  mileageMiles: string;
}

function emptyExpenseForm(): ExpenseFormState {
  return {
    id: null,
    date: todayIso(),
    name: '',
    category: 'Packaging',
    amount: '',
    notes: '',
    mileageMiles: '',
  };
}

interface RecurringFormState {
  name: string;
  category: string;
  amount: string;
  dayOfMonth: string;
  notes: string;
}

function emptyRecurringForm(): RecurringFormState {
  return {
    name: '',
    category: 'Packaging',
    amount: '',
    dayOfMonth: '1',
    notes: '',
  };
}

export function ExpensesPage() {
  const db = useStockFlowStore((s) => s.db);
  const addExpense = useStockFlowStore((s) => s.addExpense);
  const updateExpense = useStockFlowStore((s) => s.updateExpense);
  const deleteExpense = useStockFlowStore((s) => s.deleteExpense);
  const addRecurringExpense = useStockFlowStore((s) => s.addRecurringExpense);
  const toggleRecurringExpense = useStockFlowStore((s) => s.toggleRecurringExpense);
  const deleteRecurringExpense = useStockFlowStore((s) => s.deleteRecurringExpense);
  const logDueRecurringExpenses = useStockFlowStore((s) => s.logDueRecurringExpenses);
  const pushToast = useStockFlowStore((s) => s.pushToast);

  const today = todayIso();
  const currentMonthIso = today.slice(0, 7);
  const ukTaxYears = useMemo(() => listUkTaxYears(today, 3), [today]);

  // Period filter state (defaults to current UK Tax Year)
  const [periodMode, setPeriodMode] = useState<PeriodMode>('tax-year');
  const [selectedTaxYearStart, setSelectedTaxYearStart] = useState<number>(ukTaxYears[0]!.startYear);
  const [customStart, setCustomStart] = useState<string>(addDaysIso(today, -89));
  const [customEnd, setCustomEnd] = useState<string>(today);

  // Ledger table search & category filter
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');

  // Quick Mileage Calculator
  const [milesInput, setMilesInput] = useState('');
  const [mileageNote, setMileageNote] = useState('');

  // Add/Edit Expense Modal
  const [expenseModalOpen, setExpenseModalOpen] = useState(false);
  const [expenseForm, setExpenseForm] = useState<ExpenseFormState>(() => emptyExpenseForm());
  const [expenseError, setExpenseError] = useState<string | null>(null);

  // Add Recurring Template Modal
  const [recurringModalOpen, setRecurringModalOpen] = useState(false);
  const [recurringForm, setRecurringForm] = useState<RecurringFormState>(() =>
    emptyRecurringForm(),
  );

  // HMRC Tax Year Pack Modal
  const [hmrcModalOpen, setHmrcModalOpen] = useState(false);

  // Confirm delete modal
  const [confirmState, setConfirmState] = useState<{
    title: string;
    message: string;
    onConfirm: () => void;
  } | null>(null);

  // Active tax year info (always valid for HMRC Pack export)
  const activeTaxYear = useMemo(
    () => getUkTaxYearRange(selectedTaxYearStart),
    [selectedTaxYearStart],
  );

  // Active date window
  const dateWindow = useMemo(() => {
    if (periodMode === 'all') {
      return { start: null as string | null, end: null as string | null, label: 'All time' };
    }
    if (periodMode === 'custom') {
      const s = customStart <= customEnd ? customStart : customEnd;
      const e = customStart <= customEnd ? customEnd : customStart;
      return {
        start: s,
        end: e,
        label: `${formatUkShortDate(s)} – ${formatUkShortDate(e)}`,
      };
    }
    return {
      start: activeTaxYear.startDate,
      end: activeTaxYear.endDate,
      label: `UK Tax Year ${activeTaxYear.label} (6 Apr – 5 Apr)`,
    };
  }, [periodMode, activeTaxYear, customStart, customEnd]);

  const inRange = (d: string | null | undefined): boolean => {
    if (!d) return false;
    if (dateWindow.start && d < dateWindow.start) return false;
    if (dateWindow.end && d > dateWindow.end) return false;
    return true;
  };

  // Period breakdown & KPIs
  const metrics = useMemo(() => {
    const periodOrders = db.orders.filter((o) => isCompletedSale(o) && inRange(o.date));
    const periodExpenses = db.expenses.filter((e) => inRange(e.date));

    let grossSalesPence = 0;
    let netRevenuePence = 0;
    let refundsPence = 0;
    let cogsPence = 0;
    let netFeesPence = 0;
    let promoPence = 0;
    let sellerPostagePence = 0;
    let returnLossPence = 0;
    let orderProfitPence = 0;
    let uncostedSalesCount = 0;

    for (const order of periodOrders) {
      const salePence = toPence(order.sale) ?? 0;
      if (isRefundedOrder(order)) {
        grossSalesPence += salePence;
        refundsPence += salePence;
        returnLossPence += calcUnrecoveredReturnCostPence(order);
        continue;
      }
      const partialRefPence = Math.min(salePence, toPence(order.refundAmount) ?? 0);
      grossSalesPence += salePence;
      refundsPence += partialRefPence;
      netRevenuePence += calcNetSaleRevenuePence(order);
      cogsPence += toPence(order.cost) ?? 0;
      netFeesPence += Math.max(0, (toPence(order.fees) ?? 0) - (toPence(order.feeRefund) ?? 0));
      promoPence += calcSalePromotionCostPence(order) ?? 0;
      sellerPostagePence += (toPence(order.postage) ?? 0) + (toPence(order.returnPostage) ?? 0);

      const p = calcOrderProfitPence(order);
      if (p !== null) {
        orderProfitPence += p;
      } else {
        uncostedSalesCount += 1;
      }
    }

    const generalExpensesPence = periodExpenses.reduce(
      (sum, e) => sum + (toPence(e.amount) ?? 0),
      0,
    );
    const postageAndReturnsPence = sellerPostagePence + returnLossPence;
    const totalRecordedCostsPence =
      cogsPence + netFeesPence + promoPence + postageAndReturnsPence + generalExpensesPence;
    const netProfitPence = orderProfitPence - returnLossPence - generalExpensesPence;

    // Stock Purchases Cash Flow in period
    const stockPurchasesInvPence = db.inventory
      .filter((i) => !i.wholesaleBundleId && inRange(i.purchaseDate ?? i.added))
      .reduce((sum, i) => sum + (toPence(i.buyCost) ?? 0), 0);
    const stockPurchasesIncomingPence = db.incomingOrders
      .filter(
        (i) => i.status === 'Arriving' && inRange(i.purchaseDate ?? i.createdAt?.slice(0, 10)),
      )
      .reduce((sum, i) => sum + (toPence(i.buyCost) ?? 0), 0);
    const stockPurchasesBundlesPence = db.wholesaleBundles
      .filter((b) => !b.deletedAt && inRange(b.purchaseDate ?? b.createdAt?.slice(0, 10)))
      .reduce((sum, b) => sum + (toPence(b.totalCost) ?? 0), 0);
    const stockPurchasesCashFlowPence =
      stockPurchasesInvPence + stockPurchasesIncomingPence + stockPurchasesBundlesPence;

    // Current Inventory Held (on-hand + incoming)
    const onHandHeldPence = db.inventory
      .filter((i) => i.status === 'In stock' || i.status === 'Listed')
      .reduce((sum, i) => sum + (toPence(i.buyCost) ?? 0), 0);
    const incomingHeldPence =
      db.incomingOrders
        .filter((i) => i.status === 'Arriving')
        .reduce((sum, i) => sum + (toPence(i.buyCost) ?? 0), 0) +
      db.wholesaleBundles
        .filter((b) => !b.deletedAt && b.status === 'Arriving')
        .reduce((sum, b) => sum + (toPence(b.totalCost) ?? 0), 0);
    const inventoryHeldPence = onHandHeldPence + incomingHeldPence;

    return {
      periodExpenses,
      grossSalesPence,
      netRevenuePence,
      refundsPence,
      cogsPence,
      netFeesPence,
      promoPence,
      sellerPostagePence,
      returnLossPence,
      postageAndReturnsPence,
      generalExpensesPence,
      totalRecordedCostsPence,
      netProfitPence,
      uncostedSalesCount,
      stockPurchasesCashFlowPence,
      inventoryHeldPence,
    };
  }, [db.orders, db.expenses, db.inventory, db.incomingOrders, db.wholesaleBundles, dateWindow]);

  // Filtered ledger table
  const filteredExpenses = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return metrics.periodExpenses
      .filter((exp) => {
        if (categoryFilter !== 'all' && exp.category !== categoryFilter) return false;
        if (q) {
          const hay = `${exp.name} ${exp.category} ${exp.notes ?? ''} ${exp.date}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [metrics.periodExpenses, categoryFilter, searchQuery]);

  // Recurring templates & due count for current month
  const recurringTemplates = db.settings.recurringExpenses ?? [];
  const dueRecurringCount = useMemo(
    () =>
      recurringTemplates.filter((t) => t.active && t.lastAppliedMonth !== currentMonthIso).length,
    [recurringTemplates, currentMonthIso],
  );

  // HMRC Trading Allowance (£1,000 gross trading income)
  const allowanceThresholdPence = 100_000; // £1,000.00
  const allowancePct = Math.min(100, (metrics.grossSalesPence / allowanceThresholdPence) * 100);
  const aboveAllowance = metrics.grossSalesPence > allowanceThresholdPence;

  // HMRC Pack data
  const hmrcPack = useMemo(
    () => buildHmrcTaxYearSummary(activeTaxYear, db.orders, db.expenses),
    [activeTaxYear, db.orders, db.expenses],
  );

  // Mileage preview
  const milesNum = Number(milesInput);
  const mileagePence = Number.isFinite(milesNum) && milesNum > 0 ? calcMileageExpensePence(milesNum) : 0;

  // Handlers
  const handleQuickPreset = (preset: (typeof UK_QUICK_PRESETS)[number]) => {
    addExpense({
      date: today,
      name: preset.name,
      category: preset.category,
      amount: preset.amount,
      notes: 'Quick UK preset',
    });
    pushToast({
      type: 'success',
      message: `Logged "${preset.name}" (${formatGBP(preset.amount)}).`,
    });
  };

  const handleLogMileage = () => {
    if (!Number.isFinite(milesNum) || milesNum <= 0) {
      pushToast({ type: 'error', message: 'Enter business miles greater than 0.' });
      return;
    }
    const gbp = fromPence(mileagePence);
    addExpense({
      date: today,
      name: mileageNote.trim()
        ? `Business Mileage · ${mileageNote.trim()} (${milesNum} mi @ 45p)`
        : `Business Mileage (${milesNum} mi @ 45p/mi)`,
      category: 'Mileage',
      amount: gbp,
      mileageMiles: milesNum,
      notes: 'HMRC 45p/mile approved rate',
    });
    pushToast({
      type: 'success',
      message: `Logged ${milesNum} miles (${formatGBP(gbp)}) @ 45p/mile.`,
    });
    setMilesInput('');
    setMileageNote('');
  };

  const openAddExpense = () => {
    setExpenseForm(emptyExpenseForm());
    setExpenseError(null);
    setExpenseModalOpen(true);
  };

  const openEditExpense = (exp: ExpenseRecord) => {
    setExpenseForm({
      id: exp.id,
      date: exp.date,
      name: exp.name,
      category: exp.category,
      amount: String(exp.amount),
      notes: exp.notes ?? '',
      mileageMiles: exp.mileageMiles ? String(exp.mileageMiles) : '',
    });
    setExpenseError(null);
    setExpenseModalOpen(true);
  };

  const handleSaveExpense = () => {
    const parsed = ExpenseFormSchema.safeParse({
      date: expenseForm.date,
      name: expenseForm.name,
      category: expenseForm.category,
      amount: Number(expenseForm.amount),
      notes: expenseForm.notes,
      mileageMiles:
        expenseForm.mileageMiles.trim() === '' ? null : Number(expenseForm.mileageMiles),
    });

    if (!parsed.success) {
      setExpenseError(parsed.error.issues[0]?.message ?? 'Please check the expense fields.');
      return;
    }

    const v = parsed.data;
    if (expenseForm.id) {
      updateExpense(expenseForm.id, {
        date: v.date,
        name: v.name,
        category: v.category,
        amount: Math.round(v.amount * 100) / 100,
        notes: v.notes || undefined,
        mileageMiles: v.mileageMiles ?? null,
      });
      pushToast({ type: 'success', message: `Updated expense "${v.name}".` });
    } else {
      addExpense({
        date: v.date,
        name: v.name,
        category: v.category,
        amount: Math.round(v.amount * 100) / 100,
        notes: v.notes || undefined,
        mileageMiles: v.mileageMiles ?? null,
      });
      pushToast({ type: 'success', message: `Logged expense "${v.name}".` });
    }
    setExpenseModalOpen(false);
  };

  const handleSaveRecurring = () => {
    const name = recurringForm.name.trim();
    const amt = Number(recurringForm.amount);
    const day = Number(recurringForm.dayOfMonth);
    if (!name) {
      pushToast({ type: 'error', message: 'Template name is required.' });
      return;
    }
    if (!Number.isFinite(amt) || amt <= 0) {
      pushToast({ type: 'error', message: 'Enter an amount greater than £0.' });
      return;
    }
    if (!Number.isInteger(day) || day < 1 || day > 28) {
      pushToast({ type: 'error', message: 'Day of month must be between 1 and 28.' });
      return;
    }
    addRecurringExpense({
      name,
      category: recurringForm.category,
      amount: Math.round(amt * 100) / 100,
      dayOfMonth: day,
      notes: recurringForm.notes.trim() || undefined,
      active: true,
      lastAppliedMonth: null,
    });
    setRecurringModalOpen(false);
  };

  const handleDownloadHmrcCsv = () => {
    const slug = activeTaxYear.label.replace('/', '-');
    const csv =
      hmrcPack.csvRows.length > 0
        ? buildCsv(hmrcPack.csvRows)
        : buildCsv([
            {
              RecordType: 'Info',
              Date: activeTaxYear.startDate,
              Description: `No sales or expenses recorded for UK Tax Year ${activeTaxYear.label}`,
            },
          ]);
    triggerFileDownload(
      `stockflow-hmrc-${slug}-ledger.csv`,
      csv,
      'text/csv;charset=utf-8',
    );
    pushToast({
      type: 'success',
      message: `Downloaded HMRC ${activeTaxYear.label} CSV ledger (${hmrcPack.csvRows.length} rows).`,
    });
  };

  const handleDownloadHmrcSummaryTxt = () => {
    const slug = activeTaxYear.label.replace('/', '-');
    triggerFileDownload(
      `stockflow-hmrc-${slug}-pnl-summary.txt`,
      hmrcPack.summaryText,
      'text/plain;charset=utf-8',
    );
    pushToast({
      type: 'success',
      message: `Downloaded HMRC ${activeTaxYear.label} P&L summary.`,
    });
  };

  const handleOpenHmrcPack = () => {
    setHmrcModalOpen(true);
  };

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-5 pb-10">
      {/* Header */}
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="sf-eyebrow">UK Self-Assessment &amp; Operating Ledger</p>
          <h2 className="mt-1 text-2xl font-extrabold tracking-tight sm:text-3xl">
            Expenses &amp; <span className="sf-serif font-normal">tax year pack</span>
          </h2>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={openAddExpense} className="sf-btn sf-btn-primary">
            <Plus size={16} />
            Add expense
          </button>
          <button type="button" onClick={handleOpenHmrcPack} className="sf-btn">
            <FileSpreadsheet size={15} />
            HMRC Tax Year Pack
          </button>
        </div>
      </header>

      {/* UK Tax Year Filter Strip (6 April – 5 April) */}
      <section className="sf-card flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="UK Tax Year filter">
            {ukTaxYears.map((ty) => {
              const active = periodMode === 'tax-year' && selectedTaxYearStart === ty.startYear;
              return (
                <button
                  key={ty.startYear}
                  type="button"
                  onClick={() => {
                    setPeriodMode('tax-year');
                    setSelectedTaxYearStart(ty.startYear);
                  }}
                  aria-pressed={active}
                  className="min-h-[44px] rounded-xl border px-3.5 text-xs font-semibold transition lg:min-h-[38px]"
                  style={{
                    background: active ? 'var(--sf-accent-tint)' : 'var(--sf-panel-dim)',
                    borderColor: active ? 'var(--sf-accent)' : 'var(--sf-line)',
                    color: active ? 'var(--sf-accent-deep)' : 'var(--sf-muted)',
                  }}
                >
                  UK TY {ty.label}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setPeriodMode('all')}
              aria-pressed={periodMode === 'all'}
              className="min-h-[44px] rounded-xl border px-3.5 text-xs font-semibold transition lg:min-h-[38px]"
              style={{
                background: periodMode === 'all' ? 'var(--sf-accent-tint)' : 'var(--sf-panel-dim)',
                borderColor: periodMode === 'all' ? 'var(--sf-accent)' : 'var(--sf-line)',
                color: periodMode === 'all' ? 'var(--sf-accent-deep)' : 'var(--sf-muted)',
              }}
            >
              All time
            </button>
            <button
              type="button"
              onClick={() => setPeriodMode('custom')}
              aria-pressed={periodMode === 'custom'}
              className="min-h-[44px] rounded-xl border px-3.5 text-xs font-semibold transition lg:min-h-[38px]"
              style={{
                background:
                  periodMode === 'custom' ? 'var(--sf-accent-tint)' : 'var(--sf-panel-dim)',
                borderColor: periodMode === 'custom' ? 'var(--sf-accent)' : 'var(--sf-line)',
                color: periodMode === 'custom' ? 'var(--sf-accent-deep)' : 'var(--sf-muted)',
              }}
            >
              Custom
            </button>
          </div>

          <span className="text-xs font-semibold" style={{ color: 'var(--sf-muted)' }}>
            {dateWindow.label}
          </span>
        </div>

        {periodMode === 'custom' && (
          <div className="flex flex-wrap items-center gap-3 border-t pt-3" style={{ borderColor: 'var(--sf-line-soft)' }}>
            <label className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--sf-muted)' }}>
              <Calendar size={14} />
              From
              <input
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="sf-input text-xs"
                style={{ width: 'auto' }}
              />
            </label>
            <label className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--sf-muted)' }}>
              To
              <input
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="sf-input text-xs"
                style={{ width: 'auto' }}
              />
            </label>
          </div>
        )}
      </section>

      {/* 1-Tap UK Quick Expense Presets + Mileage @ 45p/mile Calculator */}
      <section className="sf-card p-5" aria-label="UK Quick Expense Presets">
        <div className="mb-3 flex items-center gap-2">
          <Zap size={15} style={{ color: 'var(--sf-accent)' }} />
          <h2 className="text-sm font-bold">1-Tap UK Quick Expense Presets</h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {UK_QUICK_PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              onClick={() => handleQuickPreset(preset)}
              className="sf-btn sf-btn-sm"
            >
              <Plus size={14} style={{ color: 'var(--sf-accent)' }} />
              {preset.label}
            </button>
          ))}
        </div>

        {/* Mileage @ 45p/mile quick calculator */}
        <div
          className="mt-4 flex flex-col gap-3 rounded-xl border p-3.5 lg:flex-row lg:items-end"
          style={{ background: 'var(--sf-panel-dim)', borderColor: 'var(--sf-line)' }}
        >
          <div className="flex items-center gap-2 lg:mb-2.5 lg:w-52">
            <Car size={17} style={{ color: 'var(--sf-accent)' }} />
            <div>
              <div className="text-xs font-bold">Mileage @ 45p/mile</div>
              <div className="text-[11px]" style={{ color: 'var(--sf-muted)' }}>
                HMRC approved rate
              </div>
            </div>
          </div>

          <div className="grid flex-1 grid-cols-1 gap-2.5 sm:grid-cols-3">
            <div>
              <label className="sf-label" htmlFor="quick-miles">
                Miles driven
              </label>
              <input
                id="quick-miles"
                type="number"
                min="0"
                step="0.5"
                placeholder="e.g. 14"
                value={milesInput}
                onChange={(e) => setMilesInput(e.target.value)}
                className="sf-input sf-mono"
              />
            </div>
            <div>
              <label className="sf-label" htmlFor="quick-miles-note">
                Trip note (optional)
              </label>
              <input
                id="quick-miles-note"
                type="text"
                placeholder="e.g. Post Office & charity run"
                value={mileageNote}
                onChange={(e) => setMileageNote(e.target.value)}
                className="sf-input"
              />
            </div>
            <div className="flex items-end gap-2">
              <button
                type="button"
                onClick={handleLogMileage}
                disabled={mileagePence <= 0}
                className="sf-btn sf-btn-primary w-full"
              >
                <Check size={15} />
                Log {mileagePence > 0 ? formatGBP(fromPence(mileagePence)) : 'mileage'}
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Summary KPI Grid + HMRC £1,000 Trading Allowance Widget */}
      <section className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:col-span-8">
          <div className="sf-card flex flex-col justify-between p-5">
            <span className="sf-eyebrow">Total Recorded Costs</span>
            <div className="sf-mono mt-2 text-2xl font-extrabold">
              {formatGBP(fromPence(metrics.totalRecordedCostsPence))}
            </div>
            <span className="mt-1 text-xs" style={{ color: 'var(--sf-muted)' }}>
              COGS + fees + postage + promos + expenses
            </span>
          </div>

          <div className="sf-card flex flex-col justify-between p-5">
            <span className="sf-eyebrow">Stock Purchases (Cash Flow)</span>
            <div className="sf-mono mt-2 text-2xl font-extrabold">
              {formatGBP(fromPence(metrics.stockPurchasesCashFlowPence))}
            </div>
            <span className="mt-1 text-xs" style={{ color: 'var(--sf-muted)' }}>
              Inventory &amp; wholesale bought in period
            </span>
          </div>

          <div className="sf-card flex flex-col justify-between p-5">
            <span className="sf-eyebrow">Net Profit</span>
            <div
              className="sf-mono mt-2 text-2xl font-extrabold"
              style={{
                color: metrics.netProfitPence >= 0 ? 'var(--sf-success)' : 'var(--sf-danger)',
              }}
            >
              {formatGBP(fromPence(metrics.netProfitPence))}
            </div>
            <span className="mt-1 text-xs" style={{ color: 'var(--sf-muted)' }}>
              From {formatGBP(fromPence(metrics.netRevenuePence))} net trading revenue
              {metrics.uncostedSalesCount > 0 && (
                <span style={{ color: 'var(--sf-warning)' }}>
                  {' '}
                  · {metrics.uncostedSalesCount} uncosted{' '}
                  {metrics.uncostedSalesCount === 1 ? 'sale' : 'sales'} excluded from profit
                </span>
              )}
            </span>
          </div>

          <div className="sf-card flex flex-col justify-between p-5">
            <span className="sf-eyebrow">Inventory Held</span>
            <div className="sf-mono mt-2 text-2xl font-extrabold">
              {formatGBP(fromPence(metrics.inventoryHeldPence))}
            </div>
            <span className="mt-1 text-xs" style={{ color: 'var(--sf-muted)' }}>
              Active on-hand &amp; incoming cost basis
            </span>
          </div>
        </div>

        {/* HMRC £1,000 Trading Allowance Informational Widget */}
        <aside className="sf-card flex flex-col justify-between p-5 xl:col-span-4">
          <div>
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Info size={15} style={{ color: 'var(--sf-info)' }} />
                <span className="sf-eyebrow">HMRC £1,000 Trading Allowance</span>
              </div>
              <StatusPill tone={aboveAllowance ? 'warning' : 'success'}>
                {aboveAllowance ? 'Above £1,000' : 'Within £1,000'}
              </StatusPill>
            </div>

            <div className="mt-3 flex items-baseline justify-between">
              <span className="sf-mono text-2xl font-extrabold">
                {formatGBP(fromPence(metrics.grossSalesPence))}
              </span>
              <span className="sf-mono text-xs font-semibold" style={{ color: 'var(--sf-muted)' }}>
                / £1,000.00 gross
              </span>
            </div>

            <div
              className="mt-2 h-2.5 w-full overflow-hidden rounded-full"
              style={{ background: 'var(--sf-track)' }}
            >
              <div
                className="h-full rounded-full transition-all duration-300"
                style={{
                  width: `${allowancePct}%`,
                  background: aboveAllowance ? 'var(--sf-warning)' : 'var(--sf-success)',
                }}
              />
            </div>

            <p className="mt-3 text-xs leading-relaxed" style={{ color: 'var(--sf-muted)' }}>
              {aboveAllowance
                ? `Gross trading income is ${formatGBP(fromPence(metrics.grossSalesPence - allowanceThresholdPence))} over the £1,000 UK trading allowance. Track allowable costs below or claim the £1,000 flat allowance on Self Assessment.`
                : `You have ${formatGBP(fromPence(allowanceThresholdPence - metrics.grossSalesPence))} remaining under the £1,000 gross trading income allowance (${formatPercent(allowancePct, 0)} used).`}
            </p>
          </div>

          <p
            className="mt-3 border-t pt-2.5 text-[11px]"
            style={{ borderColor: 'var(--sf-line-soft)', color: 'var(--sf-subtle)' }}
          >
            Informational indicator only (applies to gross trading income per UK tax year, 6 Apr–5
            Apr). Confirm obligations with HMRC or your accountant.
          </p>
        </aside>
      </section>

      {/* Recorded Cost Breakdown Table + Recurring Monthly Expenses Panel */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* Recorded Cost Breakdown Table */}
        <section className="sf-card overflow-hidden xl:col-span-6">
          <div className="border-b px-5 py-4" style={{ borderColor: 'var(--sf-line)' }}>
            <div className="flex items-center gap-2">
              <Receipt size={16} style={{ color: 'var(--sf-accent)' }} />
              <h2 className="text-base font-bold">Recorded Cost Breakdown</h2>
            </div>
            <p className="mt-0.5 text-xs" style={{ color: 'var(--sf-muted)' }}>
              Allowable trading costs for {dateWindow.label}
            </p>
          </div>

          <div className="sf-table-wrap">
            <table className="sf-table">
              <thead>
                <tr>
                  <th>Cost Category</th>
                  <th className="text-right">Amount</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Cost of Goods Sold (COGS)</td>
                  <td className="sf-mono whitespace-nowrap text-right font-semibold">
                    {formatGBP(fromPence(metrics.cogsPence))}
                  </td>
                </tr>
                <tr>
                  <td>Net marketplace fees</td>
                  <td className="sf-mono whitespace-nowrap text-right font-semibold">
                    {formatGBP(fromPence(metrics.netFeesPence))}
                  </td>
                </tr>
                <tr>
                  <td>Bump &amp; promotion costs</td>
                  <td className="sf-mono whitespace-nowrap text-right font-semibold">
                    {formatGBP(fromPence(metrics.promoPence))}
                  </td>
                </tr>
                <tr>
                  <td>
                    Seller postage &amp; returns
                    {metrics.returnLossPence > 0 && (
                      <span className="ml-1.5 text-xs" style={{ color: 'var(--sf-muted)' }}>
                        (incl. {formatGBP(fromPence(metrics.returnLossPence))} return losses)
                      </span>
                    )}
                  </td>
                  <td className="sf-mono whitespace-nowrap text-right font-semibold">
                    {formatGBP(fromPence(metrics.postageAndReturnsPence))}
                  </td>
                </tr>
                <tr>
                  <td>General business expenses ({metrics.periodExpenses.length})</td>
                  <td className="sf-mono whitespace-nowrap text-right font-semibold">
                    {formatGBP(fromPence(metrics.generalExpensesPence))}
                  </td>
                </tr>
                <tr style={{ background: 'var(--sf-panel-dim)' }}>
                  <td className="font-bold">Total recorded costs</td>
                  <td className="sf-mono whitespace-nowrap text-right text-base font-extrabold">
                    {formatGBP(fromPence(metrics.totalRecordedCostsPence))}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <div
            className="border-t px-5 py-3 text-xs"
            style={{
              borderColor: 'var(--sf-line)',
              background: 'var(--sf-panel-dim)',
              color: 'var(--sf-muted)',
            }}
          >
            <strong>Refunds note:</strong>{' '}
            {metrics.refundsPence > 0
              ? `${formatGBP(fromPence(metrics.refundsPence))} in customer refunds were deducted from gross sales (${formatGBP(fromPence(metrics.grossSalesPence))}) to arrive at net trading revenue (${formatGBP(fromPence(metrics.netRevenuePence))}).`
              : 'No customer refunds recorded in this period.'}
          </div>
        </section>

        {/* Recurring Monthly Expenses Panel */}
        <section className="sf-card flex flex-col justify-between overflow-hidden xl:col-span-6">
          <div>
            <div
              className="flex flex-wrap items-center justify-between gap-2 border-b px-5 py-4"
              style={{ borderColor: 'var(--sf-line)' }}
            >
              <div>
                <div className="flex items-center gap-2">
                  <Repeat size={16} style={{ color: 'var(--sf-accent)' }} />
                  <h2 className="text-base font-bold">Recurring Monthly Expenses</h2>
                </div>
                <p className="mt-0.5 text-xs" style={{ color: 'var(--sf-muted)' }}>
                  Templates for subscriptions, storage &amp; regular packaging restocks
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const count = logDueRecurringExpenses(currentMonthIso);
                    if (count === 0) {
                      pushToast({
                        type: 'info',
                        message: `All active recurring expenses are already logged for ${currentMonthIso}.`,
                      });
                    }
                  }}
                  className="sf-btn sf-btn-primary sf-btn-sm"
                >
                  <Check size={14} />
                  Log due recurring ({dueRecurringCount})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRecurringForm(emptyRecurringForm());
                    setRecurringModalOpen(true);
                  }}
                  className="sf-btn sf-btn-sm"
                >
                  <Plus size={14} />
                  Add template
                </button>
              </div>
            </div>

            <div className="p-4">
              {recurringTemplates.length === 0 ? (
                <EmptyState
                  icon={<Repeat size={20} />}
                  title="No recurring templates yet"
                  description="Add monthly packaging restocks, wardrobe storage, or tool subscriptions to log them in one tap each month."
                  action={
                    <button
                      type="button"
                      onClick={() => {
                        setRecurringForm(emptyRecurringForm());
                        setRecurringModalOpen(true);
                      }}
                      className="sf-btn sf-btn-sm"
                    >
                      <Plus size={14} />
                      Add first template
                    </button>
                  }
                />
              ) : (
                <div className="flex flex-col gap-2">
                  {recurringTemplates.map((tpl) => {
                    const isLoggedThisMonth = tpl.lastAppliedMonth === currentMonthIso;
                    return (
                      <div
                        key={tpl.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5"
                        style={{
                          background: 'var(--sf-panel-dim)',
                          borderColor: 'var(--sf-line)',
                          opacity: tpl.active ? 1 : 0.65,
                        }}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold">{tpl.name}</span>
                            <StatusPill tone="neutral">{tpl.category}</StatusPill>
                            {tpl.active ? (
                              <StatusPill tone={isLoggedThisMonth ? 'success' : 'warning'}>
                                {isLoggedThisMonth
                                  ? `Logged ${currentMonthIso}`
                                  : `Due day ${tpl.dayOfMonth}`}
                              </StatusPill>
                            ) : (
                              <StatusPill tone="neutral">Paused</StatusPill>
                            )}
                          </div>
                          <div className="mt-0.5 text-xs" style={{ color: 'var(--sf-muted)' }}>
                            Day {tpl.dayOfMonth} of each month
                            {tpl.notes ? ` · ${tpl.notes}` : ''}
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <span className="sf-mono text-sm font-bold">
                            {formatGBP(tpl.amount)}
                          </span>
                          <button
                            type="button"
                            onClick={() => toggleRecurringExpense(tpl.id)}
                            aria-label={tpl.active ? `Pause ${tpl.name}` : `Resume ${tpl.name}`}
                            className="sf-btn sf-btn-sm"
                            style={{ paddingLeft: 10, paddingRight: 10 }}
                          >
                            {tpl.active ? <Pause size={14} /> : <Play size={14} />}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmState({
                                title: 'Delete recurring template?',
                                message: `Remove recurring template "${tpl.name}"? Past logged expenses will stay in your ledger.`,
                                onConfirm: () => deleteRecurringExpense(tpl.id),
                              })
                            }
                            aria-label={`Delete ${tpl.name}`}
                            className="sf-btn sf-btn-danger sf-btn-sm"
                            style={{ paddingLeft: 10, paddingRight: 10 }}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </section>
      </div>

      {/* Expenses Ledger Table */}
      <section className="sf-card overflow-hidden">
        <div
          className="flex flex-col gap-3 border-b p-4 md:flex-row md:items-center md:justify-between"
          style={{ borderColor: 'var(--sf-line)' }}
        >
          <div>
            <h2 className="text-base font-bold">Expenses Ledger</h2>
            <p className="text-xs" style={{ color: 'var(--sf-muted)' }}>
              {filteredExpenses.length}{' '}
              {filteredExpenses.length === 1 ? 'record' : 'records'} · Total{' '}
              <span className="sf-mono font-semibold">
                {formatGBP(
                  fromPence(
                    filteredExpenses.reduce((sum, e) => sum + (toPence(e.amount) ?? 0), 0),
                  ),
                )}
              </span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[200px] flex-1 sm:w-64 sm:flex-none">
              <Search
                size={15}
                className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2"
                style={{ color: 'var(--sf-subtle)' }}
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search expenses..."
                className="sf-input text-xs"
                style={{ paddingLeft: 34 }}
              />
            </div>

            <select
              aria-label="Filter by category"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="sf-select text-xs"
              style={{ width: 'auto' }}
            >
              <option value="all">All categories</option>
              {EXPENSE_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>
        </div>

        {filteredExpenses.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={<Package size={22} />}
              title="No expenses in this period"
              description="Use a 1-tap UK preset above, log mileage at 45p/mile, or add a custom expense."
              action={
                <button type="button" onClick={openAddExpense} className="sf-btn sf-btn-primary">
                  <Plus size={15} />
                  Add expense
                </button>
              }
            />
          </div>
        ) : (
          <div className="sf-table-wrap">
            <table className="sf-table">
              <thead>
                <tr>
                  <th className="whitespace-nowrap">Date</th>
                  <th className="min-w-[220px]">Description</th>
                  <th>Category</th>
                  <th className="whitespace-nowrap text-right">Amount</th>
                  <th className="w-[120px] text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredExpenses.map((exp) => (
                  <tr key={exp.id}>
                    <td className="sf-mono whitespace-nowrap text-xs" style={{ color: 'var(--sf-muted)' }}>
                      {formatUkDate(exp.date)}
                    </td>
                    <td className="min-w-[220px]">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold">{exp.name}</span>
                        {exp.mileageMiles ? (
                          <StatusPill tone="accent" className="sf-mono">
                            {exp.mileageMiles} mi
                          </StatusPill>
                        ) : null}
                        {exp.recurringTemplateId ? (
                          <StatusPill tone="neutral">Recurring</StatusPill>
                        ) : null}
                      </div>
                      {exp.notes && (
                        <div className="mt-0.5 text-xs" style={{ color: 'var(--sf-muted)' }}>
                          {exp.notes}
                        </div>
                      )}
                    </td>
                    <td>
                      <StatusPill tone="neutral">{exp.category}</StatusPill>
                    </td>
                    <td className="sf-mono whitespace-nowrap text-right font-bold">
                      {formatGBP(exp.amount)}
                    </td>
                    <td className="text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEditExpense(exp)}
                          aria-label={`Edit ${exp.name}`}
                          className="sf-btn sf-btn-sm"
                          style={{ paddingLeft: 10, paddingRight: 10 }}
                        >
                          <Edit3 size={14} />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmState({
                              title: 'Delete expense?',
                              message: `Delete "${exp.name}" (${formatGBP(exp.amount)})? You can undo from Settings > Recent Deletions.`,
                              onConfirm: () => deleteExpense(exp.id),
                            })
                          }
                          aria-label={`Delete ${exp.name}`}
                          className="sf-btn sf-btn-danger sf-btn-sm"
                          style={{ paddingLeft: 10, paddingRight: 10 }}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* ADD / EDIT EXPENSE MODAL */}
      <Modal
        open={expenseModalOpen}
        onClose={() => setExpenseModalOpen(false)}
        title={expenseForm.id ? 'Edit Expense' : 'Add Business Expense'}
        subtitle="Validated against StockFlow's exact-pence GBP ledger schema."
        size="md"
        footer={
          <>
            <button type="button" className="sf-btn" onClick={() => setExpenseModalOpen(false)}>
              Cancel
            </button>
            <button type="button" className="sf-btn sf-btn-primary" onClick={handleSaveExpense}>
              <Check size={15} />
              {expenseForm.id ? 'Save changes' : 'Log expense'}
            </button>
          </>
        }
      >
        <div className="flex flex-col gap-3.5">
          {expenseError && (
            <div
              className="rounded-xl border px-3 py-2 text-xs font-semibold"
              style={{
                background: 'var(--sf-danger-tint)',
                borderColor: 'var(--sf-danger-line)',
                color: 'var(--sf-danger)',
              }}
            >
              {expenseError}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="sf-label" htmlFor="exp-date">
                Date *
              </label>
              <input
                id="exp-date"
                type="date"
                value={expenseForm.date}
                onChange={(e) => setExpenseForm((p) => ({ ...p, date: e.target.value }))}
                className="sf-input"
              />
            </div>
            <div>
              <label className="sf-label" htmlFor="exp-cat">
                Category *
              </label>
              <select
                id="exp-cat"
                value={expenseForm.category}
                onChange={(e) => setExpenseForm((p) => ({ ...p, category: e.target.value }))}
                className="sf-select"
              >
                {EXPENSE_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="sf-label" htmlFor="exp-name">
                Description *
              </label>
              <input
                id="exp-name"
                type="text"
                placeholder="e.g. Amazon UK Poly Mailers & Tape"
                value={expenseForm.name}
                onChange={(e) => setExpenseForm((p) => ({ ...p, name: e.target.value }))}
                className="sf-input"
              />
            </div>
            <div>
              <label className="sf-label" htmlFor="exp-amt">
                Amount (£) *
              </label>
              <input
                id="exp-amt"
                type="number"
                min="0.01"
                step="0.01"
                placeholder="0.00"
                value={expenseForm.amount}
                onChange={(e) => setExpenseForm((p) => ({ ...p, amount: e.target.value }))}
                className="sf-input sf-mono"
              />
            </div>
            <div>
              <label className="sf-label" htmlFor="exp-miles">
                Miles (optional, @ 45p/mi)
              </label>
              <input
                id="exp-miles"
                type="number"
                min="0"
                step="0.5"
                placeholder="Auto-calculates £"
                value={expenseForm.mileageMiles}
                onChange={(e) => {
                  const raw = e.target.value;
                  const num = Number(raw);
                  const computed =
                    raw.trim() !== '' && Number.isFinite(num) && num > 0
                      ? fromPence(calcMileageExpensePence(num)).toFixed(2)
                      : expenseForm.amount;
                  setExpenseForm((p) => ({
                    ...p,
                    mileageMiles: raw,
                    amount: computed,
                    category: raw.trim() !== '' ? 'Mileage' : p.category,
                  }));
                }}
                className="sf-input sf-mono"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="sf-label" htmlFor="exp-notes">
                Notes
              </label>
              <input
                id="exp-notes"
                type="text"
                placeholder="Supplier receipt ref or tax notes"
                value={expenseForm.notes}
                onChange={(e) => setExpenseForm((p) => ({ ...p, notes: e.target.value }))}
                className="sf-input"
              />
            </div>
          </div>
        </div>
      </Modal>

      {/* ADD RECURRING EXPENSE TEMPLATE MODAL */}
      <Modal
        open={recurringModalOpen}
        onClose={() => setRecurringModalOpen(false)}
        title="Add Recurring Monthly Expense"
        subtitle="Create a reusable template you can log in 1 click each month."
        size="sm"
        footer={
          <>
            <button type="button" className="sf-btn" onClick={() => setRecurringModalOpen(false)}>
              Cancel
            </button>
            <button type="button" className="sf-btn sf-btn-primary" onClick={handleSaveRecurring}>
              <Check size={15} />
              Save template
            </button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <div>
            <label className="sf-label" htmlFor="rec-name">
              Expense name *
            </label>
            <input
              id="rec-name"
              type="text"
              placeholder="e.g. Thermal Labels Restock"
              value={recurringForm.name}
              onChange={(e) => setRecurringForm((p) => ({ ...p, name: e.target.value }))}
              className="sf-input"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="sf-label" htmlFor="rec-cat">
                Category
              </label>
              <select
                id="rec-cat"
                value={recurringForm.category}
                onChange={(e) => setRecurringForm((p) => ({ ...p, category: e.target.value }))}
                className="sf-select"
              >
                {EXPENSE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="sf-label" htmlFor="rec-day">
                Day of month (1–28)
              </label>
              <input
                id="rec-day"
                type="number"
                min="1"
                max="28"
                step="1"
                value={recurringForm.dayOfMonth}
                onChange={(e) => setRecurringForm((p) => ({ ...p, dayOfMonth: e.target.value }))}
                className="sf-input sf-mono"
              />
            </div>
          </div>
          <div>
            <label className="sf-label" htmlFor="rec-amt">
              Monthly amount (£) *
            </label>
            <input
              id="rec-amt"
              type="number"
              min="0.01"
              step="0.01"
              placeholder="0.00"
              value={recurringForm.amount}
              onChange={(e) => setRecurringForm((p) => ({ ...p, amount: e.target.value }))}
              className="sf-input sf-mono"
            />
          </div>
          <div>
            <label className="sf-label" htmlFor="rec-notes">
              Notes
            </label>
            <input
              id="rec-notes"
              type="text"
              placeholder="Optional note"
              value={recurringForm.notes}
              onChange={(e) => setRecurringForm((p) => ({ ...p, notes: e.target.value }))}
              className="sf-input"
            />
          </div>
        </div>
      </Modal>

      {/* HMRC TAX YEAR P&L SUMMARY MODAL */}
      <Modal
        open={hmrcModalOpen}
        onClose={() => setHmrcModalOpen(false)}
        title={`HMRC Tax Year Pack · ${activeTaxYear.label}`}
        subtitle={`Period: ${formatUkDate(activeTaxYear.startDate)} to ${formatUkDate(activeTaxYear.endDate)} · ${hmrcPack.csvRows.length} ledger rows`}
        size="lg"
        footer={
          <>
            <button type="button" className="sf-btn" onClick={() => setHmrcModalOpen(false)}>
              Close
            </button>
            <button type="button" className="sf-btn" onClick={handleDownloadHmrcSummaryTxt}>
              <FileText size={15} />
              Download P&amp;L Summary (.txt)
            </button>
            <button type="button" className="sf-btn sf-btn-primary" onClick={handleDownloadHmrcCsv}>
              <Download size={15} />
              Download CSV Ledger
            </button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <p className="text-xs" style={{ color: 'var(--sf-muted)' }}>
            Preview your UK Self-Assessment P&amp;L summary for Tax Year {activeTaxYear.label}{' '}
            below, then download the CSV ledger or text summary when ready:
          </p>
          <pre
            className="sf-mono overflow-x-auto rounded-xl border p-4 text-xs leading-relaxed"
            style={{
              background: 'var(--sf-panel-dim)',
              borderColor: 'var(--sf-line)',
              color: 'var(--sf-ink)',
            }}
          >
            {hmrcPack.summaryText}
          </pre>
        </div>
      </Modal>

      {/* CONFIRM DELETE MODAL */}
      <ConfirmModal
        open={Boolean(confirmState)}
        onClose={() => setConfirmState(null)}
        onConfirm={() => confirmState?.onConfirm()}
        title={confirmState?.title ?? 'Confirm delete'}
        message={confirmState?.message ?? ''}
        confirmLabel="Delete"
        variant="danger"
      />
    </div>
  );
}
