import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowDownUp,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Download,
  Edit3,
  Layers,
  Package,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import { MultiMetricChart, type MultiMetricSeries } from '@/components/charts/SvgCharts';
import { ConfirmModal } from '@/components/ui/ConfirmModal';
import { EmptyState } from '@/components/ui/EmptyState';
import { Modal } from '@/components/ui/Modal';
import { StatusPill, toneForMarketplace, toneForStatus } from '@/components/ui/StatusPill';
import { buildCsv, triggerFileDownload } from '@/lib/csv';
import { addDaysIso, daysBetween, formatUkDate, formatUkShortDate, todayIso } from '@/lib/dates';
import {
  UK_FEE_PRESETS,
  calcEstimatedNetPayoutPence,
  calcNetSaleRevenuePence,
  calcOrderProfitPence,
  calcOrderROI,
  calcPayoutVariancePence,
  calcSalePromotionCostPence,
  calcUkMarketplaceFeePence,
  calcUnrecoveredReturnCostPence,
  calcVintedBumpEstimatePence,
  formatGBP,
  formatPercent,
  fromPence,
  isCompletedSale,
  isRefundedOrder,
  orderPayoutStatus,
  toPence,
  type UkFeePresetId,
} from '@/lib/money';
import { SaleFormSchema } from '@/lib/schemas';
import { useStockFlowStore } from '@/store/useStockFlowStore';
import type {
  DispatchStatus,
  Marketplace,
  OrderStatus,
  PayoutStatus,
  ReturnDisposition,
  SaleOrder,
} from '@/types/domain';

type SalesTab = 'history' | 'groups' | 'marketplaces';
type ChartTimeframe = '8w' | '6m' | 'all';
type MetricKey = 'revenue' | 'profit' | 'avgProfit' | 'roi' | 'turnover';
type SortKey = 'sale-desc' | 'newest' | 'oldest' | 'highest-sale' | 'highest-profit' | 'highest-roi';
type PageSize = 25 | 50 | 'all';
type RefundMode = 'none' | 'partial' | 'full';

const MARKETPLACES: Marketplace[] = ['Vinted', 'eBay', 'Facebook Marketplace', 'Other'];

const ORDER_STATUSES: OrderStatus[] = [
  'Paid',
  'Completed',
  'Awaiting dispatch',
  'Dispatched',
  'Shipped',
  'Awaiting completion',
  'Refunded',
  'Returned',
  'Cancelled',
];

interface SaleFormState {
  itemId: string;
  itemName: string;
  marketplace: Marketplace;
  sale: string;
  date: string;
  cost: string;
  purchaseDate: string;
  feePreset: UkFeePresetId;
  fees: string;
  postage: string;
  bumpUsed: boolean;
  bumpDays: 3 | 7;
  bumpListingPrice: string;
  bumpCost: string;
  status: OrderStatus;
  payoutStatus: PayoutStatus;
  dispatchStatus: DispatchStatus;
  ref: string;
  notes: string;
  refundMode: RefundMode;
  refundAmount: string;
  feeRefund: string;
  returnPostage: string;
  returnDisposition: ReturnDisposition;
}

interface BundleDraftLine {
  key: string;
  itemId: string | null;
  itemName: string;
  cost: string;
  saleShare: string;
}

function normalizeGroupKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/\|\s*rrp.*$/i, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function defaultFeePresetForMarketplace(marketplace: Marketplace): UkFeePresetId {
  if (marketplace === 'Vinted') return 'vinted-standard';
  if (marketplace === 'eBay') return 'ebay-uk-private';
  if (marketplace === 'Facebook Marketplace') return 'fb-local-cash';
  return 'custom';
}

function createEmptySaleForm(defaultMarketplace: Marketplace = 'Vinted'): SaleFormState {
  return {
    itemId: '',
    itemName: '',
    marketplace: defaultMarketplace,
    sale: '',
    date: todayIso(),
    cost: '',
    purchaseDate: '',
    feePreset: defaultFeePresetForMarketplace(defaultMarketplace),
    fees: '0.00',
    postage: '0.00',
    bumpUsed: false,
    bumpDays: 3,
    bumpListingPrice: '',
    bumpCost: '',
    status: 'Awaiting dispatch',
    payoutStatus: 'Pending',
    dispatchStatus: 'Awaiting dispatch',
    ref: '',
    notes: '',
    refundMode: 'none',
    refundAmount: '',
    feeRefund: '0.00',
    returnPostage: '0.00',
    returnDisposition: 'Pending',
  };
}

function orderToSaleForm(order: SaleOrder): SaleFormState {
  const isFullRefund = isRefundedOrder(order);
  const isPartial = !isFullRefund && (order.refundAmount ?? 0) > 0;
  return {
    itemId: order.itemId ?? '',
    itemName: order.itemName,
    marketplace: order.marketplace,
    sale: order.sale.toFixed(2),
    date: order.date.slice(0, 10),
    cost: order.cost !== null ? order.cost.toFixed(2) : '',
    purchaseDate: order.purchaseDate?.slice(0, 10) ?? '',
    feePreset: order.fees > 0 ? 'custom' : defaultFeePresetForMarketplace(order.marketplace),
    fees: order.fees.toFixed(2),
    postage: order.postage.toFixed(2),
    bumpUsed: Boolean(order.bumpUsed),
    bumpDays: order.bumpDays === 7 ? 7 : 3,
    bumpListingPrice:
      order.bumpListingPrice !== null && order.bumpListingPrice !== undefined
        ? order.bumpListingPrice.toFixed(2)
        : order.sale.toFixed(2),
    bumpCost:
      order.bumpCost !== null && order.bumpCost !== undefined
        ? order.bumpCost.toFixed(2)
        : order.bumpEstimate !== null && order.bumpEstimate !== undefined
          ? order.bumpEstimate.toFixed(2)
          : '',
    status: order.status,
    payoutStatus: orderPayoutStatus(order),
    dispatchStatus:
      order.dispatchStatus ?? (order.dispatchedAt ? 'Dispatched' : 'Awaiting dispatch'),
    ref: order.ref ?? '',
    notes: order.notes ?? '',
    refundMode: isFullRefund ? 'full' : isPartial ? 'partial' : 'none',
    refundAmount: order.refundAmount ? order.refundAmount.toFixed(2) : '',
    feeRefund: (order.feeRefund ?? 0).toFixed(2),
    returnPostage: (order.returnPostage ?? 0).toFixed(2),
    returnDisposition: order.returnDisposition ?? 'Pending',
  };
}

function startOfWeekIso(dateIso: string): string {
  const dt = new Date(`${dateIso.slice(0, 10)}T12:00:00Z`);
  const day = dt.getUTCDay();
  const offset = day === 0 ? -6 : 1 - day;
  return addDaysIso(dateIso.slice(0, 10), offset);
}

function parseMoneyInput(val: string): number {
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : 0;
}

