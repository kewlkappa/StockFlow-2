import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Expand,
  Mail,
  Package,
  Plus,
  Sparkles,
  Target,
  Trash2,
  TrendingUp,
  Truck,
  Upload,
  Wallet,
} from 'lucide-react';
import { RevenueProfitChart, Sparkline, type RevenueProfitPoint } from '@/components/charts/SvgCharts';
import { ConfirmModal } from '@/components/ui/ConfirmModal';
import { Modal } from '@/components/ui/Modal';
import { StatusPill, toneForMarketplace } from '@/components/ui/StatusPill';
import {
  addDaysIso,
  daysBetween,
  formatMonthLabel,
  formatUkDate,
  formatUkShortDate,
  getProratedMtdRange,
  getUkTaxYearRange,
  listUkTaxYears,
  todayIso,
} from '@/lib/dates';
import {
  calcEstimatedNetPayoutPence,
  calcNetSaleRevenuePence,
  calcOrderProfitPence,
  calcUnrecoveredReturnCostPence,
  formatGBP,
  formatPercent,
  fromPence,
  isCompletedSale,
  isRefundedOrder,
  orderPayoutStatus,
  toPence,
} from '@/lib/money';
import { useStockFlowStore } from '@/store/useStockFlowStore';
import type { DashboardRange, ExpenseRecord, ListingPlatform, SaleOrder } from '@/types/domain';

interface DateWindow {
  start: string | null;
  end: string | null;
  label: string;
}

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