export function SalesPage() {
  const db = useStockFlowStore((s) => s.db);
  const addSaleOrder = useStockFlowStore((s) => s.addSaleOrder);
  const updateSaleOrder = useStockFlowStore((s) => s.updateSaleOrder);
  const deleteSaleOrder = useStockFlowStore((s) => s.deleteSaleOrder);
  const markSaleDispatched = useStockFlowStore((s) => s.markSaleDispatched);
  const confirmPayouts = useStockFlowStore((s) => s.confirmPayouts);
  const markReturnArrived = useStockFlowStore((s) => s.markReturnArrived);
  const markPlatformDelisted = useStockFlowStore((s) => s.markPlatformDelisted);
  const addBuyerBundle = useStockFlowStore((s) => s.addBuyerBundle);
  const setProductGroupOverride = useStockFlowStore((s) => s.setProductGroupOverride);
  const updateSettings = useStockFlowStore((s) => s.updateSettings);
  const pushToast = useStockFlowStore((s) => s.pushToast);

  const [searchParams, setSearchParams] = useSearchParams();
  const filterParamRaw = searchParams.get('filter');
  const activeFilterParam: 'dispatch' | 'pending' | 'review' | null =
    filterParamRaw === 'dispatch' || filterParamRaw === 'pending' || filterParamRaw === 'review'
      ? filterParamRaw
      : null;
  const queryParam = searchParams.get('q');

  // Page & Tab state
  const [activeTab, setActiveTab] = useState<SalesTab>('history');
  const [timeframe, setTimeframe] = useState<ChartTimeframe>('8w');
  const [activeMetrics, setActiveMetrics] = useState<MetricKey[]>(['revenue', 'profit']);

  // History filter state
  const [search, setSearch] = useState(() => queryParam ?? '');
  const [includeRefunded, setIncludeRefunded] = useState(true);
  const [sortBy, setSortBy] = useState<SortKey>('sale-desc');
  const [pageSize, setPageSize] = useState<PageSize>(25);
  const [page, setPage] = useState(1);

  useEffect(() => {
    if (activeFilterParam) {
      setActiveTab('history');
      setPage(1);
    }
  }, [activeFilterParam]);

  useEffect(() => {
    if (queryParam !== null && queryParam.trim() !== '') {
      setSearch(queryParam);
      setActiveTab('history');
      setPage(1);
    }
  }, [queryParam]);

  const clearUrlFilter = () => {
    const next = new URLSearchParams(searchParams);
    next.delete('filter');
    setSearchParams(next, { replace: true });
    setPage(1);
  };

  const viewMode = db.settings.salesViewMode ?? 'normal';

  // Pending payout receipts state
  const [selectedPayoutIds, setSelectedPayoutIds] = useState<Record<string, boolean>>({});
  const [payoutInputByOrder, setPayoutInputByOrder] = useState<Record<string, string>>({});

  // Record / Edit Sale Modal state
  const [saleModalOpen, setSaleModalOpen] = useState(false);
  const [editingOrderId, setEditingOrderId] = useState<string | null>(null);
  const [saleForm, setSaleForm] = useState<SaleFormState>(() =>
    createEmptySaleForm(db.settings.lastListingMarketplace),
  );
  const [saleFormError, setSaleFormError] = useState<string | null>(null);
  const [refundOpen, setRefundOpen] = useState(false);

  // Buyer Bundle Modals state
  const [bundleModalOpen, setBundleModalOpen] = useState(false);
  const [bundleMarketplace, setBundleMarketplace] = useState<Marketplace>('Vinted');
  const [bundleDate, setBundleDate] = useState(todayIso());
  const [bundleRef, setBundleRef] = useState('');
  const [bundleTotalSale, setBundleTotalSale] = useState('');
  const [bundleFees, setBundleFees] = useState('0.00');
  const [bundlePostage, setBundlePostage] = useState('0.00');
  const [bundleBumpUsed, setBundleBumpUsed] = useState(false);
  const [bundleBumpCost, setBundleBumpCost] = useState('0.00');
  const [bundleLines, setBundleLines] = useState<BundleDraftLine[]>([]);
  const [bundleItemPicker, setBundleItemPicker] = useState('');
  const [bundleCustomName, setBundleCustomName] = useState('');
  const [bundleCustomCost, setBundleCustomCost] = useState('');

  const [inspectBundleId, setInspectBundleId] = useState<string | null>(null);

  // Rename / Merge Product Group Modal state
  const [groupEditTarget, setGroupEditTarget] = useState<{
    currentLabel: string;
    sourceKeys: string[];
  } | null>(null);
  const [groupNewName, setGroupNewName] = useState('');

  // Delete confirmation
  const [deleteTarget, setDeleteTarget] = useState<SaleOrder | null>(null);

  // Derived collections
  const completedOrders = useMemo(
    () => db.orders.filter((o) => isCompletedSale(o)),
    [db.orders],
  );

  const activeNonRefundedOrders = useMemo(
    () => completedOrders.filter((o) => !isRefundedOrder(o)),
    [completedOrders],
  );

  const delistQueue = useMemo(
    () =>
      db.orders.filter(
        (o) =>
          !isRefundedOrder(o) &&
          o.status !== 'Cancelled' &&
          (o.delistRemainingPlatforms?.length ?? 0) > 0,
      ),
    [db.orders],
  );

  const pendingPayoutOrders = useMemo(
    () =>
      db.orders
        .filter(
          (o) =>
            o.status !== 'Cancelled' &&
            !isRefundedOrder(o) &&
            orderPayoutStatus(o) === 'Pending',
        )
        .sort((a, b) => b.date.localeCompare(a.date) || (b.saleNumber ?? 0) - (a.saleNumber ?? 0)),
    [db.orders],
  );

  // Summary metrics (exact integer pence)
  const summary = useMemo(() => {
    let netRevenuePence = 0;
    let recordedProfitPence = 0;
    let costedCount = 0;
    let roiSum = 0;
    let roiCount = 0;
    let turnoverSum = 0;
    let turnoverCount = 0;

    let pendingPayoutPence = 0;
    let pendingCount = 0;
    let receivedPayoutPence = 0;
    let receivedCount = 0;
    let variancePence = 0;
    let varianceCount = 0;

    for (const order of db.orders) {
      if (order.status === 'Cancelled' || isRefundedOrder(order)) continue;

      const pStatus = orderPayoutStatus(order);
      if (pStatus === 'Pending') {
        pendingCount++;
        pendingPayoutPence += calcEstimatedNetPayoutPence(order);
      } else if (pStatus === 'Received') {
        receivedCount++;
        const actual = toPence(order.payoutAmount);
        receivedPayoutPence += actual !== null ? actual : calcEstimatedNetPayoutPence(order);
        const variance = calcPayoutVariancePence(order);
        if (variance !== null) {
          variancePence += variance;
          varianceCount++;
        }
      }

      if (!isCompletedSale(order)) continue;
      netRevenuePence += calcNetSaleRevenuePence(order);
      const profit = calcOrderProfitPence(order);
      if (profit !== null) {
        recordedProfitPence += profit;
        costedCount++;
      }
      const roi = calcOrderROI(order);
      if (roi !== null) {
        roiSum += roi;
        roiCount++;
      }
      if (order.purchaseDate) {
        const diff = daysBetween(order.purchaseDate, order.date);
        if (diff !== null && diff >= 0) {
          turnoverSum += diff;
          turnoverCount++;
        }
      }
    }

    const avgProfitPence = costedCount > 0 ? Math.round(recordedProfitPence / costedCount) : null;
    const avgSalePence =
      activeNonRefundedOrders.length > 0
        ? Math.round(netRevenuePence / activeNonRefundedOrders.length)
        : null;
    const avgRoi = roiCount > 0 ? roiSum / roiCount : null;
    const avgTurnover = turnoverCount > 0 ? turnoverSum / turnoverCount : null;

    // Weekly sell-through rate over last 28 days
    const today = todayIso();
    const cutoff28 = addDaysIso(today, -28);
    const soldLast28 = activeNonRefundedOrders.filter((o) => o.date >= cutoff28).length;
    const activeStock = db.inventory.filter(
      (i) => i.status === 'In stock' || i.status === 'Listed',
    ).length;
    const weeklySalesRate = soldLast28 / 4;
    const denom = activeStock + soldLast28;
    const weeklySellThroughPct = denom > 0 ? (weeklySalesRate / denom) * 100 : null;

    return {
      netRevenue: fromPence(netRevenuePence),
      recordedProfit: fromPence(recordedProfitPence),
      costedCount,
      completedCount: activeNonRefundedOrders.length,
      pendingPayout: fromPence(pendingPayoutPence),
      pendingCount,
      receivedPayout: fromPence(receivedPayoutPence),
      receivedCount,
      variance: fromPence(variancePence),
      varianceCount,
      avgProfit: avgProfitPence !== null ? fromPence(avgProfitPence) : null,
      avgSale: avgSalePence !== null ? fromPence(avgSalePence) : null,
      avgRoi,
      avgTurnover,
      weeklySalesRate,
      weeklySellThroughPct,
    };
  }, [db.orders, db.inventory, activeNonRefundedOrders]);

  // Chart Buckets & Series
  const chartData = useMemo(() => {
    const today = todayIso();
    const buckets: Array<{ key: string; label: string; orders: SaleOrder[] }> = [];

    if (timeframe === '8w') {
      const thisMonday = startOfWeekIso(today);
      for (let i = 7; i >= 0; i--) {
        const wkStart = addDaysIso(thisMonday, -i * 7);
        const wkEnd = addDaysIso(wkStart, 6);
        const inWeek = activeNonRefundedOrders.filter(
          (o) => o.date >= wkStart && o.date <= wkEnd,
        );
        buckets.push({
          key: wkStart,
          label: formatUkShortDate(wkStart),
          orders: inWeek,
        });
      }
    } else if (timeframe === '6m') {
      const now = new Date(`${today}T12:00:00Z`);
      for (let i = 5; i >= 0; i--) {
        const dt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
        const ym = dt.toISOString().slice(0, 7);
        const label = dt.toLocaleDateString('en-GB', { month: 'short', year: '2-digit' });
        buckets.push({
          key: ym,
          label,
          orders: activeNonRefundedOrders.filter((o) => o.date.startsWith(ym)),
        });
      }
    } else {
      const byMonth = new Map<string, SaleOrder[]>();
      for (const o of activeNonRefundedOrders) {
        const ym = o.date.slice(0, 7);
        const arr = byMonth.get(ym) ?? [];
        arr.push(o);
        byMonth.set(ym, arr);
      }
      const keys = [...byMonth.keys()].sort();
      for (const ym of keys) {
        const dt = new Date(`${ym}-01T12:00:00Z`);
        const label = dt.toLocaleDateString('en-GB', { month: 'short', year: '2-digit' });
        buckets.push({ key: ym, label, orders: byMonth.get(ym) ?? [] });
      }
    }

    const labels = buckets.map((b) => b.label);

    const revValues = buckets.map((b) =>
      fromPence(b.orders.reduce((sum, o) => sum + calcNetSaleRevenuePence(o), 0)),
    );
    const profValues = buckets.map((b) => {
      let total = 0;
      let hasAny = false;
      for (const o of b.orders) {
        const p = calcOrderProfitPence(o);
        if (p !== null) {
          total += p;
          hasAny = true;
        }
      }
      return b.orders.length === 0 ? 0 : hasAny ? fromPence(total) : null;
    });
    const avgProfValues = buckets.map((b) => {
      let total = 0;
      let cnt = 0;
      for (const o of b.orders) {
        const p = calcOrderProfitPence(o);
        if (p !== null) {
          total += p;
          cnt++;
        }
      }
      return cnt > 0 ? fromPence(Math.round(total / cnt)) : null;
    });
    const roiValues = buckets.map((b) => {
      let sum = 0;
      let cnt = 0;
      for (const o of b.orders) {
        const r = calcOrderROI(o);
        if (r !== null) {
          sum += r;
          cnt++;
        }
      }
      return cnt > 0 ? Math.round((sum / cnt) * 10) / 10 : null;
    });
    const turnoverValues = buckets.map((b) => {
      let sum = 0;
      let cnt = 0;
      for (const o of b.orders) {
        if (!o.purchaseDate) continue;
        const d = daysBetween(o.purchaseDate, o.date);
        if (d !== null && d >= 0) {
          sum += d;
          cnt++;
        }
      }
      return cnt > 0 ? Math.round((sum / cnt) * 10) / 10 : null;
    });

    const allSeries: Record<MetricKey, MultiMetricSeries> = {
      revenue: {
        id: 'revenue',
        label: 'Revenue (£)',
        color: 'var(--sf-chart-sales)',
        unit: 'gbp',
        values: revValues,
      },
      profit: {
        id: 'profit',
        label: 'Net Profit (£)',
        color: 'var(--sf-chart-profit)',
        unit: 'gbp',
        values: profValues,
      },
      avgProfit: {
        id: 'avgProfit',
        label: 'Avg Profit (£)',
        color: 'var(--sf-chart-avg)',
        unit: 'gbp',
        values: avgProfValues,
      },
      roi: {
        id: 'roi',
        label: 'ROI (%)',
        color: 'var(--sf-chart-roi)',
        unit: 'percent',
        values: roiValues,
      },
      turnover: {
        id: 'turnover',
        label: 'Turnover (days)',
        color: 'var(--sf-chart-turnover)',
        unit: 'days',
        values: turnoverValues,
      },
    };

    return {
      labels,
      series: activeMetrics.map((k) => allSeries[k]),
    };
  }, [activeNonRefundedOrders, timeframe, activeMetrics]);

  // Filtered & sorted sales history
  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    const skuDigits = q.replace(/^sku\s*/i, '').replace(/^#/, '').trim();

    return db.orders
      .filter((o) => {
        if (activeFilterParam === 'dispatch') {
          const awaiting =
            !isRefundedOrder(o) &&
            o.status !== 'Cancelled' &&
            !o.dispatchedAt &&
            (o.dispatchStatus === 'Awaiting dispatch' || o.status === 'Awaiting dispatch');
          if (!awaiting) return false;
        } else if (activeFilterParam === 'pending') {
          if (!isCompletedSale(o) || isRefundedOrder(o) || orderPayoutStatus(o) !== 'Pending') {
            return false;
          }
        } else if (activeFilterParam === 'review') {
          const needsReview =
            isCompletedSale(o) &&
            !isRefundedOrder(o) &&
            (o.cost === null || (!o.purchaseDate && orderPayoutStatus(o) === 'Received'));
          if (!needsReview) return false;
        } else if (!includeRefunded && isRefundedOrder(o)) {
          return false;
        }
        if (!q) return true;
        const saleTag = o.saleNumber ? `#${o.saleNumber}` : '';
        const skuTag = o.sku ? `sku ${o.sku}` : '';
        return (
          o.itemName.toLowerCase().includes(q) ||
          o.marketplace.toLowerCase().includes(q) ||
          o.date.toLowerCase().includes(q) ||
          (o.ref ?? '').toLowerCase().includes(q) ||
          saleTag.includes(q) ||
          skuTag.includes(q) ||
          (skuDigits !== '' &&
            (String(o.sku ?? '') === skuDigits || String(o.saleNumber ?? '') === skuDigits))
        );
      })
      .sort((a, b) => {
        switch (sortBy) {
          case 'newest':
            return b.date.localeCompare(a.date) || (b.saleNumber ?? 0) - (a.saleNumber ?? 0);
          case 'oldest':
            return a.date.localeCompare(b.date) || (a.saleNumber ?? 0) - (b.saleNumber ?? 0);
          case 'highest-sale':
            return calcNetSaleRevenuePence(b) - calcNetSaleRevenuePence(a);
          case 'highest-profit':
            return (
              (calcOrderProfitPence(b) ?? Number.NEGATIVE_INFINITY) -
              (calcOrderProfitPence(a) ?? Number.NEGATIVE_INFINITY)
            );
          case 'highest-roi':
            return (
              (calcOrderROI(b) ?? Number.NEGATIVE_INFINITY) -
              (calcOrderROI(a) ?? Number.NEGATIVE_INFINITY)
            );
          case 'sale-desc':
          default:
            return (b.saleNumber ?? 0) - (a.saleNumber ?? 0) || b.date.localeCompare(a.date);
        }
      });
  }, [db.orders, search, includeRefunded, sortBy, activeFilterParam]);

  const totalPages = pageSize === 'all' ? 1 : Math.max(1, Math.ceil(filteredOrders.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginatedOrders = useMemo(() => {
    if (pageSize === 'all') return filteredOrders;
    const start = (safePage - 1) * pageSize;
    return filteredOrders.slice(start, start + pageSize);
  }, [filteredOrders, pageSize, safePage]);

  // Product Groups aggregation
  const productGroups = useMemo(() => {
    const mappings = db.settings.productGroupMappings ?? {};
    const map = new Map<
      string,
      {
        label: string;
        sourceKeys: Set<string>;
        count: number;
        netRevenuePence: number;
        profitPence: number;
        costedCount: number;
        roiSum: number;
        roiCount: number;
      }
    >();

    for (const order of activeNonRefundedOrders) {
      const sourceKey = normalizeGroupKey(order.itemName) || order.itemName.toLowerCase();
      const mapped = mappings[sourceKey]?.trim() || order.productGroupOverride?.trim();
      const displayLabel = mapped || order.itemName.replace(/\|\s*rrp.*$/i, '').trim();
      const bucketKey = displayLabel.toLowerCase();

      const existing = map.get(bucketKey) ?? {
        label: displayLabel,
        sourceKeys: new Set<string>(),
        count: 0,
        netRevenuePence: 0,
        profitPence: 0,
        costedCount: 0,
        roiSum: 0,
        roiCount: 0,
      };
      existing.sourceKeys.add(sourceKey);
      existing.count += 1;
      existing.netRevenuePence += calcNetSaleRevenuePence(order);
      const prof = calcOrderProfitPence(order);
      if (prof !== null) {
        existing.profitPence += prof;
        existing.costedCount += 1;
      }
      const roi = calcOrderROI(order);
      if (roi !== null) {
        existing.roiSum += roi;
        existing.roiCount += 1;
      }
      map.set(bucketKey, existing);
    }

    return [...map.values()]
      .map((g) => ({
        label: g.label,
        sourceKeys: [...g.sourceKeys],
        count: g.count,
        netRevenue: fromPence(g.netRevenuePence),
        profit: g.costedCount > 0 ? fromPence(g.profitPence) : null,
        avgProfit: g.costedCount > 0 ? fromPence(Math.round(g.profitPence / g.costedCount)) : null,
        avgRoi: g.roiCount > 0 ? g.roiSum / g.roiCount : null,
      }))
      .sort((a, b) => b.netRevenue - a.netRevenue);
  }, [activeNonRefundedOrders, db.settings.productGroupMappings]);

  // Marketplace Profitability breakdown
  const marketplaceRows = useMemo(() => {
    return MARKETPLACES.map((mp) => {
      const mpOrders = completedOrders.filter((o) => o.marketplace === mp);
      const nonRef = mpOrders.filter((o) => !isRefundedOrder(o));
      const refunded = mpOrders.filter((o) => isRefundedOrder(o));

      let netRevPence = 0;
      let profitPence = 0;
      let costedCount = 0;
      let roiSum = 0;
      let roiCount = 0;

      for (const o of nonRef) {
        netRevPence += calcNetSaleRevenuePence(o);
        const p = calcOrderProfitPence(o);
        if (p !== null) {
          profitPence += p;
          costedCount++;
        }
        const r = calcOrderROI(o);
        if (r !== null) {
          roiSum += r;
          roiCount++;
        }
      }

      const unrecoveredReturnsPence = refunded.reduce(
        (sum, o) => sum + calcUnrecoveredReturnCostPence(o),
        0,
      );

      return {
        marketplace: mp,
        salesCount: nonRef.length,
        refundCount: refunded.length,
        netRevenue: fromPence(netRevPence),
        recordedProfit: costedCount > 0 ? fromPence(profitPence) : null,
        unrecoveredReturns: fromPence(unrecoveredReturnsPence),
        avgProfit: costedCount > 0 ? fromPence(Math.round(profitPence / costedCount)) : null,
        avgRoi: roiCount > 0 ? roiSum / roiCount : null,
      };
    });
  }, [completedOrders]);

  // Live preview calculation for Record / Edit Sale modal
  const liveSalePreview = useMemo(() => {
    const saleVal = parseMoneyInput(saleForm.sale);
    const costVal = saleForm.cost.trim() === '' ? null : parseMoneyInput(saleForm.cost);
    const feesVal = parseMoneyInput(saleForm.fees);
    const postageVal = parseMoneyInput(saleForm.postage);
    const feeRefundVal = saleForm.refundMode === 'none' ? 0 : parseMoneyInput(saleForm.feeRefund);
    const returnPostageVal =
      saleForm.refundMode === 'none' ? 0 : parseMoneyInput(saleForm.returnPostage);
    const refundAmtVal =
      saleForm.refundMode === 'none'
        ? 0
        : saleForm.refundMode === 'full'
          ? saleVal
          : parseMoneyInput(saleForm.refundAmount);
    const bumpCostVal =
      saleForm.marketplace === 'Vinted' && saleForm.bumpUsed
        ? saleForm.bumpCost.trim() !== ''
          ? parseMoneyInput(saleForm.bumpCost)
          : (() => {
              const est = calcVintedBumpEstimatePence(
                parseMoneyInput(saleForm.bumpListingPrice || saleForm.sale),
                saleForm.bumpDays,
              );
              return est !== null ? fromPence(est) : 0;
            })()
        : 0;

    const previewOrder: SaleOrder = {
      id: 'preview',
      itemName: saleForm.itemName || 'Preview',
      marketplace: saleForm.marketplace,
      date: saleForm.date || todayIso(),
      sale: saleVal,
      cost: costVal,
      fees: feesVal,
      feeRefund: feeRefundVal,
      postage: postageVal,
      returnPostage: returnPostageVal,
      bumpUsed: saleForm.marketplace === 'Vinted' && saleForm.bumpUsed,
      bumpDays: saleForm.bumpDays,
      bumpCost: bumpCostVal,
      refundAmount: refundAmtVal,
      returnDisposition: saleForm.returnDisposition,
      status: saleForm.refundMode === 'full' ? 'Refunded' : saleForm.status,
      payoutStatus: saleForm.refundMode === 'full' ? 'Refunded' : saleForm.payoutStatus,
    };

    const netRevPence = calcNetSaleRevenuePence(previewOrder);
    const profitPence = calcOrderProfitPence(previewOrder);
    const roi = calcOrderROI(previewOrder);
    const estPayoutPence = calcEstimatedNetPayoutPence(previewOrder);
    const unrecoveredPence = calcUnrecoveredReturnCostPence(previewOrder);

    return {
      netRevenue: fromPence(netRevPence),
      profit: profitPence !== null ? fromPence(profitPence) : null,
      roi,
      estPayout: fromPence(estPayoutPence),
      unrecovered: fromPence(unrecoveredPence),
      isFullRefund: saleForm.refundMode === 'full',
      bumpCostVal,
    };
  }, [saleForm]);

  const availableInventoryForSale = useMemo(() => {
    const editingItemId = editingOrderId
      ? db.orders.find((o) => o.id === editingOrderId)?.itemId
      : null;
    return db.inventory
      .filter((i) => i.status !== 'Sold' || i.id === editingItemId)
      .sort((a, b) => (b.skuNumber ?? 0) - (a.skuNumber ?? 0));
  }, [db.inventory, editingOrderId]);

  // Handlers
  const toggleMetric = (key: MetricKey) => {
    setActiveMetrics((prev) => {
      if (prev.includes(key)) {
        return prev.length > 1 ? prev.filter((k) => k !== key) : prev;
      }
      return [...prev, key];
    });
  };

  const handleExportCsv = () => {
    if (filteredOrders.length === 0) {
      pushToast({ type: 'info', message: 'No sales match the current filter to export.' });
      return;
    }
    const rows = filteredOrders.map((o) => {
      const profitPence = calcOrderProfitPence(o);
      const roi = calcOrderROI(o);
      const promoPence = calcSalePromotionCostPence(o) ?? 0;
      return {
        SaleNumber: o.saleNumber ?? '',
        SKU: o.sku ?? '',
        Date: o.date,
        Item: o.itemName,
        Marketplace: o.marketplace,
        GrossSaleGBP: o.sale.toFixed(2),
        RefundGBP: (o.refundAmount ?? 0).toFixed(2),
        NetRevenueGBP: fromPence(calcNetSaleRevenuePence(o)).toFixed(2),
        CostGBP: o.cost !== null ? o.cost.toFixed(2) : '',
        FeesGBP: o.fees.toFixed(2),
        PostageGBP: o.postage.toFixed(2),
        BumpGBP: fromPence(promoPence).toFixed(2),
        NetProfitGBP: profitPence !== null ? fromPence(profitPence).toFixed(2) : '',
        ROIPercent: roi !== null ? roi.toFixed(1) : '',
        OrderStatus: o.status,
        PayoutStatus: orderPayoutStatus(o),
        DispatchStatus: o.dispatchStatus ?? (o.dispatchedAt ? 'Dispatched' : 'Awaiting dispatch'),
        Reference: o.ref ?? '',
      };
    });
    const csv = buildCsv(rows);
    triggerFileDownload(`stockflow-sales-${todayIso()}.csv`, csv, 'text/csv;charset=utf-8');
    pushToast({ type: 'success', message: `Exported ${rows.length} sales to CSV.` });
  };

  const openNewSaleModal = () => {
    setEditingOrderId(null);
    setSaleForm(createEmptySaleForm(db.settings.lastListingMarketplace));
    setSaleFormError(null);
    setRefundOpen(false);
    setSaleModalOpen(true);
  };

  const openEditSaleModal = (order: SaleOrder) => {
    setEditingOrderId(order.id);
    const form = orderToSaleForm(order);
    setSaleForm(form);
    setSaleFormError(null);
    setRefundOpen(form.refundMode !== 'none');
    setSaleModalOpen(true);
  };

  const handleSelectInventoryItem = (itemId: string) => {
    const item = db.inventory.find((i) => i.id === itemId);
    if (!item) {
      setSaleForm((prev) => ({ ...prev, itemId: '' }));
      return;
    }
    setSaleForm((prev) => {
      const nextSaleStr =
        prev.sale.trim() === '' && item.targetPrice !== null
          ? item.targetPrice.toFixed(2)
          : prev.sale;
      const saleNum = parseMoneyInput(nextSaleStr);
      const recomputedFee =
        prev.feePreset === 'custom'
          ? prev.fees
          : fromPence(calcUkMarketplaceFeePence(saleNum, prev.feePreset)).toFixed(2);
      const nextBumpCost =
        prev.bumpUsed && prev.marketplace === 'Vinted'
          ? (() => {
              const est = calcVintedBumpEstimatePence(saleNum, prev.bumpDays);
              return est !== null ? fromPence(est).toFixed(2) : prev.bumpCost;
            })()
          : prev.bumpCost;
      return {
        ...prev,
        itemId: item.id,
        itemName: item.name,
        cost: item.buyCost !== null ? item.buyCost.toFixed(2) : prev.cost,
        purchaseDate: item.purchaseDate?.slice(0, 10) ?? prev.purchaseDate,
        sale: nextSaleStr,
        fees: recomputedFee,
        bumpListingPrice: nextSaleStr,
        bumpCost: nextBumpCost,
      };
    });
  };

  const handleMarketplaceChange = (mp: Marketplace) => {
    setSaleForm((prev) => {
      const preset = defaultFeePresetForMarketplace(mp);
      const saleNum = parseMoneyInput(prev.sale);
      const feePence = calcUkMarketplaceFeePence(saleNum, preset);
      return {
        ...prev,
        marketplace: mp,
        feePreset: preset,
        fees: fromPence(feePence).toFixed(2),
        bumpUsed: mp === 'Vinted' ? prev.bumpUsed : false,
      };
    });
  };

  const handleSalePriceChange = (val: string) => {
    setSaleForm((prev) => {
      const saleNum = parseMoneyInput(val);
      const nextFees =
        prev.feePreset === 'custom'
          ? prev.fees
          : fromPence(calcUkMarketplaceFeePence(saleNum, prev.feePreset)).toFixed(2);
      let nextBumpCost = prev.bumpCost;
      if (prev.marketplace === 'Vinted' && prev.bumpUsed) {
        const est = calcVintedBumpEstimatePence(
          parseMoneyInput(prev.bumpListingPrice || val),
          prev.bumpDays,
        );
        if (est !== null) nextBumpCost = fromPence(est).toFixed(2);
      }
      return {
        ...prev,
        sale: val,
        fees: nextFees,
        bumpCost: nextBumpCost,
      };
    });
  };

  const handleApplyFeePreset = (presetId: UkFeePresetId) => {
    setSaleForm((prev) => {
      const saleNum = parseMoneyInput(prev.sale);
      const nextFees =
        presetId === 'custom'
          ? prev.fees
          : fromPence(calcUkMarketplaceFeePence(saleNum, presetId)).toFixed(2);
      return {
        ...prev,
        feePreset: presetId,
        fees: nextFees,
      };
    });
  };

  const handleToggleBump = (enabled: boolean) => {
    setSaleForm((prev) => {
      const listingVal = parseMoneyInput(prev.bumpListingPrice || prev.sale);
      const est = enabled ? calcVintedBumpEstimatePence(listingVal, prev.bumpDays) : null;
      return {
        ...prev,
        bumpUsed: enabled,
        bumpListingPrice: prev.bumpListingPrice || prev.sale,
        bumpCost: enabled && est !== null ? fromPence(est).toFixed(2) : '',
      };
    });
  };

  const handleBumpDaysChange = (days: 3 | 7) => {
    setSaleForm((prev) => {
      const listingVal = parseMoneyInput(prev.bumpListingPrice || prev.sale);
      const est = calcVintedBumpEstimatePence(listingVal, days);
      return {
        ...prev,
        bumpDays: days,
        bumpCost: est !== null ? fromPence(est).toFixed(2) : prev.bumpCost,
      };
    });
  };

  const handleSaveSale = () => {
    const trimmedName = saleForm.itemName.trim();
    const rawSale = saleForm.sale.trim() === '' ? NaN : Number(saleForm.sale);
    const rawCost = saleForm.cost.trim() === '' ? null : Number(saleForm.cost);
    const rawFees = saleForm.fees.trim() === '' ? 0 : Number(saleForm.fees);
    const rawPostage = saleForm.postage.trim() === '' ? 0 : Number(saleForm.postage);

    const isVintedBump = saleForm.marketplace === 'Vinted' && saleForm.bumpUsed;
    const bumpListingNum = isVintedBump
      ? parseMoneyInput(saleForm.bumpListingPrice || saleForm.sale)
      : null;
    const bumpEstPence =
      isVintedBump && bumpListingNum !== null
        ? calcVintedBumpEstimatePence(bumpListingNum, saleForm.bumpDays)
        : null;
    const bumpCostVal = isVintedBump
      ? saleForm.bumpCost.trim() !== ''
        ? parseMoneyInput(saleForm.bumpCost)
        : bumpEstPence !== null
          ? fromPence(bumpEstPence)
          : 0
      : 0;

    const isFullRefund = saleForm.refundMode === 'full';
    const isPartialRefund = saleForm.refundMode === 'partial';
    const safeSaleForRefund = Number.isFinite(rawSale) && rawSale > 0 ? Math.round(rawSale * 100) / 100 : 0;
    const refundAmountVal = isFullRefund
      ? safeSaleForRefund
      : isPartialRefund
        ? Math.min(safeSaleForRefund, parseMoneyInput(saleForm.refundAmount))
        : 0;

    const resolvedStatus: OrderStatus = isFullRefund
      ? saleForm.status === 'Returned'
        ? 'Returned'
        : 'Refunded'
      : isRefundedOrder({ status: saleForm.status })
        ? 'Completed'
        : saleForm.status;

    const resolvedPayoutStatus: PayoutStatus = isFullRefund
      ? 'Refunded'
      : saleForm.payoutStatus === 'Refunded'
        ? 'Pending'
        : saleForm.payoutStatus;

    const resolvedDispatchStatus: DispatchStatus =
      resolvedStatus === 'Dispatched' || resolvedStatus === 'Shipped'
        ? 'Dispatched'
        : resolvedStatus === 'Awaiting dispatch'
          ? 'Awaiting dispatch'
          : saleForm.dispatchStatus;

    const validated = SaleFormSchema.safeParse({
      itemName: trimmedName,
      itemId: saleForm.itemId || null,
      marketplace: saleForm.marketplace,
      date: saleForm.date || todayIso(),
      purchaseDate: saleForm.purchaseDate || null,
      sale: Number.isFinite(rawSale) ? Math.round(rawSale * 100) / 100 : 0,
      cost: rawCost === null ? null : Number.isFinite(rawCost) ? Math.round(rawCost * 100) / 100 : -1,
      fees: Number.isFinite(rawFees) ? Math.round(rawFees * 100) / 100 : -1,
      postage: Number.isFinite(rawPostage) ? Math.round(rawPostage * 100) / 100 : -1,
      returnPostage: saleForm.refundMode === 'none' ? 0 : parseMoneyInput(saleForm.returnPostage),
      feeRefund: saleForm.refundMode === 'none' ? 0 : parseMoneyInput(saleForm.feeRefund),
      bumpUsed: isVintedBump,
      bumpDays: isVintedBump ? saleForm.bumpDays : null,
      bumpCost: bumpCostVal,
      refundAmount: refundAmountVal,
      status: resolvedStatus,
      payoutStatus: resolvedPayoutStatus,
      ref: saleForm.ref.trim(),
      notes: saleForm.notes.trim(),
    });

    if (!validated.success) {
      const msg = validated.error.issues[0]?.message ?? 'Please check the sale fields.';
      setSaleFormError(msg);
      pushToast({ type: 'warning', message: msg });
      return;
    }

    setSaleFormError(null);
    const v = validated.data;
    const existingOrder = editingOrderId
      ? db.orders.find((o) => o.id === editingOrderId)
      : undefined;

    const preservedDispatchedAt =
      resolvedDispatchStatus === 'Dispatched'
        ? (existingOrder?.dispatchedAt ?? todayIso())
        : null;
    const preservedRefundDate =
      saleForm.refundMode !== 'none'
        ? (existingOrder?.refundDate ?? todayIso())
        : null;

    const payload: Omit<SaleOrder, 'id' | 'saleNumber'> = {
      itemId: v.itemId ?? null,
      itemName: v.itemName,
      marketplace: v.marketplace,
      date: v.date,
      purchaseDate: v.purchaseDate ?? null,
      sale: v.sale,
      cost: v.cost,
      fees: v.fees,
      feeRefund: v.feeRefund,
      postage: v.postage,
      returnPostage: v.returnPostage,
      bumpUsed: v.bumpUsed,
      bumpDays: v.bumpDays,
      bumpListingPrice: bumpListingNum,
      bumpEstimate: bumpEstPence !== null ? fromPence(bumpEstPence) : null,
      bumpCost: v.bumpCost,
      refundAmount: v.refundAmount,
      refundDate: preservedRefundDate,
      returnDisposition: saleForm.refundMode !== 'none' ? saleForm.returnDisposition : null,
      status: v.status,
      payoutStatus: v.payoutStatus,
      dispatchStatus: resolvedDispatchStatus,
      dispatchedAt: preservedDispatchedAt,
      ref: v.ref || undefined,
      notes: v.notes || undefined,
    };

    if (editingOrderId) {
      updateSaleOrder(editingOrderId, payload);
      pushToast({ type: 'success', message: `Updated sale "${v.itemName}".` });
    } else {
      const created = addSaleOrder(payload);
      const toDelist = created.delistRemainingPlatforms ?? [];
      if (toDelist.length > 0) {
        pushToast({
          type: 'warning',
          durationMs: 6500,
          message: `Recorded Sale #${created.saleNumber}. Remember to delist from: ${toDelist.join(', ')}.`,
        });
      } else {
        pushToast({
          type: 'success',
          message: `Recorded Sale #${created.saleNumber} (${formatGBP(created.sale)}).`,
        });
      }
    }
    setSaleModalOpen(false);
  };

  // Pending Payout helpers
  const allPendingSelected =
    pendingPayoutOrders.length > 0 &&
    pendingPayoutOrders.every((o) => Boolean(selectedPayoutIds[o.id]));

  const selectedPendingCount = pendingPayoutOrders.filter((o) => selectedPayoutIds[o.id]).length;

  const getPayoutValueStr = (order: SaleOrder) =>
    payoutInputByOrder[order.id] ?? fromPence(calcEstimatedNetPayoutPence(order)).toFixed(2);

  const handleToggleSelectAllPending = () => {
    if (allPendingSelected) {
      setSelectedPayoutIds({});
    } else {
      const next: Record<string, boolean> = {};
      for (const o of pendingPayoutOrders) next[o.id] = true;
      setSelectedPayoutIds(next);
    }
  };

  const handleConfirmSinglePayout = (order: SaleOrder) => {
    const raw = getPayoutValueStr(order);
    const val = parseMoneyInput(raw);
    confirmPayouts([{ orderId: order.id, payoutAmount: val }]);
    setSelectedPayoutIds((prev) => {
      const next = { ...prev };
      delete next[order.id];
      return next;
    });
  };

  const handleConfirmSelectedPayouts = () => {
    const entries = pendingPayoutOrders
      .filter((o) => selectedPayoutIds[o.id])
      .map((o) => ({
        orderId: o.id,
        payoutAmount: parseMoneyInput(getPayoutValueStr(o)),
      }));
    if (entries.length === 0) return;
    confirmPayouts(entries);
    setSelectedPayoutIds({});
  };

  // Buyer Bundle modal helpers
  const allocateBundleShares = (lines: BundleDraftLine[], totalSaleStr: string): BundleDraftLine[] => {
    const totalPence = toPence(totalSaleStr);
    if (lines.length === 0 || !totalPence || totalPence <= 0) return lines;

    const weights = lines.map((line) => {
      const inv = line.itemId ? db.inventory.find((i) => i.id === line.itemId) : undefined;
      const target = toPence(inv?.targetPrice);
      const cost = toPence(line.cost);
      return target && target > 0 ? target : cost && cost > 0 ? cost : 100;
    });
    const weightSum = weights.reduce((a, b) => a + b, 0) || lines.length;
    let remaining = totalPence;

    return lines.map((line, idx) => {
      const share =
        idx === lines.length - 1
          ? remaining
          : Math.round((totalPence * weights[idx]!) / weightSum);
      remaining -= share;
      return { ...line, saleShare: fromPence(Math.max(0, share)).toFixed(2) };
    });
  };

  const openBundleModal = () => {
    setBundleMarketplace('Vinted');
    setBundleDate(todayIso());
    setBundleRef('');
    setBundleTotalSale('');
    setBundleFees('0.00');
    setBundlePostage('0.00');
    setBundleBumpUsed(false);
    setBundleBumpCost('0.00');
    setBundleLines([]);
    setBundleItemPicker('');
    setBundleCustomName('');
    setBundleCustomCost('');
    setBundleModalOpen(true);
  };

  const handleAddInventoryToBundle = (invId: string) => {
    if (!invId) return;
    if (bundleLines.some((l) => l.itemId === invId)) return;
    const item = db.inventory.find((i) => i.id === invId);
    if (!item) return;
    const nextLines: BundleDraftLine[] = [
      ...bundleLines,
      {
        key: `inv-${item.id}`,
        itemId: item.id,
        itemName: item.name,
        cost: item.buyCost !== null ? item.buyCost.toFixed(2) : '',
        saleShare: item.targetPrice !== null ? item.targetPrice.toFixed(2) : '0.00',
      },
    ];
    const nextTotal =
      bundleTotalSale.trim() !== ''
        ? bundleTotalSale
        : fromPence(
            nextLines.reduce((s, l) => s + (toPence(l.saleShare) ?? 0), 0),
          ).toFixed(2);
    setBundleTotalSale(nextTotal);
    setBundleLines(allocateBundleShares(nextLines, nextTotal));
    setBundleItemPicker('');
  };

  const handleAddCustomBundleLine = () => {
    const trimmed = bundleCustomName.trim();
    if (!trimmed) return;
    const nextLines: BundleDraftLine[] = [
      ...bundleLines,
      {
        key: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        itemId: null,
        itemName: trimmed,
        cost: bundleCustomCost.trim() ? parseMoneyInput(bundleCustomCost).toFixed(2) : '',
        saleShare: '0.00',
      },
    ];
    setBundleLines(allocateBundleShares(nextLines, bundleTotalSale));
    setBundleCustomName('');
    setBundleCustomCost('');
  };

  const bundleTotalPence = toPence(bundleTotalSale) ?? 0;
  const bundleAllocatedPence = bundleLines.reduce(
    (sum, line) => sum + (toPence(line.saleShare) ?? 0),
    0,
  );
  const bundleShareDiffPence = bundleAllocatedPence - bundleTotalPence;

  const handleSaveBuyerBundle = () => {
    if (bundleLines.length < 2) {
      pushToast({ type: 'warning', message: 'A buyer bundle needs at least 2 items.' });
      return;
    }
    if (bundleTotalPence <= 0) {
      pushToast({ type: 'warning', message: 'Enter a bundle sale price greater than £0.00.' });
      return;
    }
    if (bundleAllocatedPence !== bundleTotalPence) {
      pushToast({
        type: 'warning',
        message: `Allocated item shares (${formatGBP(fromPence(bundleAllocatedPence))}) must equal the bundle total (${formatGBP(fromPence(bundleTotalPence))}).`,
      });
      return;
    }
    addBuyerBundle({
      marketplace: bundleMarketplace,
      date: bundleDate || todayIso(),
      ref: bundleRef.trim() || undefined,
      totalSale: fromPence(bundleTotalPence),
      fees: parseMoneyInput(bundleFees),
      postage: parseMoneyInput(bundlePostage),
      bumpUsed: bundleMarketplace === 'Vinted' && bundleBumpUsed,
      bumpCost: bundleMarketplace === 'Vinted' && bundleBumpUsed ? parseMoneyInput(bundleBumpCost) : 0,
      items: bundleLines.map((line) => ({
        itemId: line.itemId,
        itemName: line.itemName,
        cost: line.cost.trim() === '' ? null : parseMoneyInput(line.cost),
        saleShare: parseMoneyInput(line.saleShare),
      })),
    });
    setBundleModalOpen(false);
  };

  // Bundle inspection data
  const inspectedBundle = useMemo(() => {
    if (!inspectBundleId) return null;
    const buyerOrder = db.buyerOrders.find((b) => b.id === inspectBundleId) ?? null;
    const lines = db.orders.filter((o) => o.buyerOrderId === inspectBundleId);
    if (!buyerOrder && lines.length === 0) return null;
    return { buyerOrder, lines };
  }, [inspectBundleId, db.buyerOrders, db.orders]);

  const handleSaveGroupRename = () => {
    if (!groupEditTarget) return;
    const trimmed = groupNewName.trim();
    if (!trimmed) {
      pushToast({ type: 'warning', message: 'Enter a group name.' });
      return;
    }
    for (const key of groupEditTarget.sourceKeys) {
      setProductGroupOverride(key, trimmed);
    }
    pushToast({
      type: 'success',
      message: `Grouped ${groupEditTarget.sourceKeys.length} product ${groupEditTarget.sourceKeys.length === 1 ? 'variant' : 'variants'} into "${trimmed}".`,
    });
    setGroupEditTarget(null);
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="sf-eyebrow">Revenue &amp; Order Ledger</p>
          <p className="mt-1 text-sm" style={{ color: 'var(--sf-muted)' }}>
            Track UK reseller sales, Vinted bumps, payouts, and per-channel margins in exact GBP.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="sf-btn" onClick={handleExportCsv}>
            <Download size={15} />
            <span>Export CSV</span>
          </button>
          <button type="button" className="sf-btn" onClick={openBundleModal}>
            <Layers size={15} />
            <span>Record buyer bundle</span>
          </button>
          <button type="button" className="sf-btn sf-btn-primary" onClick={openNewSaleModal}>
            <Plus size={16} />
            <span>Record sale</span>
          </button>
        </div>
      </div>

      {/* Cross-listing Delist Queue Banner */}
      {delistQueue.length > 0 && (
        <section
          aria-label="Cross-listing delist queue"
          className="sf-card p-4"
          style={{
            background: 'var(--sf-warning-tint)',
            borderColor: 'var(--sf-warning-line)',
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertTriangle size={17} style={{ color: 'var(--sf-warning)' }} />
              <h2 className="text-sm font-bold" style={{ color: 'var(--sf-warning)' }}>
                Delist queue · {delistQueue.length} sold{' '}
                {delistQueue.length === 1 ? 'item' : 'items'} still live elsewhere
              </h2>
            </div>
            <span className="text-xs font-medium" style={{ color: 'var(--sf-muted)' }}>
              Tap each platform once removed to prevent double-selling
            </span>
          </div>

          <div className="mt-3 flex flex-col gap-2">
            {delistQueue.map((order) => (
              <div
                key={order.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2"
                style={{
                  background: 'var(--sf-panel-elevated)',
                  borderColor: 'var(--sf-line)',
                }}
              >
                <div className="min-w-0 text-sm">
                  <span className="sf-mono mr-2 text-xs font-bold" style={{ color: 'var(--sf-muted)' }}>
                    #{order.saleNumber ?? '—'}
                  </span>
                  <span className="font-semibold">{order.itemName}</span>
                  <span className="ml-2 text-xs" style={{ color: 'var(--sf-muted)' }}>
                    Sold on {order.marketplace}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {(order.delistRemainingPlatforms ?? []).map((platform) => (
                    <button
                      key={platform}
                      type="button"
                      onClick={() => {
                        markPlatformDelisted(order.id, platform);
                        pushToast({
                          type: 'success',
                          message: `Marked "${order.itemName}" delisted from ${platform}.`,
                        });
                      }}
                      className="sf-btn sf-btn-compact"
                    >
                      <Check size={14} />
                      <span>Delisted on {platform}</span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Sales Analytics Panel */}
      <section className="sf-card p-5">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-bold">Sales Analytics</h2>
              <StatusPill tone="accent">
                {summary.weeklySellThroughPct !== null
                  ? `Sell-through ${summary.weeklySellThroughPct.toFixed(1)}%/wk`
                  : `${summary.weeklySalesRate.toFixed(1)} sales/wk`}
              </StatusPill>
            </div>
            <p className="mt-0.5 text-xs" style={{ color: 'var(--sf-muted)' }}>
              Toggle GBP, ROI, or turnover metrics. Currency-only view displays a direct £ axis.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: '8w', label: 'Last 8 weeks' },
                { id: '6m', label: 'Last 6 months' },
                { id: 'all', label: 'All time' },
              ] as const
            ).map((tf) => {
              const active = timeframe === tf.id;
              return (
                <button
                  key={tf.id}
                  type="button"
                  onClick={() => setTimeframe(tf.id)}
                  className="sf-btn sf-btn-compact"
                  style={
                    active
                      ? {
                          background: 'var(--sf-accent-tint)',
                          borderColor: 'var(--sf-accent)',
                          color: 'var(--sf-accent)',
                        }
                      : undefined
                  }
                >
                  {tf.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Metric Toggle Pills */}
        <div className="mt-4 flex flex-wrap gap-2">
          {(
            [
              { id: 'revenue', label: 'Revenue (£)', color: 'var(--sf-chart-sales)' },
              { id: 'profit', label: 'Net Profit (£)', color: 'var(--sf-chart-profit)' },
              { id: 'avgProfit', label: 'Avg Profit (£)', color: 'var(--sf-chart-avg)' },
              { id: 'roi', label: 'ROI (%)', color: 'var(--sf-chart-roi)' },
              { id: 'turnover', label: 'Turnover (days)', color: 'var(--sf-chart-turnover)' },
            ] as const
          ).map((metric) => {
            const on = activeMetrics.includes(metric.id);
            return (
              <button
                key={metric.id}
                type="button"
                aria-pressed={on}
                onClick={() => toggleMetric(metric.id)}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-full border px-3.5 text-xs font-semibold transition lg:min-h-[38px]"
                style={{
                  background: on ? 'var(--sf-panel-tint)' : 'var(--sf-panel-dim)',
                  borderColor: on ? metric.color : 'var(--sf-line)',
                  color: on ? 'var(--sf-ink-strong)' : 'var(--sf-muted)',
                }}
              >
                <span
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ background: metric.color, opacity: on ? 1 : 0.35 }}
                />
                <span>{metric.label}</span>
              </button>
            );
          })}
        </div>

        <div className="mt-4">
          <MultiMetricChart labels={chartData.labels} series={chartData.series} height={240} />
        </div>
      </section>

      {/* Balanced 6-Card Sales Summary Grid (grid-cols-1 sm:grid-cols-2 lg:grid-cols-3) */}
      <section aria-label="Sales summary metrics" className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
        <div className="sf-card p-4">
          <div className="sf-eyebrow">Net Sales Revenue</div>
          <div className="sf-mono mt-1.5 text-2xl font-extrabold">{formatGBP(summary.netRevenue)}</div>
          <div className="mt-1 text-xs" style={{ color: 'var(--sf-muted)' }}>
            {summary.completedCount} completed {summary.completedCount === 1 ? 'order' : 'orders'}
          </div>
        </div>

        <div className="sf-card p-4">
          <div className="sf-eyebrow">Recorded Profit</div>
          <div
            className="sf-mono mt-1.5 text-2xl font-extrabold"
            style={{ color: summary.recordedProfit >= 0 ? 'var(--sf-success)' : 'var(--sf-danger)' }}
          >
            {formatGBP(summary.recordedProfit, { showSign: true })}
          </div>
          <div className="mt-1 text-xs" style={{ color: 'var(--sf-muted)' }}>
            {summary.costedCount} costed ·{' '}
            {summary.netRevenue > 0
              ? `${((summary.recordedProfit / summary.netRevenue) * 100).toFixed(1)}% net margin`
              : 'Add buy costs to track margin'}
          </div>
        </div>

        <div className="sf-card p-4">
          <div className="sf-eyebrow">Pending Payouts</div>
          <div className="sf-mono mt-1.5 text-2xl font-extrabold" style={{ color: 'var(--sf-warning)' }}>
            {formatGBP(summary.pendingPayout)}
          </div>
          <div className="mt-1 text-xs" style={{ color: 'var(--sf-muted)' }}>
            {summary.pendingCount} {summary.pendingCount === 1 ? 'order' : 'orders'} awaiting release
          </div>
        </div>

        <div className="sf-card p-4">
          <div className="sf-eyebrow">Received Payouts</div>
          <div className="sf-mono mt-1.5 text-2xl font-extrabold">{formatGBP(summary.receivedPayout)}</div>
          <div className="mt-1 text-xs" style={{ color: 'var(--sf-muted)' }}>
            {summary.receivedCount} settled
            {summary.varianceCount > 0 && (
              <>
                {' · '}
                <span className="sf-mono">
                  {formatGBP(summary.variance, { showSign: true })} variance
                </span>
              </>
            )}
          </div>
        </div>

        <div className="sf-card p-4">
          <div className="sf-eyebrow">Average Profit / Order</div>
          <div className="sf-mono mt-1.5 text-2xl font-extrabold">{formatGBP(summary.avgProfit)}</div>
          <div className="mt-1 text-xs" style={{ color: 'var(--sf-muted)' }}>
            Avg sale {formatGBP(summary.avgSale)}
          </div>
        </div>

        <div className="sf-card p-4">
          <div className="sf-eyebrow">Avg ROI &amp; Turnover</div>
          <div className="sf-mono mt-1.5 text-2xl font-extrabold">
            {formatPercent(summary.avgRoi)}{' '}
            <span className="text-base font-semibold" style={{ color: 'var(--sf-muted)' }}>
              · {summary.avgTurnover !== null ? `${summary.avgTurnover.toFixed(1)}d` : '—'}
            </span>
          </div>
          <div className="mt-1 text-xs" style={{ color: 'var(--sf-muted)' }}>
            Return on cost &amp; purchase-to-sale days
          </div>
        </div>
      </section>

      {/* Pending Payout Receipts Panel */}
      {pendingPayoutOrders.length > 0 && (
        <section className="sf-card p-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-base font-bold">Pending Payout Receipts</h2>
              <p className="mt-0.5 text-xs" style={{ color: 'var(--sf-muted)' }}>
                Confirm actual payouts hitting your Vinted balance, eBay account, or bank.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border px-3 text-xs font-semibold" style={{ borderColor: 'var(--sf-line)', background: 'var(--sf-panel-dim)' }}>
                <input
                  type="checkbox"
                  checked={allPendingSelected}
                  onChange={handleToggleSelectAllPending}
                  className="h-4 w-4 accent-[var(--sf-accent)]"
                />
                <span>Select all ({pendingPayoutOrders.length})</span>
              </label>
              <button
                type="button"
                className="sf-btn sf-btn-primary"
                disabled={selectedPendingCount === 0}
                onClick={handleConfirmSelectedPayouts}
              >
                <CheckCircle2 size={15} />
                <span>Confirm selected received ({selectedPendingCount})</span>
              </button>
            </div>
          </div>

          <div className="mt-4 flex flex-col gap-2">
            {pendingPayoutOrders.map((order) => {
              const estPayout = fromPence(calcEstimatedNetPayoutPence(order));
              return (
                <div
                  key={order.id}
                  className="flex flex-col gap-2.5 rounded-xl border p-3 sm:flex-row sm:items-center sm:justify-between"
                  style={{ borderColor: 'var(--sf-line)', background: 'var(--sf-panel-dim)' }}
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <input
                      type="checkbox"
                      aria-label={`Select Sale #${order.saleNumber ?? order.id} for payout confirmation`}
                      checked={Boolean(selectedPayoutIds[order.id])}
                      onChange={(e) =>
                        setSelectedPayoutIds((prev) => ({ ...prev, [order.id]: e.target.checked }))
                      }
                      className="h-4 w-4 shrink-0 accent-[var(--sf-accent)]"
                    />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="sf-mono text-xs font-bold" style={{ color: 'var(--sf-muted)' }}>
                          #{order.saleNumber ?? '—'}
                        </span>
                        <span className="truncate text-sm font-semibold">{order.itemName}</span>
                        <StatusPill tone={toneForMarketplace(order.marketplace)}>
                          {order.marketplace}
                        </StatusPill>
                      </div>
                      <div className="mt-0.5 text-xs" style={{ color: 'var(--sf-muted)' }}>
                        Sold {formatUkDate(order.date)} · Est. payout{' '}
                        <span className="sf-mono font-semibold">{formatGBP(estPayout)}</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 pl-7 sm:pl-0">
                    <div className="relative w-28">
                      <span
                        className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-xs font-semibold"
                        style={{ color: 'var(--sf-muted)' }}
                      >
                        £
                      </span>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        aria-label={`Actual payout for ${order.itemName}`}
                        value={getPayoutValueStr(order)}
                        onChange={(e) =>
                          setPayoutInputByOrder((prev) => ({
                            ...prev,
                            [order.id]: e.target.value,
                          }))
                        }
                        className="sf-input sf-mono pl-6 text-right text-sm"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => handleConfirmSinglePayout(order)}
                      className="sf-btn"
                    >
                      <Check size={15} />
                      <span>Confirm</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Tabbed Sales Workspace */}
      <section className="sf-card overflow-hidden">
        <div
          className="flex flex-wrap items-center gap-1 border-b px-4 pt-3"
          style={{ borderColor: 'var(--sf-line)', background: 'var(--sf-panel-dim)' }}
          role="tablist"
          aria-label="Sales workspace views"
        >
          {(
            [
              { id: 'history', label: `Sales History (${db.orders.length})` },
              { id: 'groups', label: `Product Groups (${productGroups.length})` },
              { id: 'marketplaces', label: 'Marketplace Profitability' },
            ] as const
          ).map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className="min-h-[44px] border-b-2 px-4 text-sm font-semibold transition"
                style={{
                  borderColor: active ? 'var(--sf-accent)' : 'transparent',
                  color: active ? 'var(--sf-accent)' : 'var(--sf-muted)',
                }}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* TAB 1: SALES HISTORY */}
        {activeTab === 'history' && (
          <div className="p-4 sm:p-5">
            {/* Filter & Control Bar */}
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="relative flex-1 lg:max-w-sm">
                <Search
                  size={16}
                  className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2"
                  style={{ color: 'var(--sf-muted)' }}
                />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(1);
                  }}
                  placeholder="Search item, SKU 101, #107, date…"
                  className="sf-input pl-9"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <label
                  className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border px-3 text-xs font-semibold"
                  style={{ borderColor: 'var(--sf-line)', background: 'var(--sf-panel-dim)' }}
                >
                  <input
                    type="checkbox"
                    checked={includeRefunded}
                    onChange={(e) => {
                      setIncludeRefunded(e.target.checked);
                      setPage(1);
                    }}
                    className="h-4 w-4 accent-[var(--sf-accent)]"
                  />
                  <span>Include refunded</span>
                </label>

                <div className="flex items-center gap-1.5">
                  <ArrowDownUp size={14} style={{ color: 'var(--sf-muted)' }} />
                  <select
                    aria-label="Sort sales"
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value as SortKey)}
                    className="sf-select w-auto text-xs font-semibold"
                  >
                    <option value="sale-desc">Sale # high–low</option>
                    <option value="newest">Newest first</option>
                    <option value="oldest">Oldest first</option>
                    <option value="highest-sale">Highest sale (£)</option>
                    <option value="highest-profit">Highest profit (£)</option>
                    <option value="highest-roi">Highest ROI (%)</option>
                  </select>
                </div>

                {/* Normal / Detailed mode toggle */}
                <div
                  className="inline-flex rounded-xl border p-0.5"
                  style={{ borderColor: 'var(--sf-line)', background: 'var(--sf-panel-dim)' }}
                >
                  {(['normal', 'detailed'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => updateSettings({ salesViewMode: mode })}
                      className="min-h-[44px] rounded-lg px-3 text-xs font-semibold capitalize transition lg:min-h-[38px]"
                      style={
                        viewMode === mode
                          ? {
                              background: 'var(--sf-panel-elevated)',
                              color: 'var(--sf-ink-strong)',
                              boxShadow: 'var(--sf-shadow-xs)',
                            }
                          : { color: 'var(--sf-muted)' }
                      }
                    >
                      {mode}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {activeFilterParam && (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={clearUrlFilter}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border px-3.5 text-xs font-semibold transition lg:min-h-[36px]"
                  style={{
                    background: 'var(--sf-accent-tint)',
                    borderColor: 'var(--sf-accent)',
                    color: 'var(--sf-accent)',
                  }}
                >
                  <span>
                    Filtered:{' '}
                    {activeFilterParam === 'dispatch'
                      ? 'To dispatch'
                      : activeFilterParam === 'pending'
                        ? 'Pending payouts'
                        : 'Sales to review'}{' '}
                    · Clear
                  </span>
                  <X size={13} />
                </button>
              </div>
            )}

            {/* Sales Table */}
            <div className="mt-4">
              {paginatedOrders.length === 0 ? (
                <EmptyState
                  icon={<Package size={20} />}
                  title={db.orders.length === 0 ? 'No sales recorded yet' : 'No matching sales'}
                  description={
                    db.orders.length === 0
                      ? 'Record your first Vinted, eBay UK, or Facebook Marketplace sale to start tracking exact GBP profit and payouts.'
                      : 'Try clearing your search filter or enabling refunded orders.'
                  }
                  action={
                    db.orders.length === 0 ? (
                      <button type="button" className="sf-btn sf-btn-primary" onClick={openNewSaleModal}>
                        <Plus size={15} />
                        <span>Record first sale</span>
                      </button>
                    ) : undefined
                  }
                />
              ) : (
                <div className="sf-table-wrap rounded-xl border" style={{ borderColor: 'var(--sf-line)' }}>
                  <table className="sf-table">
                    <thead>
                      <tr>
                        <th>Sale #</th>
                        <th>Item</th>
                        <th>Channel</th>
                        <th>Date</th>
                        <th className="text-right">Sale</th>
                        {viewMode === 'detailed' && (
                          <>
                            <th className="text-right">Cost</th>
                            <th className="text-right">Fees</th>
                            <th className="text-right">Postage</th>
                            <th className="text-right">Bump</th>
                          </>
                        )}
                        <th className="text-right">Profit</th>
                        <th className="text-right">ROI</th>
                        {viewMode === 'detailed' && <th className="text-right">Days</th>}
                        <th>Status</th>
                        <th className="text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {paginatedOrders.map((order) => {
                        const refunded = isRefundedOrder(order);
                        const netRev = fromPence(calcNetSaleRevenuePence(order));
                        const profitPence = calcOrderProfitPence(order);
                        const profit = profitPence !== null ? fromPence(profitPence) : null;
                        const roi = calcOrderROI(order);
                        const promoPence = calcSalePromotionCostPence(order) ?? 0;
                        const pStatus = orderPayoutStatus(order);
                        const needsDispatch =
                          !refunded &&
                          order.status !== 'Cancelled' &&
                          !order.dispatchedAt &&
                          (order.dispatchStatus === 'Awaiting dispatch' ||
                            order.status === 'Awaiting dispatch');
                        const needsReturnArrival = refunded && !order.returnReceivedAt;
                        const turnDays = order.purchaseDate
                          ? daysBetween(order.purchaseDate, order.date)
                          : null;

                        return (
                          <tr key={order.id}>
                            <td className="sf-mono whitespace-nowrap font-bold">
                              #{order.saleNumber ?? '—'}
                            </td>
                            <td className="min-w-[200px]">
                              <div className="font-semibold">{order.itemName}</div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11.5px]" style={{ color: 'var(--sf-muted)' }}>
                                {order.sku && <span className="sf-mono">SKU {order.sku}</span>}
                                {order.buyerOrderId && (
                                  <button
                                    type="button"
                                    onClick={() => setInspectBundleId(order.buyerOrderId ?? null)}
                                    className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border px-2.5 text-[11px] font-semibold transition lg:min-h-[30px] lg:px-2"
                                    style={{
                                      borderColor: 'var(--sf-line-active)',
                                      background: 'var(--sf-accent-tint)',
                                      color: 'var(--sf-accent)',
                                    }}
                                  >
                                    <Layers size={11} />
                                    <span>Bundle</span>
                                  </button>
                                )}
                                {(order.refundAmount ?? 0) > 0 && !refunded && (
                                  <span style={{ color: 'var(--sf-danger)' }}>
                                    Partial refund -{formatGBP(order.refundAmount)}
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="whitespace-nowrap">
                              <StatusPill tone={toneForMarketplace(order.marketplace)}>
                                {order.marketplace}
                              </StatusPill>
                            </td>
                            <td className="whitespace-nowrap text-xs" style={{ color: 'var(--sf-muted)' }}>
                              {formatUkDate(order.date)}
                            </td>
                            <td className="sf-mono whitespace-nowrap text-right font-semibold">
                              {refunded ? (
                                <span className="line-through opacity-60">{formatGBP(order.sale)}</span>
                              ) : (
                                formatGBP(netRev)
                              )}
                            </td>

                            {viewMode === 'detailed' && (
                              <>
                                <td className="sf-mono whitespace-nowrap text-right text-xs">
                                  {formatGBP(order.cost)}
                                </td>
                                <td className="sf-mono whitespace-nowrap text-right text-xs">
                                  {formatGBP(order.fees)}
                                </td>
                                <td className="sf-mono whitespace-nowrap text-right text-xs">
                                  {formatGBP(order.postage)}
                                </td>
                                <td className="sf-mono whitespace-nowrap text-right text-xs">
                                  {promoPence > 0 ? formatGBP(fromPence(promoPence)) : '—'}
                                </td>
                              </>
                            )}

                            {(() => {
                              const unrecoveredPence = refunded
                                ? calcUnrecoveredReturnCostPence(order)
                                : 0;
                              return (
                                <td
                                  className="sf-mono whitespace-nowrap text-right font-bold"
                                  style={{
                                    color: refunded
                                      ? unrecoveredPence > 0
                                        ? 'var(--sf-danger)'
                                        : 'var(--sf-muted)'
                                      : profit === null
                                        ? 'var(--sf-muted)'
                                        : profit >= 0
                                          ? 'var(--sf-success)'
                                          : 'var(--sf-danger)',
                                  }}
                                >
                                  {refunded
                                    ? unrecoveredPence > 0
                                      ? `-${formatGBP(fromPence(unrecoveredPence))}`
                                      : '£0.00'
                                    : formatGBP(profit, { showSign: true })}
                                </td>
                              );
                            })()}
                            <td className="sf-mono whitespace-nowrap text-right text-xs">
                              {formatPercent(roi)}
                            </td>
                            {viewMode === 'detailed' && (
                              <td className="sf-mono whitespace-nowrap text-right text-xs" style={{ color: 'var(--sf-muted)' }}>
                                {turnDays !== null && turnDays >= 0 ? `${turnDays}d` : '—'}
                              </td>
                            )}
                            <td className="whitespace-nowrap">
                              <div className="flex flex-wrap items-center gap-1">
                                <StatusPill tone={toneForStatus(order.status)}>{order.status}</StatusPill>
                                {!refunded && (
                                  <StatusPill tone={toneForStatus(pStatus)}>{pStatus}</StatusPill>
                                )}
                              </div>
                            </td>
                            <td className="whitespace-nowrap text-right">
                              <div className="inline-flex items-center justify-end gap-1">
                                {needsDispatch && (
                                  <button
                                    type="button"
                                    title="Mark dispatched"
                                    onClick={() => markSaleDispatched(order.id)}
                                    className="sf-btn sf-btn-compact"
                                  >
                                    <Truck size={14} />
                                    <span className="hidden xl:inline">Dispatched</span>
                                  </button>
                                )}
                                {!refunded && pStatus === 'Pending' && (
                                  <button
                                    type="button"
                                    title="Mark payout received"
                                    onClick={() => confirmPayouts([{ orderId: order.id }])}
                                    className="sf-btn sf-btn-compact"
                                  >
                                    <Check size={14} />
                                    <span className="hidden xl:inline">Received</span>
                                  </button>
                                )}
                                {needsReturnArrival && (
                                  <button
                                    type="button"
                                    title="Mark return arrived & restock"
                                    onClick={() => markReturnArrived(order.id)}
                                    className="sf-btn sf-btn-compact"
                                  >
                                    <RotateCcw size={14} />
                                    <span>Return arrived</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  aria-label={`Edit sale #${order.saleNumber ?? order.id}`}
                                  onClick={() => openEditSaleModal(order)}
                                  className="sf-btn sf-btn-ghost sf-btn-compact"
                                >
                                  <Edit3 size={14} />
                                </button>
                                <button
                                  type="button"
                                  aria-label={`Delete sale #${order.saleNumber ?? order.id}`}
                                  onClick={() => setDeleteTarget(order)}
                                  className="sf-btn sf-btn-ghost sf-btn-compact"
                                  style={{ color: 'var(--sf-danger)' }}
                                >
                                  <Trash2 size={14} />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Pagination Footer */}
              {filteredOrders.length > 0 && (
                <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="text-xs" style={{ color: 'var(--sf-muted)' }}>
                    Showing{' '}
                    <span className="sf-mono font-semibold">
                      {pageSize === 'all'
                        ? `1–${filteredOrders.length}`
                        : `${(safePage - 1) * pageSize + 1}–${Math.min(safePage * pageSize, filteredOrders.length)}`}
                    </span>{' '}
                    of <span className="sf-mono font-semibold">{filteredOrders.length}</span> sales
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex items-center gap-1 text-xs" style={{ color: 'var(--sf-muted)' }}>
                      <span>Rows:</span>
                      {([25, 50, 'all'] as const).map((sz) => (
                        <button
                          key={String(sz)}
                          type="button"
                          onClick={() => {
                            setPageSize(sz);
                            setPage(1);
                          }}
                          className="min-h-[44px] rounded-lg border px-3 text-xs font-semibold transition lg:min-h-[38px]"
                          style={
                            pageSize === sz
                              ? {
                                  background: 'var(--sf-accent-tint)',
                                  borderColor: 'var(--sf-accent)',
                                  color: 'var(--sf-accent)',
                                }
                              : { borderColor: 'var(--sf-line)', background: 'var(--sf-panel-dim)' }
                          }
                        >
                          {sz === 'all' ? 'All' : sz}
                        </button>
                      ))}
                    </div>

                    {pageSize !== 'all' && totalPages > 1 && (
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          className="sf-btn sf-btn-compact"
                          disabled={safePage <= 1}
                          onClick={() => setPage((p) => Math.max(1, p - 1))}
                          aria-label="Previous page"
                        >
                          <ChevronLeft size={15} />
                        </button>
                        <span className="sf-mono px-2 text-xs font-semibold">
                          {safePage} / {totalPages}
                        </span>
                        <button
                          type="button"
                          className="sf-btn sf-btn-compact"
                          disabled={safePage >= totalPages}
                          onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                          aria-label="Next page"
                        >
                          <ChevronRight size={15} />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: PRODUCT GROUPS */}
        {activeTab === 'groups' && (
          <div className="p-4 sm:p-5">
            {productGroups.length === 0 ? (
              <EmptyState
                icon={<Layers size={20} />}
                title="No product groups yet"
                description="Completed sales are automatically grouped by normalized product title so you can see your top repeat sellers."
              />
            ) : (
              <div className="sf-table-wrap rounded-xl border" style={{ borderColor: 'var(--sf-line)' }}>
                <table className="sf-table">
                  <thead>
                    <tr>
                      <th>Product Group</th>
                      <th className="text-right">Sales</th>
                      <th className="text-right">Net Revenue</th>
                      <th className="text-right">Total Profit</th>
                      <th className="text-right">Avg Profit</th>
                      <th className="text-right">Avg ROI</th>
                      <th className="text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {productGroups.map((group) => (
                      <tr key={group.label}>
                        <td className="font-semibold">
                          {group.label}
                          {group.sourceKeys.length > 1 && (
                            <span className="ml-2 text-xs font-normal" style={{ color: 'var(--sf-muted)' }}>
                              ({group.sourceKeys.length} merged names)
                            </span>
                          )}
                        </td>
                        <td className="sf-mono whitespace-nowrap text-right">{group.count}</td>
                        <td className="sf-mono whitespace-nowrap text-right font-semibold">
                          {formatGBP(group.netRevenue)}
                        </td>
                        <td
                          className="sf-mono whitespace-nowrap text-right font-bold"
                          style={{
                            color:
                              group.profit === null
                                ? 'var(--sf-muted)'
                                : group.profit >= 0
                                  ? 'var(--sf-success)'
                                  : 'var(--sf-danger)',
                          }}
                        >
                          {formatGBP(group.profit, { showSign: true })}
                        </td>
                        <td className="sf-mono whitespace-nowrap text-right">
                          {formatGBP(group.avgProfit)}
                        </td>
                        <td className="sf-mono whitespace-nowrap text-right">
                          {formatPercent(group.avgRoi)}
                        </td>
                        <td className="whitespace-nowrap text-right">
                          <button
                            type="button"
                            className="sf-btn sf-btn-compact"
                            onClick={() => {
                              setGroupEditTarget({
                                currentLabel: group.label,
                                sourceKeys: group.sourceKeys,
                              });
                              setGroupNewName(group.label);
                            }}
                          >
                            Rename / Merge
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* TAB 3: MARKETPLACE PROFITABILITY */}
        {activeTab === 'marketplaces' && (
          <div className="p-4 sm:p-5">
            {/* Desktop / iPad Table */}
            <div
              className="sf-table-wrap hidden rounded-xl border sm:block"
              style={{ borderColor: 'var(--sf-line)' }}
            >
              <table className="sf-table">
                <thead>
                  <tr>
                    <th>Marketplace</th>
                    <th className="text-right">Sales</th>
                    <th className="text-right">Net Revenue</th>
                    <th className="text-right">Recorded Profit</th>
                    <th className="text-right">Unrecovered Returns</th>
                    <th className="text-right">Avg Profit / Order</th>
                    <th className="text-right">Avg ROI</th>
                  </tr>
                </thead>
                <tbody>
                  {marketplaceRows.map((row) => (
                    <tr key={row.marketplace}>
                      <td className="whitespace-nowrap">
                        <StatusPill tone={toneForMarketplace(row.marketplace)}>
                          {row.marketplace}
                        </StatusPill>
                      </td>
                      <td className="sf-mono whitespace-nowrap text-right">
                        {row.salesCount}
                        {row.refundCount > 0 && (
                          <span className="ml-1 text-xs" style={{ color: 'var(--sf-danger)' }}>
                            ({row.refundCount} ret)
                          </span>
                        )}
                      </td>
                      <td className="sf-mono whitespace-nowrap text-right font-semibold">
                        {formatGBP(row.netRevenue)}
                      </td>
                      <td
                        className="sf-mono whitespace-nowrap text-right font-bold"
                        style={{
                          color:
                            row.recordedProfit === null
                              ? 'var(--sf-muted)'
                              : row.recordedProfit >= 0
                                ? 'var(--sf-success)'
                                : 'var(--sf-danger)',
                        }}
                      >
                        {formatGBP(row.recordedProfit, { showSign: true })}
                      </td>
                      <td
                        className="sf-mono whitespace-nowrap text-right"
                        style={{
                          color: row.unrecoveredReturns > 0 ? 'var(--sf-danger)' : 'var(--sf-muted)',
                        }}
                      >
                        {row.unrecoveredReturns > 0 ? `-${formatGBP(row.unrecoveredReturns)}` : '£0.00'}
                      </td>
                      <td className="sf-mono whitespace-nowrap text-right">
                        {formatGBP(row.avgProfit)}
                      </td>
                      <td className="sf-mono whitespace-nowrap text-right">
                        {formatPercent(row.avgRoi)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards (<640px) */}
            <div className="grid grid-cols-1 gap-3 sm:hidden">
              {marketplaceRows.map((row) => (
                <div
                  key={row.marketplace}
                  className="rounded-xl border p-4"
                  style={{ borderColor: 'var(--sf-line)', background: 'var(--sf-panel-dim)' }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <StatusPill tone={toneForMarketplace(row.marketplace)}>
                      {row.marketplace}
                    </StatusPill>
                    <span className="sf-mono text-xs font-semibold" style={{ color: 'var(--sf-muted)' }}>
                      {row.salesCount} {row.salesCount === 1 ? 'sale' : 'sales'}
                    </span>
                  </div>

                  <div className="mt-3 grid grid-cols-2 gap-2.5 text-xs">
                    <div>
                      <div style={{ color: 'var(--sf-muted)' }}>Net Revenue</div>
                      <div className="sf-mono mt-0.5 text-sm font-bold">
                        {formatGBP(row.netRevenue)}
                      </div>
                    </div>
                    <div>
                      <div style={{ color: 'var(--sf-muted)' }}>Recorded Profit</div>
                      <div
                        className="sf-mono mt-0.5 text-sm font-bold"
                        style={{
                          color:
                            row.recordedProfit === null
                              ? 'var(--sf-muted)'
                              : row.recordedProfit >= 0
                                ? 'var(--sf-success)'
                                : 'var(--sf-danger)',
                        }}
                      >
                        {formatGBP(row.recordedProfit, { showSign: true })}
                      </div>
                    </div>
                    <div>
                      <div style={{ color: 'var(--sf-muted)' }}>Avg Profit / Order</div>
                      <div className="sf-mono mt-0.5 font-semibold">{formatGBP(row.avgProfit)}</div>
                    </div>
                    <div>
                      <div style={{ color: 'var(--sf-muted)' }}>Avg ROI</div>
                      <div className="sf-mono mt-0.5 font-semibold">{formatPercent(row.avgRoi)}</div>
                    </div>
                    <div className="col-span-2 border-t pt-2" style={{ borderColor: 'var(--sf-line)' }}>
                      <span style={{ color: 'var(--sf-muted)' }}>Unrecovered returns: </span>
                      <span
                        className="sf-mono font-semibold"
                        style={{
                          color: row.unrecoveredReturns > 0 ? 'var(--sf-danger)' : 'var(--sf-muted)',
                        }}
                      >
                        {row.unrecoveredReturns > 0 ? `-${formatGBP(row.unrecoveredReturns)}` : '£0.00'}
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* OVERHAULED RECORD / EDIT SALE MODAL */}
      <Modal
        open={saleModalOpen}
        onClose={() => setSaleModalOpen(false)}
        title={editingOrderId ? 'Edit Sale' : 'Record Sale'}
        subtitle="Select stock, choose UK fee preset, and verify live net profit before saving."
        size="lg"
        footer={
          <div className="flex w-full flex-col gap-3">
            {/* ALWAYS-VISIBLE Live Net Profit & ROI Bar */}
            <div
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-2.5"
              style={{
                background: 'var(--sf-panel-elevated)',
                borderColor: 'var(--sf-line-strong)',
              }}
            >
              <div className="flex flex-wrap items-center gap-4 text-xs">
                <div>
                  <span style={{ color: 'var(--sf-muted)' }}>Net Revenue</span>
                  <div className="sf-mono text-sm font-bold">
                    {formatGBP(liveSalePreview.netRevenue)}
                  </div>
                </div>
                <div>
                  <span style={{ color: 'var(--sf-muted)' }}>
                    {liveSalePreview.isFullRefund ? 'Unrecovered Loss' : 'Live Net Profit'}
                  </span>
                  <div
                    className="sf-mono text-sm font-extrabold"
                    style={{
                      color: liveSalePreview.isFullRefund
                        ? 'var(--sf-danger)'
                        : liveSalePreview.profit === null
                          ? 'var(--sf-muted)'
                          : liveSalePreview.profit >= 0
                            ? 'var(--sf-success)'
                            : 'var(--sf-danger)',
                    }}
                  >
                    {liveSalePreview.isFullRefund
                      ? `-${formatGBP(liveSalePreview.unrecovered)}`
                      : formatGBP(liveSalePreview.profit, { showSign: true })}
                  </div>
                </div>
                <div>
                  <span style={{ color: 'var(--sf-muted)' }}>ROI</span>
                  <div className="sf-mono text-sm font-bold">
                    {formatPercent(liveSalePreview.roi)}
                  </div>
                </div>
                <div>
                  <span style={{ color: 'var(--sf-muted)' }}>Est. Payout</span>
                  <div className="sf-mono text-sm font-bold">
                    {formatGBP(liveSalePreview.estPayout)}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button type="button" className="sf-btn" onClick={() => setSaleModalOpen(false)}>
                  Cancel
                </button>
                <button type="button" className="sf-btn sf-btn-primary" onClick={handleSaveSale}>
                  {editingOrderId ? 'Save changes' : 'Record sale'}
                </button>
              </div>
            </div>
          </div>
        }
      >
        <div className="space-y-4">
          {saleFormError && (
            <div
              className="rounded-xl border px-3.5 py-2.5 text-xs font-semibold"
              style={{
                background: 'var(--sf-danger-tint)',
                borderColor: 'var(--sf-danger-line)',
                color: 'var(--sf-danger)',
              }}
            >
              {saleFormError}
            </div>
          )}
          {/* TOP ROW FIRST: Item + Marketplace + Sale price (£) */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
            <div className="md:col-span-5">
              <label className="sf-label" htmlFor="sale-inv-select">
                Inventory item (optional)
              </label>
              <select
                id="sale-inv-select"
                value={saleForm.itemId}
                onChange={(e) => handleSelectInventoryItem(e.target.value)}
                className="sf-select"
              >
                <option value="">Manual / unlisted item…</option>
                {availableInventoryForSale.map((item) => (
                  <option key={item.id} value={item.id}>
                    SKU {item.sku ?? '—'} · {item.name}
                    {item.targetPrice !== null ? ` (${formatGBP(item.targetPrice)})` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-4">
              <label className="sf-label" htmlFor="sale-marketplace">
                Marketplace
              </label>
              <select
                id="sale-marketplace"
                value={saleForm.marketplace}
                onChange={(e) => handleMarketplaceChange(e.target.value as Marketplace)}
                className="sf-select"
              >
                {MARKETPLACES.map((mp) => (
                  <option key={mp} value={mp}>
                    {mp}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-3">
              <label className="sf-label" htmlFor="sale-price">
                Sale price (£)
              </label>
              <input
                id="sale-price"
                type="number"
                step="0.01"
                min="0"
                placeholder="0.00"
                value={saleForm.sale}
                onChange={(e) => handleSalePriceChange(e.target.value)}
                className="sf-input sf-mono font-bold"
              />
            </div>
          </div>

          {/* Item Name & Sale Date */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="sf-label" htmlFor="sale-item-name">
                Item name
              </label>
              <input
                id="sale-item-name"
                type="text"
                value={saleForm.itemName}
                onChange={(e) => setSaleForm((prev) => ({ ...prev, itemName: e.target.value }))}
                placeholder="e.g. Ralph Lauren Quarter Zip Navy M"
                className="sf-input"
              />
            </div>
            <div>
              <label className="sf-label" htmlFor="sale-date">
                Sale date
              </label>
              <input
                id="sale-date"
                type="date"
                value={saleForm.date}
                onChange={(e) => setSaleForm((prev) => ({ ...prev, date: e.target.value }))}
                className="sf-input"
              />
            </div>
          </div>

          {/* UK Fee Presets */}
          <div
            className="rounded-xl border p-3.5"
            style={{ borderColor: 'var(--sf-line)', background: 'var(--sf-panel-dim)' }}
          >
            <div className="sf-label mb-2">UK Fee Preset (manual override always allowed)</div>
            <div className="flex flex-wrap gap-1.5">
              {UK_FEE_PRESETS.map((preset) => {
                const active = saleForm.feePreset === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handleApplyFeePreset(preset.id)}
                    title={preset.description}
                    className="min-h-[44px] rounded-full border px-3 text-xs font-semibold transition lg:min-h-[38px]"
                    style={
                      active
                        ? {
                            background: 'var(--sf-accent-tint)',
                            borderColor: 'var(--sf-accent)',
                            color: 'var(--sf-accent)',
                          }
                        : {
                            background: 'var(--sf-panel-elevated)',
                            borderColor: 'var(--sf-line)',
                            color: 'var(--sf-ink)',
                          }
                    }
                  >
                    {preset.shortLabel}
                  </button>
                );
              })}
            </div>

            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-4">
              <div>
                <label className="sf-label" htmlFor="sale-cost">
                  Purchase cost (£)
                </label>
                <input
                  id="sale-cost"
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="Optional"
                  value={saleForm.cost}
                  onChange={(e) => setSaleForm((prev) => ({ ...prev, cost: e.target.value }))}
                  className="sf-input sf-mono"
                />
              </div>
              <div>
                <label className="sf-label" htmlFor="sale-fees">
                  Fees (£)
                </label>
                <input
                  id="sale-fees"
                  type="number"
                  step="0.01"
                  min="0"
                  value={saleForm.fees}
                  onChange={(e) =>
                    setSaleForm((prev) => ({
                      ...prev,
                      feePreset: 'custom',
                      fees: e.target.value,
                    }))
                  }
                  className="sf-input sf-mono"
                />
              </div>
              <div>
                <label className="sf-label" htmlFor="sale-postage">
                  Seller postage (£)
                </label>
                <input
                  id="sale-postage"
                  type="number"
                  step="0.01"
                  min="0"
                  value={saleForm.postage}
                  onChange={(e) => setSaleForm((prev) => ({ ...prev, postage: e.target.value }))}
                  className="sf-input sf-mono"
                />
              </div>
              <div>
                <label className="sf-label" htmlFor="sale-purchase-date">
                  Purchase date
                </label>
                <input
                  id="sale-purchase-date"
                  type="date"
                  value={saleForm.purchaseDate}
                  onChange={(e) =>
                    setSaleForm((prev) => ({ ...prev, purchaseDate: e.target.value }))
                  }
                  className="sf-input"
                />
              </div>
            </div>
          </div>

          {/* Vinted Bump Section */}
          {saleForm.marketplace === 'Vinted' && (
            <div
              className="rounded-xl border p-3.5"
              style={{ borderColor: 'var(--sf-vinted)', background: 'var(--sf-vinted-tint)' }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-bold">
                  <input
                    type="checkbox"
                    checked={saleForm.bumpUsed}
                    onChange={(e) => handleToggleBump(e.target.checked)}
                    className="h-4 w-4 accent-[var(--sf-vinted)]"
                  />
                  <span>Used a Vinted Bump</span>
                </label>
                {saleForm.bumpUsed && (
                  <span className="sf-mono text-xs font-semibold" style={{ color: 'var(--sf-vinted)' }}>
                    Est. {formatGBP(liveSalePreview.bumpCostVal)}
                  </span>
                )}
              </div>

              {saleForm.bumpUsed && (
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <span className="sf-label">Bump duration</span>
                    <div className="grid grid-cols-2 gap-1.5">
                      {([3, 7] as const).map((days) => (
                        <button
                          key={days}
                          type="button"
                          onClick={() => handleBumpDaysChange(days)}
                          className="sf-btn sf-btn-compact"
                          style={
                            saleForm.bumpDays === days
                              ? {
                                  background: 'var(--sf-panel-elevated)',
                                  borderColor: 'var(--sf-vinted)',
                                  color: 'var(--sf-vinted)',
                                }
                              : undefined
                          }
                        >
                          {days} days
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <label className="sf-label" htmlFor="bump-listing-price">
                      Listing price bumped (£)
                    </label>
                    <input
                      id="bump-listing-price"
                      type="number"
                      step="0.01"
                      min="0"
                      value={saleForm.bumpListingPrice}
                      onChange={(e) => {
                        const v = e.target.value;
                        const est = calcVintedBumpEstimatePence(parseMoneyInput(v), saleForm.bumpDays);
                        setSaleForm((prev) => ({
                          ...prev,
                          bumpListingPrice: v,
                          bumpCost: est !== null ? fromPence(est).toFixed(2) : prev.bumpCost,
                        }));
                      }}
                      className="sf-input sf-mono"
                    />
                  </div>
                  <div>
                    <label className="sf-label" htmlFor="bump-charge">
                      Bump charge (£)
                    </label>
                    <input
                      id="bump-charge"
                      type="number"
                      step="0.01"
                      min="0"
                      value={saleForm.bumpCost}
                      onChange={(e) =>
                        setSaleForm((prev) => ({ ...prev, bumpCost: e.target.value }))
                      }
                      className="sf-input sf-mono"
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Status & Reference */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <div>
              <label className="sf-label" htmlFor="sale-status">
                Order status
              </label>
              <select
                id="sale-status"
                value={saleForm.status}
                onChange={(e) => {
                  const nextStatus = e.target.value as OrderStatus;
                  setSaleForm((prev) => ({
                    ...prev,
                    status: nextStatus,
                    dispatchStatus:
                      nextStatus === 'Dispatched' || nextStatus === 'Shipped'
                        ? 'Dispatched'
                        : nextStatus === 'Awaiting dispatch'
                          ? 'Awaiting dispatch'
                          : prev.dispatchStatus,
                  }));
                }}
                className="sf-select"
              >
                {ORDER_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="sf-label" htmlFor="sale-payout-status">
                Payout status
              </label>
              <select
                id="sale-payout-status"
                value={saleForm.payoutStatus}
                onChange={(e) =>
                  setSaleForm((prev) => ({ ...prev, payoutStatus: e.target.value as PayoutStatus }))
                }
                className="sf-select"
              >
                <option value="Pending">Pending</option>
                <option value="Received">Received</option>
                <option value="Refunded">Refunded</option>
              </select>
            </div>
            <div>
              <label className="sf-label" htmlFor="sale-dispatch-status">
                Dispatch status
              </label>
              <select
                id="sale-dispatch-status"
                value={saleForm.dispatchStatus}
                onChange={(e) => {
                  const nextDispatch = e.target.value as DispatchStatus;
                  setSaleForm((prev) => ({
                    ...prev,
                    dispatchStatus: nextDispatch,
                    status:
                      nextDispatch === 'Dispatched' && prev.status === 'Awaiting dispatch'
                        ? 'Dispatched'
                        : nextDispatch === 'Awaiting dispatch' && prev.status === 'Dispatched'
                          ? 'Awaiting dispatch'
                          : prev.status,
                  }));
                }}
                className="sf-select"
              >
                <option value="Awaiting dispatch">Awaiting dispatch</option>
                <option value="Dispatched">Dispatched</option>
              </select>
            </div>
            <div>
              <label className="sf-label" htmlFor="sale-ref">
                Order ref
              </label>
              <input
                id="sale-ref"
                type="text"
                value={saleForm.ref}
                onChange={(e) => setSaleForm((prev) => ({ ...prev, ref: e.target.value }))}
                placeholder="e.g. VTD-4821"
                className="sf-input"
              />
            </div>
          </div>

          {/* Collapsible Refund / Return Section */}
          <div className="rounded-xl border" style={{ borderColor: 'var(--sf-line)' }}>
            <button
              type="button"
              onClick={() => setRefundOpen((o) => !o)}
              className="flex min-h-[44px] w-full items-center justify-between px-4 py-2.5 text-left text-sm font-semibold"
            >
              <span>
                Refund / Return{' '}
                {saleForm.refundMode !== 'none' && (
                  <span className="ml-2 text-xs font-bold" style={{ color: 'var(--sf-danger)' }}>
                    ({saleForm.refundMode === 'full' ? 'Full return/refund' : 'Partial refund'})
                  </span>
                )}
              </span>
              {refundOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
            </button>

            {refundOpen && (
              <div
                className="space-y-3 border-t p-4"
                style={{ borderColor: 'var(--sf-line)', background: 'var(--sf-panel-dim)' }}
              >
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      { id: 'none', label: 'None' },
                      { id: 'partial', label: 'Partial refund' },
                      { id: 'full', label: 'Full return/refund' },
                    ] as const
                  ).map((mode) => (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() =>
                        setSaleForm((prev) => ({
                          ...prev,
                          refundMode: mode.id,
                          refundAmount:
                            mode.id === 'full'
                              ? prev.sale
                              : mode.id === 'none'
                                ? ''
                                : prev.refundAmount,
                        }))
                      }
                      className="sf-btn sf-btn-compact"
                      style={
                        saleForm.refundMode === mode.id
                          ? {
                              background: 'var(--sf-danger-tint)',
                              borderColor: 'var(--sf-danger-line)',
                              color: 'var(--sf-danger)',
                            }
                          : undefined
                      }
                    >
                      {mode.label}
                    </button>
                  ))}
                </div>

                {saleForm.refundMode !== 'none' && (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <div>
                      <label className="sf-label" htmlFor="sale-refund-amount">
                        Refund amount (£)
                      </label>
                      <input
                        id="sale-refund-amount"
                        type="number"
                        step="0.01"
                        min="0"
                        disabled={saleForm.refundMode === 'full'}
                        value={
                          saleForm.refundMode === 'full' ? saleForm.sale : saleForm.refundAmount
                        }
                        onChange={(e) =>
                          setSaleForm((prev) => ({ ...prev, refundAmount: e.target.value }))
                        }
                        className="sf-input sf-mono"
                      />
                      {saleForm.refundMode === 'partial' && (
                        <div className="mt-1.5 flex gap-1">
                          {[25, 50, 75].map((pct) => (
                            <button
                              key={pct}
                              type="button"
                              onClick={() => {
                                const salePence = toPence(saleForm.sale) ?? 0;
                                setSaleForm((prev) => ({
                                  ...prev,
                                  refundAmount: fromPence(Math.round((salePence * pct) / 100)).toFixed(2),
                                }));
                              }}
                              className="min-h-[44px] rounded-lg border px-3 text-xs font-semibold transition lg:min-h-[36px] lg:px-2.5"
                              style={{ borderColor: 'var(--sf-line)', background: 'var(--sf-panel-elevated)' }}
                            >
                              {pct}%
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    <div>
                      <label className="sf-label" htmlFor="sale-fee-refund">
                        Fee refund (£)
                      </label>
                      <input
                        id="sale-fee-refund"
                        type="number"
                        step="0.01"
                        min="0"
                        value={saleForm.feeRefund}
                        onChange={(e) =>
                          setSaleForm((prev) => ({ ...prev, feeRefund: e.target.value }))
                        }
                        className="sf-input sf-mono"
                      />
                    </div>

                    <div>
                      <label className="sf-label" htmlFor="sale-return-postage">
                        Return postage (£)
                      </label>
                      <input
                        id="sale-return-postage"
                        type="number"
                        step="0.01"
                        min="0"
                        value={saleForm.returnPostage}
                        onChange={(e) =>
                          setSaleForm((prev) => ({ ...prev, returnPostage: e.target.value }))
                        }
                        className="sf-input sf-mono"
                      />
                    </div>

                    <div>
                      <label className="sf-label" htmlFor="sale-return-disposition">
                        Return stock outcome
                      </label>
                      <select
                        id="sale-return-disposition"
                        value={saleForm.returnDisposition}
                        onChange={(e) =>
                          setSaleForm((prev) => ({
                            ...prev,
                            returnDisposition: e.target.value as ReturnDisposition,
                          }))
                        }
                        className="sf-select"
                      >
                        <option value="Restocked">Restocked</option>
                        <option value="Lost">Lost / write-off</option>
                        <option value="Pending">Awaiting return</option>
                      </select>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          <div>
            <label className="sf-label" htmlFor="sale-notes">
              Notes
            </label>
            <textarea
              id="sale-notes"
              rows={2}
              value={saleForm.notes}
              onChange={(e) => setSaleForm((prev) => ({ ...prev, notes: e.target.value }))}
              placeholder="Optional buyer note, offer accepted, courier detail…"
              className="sf-textarea min-h-[72px]"
            />
          </div>
        </div>
      </Modal>

      {/* BUYER BUNDLE RECORDING MODAL */}
      <Modal
        open={bundleModalOpen}
        onClose={() => setBundleModalOpen(false)}
        title="Record Buyer Bundle"
        subtitle="Combine 2 or more items sold to one buyer and proportionally allocate revenue, fees & postage."
        size="lg"
        footer={
          <>
            <button type="button" className="sf-btn" onClick={() => setBundleModalOpen(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="sf-btn sf-btn-primary"
              disabled={
                bundleLines.length < 2 ||
                bundleTotalPence <= 0 ||
                bundleAllocatedPence !== bundleTotalPence
              }
              onClick={handleSaveBuyerBundle}
            >
              Save buyer bundle ({bundleLines.length} items)
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="sf-label" htmlFor="bundle-mp">
                Marketplace
              </label>
              <select
                id="bundle-mp"
                value={bundleMarketplace}
                onChange={(e) => setBundleMarketplace(e.target.value as Marketplace)}
                className="sf-select"
              >
                {MARKETPLACES.map((mp) => (
                  <option key={mp} value={mp}>
                    {mp}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="sf-label" htmlFor="bundle-date">
                Sale date
              </label>
              <input
                id="bundle-date"
                type="date"
                value={bundleDate}
                onChange={(e) => setBundleDate(e.target.value)}
                className="sf-input"
              />
            </div>
            <div>
              <label className="sf-label" htmlFor="bundle-ref">
                Bundle ref (optional)
              </label>
              <input
                id="bundle-ref"
                type="text"
                value={bundleRef}
                onChange={(e) => setBundleRef(e.target.value)}
                placeholder="e.g. VTD-BND-12"
                className="sf-input"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="sf-label" htmlFor="bundle-total">
                Total bundle price (£)
              </label>
              <input
                id="bundle-total"
                type="number"
                step="0.01"
                min="0"
                value={bundleTotalSale}
                onChange={(e) => {
                  setBundleTotalSale(e.target.value);
                  setBundleLines((prev) => allocateBundleShares(prev, e.target.value));
                }}
                className="sf-input sf-mono font-bold"
                placeholder="0.00"
              />
            </div>
            <div>
              <label className="sf-label" htmlFor="bundle-fees">
                Total fees (£)
              </label>
              <input
                id="bundle-fees"
                type="number"
                step="0.01"
                min="0"
                value={bundleFees}
                onChange={(e) => setBundleFees(e.target.value)}
                className="sf-input sf-mono"
              />
            </div>
            <div>
              <label className="sf-label" htmlFor="bundle-postage">
                Total postage (£)
              </label>
              <input
                id="bundle-postage"
                type="number"
                step="0.01"
                min="0"
                value={bundlePostage}
                onChange={(e) => setBundlePostage(e.target.value)}
                className="sf-input sf-mono"
              />
            </div>
          </div>

          {bundleMarketplace === 'Vinted' && (
            <div className="flex flex-wrap items-center gap-3 rounded-xl border px-3.5 py-2.5" style={{ borderColor: 'var(--sf-line)', background: 'var(--sf-panel-dim)' }}>
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold">
                <input
                  type="checkbox"
                  checked={bundleBumpUsed}
                  onChange={(e) => setBundleBumpUsed(e.target.checked)}
                  className="h-4 w-4 accent-[var(--sf-accent)]"
                />
                <span>Include Vinted Bump cost</span>
              </label>
              {bundleBumpUsed && (
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  aria-label="Bundle bump cost GBP"
                  value={bundleBumpCost}
                  onChange={(e) => setBundleBumpCost(e.target.value)}
                  className="sf-input sf-mono w-28"
                />
              )}
            </div>
          )}

          {/* Add items to bundle */}
          <div className="rounded-xl border p-3.5" style={{ borderColor: 'var(--sf-line)', background: 'var(--sf-panel-dim)' }}>
            <div className="sf-label">Add Inventory items</div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <select
                aria-label="Choose inventory item to add to bundle"
                value={bundleItemPicker}
                onChange={(e) => handleAddInventoryToBundle(e.target.value)}
                className="sf-select flex-1"
              >
                <option value="">Select stock item to add…</option>
                {db.inventory
                  .filter((i) => i.status !== 'Sold' && !bundleLines.some((l) => l.itemId === i.id))
                  .map((i) => (
                    <option key={i.id} value={i.id}>
                      SKU {i.sku ?? '—'} · {i.name} ({formatGBP(i.targetPrice)})
                    </option>
                  ))}
              </select>
            </div>

            <div className="mt-3 flex flex-col gap-2 sm:flex-row">
              <input
                type="text"
                value={bundleCustomName}
                onChange={(e) => setBundleCustomName(e.target.value)}
                placeholder="Or add custom line item…"
                className="sf-input flex-1"
              />
              <input
                type="number"
                step="0.01"
                min="0"
                value={bundleCustomCost}
                onChange={(e) => setBundleCustomCost(e.target.value)}
                placeholder="Cost £"
                className="sf-input sf-mono sm:w-28"
              />
              <button type="button" className="sf-btn" onClick={handleAddCustomBundleLine}>
                <Plus size={15} />
                <span>Add line</span>
              </button>
            </div>
          </div>

          {/* Selected Bundle Lines */}
          {bundleLines.length > 0 && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold" style={{ color: 'var(--sf-muted)' }}>
                <span>Bundle items ({bundleLines.length})</span>
                <span>Allocated Sale Share (£)</span>
              </div>
              {bundleLines.map((line, idx) => (
                <div
                  key={line.key}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2"
                  style={{ borderColor: 'var(--sf-line)', background: 'var(--sf-panel-elevated)' }}
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold">{line.itemName}</div>
                    <div className="sf-mono text-xs" style={{ color: 'var(--sf-muted)' }}>
                      Cost: {line.cost ? formatGBP(parseMoneyInput(line.cost)) : '—'}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      aria-label={`Sale share for ${line.itemName}`}
                      value={line.saleShare}
                      onChange={(e) => {
                        const val = e.target.value;
                        setBundleLines((prev) =>
                          prev.map((l, i) => (i === idx ? { ...l, saleShare: val } : l)),
                        );
                      }}
                      className="sf-input sf-mono w-24 text-right"
                    />
                    <button
                      type="button"
                      aria-label={`Remove ${line.itemName}`}
                      onClick={() => {
                        const remaining = bundleLines.filter((_, i) => i !== idx);
                        setBundleLines(allocateBundleShares(remaining, bundleTotalSale));
                      }}
                      className="sf-btn sf-btn-ghost sf-btn-compact"
                      style={{ color: 'var(--sf-danger)' }}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              ))}

              {/* Live Integer-Pence Bundle Share Reconciliation Bar */}
              <div
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs"
                style={{
                  borderColor:
                    bundleShareDiffPence === 0
                      ? 'var(--sf-success-line)'
                      : 'var(--sf-warning-line)',
                  background:
                    bundleShareDiffPence === 0
                      ? 'var(--sf-success-tint)'
                      : 'var(--sf-warning-tint)',
                }}
              >
                <div className="sf-mono font-semibold">
                  Allocated: {formatGBP(fromPence(bundleAllocatedPence))} / Bundle total:{' '}
                  {formatGBP(fromPence(bundleTotalPence))}
                  {bundleShareDiffPence !== 0 && (
                    <span className="ml-2" style={{ color: 'var(--sf-danger)' }}>
                      ({formatGBP(fromPence(bundleShareDiffPence), { showSign: true })})
                    </span>
                  )}
                </div>
                {bundleShareDiffPence !== 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      className="sf-btn sf-btn-compact"
                      onClick={() =>
                        setBundleTotalSale(fromPence(bundleAllocatedPence).toFixed(2))
                      }
                    >
                      Sync total to shares
                    </button>
                    <button
                      type="button"
                      className="sf-btn sf-btn-compact"
                      onClick={() =>
                        setBundleLines((prev) => allocateBundleShares(prev, bundleTotalSale))
                      }
                    >
                      Re-allocate shares
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </Modal>

      {/* BUYER BUNDLE DETAILS MODAL */}
      <Modal
        open={Boolean(inspectedBundle)}
        onClose={() => setInspectBundleId(null)}
        title={
          inspectedBundle?.buyerOrder?.saleNumber
            ? `Buyer Bundle · Sale #${inspectedBundle.buyerOrder.saleNumber}`
            : 'Buyer Bundle Details'
        }
        subtitle={
          inspectedBundle?.buyerOrder
            ? `${inspectedBundle.buyerOrder.marketplace} · ${formatUkDate(inspectedBundle.buyerOrder.date)}`
            : undefined
        }
        size="lg"
        footer={
          <button type="button" className="sf-btn" onClick={() => setInspectBundleId(null)}>
            Close
          </button>
        }
      >
        {inspectedBundle && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="sf-surface-dim p-3">
                <div className="sf-eyebrow">Bundle Gross</div>
                <div className="sf-mono mt-1 text-base font-bold">
                  {formatGBP(
                    inspectedBundle.buyerOrder?.totals?.gross ??
                      fromPence(
                        inspectedBundle.lines.reduce((s, l) => s + (toPence(l.sale) ?? 0), 0),
                      ),
                  )}
                </div>
              </div>
              <div className="sf-surface-dim p-3">
                <div className="sf-eyebrow">Fees</div>
                <div className="sf-mono mt-1 text-base font-bold">
                  {formatGBP(inspectedBundle.buyerOrder?.totals?.fees ?? 0)}
                </div>
              </div>
              <div className="sf-surface-dim p-3">
                <div className="sf-eyebrow">Postage</div>
                <div className="sf-mono mt-1 text-base font-bold">
                  {formatGBP(inspectedBundle.buyerOrder?.totals?.postage ?? 0)}
                </div>
              </div>
              <div className="sf-surface-dim p-3">
                <div className="sf-eyebrow">Items</div>
                <div className="sf-mono mt-1 text-base font-bold">
                  {inspectedBundle.lines.length}
                </div>
              </div>
            </div>

            <div className="sf-table-wrap rounded-xl border" style={{ borderColor: 'var(--sf-line)' }}>
              <table className="sf-table">
                <thead>
                  <tr>
                    <th>SKU</th>
                    <th>Item</th>
                    <th className="text-right">Sale Share</th>
                    <th className="text-right">Cost</th>
                    <th className="text-right">Profit</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {inspectedBundle.lines.map((line) => {
                    const profPence = calcOrderProfitPence(line);
                    return (
                      <tr key={line.id}>
                        <td className="sf-mono text-xs">{line.sku ?? '—'}</td>
                        <td className="font-semibold">{line.itemName}</td>
                        <td className="sf-mono text-right">{formatGBP(line.sale)}</td>
                        <td className="sf-mono text-right">{formatGBP(line.cost)}</td>
                        <td
                          className="sf-mono text-right font-bold"
                          style={{
                            color:
                              profPence === null
                                ? 'var(--sf-muted)'
                                : profPence >= 0
                                  ? 'var(--sf-success)'
                                  : 'var(--sf-danger)',
                          }}
                        >
                          {profPence !== null
                            ? formatGBP(fromPence(profPence), { showSign: true })
                            : '—'}
                        </td>
                        <td>
                          <StatusPill tone={toneForStatus(line.status)}>{line.status}</StatusPill>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Modal>

      {/* RENAME / MERGE PRODUCT GROUP MODAL */}
      <Modal
        open={Boolean(groupEditTarget)}
        onClose={() => setGroupEditTarget(null)}
        title="Rename or Merge Product Group"
        subtitle="Enter a new label or pick an existing group name to combine variants."
        size="sm"
        footer={
          <>
            <button type="button" className="sf-btn" onClick={() => setGroupEditTarget(null)}>
              Cancel
            </button>
            <button type="button" className="sf-btn sf-btn-primary" onClick={handleSaveGroupRename}>
              Save group name
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <div>
            <label className="sf-label" htmlFor="group-rename-input">
              Group name
            </label>
            <input
              id="group-rename-input"
              type="text"
              value={groupNewName}
              onChange={(e) => setGroupNewName(e.target.value)}
              className="sf-input"
            />
          </div>
          {productGroups.length > 1 && (
            <div>
              <div className="sf-label">Or merge into existing group</div>
              <div className="flex max-h-36 flex-wrap gap-1.5 overflow-y-auto">
                {productGroups
                  .filter((g) => g.label !== groupEditTarget?.currentLabel)
                  .slice(0, 12)
                  .map((g) => (
                    <button
                      key={g.label}
                      type="button"
                      onClick={() => setGroupNewName(g.label)}
                      className="rounded-lg border px-2.5 py-1 text-xs font-semibold transition"
                      style={{ borderColor: 'var(--sf-line)', background: 'var(--sf-panel-dim)' }}
                    >
                      {g.label}
                    </button>
                  ))}
              </div>
            </div>
          )}
        </div>
      </Modal>

      {/* DELETE SALE CONFIRMATION */}
      <ConfirmModal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) deleteSaleOrder(deleteTarget.id);
        }}
        title="Delete Sale Record?"
        message={
          deleteTarget
            ? `Delete Sale #${deleteTarget.saleNumber ?? '—'} ("${deleteTarget.itemName}")? Any linked inventory item will revert to its prior status, and you can undo from Settings → Recently Deleted.`
            : ''
        }
        confirmLabel="Delete sale"
        variant="danger"
      />
    </div>
  );
}