function shiftMonthIso(monthIso: string, delta: number): string {
  const [yStr, mStr] = monthIso.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const date = new Date(Date.UTC(year, month - 1 + delta, 1));
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function getStartOfIsoWeek(dateIso: string): string {
  const d = new Date(`${dateIso}T12:00:00Z`);
  const day = d.getUTCDay(); // 0=Sun..6=Sat
  const diffToMonday = day === 0 ? -6 : 1 - day;
  return addDaysIso(dateIso, diffToMonday);
}

function computePeriodTotals(
  orders: SaleOrder[],
  expenses: ExpenseRecord[],
  start: string | null,
  end: string | null,
): {
  revenuePence: number;
  profitPence: number;
  expensesPence: number;
  orderCount: number;
  receivedPayoutPence: number;
  receivedCount: number;
  pendingPayoutPence: number;
  pendingCount: number;
} {
  const inRange = (d: string | null | undefined): boolean => {
    if (!d) return false;
    if (start && d < start) return false;
    if (end && d > end) return false;
    return true;
  };

  let revenuePence = 0;
  let orderProfitPence = 0;
  let returnLossPence = 0;
  let orderCount = 0;
  let receivedPayoutPence = 0;
  let receivedCount = 0;
  let pendingPayoutPence = 0;
  let pendingCount = 0;

  for (const order of orders) {
    if (!isCompletedSale(order) || !inRange(order.date)) continue;
    if (isRefundedOrder(order)) {
      returnLossPence += calcUnrecoveredReturnCostPence(order);
      continue;
    }
    orderCount += 1;
    revenuePence += calcNetSaleRevenuePence(order);
    const p = calcOrderProfitPence(order);
    if (p !== null) {
      orderProfitPence += p;
    }

    const payoutState = orderPayoutStatus(order);
    const payoutVal =
      payoutState === 'Received' && order.payoutAmount !== null && order.payoutAmount !== undefined
        ? (toPence(order.payoutAmount) ?? calcEstimatedNetPayoutPence(order))
        : calcEstimatedNetPayoutPence(order);

    if (payoutState === 'Received') {
      receivedPayoutPence += payoutVal;
      receivedCount += 1;
    } else if (payoutState === 'Pending') {
      pendingPayoutPence += payoutVal;
      pendingCount += 1;
    }
  }

  let expensesPence = 0;
  for (const exp of expenses) {
    if (inRange(exp.date)) {
      expensesPence += toPence(exp.amount) ?? 0;
    }
  }

  return {
    revenuePence,
    profitPence: orderProfitPence - returnLossPence - expensesPence,
    expensesPence,
    orderCount,
    receivedPayoutPence,
    receivedCount,
    pendingPayoutPence,
    pendingCount,
  };
}

interface ComparisonBadgeData {
  percentDelta: number | null;
  isNew: boolean;
  isPositive: boolean;
  caption: string;
}

function buildComparison(currentPence: number, previousPence: number, caption: string): ComparisonBadgeData {
  if (previousPence === 0) {
    return {
      percentDelta: currentPence === 0 ? 0 : null,
      isNew: currentPence > 0,
      isPositive: currentPence >= 0,
      caption,
    };
  }
  const delta = ((currentPence - previousPence) / Math.abs(previousPence)) * 100;
  return {
    percentDelta: delta,
    isNew: false,
    isPositive: delta >= 0,
    caption,
  };
}

function ComparisonPill({ data }: { data: ComparisonBadgeData }) {
  const tone = data.isPositive ? 'success' : 'danger';
  const label = data.isNew
    ? 'New'
    : data.percentDelta === null
      ? '—'
      : `${data.percentDelta >= 0 ? '+' : ''}${data.percentDelta.toFixed(1)}%`;

  return (
    <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
      <StatusPill tone={tone} className="sf-mono text-[11px]">
        {data.isPositive ? <ArrowUpRight size={12} /> : <ArrowDownRight size={12} />}
        {label}
      </StatusPill>
      <span className="text-[11px]" style={{ color: 'var(--sf-subtle)' }}>
        {data.caption}
      </span>
    </div>
  );
}

export function OverviewPage() {
  const db = useStockFlowStore((s) => s.db);
  const loadSampleData = useStockFlowStore((s) => s.loadSampleData);
  const updateSettings = useStockFlowStore((s) => s.updateSettings);
  const saveMonthlyTarget = useStockFlowStore((s) => s.saveMonthlyTarget);
  const deleteMonthlyTarget = useStockFlowStore((s) => s.deleteMonthlyTarget);
  const markPlatformDelisted = useStockFlowStore((s) => s.markPlatformDelisted);
  const setActiveShellDialog = useStockFlowStore((s) => s.setActiveShellDialog);
  const pushToast = useStockFlowStore((s) => s.pushToast);

  const today = todayIso();
  const currentMonthIso = today.slice(0, 7);
  const ukTaxYears = useMemo(() => listUkTaxYears(today, 3), [today]);

  const range: DashboardRange = db.settings.dashboardRange ?? 'all';
  const selectedTaxYearStart = db.settings.dashboardTaxYear ?? ukTaxYears[0]!.startYear;
  const customStart = db.settings.dashboardStartDate ?? addDaysIso(today, -29);
  const customEnd = db.settings.dashboardEndDate ?? today;

  // Monthly targets state: auto-defaults to current month
  const [targetMonth, setTargetMonth] = useState<string>(currentMonthIso);
  const savedTarget = db.settings.monthlyTargets[targetMonth];
  const [revTargetInput, setRevTargetInput] = useState<string>(
    savedTarget?.revenue !== undefined ? String(savedTarget.revenue) : '',
  );
  const [profTargetInput, setProfTargetInput] = useState<string>(
    savedTarget?.profit !== undefined ? String(savedTarget.profit) : '',
  );
  const [chartExpanded, setChartExpanded] = useState(false);
  const [confirmDeleteTarget, setConfirmDeleteTarget] = useState(false);

  useEffect(() => {
    const t = db.settings.monthlyTargets[targetMonth];
    setRevTargetInput(t?.revenue !== undefined ? String(t.revenue) : '');
    setProfTargetInput(t?.profit !== undefined ? String(t.profit) : '');
  }, [targetMonth, db.settings.monthlyTargets]);

  const isEmptyWorkspace = db.inventory.length === 0 && db.orders.length === 0;

  // Resolve active reporting date window
  const dateWindow = useMemo<DateWindow>(() => {
    switch (range) {
      case 'today':
        return { start: today, end: today, label: `Today (${formatUkShortDate(today)})` };
      case '7days':
        return { start: addDaysIso(today, -6), end: today, label: 'Last 7 days' };
      case 'week':
        return { start: getStartOfIsoWeek(today), end: today, label: 'This week' };
      case 'month':
        return {
          start: `${currentMonthIso}-01`,
          end: today,
          label: formatMonthLabel(currentMonthIso),
        };
      case 'tax-year': {
        const ty = getUkTaxYearRange(selectedTaxYearStart);
        return { start: ty.startDate, end: ty.endDate, label: `UK Tax Year ${ty.label}` };
      }
      case 'custom':
        return {
          start: customStart <= customEnd ? customStart : customEnd,
          end: customStart <= customEnd ? customEnd : customStart,
          label: `${formatUkShortDate(customStart)} – ${formatUkShortDate(customEnd)}`,
        };
      case 'all':
      default:
        return { start: null, end: null, label: 'All time' };
    }
  }, [range, today, currentMonthIso, selectedTaxYearStart, customStart, customEnd]);

  // Period metrics
  const periodMetrics = useMemo(
    () => computePeriodTotals(db.orders, db.expenses, dateWindow.start, dateWindow.end),
    [db.orders, db.expenses, dateWindow.start, dateWindow.end],
  );

  // Prorated MTD or Equal Prior Period comparisons (zero false month-start drops)
  const comparisons = useMemo(() => {
    if (range === 'all' || range === 'month') {
      const mtd = getProratedMtdRange(today);
      const curr = computePeriodTotals(db.orders, db.expenses, mtd.currentStart, mtd.currentEnd);
      const prev = computePeriodTotals(db.orders, db.expenses, mtd.previousStart, mtd.previousEnd);
      const caption = `Prorated MTD (1–${mtd.dayCount}) vs prior month`;
      return {
        revenue: buildComparison(curr.revenuePence, prev.revenuePence, caption),
        profit: buildComparison(curr.profitPence, prev.profitPence, caption),
      };
    }

    const start = dateWindow.start ?? today;
    const end = dateWindow.end ?? today;
    const spanDays = Math.max(1, (daysBetween(start, end) ?? 0) + 1);
    const prevEnd = addDaysIso(start, -1);
    const prevStart = addDaysIso(prevEnd, -(spanDays - 1));
    const prev = computePeriodTotals(db.orders, db.expenses, prevStart, prevEnd);
    const caption = `vs prior ${spanDays}d (${formatUkShortDate(prevStart)}–${formatUkShortDate(prevEnd)})`;

    return {
      revenue: buildComparison(periodMetrics.revenuePence, prev.revenuePence, caption),
      profit: buildComparison(periodMetrics.profitPence, prev.profitPence, caption),
    };
  }, [range, today, dateWindow.start, dateWindow.end, db.orders, db.expenses, periodMetrics]);

  // 6-month sparkline series
  const sixMonthSeries = useMemo(() => {
    const months = Array.from({ length: 6 }, (_, idx) => shiftMonthIso(currentMonthIso, idx - 5));
    const revVals: number[] = [];
    const profVals: number[] = [];
    for (const m of months) {
      const totals = computePeriodTotals(db.orders, db.expenses, `${m}-01`, `${m}-31`);
      revVals.push(fromPence(totals.revenuePence));
      profVals.push(fromPence(totals.profitPence));
    }
    return { months, revVals, profVals };
  }, [currentMonthIso, db.orders, db.expenses]);

  // Main Revenue & Profit chart points
  const chartPoints = useMemo<RevenueProfitPoint[]>(() => {
    const completed = db.orders.filter((o) => isCompletedSale(o));
    if (completed.length === 0 && db.expenses.length === 0) return [];

    // Decide daily vs monthly granularity
    const spanDays =
      dateWindow.start && dateWindow.end ? (daysBetween(dateWindow.start, dateWindow.end) ?? 0) : 999;

    if (dateWindow.start && dateWindow.end && spanDays <= 35) {
      const start = range === 'today' ? addDaysIso(today, -6) : dateWindow.start;
      const end = dateWindow.end;
      const totalDays = Math.max(1, Math.min(36, (daysBetween(start, end) ?? 0) + 1));
      const pts: RevenueProfitPoint[] = [];
      for (let i = 0; i < totalDays; i++) {
        const dayIso = addDaysIso(start, i);
        const dayTotals = computePeriodTotals(db.orders, db.expenses, dayIso, dayIso);
        pts.push({
          key: dayIso,
          label: formatUkShortDate(dayIso),
          revenue: fromPence(dayTotals.revenuePence),
          profit: fromPence(dayTotals.profitPence),
        });
      }
      return pts;
    }

    // Monthly buckets
    let monthKeys: string[] = [];
    if (dateWindow.start && dateWindow.end) {
      let cursor = dateWindow.start.slice(0, 7);
      const endMonth = dateWindow.end.slice(0, 7);
      let guard = 0;
      while (cursor <= endMonth && guard < 36) {
        monthKeys.push(cursor);
        cursor = shiftMonthIso(cursor, 1);
        guard += 1;
      }
    } else {
      const dates = [
        ...completed.map((o) => o.date),
        ...db.expenses.map((e) => e.date),
      ]
        .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
        .sort();
      const earliestMonth = dates[0]?.slice(0, 7) ?? shiftMonthIso(currentMonthIso, -5);
      const minStart =
        earliestMonth < shiftMonthIso(currentMonthIso, -5)
          ? earliestMonth
          : shiftMonthIso(currentMonthIso, -5);
      let cursor = minStart;
      let guard = 0;
      while (cursor <= currentMonthIso && guard < 36) {
        monthKeys.push(cursor);
        cursor = shiftMonthIso(cursor, 1);
        guard += 1;
      }
    }

    return monthKeys.map((m) => {
      const rawStart = `${m}-01`;
      const rawEnd = `${m}-31`;
      const clampedStart =
        dateWindow.start && rawStart < dateWindow.start ? dateWindow.start : rawStart;
      const clampedEnd =
        dateWindow.end && rawEnd > dateWindow.end ? dateWindow.end : rawEnd;
      const totals = computePeriodTotals(db.orders, db.expenses, clampedStart, clampedEnd);
      const shortMonth = new Date(`${m}-01T12:00:00Z`).toLocaleDateString('en-GB', {
        month: 'short',
        year: '2-digit',
      });
      return {
        key: m,
        label: shortMonth,
        revenue: fromPence(totals.revenuePence),
        profit: fromPence(totals.profitPence),
      };
    });
  }, [db.orders, db.expenses, dateWindow.start, dateWindow.end, range, today, currentMonthIso]);

  // Inventory metrics (On-hand vs Incoming + Unpriced warning)
  const inventorySummary = useMemo(() => {
    const active = db.inventory.filter((i) => i.status === 'In stock' || i.status === 'Listed');
    let onHandCostPence = 0;
    let potentialRevPence = 0;
    let unpricedCount = 0;

    for (const item of active) {
      onHandCostPence += toPence(item.buyCost) ?? 0;
      if (item.targetPrice !== null && item.targetPrice > 0) {
        potentialRevPence += toPence(item.targetPrice) ?? 0;
      } else {
        unpricedCount += 1;
      }
    }

    const arrivingIncoming = db.incomingOrders.filter((i) => i.status === 'Arriving');
    const arrivingBundles = db.wholesaleBundles.filter(
      (b) => b.status === 'Arriving' && !b.deletedAt,
    );

    const incomingCostPence =
      arrivingIncoming.reduce((sum, i) => sum + (toPence(i.buyCost) ?? 0), 0) +
      arrivingBundles.reduce((sum, b) => sum + (toPence(b.totalCost) ?? 0), 0);

    return {
      activeCount: active.length,
      onHandCostPence,
      incomingCostPence,
      totalHeldCostPence: onHandCostPence + incomingCostPence,
      potentialRevPence,
      unpricedCount,
      incomingCount: arrivingIncoming.length + arrivingBundles.length,
    };
  }, [db.inventory, db.incomingOrders, db.wholesaleBundles]);

  // Morning Action Queue counts (aligned with AppShell, NotificationsDrawer & Payout Strip)
  const actionQueue = useMemo(() => {
    const toDispatch = db.orders.filter(
      (o) =>
        !isRefundedOrder(o) &&
        o.status !== 'Cancelled' &&
        !o.dispatchedAt &&
        (o.dispatchStatus === 'Awaiting dispatch' || o.status === 'Awaiting dispatch'),
    ).length;

    const activeLabels = (db.shippingLabels ?? []).filter((l) => !l.usedAt);
    const unreadLabels = activeLabels.filter((l) => !l.read).length;

    const pendingPayoutOrders = db.orders.filter(
      (o) => isCompletedSale(o) && !isRefundedOrder(o) && orderPayoutStatus(o) === 'Pending',
    );
    const pendingPayoutPence = pendingPayoutOrders.reduce(
      (sum, o) => sum + calcEstimatedNetPayoutPence(o),
      0,
    );
    const awaitingCompletionCount = db.orders.filter(
      (o) => o.status === 'Awaiting completion',
    ).length;

    const salesToReview = db.orders.filter(
      (o) =>
        isCompletedSale(o) &&
        !isRefundedOrder(o) &&
        (o.cost === null || (!o.purchaseDate && orderPayoutStatus(o) === 'Received')),
    ).length;

    return {
      toDispatch,
      labelsReadyCount: activeLabels.length,
      unreadLabels,
      pendingPayoutCount: pendingPayoutOrders.length,
      pendingPayoutPence,
      awaitingCompletionCount,
      incomingArrivingCount: inventorySummary.incomingCount,
      salesToReview,
    };
  }, [db.orders, db.shippingLabels, inventorySummary.incomingCount]);

  // Cross-listed Delist Queue
  const delistQueue = useMemo(
    () =>
      db.orders.filter(
        (o) =>
          !isRefundedOrder(o) &&
          o.status !== 'Cancelled' &&
          Array.isArray(o.delistRemainingPlatforms) &&
          o.delistRemainingPlatforms.length > 0,
      ),
    [db.orders],
  );

  // Selected target month actuals
  const targetMonthActuals = useMemo(
    () => computePeriodTotals(db.orders, db.expenses, `${targetMonth}-01`, `${targetMonth}-31`),
    [db.orders, db.expenses, targetMonth],
  );

  // Personal Revenue Goal (all-time confirmed revenue)
  const personalGoalStats = useMemo(() => {
    const goal = db.settings.personalGoal;
    const allTimeRevPence = db.orders
      .filter((o) => isCompletedSale(o) && !isRefundedOrder(o))
      .reduce((sum, o) => sum + calcNetSaleRevenuePence(o), 0);
    const targetPence = Math.max(1, toPence(goal.targetAmount) ?? 1000000);
    const remainingPence = Math.max(0, targetPence - allTimeRevPence);
    const pct = Math.min(100, (allTimeRevPence / targetPence) * 100);
    const rawDaysLeft = daysBetween(today, goal.deadlineDate);
    const daysRemaining = rawDaysLeft !== null ? Math.max(0, rawDaysLeft) : 0;
    const weeksRemaining = Math.max(1 / 7, daysRemaining / 7);
    const requiredWeeklyGbp = remainingPence > 0 ? fromPence(remainingPence) / weeksRemaining : 0;

    return {
      goal,
      confirmedRevGbp: fromPence(allTimeRevPence),
      remainingGbp: fromPence(remainingPence),
      pct,
      daysRemaining,
      requiredWeeklyGbp,
    };
  }, [db.orders, db.settings.personalGoal, today]);

  const handleRangeChange = (next: DashboardRange) => {
    updateSettings({ dashboardRange: next });
  };

  const handleSaveTarget = () => {
    const rev = revTargetInput.trim() === '' ? undefined : Number(revTargetInput);
    const prof = profTargetInput.trim() === '' ? undefined : Number(profTargetInput);
    if ((rev !== undefined && (!Number.isFinite(rev) || rev < 0)) || (prof !== undefined && (!Number.isFinite(prof) || prof < 0))) {
      pushToast({ type: 'error', message: 'Enter valid non-negative GBP target amounts.' });
      return;
    }
    if (rev === undefined && prof === undefined) {
      pushToast({ type: 'warning', message: 'Enter a revenue or profit target before saving.' });
      return;
    }
    saveMonthlyTarget(targetMonth, {
      ...(rev !== undefined ? { revenue: Math.round(rev * 100) / 100 } : {}),
      ...(prof !== undefined ? { profit: Math.round(prof * 100) / 100 } : {}),
    });
  };

  const handleMarkDelisted = (orderId: string, itemName: string, platform: ListingPlatform) => {
    markPlatformDelisted(orderId, platform);
    pushToast({ type: 'success', message: `Marked "${itemName}" delisted from ${platform}.` });
  };

  const revTargetNum = savedTarget?.revenue ?? null;
  const profTargetNum = savedTarget?.profit ?? null;
  const revTargetPence = revTargetNum !== null ? toPence(revTargetNum) : null;
  const profTargetPence = profTargetNum !== null ? toPence(profTargetNum) : null;
  const revActualGbp = fromPence(targetMonthActuals.revenuePence);
  const profActualGbp = fromPence(targetMonthActuals.profitPence);
  const revTargetPct =
    revTargetPence && revTargetPence > 0
      ? Math.min(100, (targetMonthActuals.revenuePence / revTargetPence) * 100)
      : 0;
  const profTargetPct =
    profTargetPence && profTargetPence > 0
      ? Math.min(100, Math.max(0, (targetMonthActuals.profitPence / profTargetPence) * 100))
      : 0;

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-5 pb-10">
      {/* Empty Workspace Welcome Banner */}
      {isEmptyWorkspace && (
        <section
          className="sf-card sf-animate-in relative overflow-hidden p-6"
          style={{
            background:
              'linear-gradient(135deg, var(--sf-panel-elevated) 0%, var(--sf-panel-tint) 100%)',
            borderColor: 'var(--sf-line-active)',
          }}
        >
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="max-w-2xl">
              <div className="sf-eyebrow flex items-center gap-1.5" style={{ color: 'var(--sf-accent)' }}>
                <Sparkles size={13} />
                Welcome to StockFlow 2
              </div>
              <h2 className="mt-1.5 text-2xl font-extrabold tracking-tight">
                Your UK reselling desk is <span className="sf-serif font-normal">ready to roll</span>
              </h2>
              <p className="mt-2 text-sm leading-relaxed" style={{ color: 'var(--sf-muted)' }}>
                Track Vinted, eBay UK, and Facebook Marketplace stock, payouts, HMRC tax-year
                profit, and shipping labels in one tactile local-first workspace. Load realistic UK
                reseller data to explore every view immediately, or start logging your own stock.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={loadSampleData}
                className="sf-btn sf-btn-primary"
              >
                <Sparkles size={16} />
                Load Sample UK Reseller Data
              </button>
              <Link to="/inventory?action=add" className="sf-btn">
                <Plus size={16} />
                Add first item
              </Link>
              <Link to="/settings" className="sf-btn">
                <Upload size={16} />
                Import v1/v2 backup
              </Link>
            </div>
          </div>
        </section>
      )}

      {/* Editorial Greeting Header + Reporting Period Selector */}
      <header className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="sf-eyebrow">
            {db.settings.businessName || 'StockFlow 2 Desk'} · {formatUkDate(today)}
          </p>
          <h2 className="mt-1 text-2xl font-extrabold tracking-tight sm:text-3xl">
            {getGreeting()}, <span className="sf-serif font-normal">here’s your ledger</span>
          </h2>
        </div>

        <div className="flex flex-col gap-2 sm:items-end">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Reporting period">
            {(
              [
                ['today', 'Today'],
                ['7days', 'Last 7 days'],
                ['week', 'This week'],
                ['month', 'This month'],
                ['all', 'All time'],
                ['custom', 'Custom'],
              ] as Array<[DashboardRange, string]>
            ).map(([id, label]) => {
              const active = range === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => handleRangeChange(id)}
                  aria-pressed={active}
                  className="min-h-[44px] rounded-xl border px-3 text-xs font-semibold transition lg:min-h-[38px]"
                  style={{
                    background: active ? 'var(--sf-accent-tint)' : 'var(--sf-panel-elevated)',
                    borderColor: active ? 'var(--sf-accent)' : 'var(--sf-line)',
                    color: active ? 'var(--sf-accent-deep)' : 'var(--sf-muted)',
                  }}
                >
                  {label}
                </button>
              );
            })}

            {/* UK Tax Year Presets */}
            <div className="flex flex-wrap items-center gap-1">
              {ukTaxYears.map((ty) => {
                const active = range === 'tax-year' && selectedTaxYearStart === ty.startYear;
                return (
                  <button
                    key={ty.startYear}
                    type="button"
                    onClick={() =>
                      updateSettings({
                        dashboardRange: 'tax-year',
                        dashboardTaxYear: ty.startYear,
                      })
                    }
                    aria-pressed={active}
                    className="min-h-[44px] rounded-xl border px-2.5 text-xs font-semibold transition lg:min-h-[38px]"
                    style={{
                      background: active ? 'var(--sf-accent-tint)' : 'var(--sf-panel-elevated)',
                      borderColor: active ? 'var(--sf-accent)' : 'var(--sf-line)',
                      color: active ? 'var(--sf-accent-deep)' : 'var(--sf-muted)',
                    }}
                  >
                    TY {ty.label}
                  </button>
                );
              })}
            </div>
          </div>

          {range === 'custom' && (
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--sf-muted)' }}>
                <Calendar size={14} />
                From
                <input
                  type="date"
                  value={customStart}
                  onChange={(e) => updateSettings({ dashboardStartDate: e.target.value })}
                  className="sf-input text-xs"
                  style={{ width: 'auto' }}
                />
              </label>
              <label className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--sf-muted)' }}>
                To
                <input
                  type="date"
                  value={customEnd}
                  onChange={(e) => updateSettings({ dashboardEndDate: e.target.value })}
                  className="sf-input text-xs"
                  style={{ width: 'auto' }}
                />
              </label>
            </div>
          )}
        </div>
      </header>

      {/* Morning Action Queue Strip (5 interactive tiles) */}
      <section aria-label="Morning Action Queue">
        <div className="mb-2 flex items-center justify-between">
          <span className="sf-eyebrow">Morning Action Queue</span>
          <span className="text-xs" style={{ color: 'var(--sf-subtle)' }}>
            Showing {dateWindow.label}
          </span>
        </div>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
          {/* 1. To dispatch */}
          <Link
            to="/sales?filter=dispatch"
            className="sf-card sf-card-interactive flex min-h-[76px] items-center justify-between gap-3 px-4 py-3 no-underline"
            style={{ color: 'inherit' }}
          >
            <div className="min-w-0">
              <div className="text-xs font-semibold" style={{ color: 'var(--sf-muted)' }}>
                To dispatch
              </div>
              <div className="sf-mono mt-0.5 text-xl font-extrabold">{actionQueue.toDispatch}</div>
              <div className="text-[11px]" style={{ color: 'var(--sf-subtle)' }}>
                {actionQueue.toDispatch > 0 ? 'Orders awaiting post' : 'All caught up'}
              </div>
            </div>
            <div
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border"
              style={{
                background: actionQueue.toDispatch > 0 ? 'var(--sf-warning-tint)' : 'var(--sf-soft)',
                borderColor: actionQueue.toDispatch > 0 ? 'var(--sf-warning-line)' : 'var(--sf-line)',
                color: actionQueue.toDispatch > 0 ? 'var(--sf-warning)' : 'var(--sf-muted)',
              }}
            >
              <Truck size={18} />
            </div>
          </Link>

          {/* 2. Labels ready */}
          <button
            type="button"
            onClick={() => setActiveShellDialog('shipping')}
            className="sf-card sf-card-interactive flex min-h-[76px] w-full items-center justify-between gap-3 px-4 py-3 text-left"
          >
            <div className="min-w-0">
              <div className="text-xs font-semibold" style={{ color: 'var(--sf-muted)' }}>
                Labels ready
              </div>
              <div className="sf-mono mt-0.5 flex items-baseline gap-1.5 text-xl font-extrabold">
                {actionQueue.labelsReadyCount}
                {actionQueue.unreadLabels > 0 && (
                  <span
                    className="rounded-full px-1.5 py-0.5 text-[10px] font-bold"
                    style={{ background: 'var(--sf-accent-tint)', color: 'var(--sf-accent)' }}
                  >
                    {actionQueue.unreadLabels} new
                  </span>
                )}
              </div>
              <div className="text-[11px]" style={{ color: 'var(--sf-subtle)' }}>
                Open shipping mailbox
              </div>
            </div>
            <div
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border"
              style={{
                background: actionQueue.labelsReadyCount > 0 ? 'var(--sf-info-tint)' : 'var(--sf-soft)',
                borderColor: actionQueue.labelsReadyCount > 0 ? 'var(--sf-info-line)' : 'var(--sf-line)',
                color: actionQueue.labelsReadyCount > 0 ? 'var(--sf-info)' : 'var(--sf-muted)',
              }}
            >
              <Mail size={18} />
            </div>
          </button>

          {/* 3. Payouts pending (£) */}
          <Link
            to="/sales?filter=pending"
            className="sf-card sf-card-interactive flex min-h-[76px] items-center justify-between gap-3 px-4 py-3 no-underline"
            style={{ color: 'inherit' }}
          >
            <div className="min-w-0">
              <div className="text-xs font-semibold" style={{ color: 'var(--sf-muted)' }}>
                Payouts pending
              </div>
              <div className="sf-mono mt-0.5 truncate text-xl font-extrabold">
                {formatGBP(fromPence(actionQueue.pendingPayoutPence))}
              </div>
              <div className="text-[11px]" style={{ color: 'var(--sf-subtle)' }}>
                {actionQueue.pendingPayoutCount}{' '}
                {actionQueue.pendingPayoutCount === 1 ? 'order' : 'orders'} in escrow
                {actionQueue.awaitingCompletionCount > 0
                  ? ` (+${actionQueue.awaitingCompletionCount} awaiting completion)`
                  : ''}
              </div>
            </div>
            <div
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border"
              style={{
                background: actionQueue.pendingPayoutCount > 0 ? 'var(--sf-accent-tint)' : 'var(--sf-soft)',
                borderColor: actionQueue.pendingPayoutCount > 0 ? 'var(--sf-line-active)' : 'var(--sf-line)',
                color: actionQueue.pendingPayoutCount > 0 ? 'var(--sf-accent)' : 'var(--sf-muted)',
              }}
            >
              <Wallet size={18} />
            </div>
          </Link>

          {/* 4. Incoming arriving */}
          <Link
            to="/inventory#incoming"
            className="sf-card sf-card-interactive flex min-h-[76px] items-center justify-between gap-3 px-4 py-3 no-underline"
            style={{ color: 'inherit' }}
          >
            <div className="min-w-0">
              <div className="text-xs font-semibold" style={{ color: 'var(--sf-muted)' }}>
                Incoming arriving
              </div>
              <div className="sf-mono mt-0.5 text-xl font-extrabold">
                {actionQueue.incomingArrivingCount}
              </div>
              <div className="text-[11px]" style={{ color: 'var(--sf-subtle)' }}>
                {actionQueue.incomingArrivingCount > 0
                  ? `${formatGBP(fromPence(inventorySummary.incomingCostPence))} en route`
                  : 'No parcels en route'}
              </div>
            </div>
            <div
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border"
              style={{
                background: actionQueue.incomingArrivingCount > 0 ? 'var(--sf-soft)' : 'var(--sf-soft)',
                borderColor: 'var(--sf-line)',
                color: 'var(--sf-muted)',
              }}
            >
              <Package size={18} />
            </div>
          </Link>

          {/* 5. Sales to review */}
          <Link
            to="/sales?filter=review"
            className="sf-card sf-card-interactive flex min-h-[76px] items-center justify-between gap-3 px-4 py-3 no-underline"
            style={{ color: 'inherit' }}
          >
            <div className="min-w-0">
              <div className="text-xs font-semibold" style={{ color: 'var(--sf-muted)' }}>
                Sales to review
              </div>
              <div className="sf-mono mt-0.5 text-xl font-extrabold">
                {actionQueue.salesToReview}
              </div>
              <div className="text-[11px]" style={{ color: 'var(--sf-subtle)' }}>
                {actionQueue.salesToReview > 0 ? 'Missing cost or buy date' : 'All records complete'}
              </div>
            </div>
            <div
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border"
              style={{
                background: actionQueue.salesToReview > 0 ? 'var(--sf-danger-tint)' : 'var(--sf-soft)',
                borderColor: actionQueue.salesToReview > 0 ? 'var(--sf-danger-line)' : 'var(--sf-line)',
                color: actionQueue.salesToReview > 0 ? 'var(--sf-danger)' : 'var(--sf-muted)',
              }}
            >
              <AlertTriangle size={18} />
            </div>
          </Link>
        </div>
      </section>

      {/* Delist Queue Banner (Cross-listed items sold on another channel) */}
      {delistQueue.length > 0 && (
        <section
          aria-label="Cross-listing delist queue"
          className="sf-card sf-animate-in border p-4"
          style={{
            background: 'var(--sf-warning-tint)',
            borderColor: 'var(--sf-warning-line)',
          }}
        >
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertTriangle size={17} style={{ color: 'var(--sf-warning)' }} />
                <h2 className="text-sm font-bold" style={{ color: 'var(--sf-ink-strong)' }}>
                  Delist Queue · {delistQueue.length}{' '}
                  {delistQueue.length === 1 ? 'cross-listed item sold' : 'cross-listed items sold'}
                </h2>
              </div>
              <span className="text-xs font-medium" style={{ color: 'var(--sf-warning)' }}>
                Tap a platform once removed to prevent double-selling
              </span>
            </div>

            <div className="flex flex-col gap-2">
              {delistQueue.map((order) => (
                <div
                  key={order.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5"
                  style={{
                    background: 'var(--sf-panel-elevated)',
                    borderColor: 'var(--sf-line)',
                  }}
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      {order.sku && (
                        <span className="sf-mono text-xs font-semibold" style={{ color: 'var(--sf-muted)' }}>
                          #{order.sku}
                        </span>
                      )}
                      <span className="truncate text-sm font-semibold">{order.itemName}</span>
                      <StatusPill tone={toneForMarketplace(order.marketplace)}>
                        Sold on {order.marketplace}
                      </StatusPill>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(order.delistRemainingPlatforms ?? []).map((platform) => (
                      <button
                        key={platform}
                        type="button"
                        onClick={() => handleMarkDelisted(order.id, order.itemName, platform)}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition lg:min-h-[36px]"
                        style={{
                          background: 'var(--sf-soft)',
                          borderColor: 'var(--sf-line-strong)',
                          color: 'var(--sf-ink)',
                        }}
                      >
                        <Check size={13} />
                        Delist {platform === 'Facebook Marketplace' ? 'FB' : platform}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* 4 KPI Cards */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-label="Key metrics">
        {/* 1. Net sales revenue */}
        <article className="sf-card flex flex-col justify-between p-5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="sf-eyebrow">Net sales revenue</div>
              <div className="sf-mono mt-2 text-2xl font-extrabold tracking-tight">
                {formatGBP(fromPence(periodMetrics.revenuePence))}
              </div>
              <div className="mt-1 text-xs" style={{ color: 'var(--sf-muted)' }}>
                {periodMetrics.orderCount} completed {periodMetrics.orderCount === 1 ? 'sale' : 'sales'}
              </div>
            </div>
            <Sparkline values={sixMonthSeries.revVals} color="var(--sf-chart-sales)" />
          </div>
          <ComparisonPill data={comparisons.revenue} />
        </article>

        {/* 2. Net profit */}
        <article className="sf-card flex flex-col justify-between p-5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="sf-eyebrow">Net profit</div>
              <div
                className="sf-mono mt-2 text-2xl font-extrabold tracking-tight"
                style={{
                  color:
                    periodMetrics.profitPence < 0 ? 'var(--sf-danger)' : 'var(--sf-ink-strong)',
                }}
              >
                {formatGBP(fromPence(periodMetrics.profitPence))}
              </div>
              <div className="mt-1 text-xs" style={{ color: 'var(--sf-muted)' }}>
                After {formatGBP(fromPence(periodMetrics.expensesPence))} expenses &amp; return losses
              </div>
            </div>
            <Sparkline values={sixMonthSeries.profVals} color="var(--sf-chart-profit)" />
          </div>
          <ComparisonPill data={comparisons.profit} />
        </article>

        {/* 3. Inventory held (On-hand vs Incoming breakdown) */}
        <article className="sf-card flex flex-col justify-between p-5">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="sf-eyebrow">Inventory held</span>
              <StatusPill tone="neutral" className="sf-mono">
                {inventorySummary.activeCount} active
              </StatusPill>
            </div>
            <div className="sf-mono mt-2 text-2xl font-extrabold tracking-tight">
              {formatGBP(fromPence(inventorySummary.totalHeldCostPence))}
            </div>
          </div>
          <div
            className="mt-3 grid grid-cols-2 gap-2 rounded-xl border p-2.5 text-xs"
            style={{ background: 'var(--sf-panel-dim)', borderColor: 'var(--sf-line)' }}
          >
            <div>
              <div className="text-[11px]" style={{ color: 'var(--sf-muted)' }}>
                On-hand
              </div>
              <div className="sf-mono mt-0.5 font-bold">
                {formatGBP(fromPence(inventorySummary.onHandCostPence))}
              </div>
            </div>
            <div className="border-l pl-2.5" style={{ borderColor: 'var(--sf-line)' }}>
              <div className="text-[11px]" style={{ color: 'var(--sf-muted)' }}>
                Incoming
              </div>
              <div className="sf-mono mt-0.5 font-bold">
                {formatGBP(fromPence(inventorySummary.incomingCostPence))}
              </div>
            </div>
          </div>
        </article>

        {/* 4. Potential revenue */}
        <article className="sf-card flex flex-col justify-between p-5">
          <div>
            <div className="sf-eyebrow">Potential revenue</div>
            <div className="sf-mono mt-2 text-2xl font-extrabold tracking-tight">
              {formatGBP(fromPence(inventorySummary.potentialRevPence))}
            </div>
            <div className="mt-1 text-xs" style={{ color: 'var(--sf-muted)' }}>
              Target sell-through on active stock
            </div>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {inventorySummary.unpricedCount > 0 ? (
              <Link to="/inventory" className="no-underline">
                <StatusPill tone="warning">
                  <AlertTriangle size={12} />
                  {inventorySummary.unpricedCount} active{' '}
                  {inventorySummary.unpricedCount === 1 ? 'item lacks' : 'items lack'} target price
                </StatusPill>
              </Link>
            ) : (
              <StatusPill tone="success">
                <Check size={12} />
                All active stock priced
              </StatusPill>
            )}
          </div>
        </article>
      </section>

      {/* Revenue & Profit Panel */}
      <section className="sf-card p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <TrendingUp size={16} style={{ color: 'var(--sf-accent)' }} />
              <h2 className="text-base font-bold">Revenue &amp; Net Profit</h2>
            </div>
            <p className="mt-0.5 text-xs" style={{ color: 'var(--sf-muted)' }}>
              Monotone GBP performance curve · {dateWindow.label}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-3 text-xs font-semibold">
              <span className="flex items-center gap-1.5">
                <span
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ background: 'var(--sf-chart-sales)' }}
                />
                Revenue
              </span>
              <span className="flex items-center gap-1.5">
                <span
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ background: 'var(--sf-chart-profit)' }}
                />
                Net Profit
              </span>
            </div>
            <button
              type="button"
              onClick={() => setChartExpanded(true)}
              className="sf-btn sf-btn-sm"
            >
              <Expand size={14} />
              Expand Chart
            </button>
          </div>
        </div>

        <RevenueProfitChart points={chartPoints} height={260} />

        {/* Received vs Pending Payout Strip */}
        <div
          className="mt-4 grid grid-cols-1 gap-3 rounded-xl border p-3.5 sm:grid-cols-2"
          style={{ background: 'var(--sf-panel-dim)', borderColor: 'var(--sf-line)' }}
        >
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-xs font-semibold" style={{ color: 'var(--sf-muted)' }}>
                Received payouts ({dateWindow.label})
              </div>
              <div className="sf-mono mt-0.5 text-lg font-extrabold" style={{ color: 'var(--sf-success)' }}>
                {formatGBP(fromPence(periodMetrics.receivedPayoutPence))}
              </div>
            </div>
            <StatusPill tone="success" className="sf-mono">
              {periodMetrics.receivedCount} settled
            </StatusPill>
          </div>

          <div
            className="flex items-center justify-between gap-3 border-t pt-3 sm:border-t-0 sm:border-l sm:pt-0 sm:pl-4"
            style={{ borderColor: 'var(--sf-line)' }}
          >
            <div>
              <div className="text-xs font-semibold" style={{ color: 'var(--sf-muted)' }}>
                Pending payouts ({dateWindow.label})
              </div>
              <div className="sf-mono mt-0.5 text-lg font-extrabold" style={{ color: 'var(--sf-warning)' }}>
                {formatGBP(fromPence(periodMetrics.pendingPayoutPence))}
              </div>
            </div>
            <Link to="/sales?filter=pending" className="no-underline">
              <StatusPill tone="warning" className="sf-mono">
                {periodMetrics.pendingCount} pending
              </StatusPill>
            </Link>
          </div>
        </div>
      </section>

      {/* Bottom 2-column row: Monthly Targets + Personal Revenue Goal */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* Monthly Targets Panel */}
        <section className="sf-card flex flex-col justify-between p-5 xl:col-span-7">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="sf-eyebrow">Monthly Targets</div>
                <h2 className="mt-1 text-base font-bold">{formatMonthLabel(targetMonth)}</h2>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setTargetMonth((m) => shiftMonthIso(m, -1))}
                  aria-label="Previous month"
                  className="sf-btn sf-btn-sm"
                  style={{ paddingLeft: 10, paddingRight: 10 }}
                >
                  <ChevronLeft size={16} />
                </button>
                {targetMonth !== currentMonthIso && (
                  <button
                    type="button"
                    onClick={() => setTargetMonth(currentMonthIso)}
                    className="sf-btn sf-btn-sm text-xs"
                  >
                    This month
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setTargetMonth((m) => shiftMonthIso(m, 1))}
                  aria-label="Next month"
                  className="sf-btn sf-btn-sm"
                  style={{ paddingLeft: 10, paddingRight: 10 }}
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
              {/* Revenue Target Column */}
              <div
                className="rounded-xl border p-4"
                style={{ background: 'var(--sf-panel-dim)', borderColor: 'var(--sf-line)' }}
              >
                <label className="sf-label" htmlFor="sf-target-rev">
                  Revenue target (£)
                </label>
                <input
                  id="sf-target-rev"
                  type="number"
                  min="0"
                  step="10"
                  placeholder="e.g. 1800"
                  value={revTargetInput}
                  onChange={(e) => setRevTargetInput(e.target.value)}
                  className="sf-input sf-mono"
                />
                <div className="mt-3 flex items-baseline justify-between text-xs">
                  <span style={{ color: 'var(--sf-muted)' }}>Actual</span>
                  <span className="sf-mono font-bold">
                    {formatGBP(revActualGbp)}
                    {revTargetNum ? ` / ${formatGBP(revTargetNum)}` : ''}
                  </span>
                </div>
                <div
                  className="mt-1.5 h-2.5 w-full overflow-hidden rounded-full"
                  style={{ background: 'var(--sf-track)' }}
                >
                  <div
                    className="h-full rounded-full transition-all duration-300"
                    style={{
                      width: `${revTargetPct}%`,
                      background: 'var(--sf-chart-sales)',
                    }}
                  />
                </div>
                <div className="mt-1.5 flex justify-between text-[11px]" style={{ color: 'var(--sf-subtle)' }}>
                  <span>{revTargetNum ? `${formatPercent(revTargetPct, 0)} achieved` : 'No target saved'}</span>
                  {revTargetPence !== null && targetMonthActuals.revenuePence < revTargetPence && (
                    <span className="sf-mono">
                      {formatGBP(fromPence(revTargetPence - targetMonthActuals.revenuePence))} left
                    </span>
                  )}
                </div>
              </div>

              {/* Profit Target Column */}
              <div
                className="rounded-xl border p-4"
                style={{ background: 'var(--sf-panel-dim)', borderColor: 'var(--sf-line)' }}
              >
                <label className="sf-label" htmlFor="sf-target-prof">
                  Net profit target (£)
                </label>
                <input
                  id="sf-target-prof"
                  type="number"
                  min="0"
                  step="10"
                  placeholder="e.g. 950"
                  value={profTargetInput}
                  onChange={(e) => setProfTargetInput(e.target.value)}
                  className="sf-input sf-mono"
                />
                <div className="mt-3 flex items-baseline justify-between text-xs">
                  <span style={{ color: 'var(--sf-muted)' }}>Actual</span>
                  <span className="sf-mono font-bold">
                    {formatGBP(profActualGbp)}
                    {profTargetNum ? ` / ${formatGBP(profTargetNum)}` : ''}
                  </span>
                </div>
                <div
                  className="mt-1.5 h-2.5 w-full overflow-hidden rounded-full"
                  style={{ background: 'var(--sf-track)' }}
                >
                  <div
                    className="h-full rounded-full transition-all duration-300"
                    style={{
                      width: `${profTargetPct}%`,
                      background: 'var(--sf-chart-profit)',
                    }}
                  />
                </div>
                <div className="mt-1.5 flex justify-between text-[11px]" style={{ color: 'var(--sf-subtle)' }}>
                  <span>{profTargetNum ? `${formatPercent(profTargetPct, 0)} achieved` : 'No target saved'}</span>
                  {profTargetPence !== null && targetMonthActuals.profitPence < profTargetPence && (
                    <span className="sf-mono">
                      {formatGBP(fromPence(profTargetPence - targetMonthActuals.profitPence))} left
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
            {savedTarget && (
              <button
                type="button"
                onClick={() => setConfirmDeleteTarget(true)}
                className="sf-btn sf-btn-danger sf-btn-sm"
              >
                <Trash2 size={14} />
                Delete targets
              </button>
            )}
            <button type="button" onClick={handleSaveTarget} className="sf-btn sf-btn-primary sf-btn-sm">
              <Check size={14} />
              Save targets
            </button>
          </div>
        </section>

        {/* Personal Revenue Goal Card */}
        <section className="sf-card flex flex-col justify-between p-5 xl:col-span-5">
          <div>
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="sf-eyebrow flex items-center gap-1.5">
                  <Target size={13} style={{ color: 'var(--sf-accent)' }} />
                  Personal Revenue Goal
                </div>
                <h2 className="mt-1 text-lg font-extrabold tracking-tight">
                  {personalGoalStats.goal.title || '£10,000 Revenue Milestone'}
                </h2>
                <p className="mt-0.5 text-xs" style={{ color: 'var(--sf-muted)' }}>
                  Deadline: {formatUkDate(personalGoalStats.goal.deadlineDate)}
                </p>
              </div>
              <StatusPill tone="accent" className="sf-mono text-xs">
                {formatPercent(personalGoalStats.pct, 1)}
              </StatusPill>
            </div>

            <div className="mt-4">
              <div className="flex items-baseline justify-between">
                <span className="sf-mono text-2xl font-extrabold">
                  {formatGBP(personalGoalStats.confirmedRevGbp)}
                </span>
                <span className="sf-mono text-xs font-semibold" style={{ color: 'var(--sf-muted)' }}>
                  of {formatGBP(personalGoalStats.goal.targetAmount)}
                </span>
              </div>
              <div
                className="mt-2 h-3 w-full overflow-hidden rounded-full"
                style={{ background: 'var(--sf-track)' }}
              >
                <div
                  className="h-full rounded-full transition-all duration-300"
                  style={{
                    width: `${personalGoalStats.pct}%`,
                    background: 'linear-gradient(90deg, var(--sf-action-start), var(--sf-chart-profit))',
                  }}
                />
              </div>
            </div>

            <div
              className="mt-4 grid grid-cols-1 gap-2 rounded-xl border p-3 text-center sm:grid-cols-3"
              style={{ background: 'var(--sf-panel-dim)', borderColor: 'var(--sf-line)' }}
            >
              <div className="py-1 sm:py-0">
                <div className="text-[11px]" style={{ color: 'var(--sf-muted)' }}>
                  Remaining
                </div>
                <div className="sf-mono mt-0.5 text-sm font-bold">
                  {formatGBP(personalGoalStats.remainingGbp)}
                </div>
              </div>
              <div
                className="border-y py-2 sm:border-x sm:border-y-0 sm:px-1 sm:py-0"
                style={{ borderColor: 'var(--sf-line)' }}
              >
                <div className="flex items-center justify-center gap-1 text-[11px]" style={{ color: 'var(--sf-muted)' }}>
                  <Clock size={11} />
                  Days left
                </div>
                <div className="sf-mono mt-0.5 text-sm font-bold">
                  {personalGoalStats.daysRemaining}
                </div>
              </div>
              <div className="py-1 sm:py-0">
                <div className="text-[11px]" style={{ color: 'var(--sf-muted)' }}>
                  Weekly pace
                </div>
                <div className="sf-mono mt-0.5 text-sm font-bold">
                  {formatGBP(personalGoalStats.requiredWeeklyGbp)}
                </div>
              </div>
            </div>
          </div>

          <div className="mt-4 flex items-center justify-between border-t pt-3.5" style={{ borderColor: 'var(--sf-line-soft)' }}>
            <span className="text-xs" style={{ color: 'var(--sf-subtle)' }}>
              All-time confirmed net revenue
            </span>
            <Link
              to="/settings#personal-goal"
              className="inline-flex min-h-[44px] items-center gap-1 text-xs font-bold no-underline lg:min-h-[36px]"
              style={{ color: 'var(--sf-accent)' }}
            >
              Edit in Settings
              <ArrowRight size={14} />
            </Link>
          </div>
        </section>
      </div>

      {/* Expand Chart Modal */}
      <Modal
        open={chartExpanded}
        onClose={() => setChartExpanded(false)}
        title="Revenue & Net Profit Performance"
        subtitle={`Expanded view · ${dateWindow.label}`}
        size="xl"
        footer={
          <button type="button" className="sf-btn" onClick={() => setChartExpanded(false)}>
            Close
          </button>
        }
      >
        <div className="flex flex-col gap-5">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="sf-surface-dim p-3.5">
              <div className="text-xs" style={{ color: 'var(--sf-muted)' }}>
                Net Revenue
              </div>
              <div className="sf-mono mt-1 text-lg font-extrabold">
                {formatGBP(fromPence(periodMetrics.revenuePence))}
              </div>
            </div>
            <div className="sf-surface-dim p-3.5">
              <div className="text-xs" style={{ color: 'var(--sf-muted)' }}>
                Net Profit
              </div>
              <div className="sf-mono mt-1 text-lg font-extrabold" style={{ color: 'var(--sf-chart-profit)' }}>
                {formatGBP(fromPence(periodMetrics.profitPence))}
              </div>
            </div>
            <div className="sf-surface-dim p-3.5">
              <div className="text-xs" style={{ color: 'var(--sf-muted)' }}>
                Received Payouts
              </div>
              <div className="sf-mono mt-1 text-lg font-extrabold">
                {formatGBP(fromPence(periodMetrics.receivedPayoutPence))}
              </div>
            </div>
            <div className="sf-surface-dim p-3.5">
              <div className="text-xs" style={{ color: 'var(--sf-muted)' }}>
                Pending Payouts
              </div>
              <div className="sf-mono mt-1 text-lg font-extrabold">
                {formatGBP(fromPence(periodMetrics.pendingPayoutPence))}
              </div>
            </div>
          </div>

          <RevenueProfitChart points={chartPoints} height={420} />
        </div>
      </Modal>

      {/* Confirm Delete Monthly Targets Modal */}
      <ConfirmModal
        open={confirmDeleteTarget}
        onClose={() => setConfirmDeleteTarget(false)}
        onConfirm={() => deleteMonthlyTarget(targetMonth)}
        title="Delete monthly targets?"
        message={`Remove your saved revenue and profit targets for ${formatMonthLabel(targetMonth)}?`}
        confirmLabel="Delete targets"
        variant="danger"
      />
    </div>
  );
}
