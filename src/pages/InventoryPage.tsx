import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  Calculator,
  Camera,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Copy,
  Download,
  Edit3,
  Layers,
  MoreHorizontal,
  Package,
  PackageCheck,
  Plus,
  RefreshCw,
  Search,
  ShoppingBag,
  Sparkles,
  Tag,
  Trash2,
  Truck,
  Upload,
  X,
} from 'lucide-react';
import { InventoryAgeDonut, type AgeDonutBand } from '@/components/charts/SvgCharts';
import { ConfirmModal } from '@/components/ui/ConfirmModal';
import { CoverThumb } from '@/components/ui/CoverThumb';
import { EmptyState } from '@/components/ui/EmptyState';
import { Modal } from '@/components/ui/Modal';
import { StatusPill, toneForStatus } from '@/components/ui/StatusPill';
import { buildCsv, triggerFileDownload } from '@/lib/csv';
import {
  formatUkShortDate,
  getDaysListed,
  getInventoryAgeBand,
  getInventoryAgeDays,
  todayIso,
} from '@/lib/dates';
import { createId } from '@/lib/ids';
import {
  UK_FEE_PRESETS,
  calcEstimatedNetPayoutPence,
  calcNetSaleRevenuePence,
  calcOrderProfitPence,
  calcUkLandedCostPence,
  calcUkMarketplaceFeePence,
  calcVintedBumpEstimatePence,
  formatGBP,
  formatPercent,
  fromPence,
  isCompletedSale,
  isRefundedOrder,
  toPence,
  type UkFeePresetId,
} from '@/lib/money';
import { compressImageFile, savePhoto } from '@/lib/photoDb';
import { InventoryFormSchema, SaleFormSchema } from '@/lib/schemas';
import { useStockFlowStore } from '@/store/useStockFlowStore';
import type {
  DeliveryCheck,
  InventoryItem,
  InventoryStatus,
  ListingPlatform,
  Marketplace,
  WholesaleBundle,
} from '@/types/domain';

type StatusFilter = 'active' | 'in-stock' | 'listed' | 'stale' | 'archived' | 'all';
type PlatformFilter = 'all' | ListingPlatform;

const ALL_PLATFORMS: ListingPlatform[] = ['Vinted', 'eBay', 'Facebook Marketplace'];

const CONDITIONS = [
  'New with tags',
  'New without tags',
  'Very good',
  'Good',
  'Satisfactory',
];

function shortPlatformLabel(p: ListingPlatform): string {
  return p === 'Facebook Marketplace' ? 'FB' : p;
}

function buildDeduplicatedSubline(item: InventoryItem): string {
  const nameLower = item.name.toLowerCase();
  const parts: string[] = [];

  const isAlreadyInName = (val: string): boolean => {
    const escaped = val.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'i').test(nameLower);
  };

  if (item.brand?.trim() && !isAlreadyInName(item.brand.trim())) {
    parts.push(item.brand.trim());
  }
  if (item.category?.trim() && !isAlreadyInName(item.category.trim())) {
    parts.push(item.category.trim());
  }
  if (item.size?.trim() && !isAlreadyInName(item.size.trim())) {
    parts.push(`Size ${item.size.trim()}`);
  }
  return parts.join(' · ');
}

interface StockFormState {
  id: string | null;
  skuNumber: string;
  name: string;
  brand: string;
  category: string;
  size: string;
  colour: string;
  condition: string;
  flaws: string;
  source: string;
  status: InventoryStatus;
  buyCost: string;
  targetPrice: string;
  purchaseDate: string;
  arrivedAt: string;
  listedPlatforms: ListingPlatform[];
  photoIds: string[];
  notes: string;
}

function emptyStockForm(nextSku: number): StockFormState {
  const today = todayIso();
  return {
    id: null,
    skuNumber: String(nextSku),
    name: '',
    brand: '',
    category: '',
    size: '',
    colour: '',
    condition: 'Very good',
    flaws: '',
    source: 'Vinted',
    status: 'In stock',
    buyCost: '',
    targetPrice: '',
    purchaseDate: today,
    arrivedAt: today,
    listedPlatforms: [],
    photoIds: [],
    notes: '',
  };
}

function stockFormFromItem(item: InventoryItem): StockFormState {
  return {
    id: item.id,
    skuNumber: item.skuNumber ? String(item.skuNumber) : (item.sku ?? ''),
    name: item.name,
    brand: item.brand ?? '',
    category: item.category ?? '',
    size: item.size ?? '',
    colour: item.colour ?? '',
    condition: item.condition ?? 'Very good',
    flaws: item.flaws ?? '',
    source: item.source ?? '',
    status: item.status,
    buyCost: item.buyCost !== null ? String(item.buyCost) : '',
    targetPrice: item.targetPrice !== null ? String(item.targetPrice) : '',
    purchaseDate: item.purchaseDate ?? '',
    arrivedAt: item.arrivedAt ?? '',
    listedPlatforms: item.listedPlatforms ?? [],
    photoIds: item.photoIds ?? [],
    notes: item.notes ?? '',
  };
}

interface IncomingFormState {
  id: string | null;
  name: string;
  brand: string;
  category: string;
  size: string;
  source: string;
  purchaseDate: string;
  buyCost: string;
  targetPrice: string;
  notes: string;
}

function emptyIncomingForm(): IncomingFormState {
  return {
    id: null,
    name: '',
    brand: '',
    category: '',
    size: '',
    source: 'Vinted',
    purchaseDate: todayIso(),
    buyCost: '',
    targetPrice: '',
    notes: '',
  };
}

interface BundleFormState {
  name: string;
  supplier: string;
  reference: string;
  purchaseDate: string;
  quantity: string;
  totalCost: string;
  status: 'Arriving' | 'Arrived';
}

function emptyBundleForm(): BundleFormState {
  return {
    name: '',
    supplier: '',
    reference: '',
    purchaseDate: todayIso(),
    quantity: '5',
    totalCost: '',
    status: 'Arriving',
  };
}

interface QuickSaleState {
  item: InventoryItem;
  marketplace: Marketplace;
  feePreset: UkFeePresetId;
  date: string;
  sale: string;
  cost: string;
  fees: string;
  postage: string;
  bumpUsed: boolean;
  bumpDays: 3 | 7;
  bumpCost: string;
  ref: string;
  notes: string;
}

interface FloatingRowMenu {
  item: InventoryItem;
  top: number;
  left: number;
  openUp: boolean;
}

export function InventoryPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();

  const db = useStockFlowStore((s) => s.db);
  const addInventoryItem = useStockFlowStore((s) => s.addInventoryItem);
  const updateInventoryItem = useStockFlowStore((s) => s.updateInventoryItem);
  const toggleItemPlatform = useStockFlowStore((s) => s.toggleItemPlatform);
  const deleteInventoryItem = useStockFlowStore((s) => s.deleteInventoryItem);
  const addIncomingOrder = useStockFlowStore((s) => s.addIncomingOrder);
  const updateIncomingOrder = useStockFlowStore((s) => s.updateIncomingOrder);
  const deleteIncomingOrder = useStockFlowStore((s) => s.deleteIncomingOrder);
  const markIncomingArrived = useStockFlowStore((s) => s.markIncomingArrived);
  const addWholesaleBundle = useStockFlowStore((s) => s.addWholesaleBundle);
  const updateWholesaleBundle = useStockFlowStore((s) => s.updateWholesaleBundle);
  const deleteWholesaleBundle = useStockFlowStore((s) => s.deleteWholesaleBundle);
  const setWholesaleDeliveryCheck = useStockFlowStore((s) => s.setWholesaleDeliveryCheck);
  const applyWholesaleCredit = useStockFlowStore((s) => s.applyWholesaleCredit);
  const addSaleOrder = useStockFlowStore((s) => s.addSaleOrder);
  const addListingDraft = useStockFlowStore((s) => s.addListingDraft);
  const pushToast = useStockFlowStore((s) => s.pushToast);

  const today = todayIso();
  const thresholds = db.settings.inventoryAgeThresholds ?? [14, 28];

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('active');
  const [platformFilter, setPlatformFilter] = useState<PlatformFilter>('all');
  const [selectedAgeBand, setSelectedAgeBand] = useState<0 | 1 | 2 | null>(null);

  // Incoming panel
  const [incomingExpanded, setIncomingExpanded] = useState(true);
  const [selectedIncomingIds, setSelectedIncomingIds] = useState<string[]>([]);

  // Wholesale expanded cards & notes draft
  const [expandedBundleIds, setExpandedBundleIds] = useState<Record<string, boolean>>({});
  const [claimNoteDrafts, setClaimNoteDrafts] = useState<Record<string, string>>({});

  // Row dropdown menu (fixed-positioned so .sf-table-wrap never clips bottom rows)
  const [openMenu, setOpenMenu] = useState<FloatingRowMenu | null>(null);

  // Modals
  const [stockModalOpen, setStockModalOpen] = useState(false);
  const [stockForm, setStockForm] = useState<StockFormState>(() =>
    emptyStockForm(db.settings.nextSku),
  );
  const [stockError, setStockError] = useState<string | null>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [bagSkuFileName, setBagSkuFileName] = useState<string | null>(null);

  // Landed Cost Calculator state inside Add/Edit Stock modal
  const [landedCalcOpen, setLandedCalcOpen] = useState(false);
  const [landedItemPrice, setLandedItemPrice] = useState('');
  const [landedVintedProtection, setLandedVintedProtection] = useState(true);
  const [landedPostage, setLandedPostage] = useState('2.89');

  // Incoming modal
  const [incomingModalOpen, setIncomingModalOpen] = useState(false);
  const [incomingForm, setIncomingForm] = useState<IncomingFormState>(() => emptyIncomingForm());

  // Wholesale modal
  const [bundleModalOpen, setBundleModalOpen] = useState(false);
  const [bundleForm, setBundleForm] = useState<BundleFormState>(() => emptyBundleForm());

  // Wholesale Credit modal
  const [creditBundle, setCreditBundle] = useState<WholesaleBundle | null>(null);
  const [creditAmount, setCreditAmount] = useState('');
  const [creditNotes, setCreditNotes] = useState('');

  // Wholesale Listing Session modal
  const [sessionBundleId, setSessionBundleId] = useState<string | null>(null);
  const [sessionPieceIndex, setSessionPieceIndex] = useState(0);
  const [sessionTitle, setSessionTitle] = useState('');
  const [sessionPrice, setSessionPrice] = useState('');
  const [sessionSize, setSessionSize] = useState('');
  const [sessionCondition, setSessionCondition] = useState('Very good');
  const [sessionNotes, setSessionNotes] = useState('');

  // Stale Reprice / Relist modal
  const [repriceItem, setRepriceItem] = useState<InventoryItem | null>(null);
  const [repriceTarget, setRepriceTarget] = useState('');
  const [repriceResetDate, setRepriceResetDate] = useState(true);

  // Quick Record Sale modal
  const [quickSale, setQuickSale] = useState<QuickSaleState | null>(null);
  const [quickSaleError, setQuickSaleError] = useState<string | null>(null);

  // Confirm delete modal
  const [confirmState, setConfirmState] = useState<{
    title: string;
    message: string;
    onConfirm: () => void;
  } | null>(null);

  const incomingRef = useRef<HTMLElement | null>(null);

  // Handle URL query params (?action=add, ?q=..., ?filter=stale, ?ageBand=0|1|2)
  useEffect(() => {
    let mutated = false;
    const nextParams = new URLSearchParams(searchParams);

    if (nextParams.get('action') === 'add') {
      setStockForm(emptyStockForm(db.settings.nextSku));
      setStockError(null);
      setBagSkuFileName(null);
      setStockModalOpen(true);
      nextParams.delete('action');
      mutated = true;
    }

    const qParam = nextParams.get('q');
    if (qParam !== null) {
      setSearchQuery(qParam);
      if (qParam.trim() !== '') {
        setStatusFilter('all');
      }
      nextParams.delete('q');
      mutated = true;
    }

    const filterParam = nextParams.get('filter');
    if (filterParam === 'stale') {
      setStatusFilter('stale');
      setSelectedAgeBand(null);
      nextParams.delete('filter');
      mutated = true;
    } else if (filterParam === 'active' || filterParam === 'in-stock' || filterParam === 'listed' || filterParam === 'archived' || filterParam === 'all') {
      setStatusFilter(filterParam);
      nextParams.delete('filter');
      mutated = true;
    }

    const ageBandParam = nextParams.get('ageBand');
    if (ageBandParam === '0' || ageBandParam === '1' || ageBandParam === '2') {
      setSelectedAgeBand(Number(ageBandParam) as 0 | 1 | 2);
      setStatusFilter('active');
      nextParams.delete('ageBand');
      mutated = true;
    }

    if (mutated) {
      setSearchParams(nextParams, { replace: true });
    }
  }, [searchParams, setSearchParams, db.settings.nextSku]);

  useEffect(() => {
    if (location.hash === '#incoming' && incomingRef.current) {
      setIncomingExpanded(true);
      incomingRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [location.hash]);

  // Close floating row menu on outside click, scroll, resize, or Escape
  useEffect(() => {
    if (!openMenu) return;
    const close = () => setOpenMenu(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('click', close);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [openMenu]);

  // Active stock items
  const activeItems = useMemo(
    () => db.inventory.filter((i) => i.status === 'In stock' || i.status === 'Listed'),
    [db.inventory],
  );

  // Pending incoming orders & arriving wholesale bundles
  const arrivingIncomingOrders = useMemo(
    () => db.incomingOrders.filter((o) => o.status === 'Arriving'),
    [db.incomingOrders],
  );
  const visibleBundles = useMemo(
    () => db.wholesaleBundles.filter((b) => !b.deletedAt),
    [db.wholesaleBundles],
  );
  const arrivingBundles = useMemo(
    () => visibleBundles.filter((b) => b.status === 'Arriving'),
    [visibleBundles],
  );

  // Age donut bands & KPI summary
  const analytics = useMemo(() => {
    const bandCounts: [number, number, number] = [0, 0, 0];
    const bandCosts: [number, number, number] = [0, 0, 0];
    let unknownAgeCount = 0;
    let onHandCostPence = 0;
    let unpricedCount = 0;
    let staleCount = 0;

    for (const item of activeItems) {
      const costPence = toPence(item.buyCost) ?? 0;
      onHandCostPence += costPence;
      if (item.targetPrice === null || item.targetPrice <= 0) unpricedCount += 1;

      const ageDays = getInventoryAgeDays(item, today);
      const band = getInventoryAgeBand(ageDays, thresholds);
      if (band === -1) {
        unknownAgeCount += 1;
      } else {
        bandCounts[band] += 1;
        bandCosts[band] += costPence;
      }
      const listedDays = getDaysListed(item, today);
      if ((ageDays !== null && ageDays >= thresholds[1]) || (listedDays !== null && listedDays >= 28)) {
        staleCount += 1;
      }
    }

    const incomingCostPence =
      arrivingIncomingOrders.reduce((sum, i) => sum + (toPence(i.buyCost) ?? 0), 0) +
      arrivingBundles.reduce((sum, b) => sum + (toPence(b.totalCost) ?? 0), 0);

    const bands: AgeDonutBand[] = [
      {
        index: 0,
        label: `< ${thresholds[0]} days`,
        count: bandCounts[0],
        cost: fromPence(bandCosts[0]),
        color: 'var(--sf-age-recent)',
      },
      {
        index: 1,
        label: `${thresholds[0]}–${thresholds[1] - 1} days`,
        count: bandCounts[1],
        cost: fromPence(bandCosts[1]),
        color: 'var(--sf-age-middle)',
      },
      {
        index: 2,
        label: `${thresholds[1]}+ days`,
        count: bandCounts[2],
        cost: fromPence(bandCosts[2]),
        color: 'var(--sf-age-older)',
      },
    ];

    return {
      bands,
      unknownAgeCount,
      onHandCostPence,
      incomingCostPence,
      unpricedCount,
      staleCount,
    };
  }, [activeItems, arrivingIncomingOrders, arrivingBundles, today, thresholds]);

  // Filtered inventory rows
  const filteredInventory = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return db.inventory.filter((item) => {
      // Status filter
      if (statusFilter === 'active' && item.status !== 'In stock' && item.status !== 'Listed') {
        return false;
      }
      if (statusFilter === 'in-stock' && item.status !== 'In stock') return false;
      if (statusFilter === 'listed' && item.status !== 'Listed') return false;
      if (statusFilter === 'stale') {
        if (item.status !== 'In stock' && item.status !== 'Listed') return false;
        const ageDays = getInventoryAgeDays(item, today);
        const listedDays = getDaysListed(item, today);
        if ((ageDays === null || ageDays < 28) && (listedDays === null || listedDays < 28)) {
          return false;
        }
      }
      if (
        statusFilter === 'archived' &&
        (item.status === 'In stock' || item.status === 'Listed' || item.status === 'Arriving')
      ) {
        return false;
      }

      // Age band filter (from donut)
      if (selectedAgeBand !== null) {
        if (item.status !== 'In stock' && item.status !== 'Listed') return false;
        const band = getInventoryAgeBand(getInventoryAgeDays(item, today), thresholds);
        if (band !== selectedAgeBand) return false;
      }

      // Platform filter
      if (platformFilter !== 'all') {
        if (!(item.listedPlatforms ?? []).includes(platformFilter)) return false;
      }

      // Search filter
      if (q) {
        const hay = [
          item.sku,
          item.name,
          item.brand,
          item.category,
          item.size,
          item.source,
          item.notes,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }

      return true;
    });
  }, [db.inventory, statusFilter, selectedAgeBand, platformFilter, searchQuery, today, thresholds]);

  // Landed cost live calculation
  const landedCostCalc = useMemo(
    () =>
      calcUkLandedCostPence({
        itemPriceGbp: Number(landedItemPrice) || 0,
        applyVintedBuyerProtection: landedVintedProtection,
        inboundPostageGbp: Number(landedPostage) || 0,
      }),
    [landedItemPrice, landedVintedProtection, landedPostage],
  );

  // Live projected margin preview inside Add/Edit Stock modal
  const projectedMargins = useMemo(() => {
    const buyPence = toPence(stockForm.buyCost);
    const targetPence = toPence(stockForm.targetPrice);
    if (buyPence === null || targetPence === null || targetPence <= 0) return null;
    const channels: Array<{ label: string; preset: UkFeePresetId }> = [
      { label: 'Vinted', preset: 'vinted-standard' },
      { label: 'eBay Private', preset: 'ebay-uk-private' },
      { label: 'eBay Business', preset: 'ebay-uk-business' },
      { label: 'FB Pickup', preset: 'fb-local-cash' },
    ];
    return channels.map((ch) => {
      const feePence = calcUkMarketplaceFeePence(fromPence(targetPence), ch.preset);
      const netProfitPence = targetPence - buyPence - feePence;
      const roi = buyPence > 0 ? (netProfitPence / buyPence) * 100 : null;
      return {
        label: ch.label,
        feeGbp: fromPence(feePence),
        profitGbp: fromPence(netProfitPence),
        roi,
      };
    });
  }, [stockForm.buyCost, stockForm.targetPrice]);

  // Wholesale Listing Session helpers
  const sessionBundle = useMemo(
    () => (sessionBundleId ? visibleBundles.find((b) => b.id === sessionBundleId) ?? null : null),
    [sessionBundleId, visibleBundles],
  );
  const sessionUnlistedPieces = useMemo(() => {
    if (!sessionBundle) return [];
    return db.inventory.filter(
      (i) => sessionBundle.itemIds.includes(i.id) && i.status === 'In stock',
    );
  }, [sessionBundle, db.inventory]);
  const activeSessionPiece = sessionUnlistedPieces[sessionPieceIndex] ?? sessionUnlistedPieces[0] ?? null;

  useEffect(() => {
    if (!activeSessionPiece) return;
    setSessionTitle(activeSessionPiece.name);
    setSessionPrice(
      activeSessionPiece.targetPrice !== null ? String(activeSessionPiece.targetPrice) : '',
    );
    setSessionSize(activeSessionPiece.size ?? '');
    setSessionCondition(activeSessionPiece.condition ?? 'Very good');
    setSessionNotes(activeSessionPiece.notes ?? '');
  }, [activeSessionPiece?.id]);

  // Handlers
  const openAddStock = () => {
    setStockForm(emptyStockForm(db.settings.nextSku));
    setStockError(null);
    setBagSkuFileName(null);
    setLandedCalcOpen(false);
    setStockModalOpen(true);
  };

  const openEditStock = (item: InventoryItem) => {
    setStockForm(stockFormFromItem(item));
    setStockError(null);
    setBagSkuFileName(null);
    setLandedCalcOpen(false);
    setStockModalOpen(true);
  };

  const handleProductPhotoUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploadingPhoto(true);
    try {
      const addedIds: string[] = [];
      for (const file of Array.from(files)) {
        const compressed = await compressImageFile(file);
        const photoId = createId('ph');
        await savePhoto(photoId, {
          blob: compressed,
          name: file.name,
          type: compressed.type || 'image/jpeg',
          addedAt: new Date().toISOString(),
        });
        addedIds.push(photoId);
      }
      setStockForm((prev) => ({
        ...prev,
        photoIds: [...prev.photoIds, ...addedIds].slice(0, 15),
      }));
      pushToast({
        type: 'success',
        message:
          addedIds.length === 1
            ? 'Saved compressed cover thumbnail to IndexedDB.'
            : `Saved ${addedIds.length} compressed photos (first photo set as cover thumbnail).`,
      });
    } catch {
      pushToast({ type: 'error', message: 'Could not save product photo to local storage.' });
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleSaveStock = () => {
    const parsed = InventoryFormSchema.safeParse({
      name: stockForm.name,
      brand: stockForm.brand,
      category: stockForm.category,
      size: stockForm.size,
      colour: stockForm.colour,
      condition: stockForm.condition,
      flaws: stockForm.flaws,
      source: stockForm.source,
      status: stockForm.status,
      buyCost: stockForm.buyCost,
      targetPrice: stockForm.targetPrice,
      purchaseDate: stockForm.purchaseDate || null,
      arrivedAt: stockForm.arrivedAt || null,
      listedPlatforms: stockForm.listedPlatforms,
      notes: stockForm.notes,
    });

    if (!parsed.success) {
      setStockError(parsed.error.issues[0]?.message ?? 'Please check the highlighted fields.');
      return;
    }

    const manualSku = stockForm.skuNumber.trim() ? Number(stockForm.skuNumber.trim()) : undefined;
    if (manualSku !== undefined && (!Number.isInteger(manualSku) || manualSku <= 0)) {
      setStockError('SKU must be a positive whole number.');
      return;
    }

    const data = parsed.data;
    if (stockForm.id) {
      updateInventoryItem(stockForm.id, {
        ...data,
        ...(manualSku !== undefined ? { sku: String(manualSku), skuNumber: manualSku } : {}),
        photoIds: stockForm.photoIds,
      });
      pushToast({ type: 'success', message: `Updated "${data.name}".` });
    } else {
      addInventoryItem({
        ...data,
        skuNumber: manualSku,
        photoIds: stockForm.photoIds,
      });
      pushToast({ type: 'success', message: `Added "${data.name}" to Inventory.` });
    }
    setStockModalOpen(false);
  };

  const handleExportCsv = () => {
    if (filteredInventory.length === 0) {
      pushToast({ type: 'warning', message: 'No inventory rows to export.' });
      return;
    }
    const rows = filteredInventory.map((i) => ({
      SKU: i.sku ?? '',
      Name: i.name,
      Brand: i.brand ?? '',
      Category: i.category ?? '',
      Size: i.size ?? '',
      Condition: i.condition ?? '',
      Status: i.status,
      Platforms: (i.listedPlatforms ?? []).join(' / '),
      BuyCostGBP: i.buyCost !== null ? i.buyCost.toFixed(2) : '',
      TargetPriceGBP: i.targetPrice !== null ? i.targetPrice.toFixed(2) : '',
      PurchaseDate: i.purchaseDate ?? '',
      ArrivedAt: i.arrivedAt ?? '',
      FirstListedAt: i.firstListedAt ?? '',
      Source: i.source ?? '',
      Notes: i.notes ?? '',
    }));
    triggerFileDownload(
      `stockflow-inventory-${today}.csv`,
      buildCsv(rows),
      'text/csv;charset=utf-8',
    );
    pushToast({ type: 'success', message: `Exported ${rows.length} inventory rows to CSV.` });
  };

  const handleSaveIncoming = () => {
    const name = incomingForm.name.trim();
    if (!name) {
      pushToast({ type: 'error', message: 'Incoming item name is required.' });
      return;
    }
    const buyCost = incomingForm.buyCost.trim() === '' ? null : Number(incomingForm.buyCost);
    const targetPrice =
      incomingForm.targetPrice.trim() === '' ? null : Number(incomingForm.targetPrice);
    if (
      (buyCost !== null && (!Number.isFinite(buyCost) || buyCost < 0)) ||
      (targetPrice !== null && (!Number.isFinite(targetPrice) || targetPrice < 0))
    ) {
      pushToast({ type: 'error', message: 'Enter valid non-negative GBP prices.' });
      return;
    }

    const payload = {
      name,
      brand: incomingForm.brand.trim() || undefined,
      category: incomingForm.category.trim() || undefined,
      size: incomingForm.size.trim() || undefined,
      source: incomingForm.source.trim() || undefined,
      purchaseDate: incomingForm.purchaseDate || null,
      buyCost,
      targetPrice,
      notes: incomingForm.notes.trim() || undefined,
    };

    if (incomingForm.id) {
      updateIncomingOrder(incomingForm.id, payload);
      pushToast({ type: 'success', message: `Updated incoming order "${name}".` });
    } else {
      addIncomingOrder(payload);
      pushToast({ type: 'success', message: `Added incoming order "${name}".` });
    }
    setIncomingModalOpen(false);
  };

  const handleSaveBundle = () => {
    const name = bundleForm.name.trim();
    const qty = Number(bundleForm.quantity);
    const totalCost = Number(bundleForm.totalCost);
    if (!name) {
      pushToast({ type: 'error', message: 'Bundle name is required.' });
      return;
    }
    if (!Number.isInteger(qty) || qty < 1 || qty > 200) {
      pushToast({ type: 'error', message: 'Enter a valid piece quantity (1–200).' });
      return;
    }
    if (!Number.isFinite(totalCost) || totalCost < 0) {
      pushToast({ type: 'error', message: 'Enter a valid total bundle cost.' });
      return;
    }
    addWholesaleBundle({
      name,
      supplier: bundleForm.supplier.trim() || undefined,
      reference: bundleForm.reference.trim() || undefined,
      purchaseDate: bundleForm.purchaseDate || today,
      arrivedAt: bundleForm.status === 'Arrived' ? today : null,
      quantity: qty,
      totalCost: Math.round(totalCost * 100) / 100,
      status: bundleForm.status,
    });
    pushToast({
      type: 'success',
      message:
        bundleForm.status === 'Arrived'
          ? `Added wholesale bundle "${name}" and generated ${qty} stock pieces.`
          : `Added arriving wholesale bundle "${name}".`,
    });
    setBundleModalOpen(false);
  };

  const handleApplyCredit = () => {
    if (!creditBundle) return;
    const amt = Number(creditAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      pushToast({ type: 'error', message: 'Enter a credit amount greater than £0.' });
      return;
    }
    applyWholesaleCredit(creditBundle.id, amt, creditNotes.trim() || 'Supplier credit');
    setCreditBundle(null);
    setCreditAmount('');
    setCreditNotes('');
  };

  const handleCopyToStudio = (item: InventoryItem) => {
    const existingDraft = db.drafts.find((d) => d.inventoryItemId === item.id);
    if (existingDraft) {
      pushToast({
        type: 'info',
        message: `Draft already exists for "${item.name}" — opened Listing Studio.`,
      });
      navigate('/listings');
      return;
    }

    const conditionLine = item.condition?.trim()
      ? `${item.condition.trim()} condition.`
      : 'Very good condition.';
    const flawLine = item.flaws?.trim() ? `Note: ${item.flaws.trim()}.` : null;
    const descLines = [
      conditionLine,
      flawLine,
      '',
      'Measurements: see photos.',
      '',
      'Same day dispatch.',
      'Feel free to message me with any questions.',
    ].filter((line, idx, arr): line is string => line !== null && !(line === '' && arr[idx - 1] === ''));

    addListingDraft({
      inventoryItemId: item.id,
      sku: item.sku,
      marketplace: 'Vinted',
      status: 'Draft',
      title: item.name,
      description: descLines.join('\n').trim(),
      category: item.category,
      price: item.targetPrice,
      photoIds: item.photoIds ?? [],
      conditionLine: item.condition ?? 'Very good',
    });
    pushToast({ type: 'success', message: `Copied "${item.name}" to Listing Studio.` });
    navigate('/listings');
  };

  const openQuickSaleModal = (item: InventoryItem) => {
    const defaultMp: Marketplace = item.listedPlatforms?.[0] ?? 'Vinted';
    const defaultPreset: UkFeePresetId =
      defaultMp === 'Vinted'
        ? 'vinted-standard'
        : defaultMp === 'eBay'
          ? 'ebay-uk-private'
          : 'fb-local-cash';
    const salePrice = item.targetPrice ?? 0;
    const fees = fromPence(calcUkMarketplaceFeePence(salePrice, defaultPreset));
    setQuickSaleError(null);
    setQuickSale({
      item,
      marketplace: defaultMp,
      feePreset: defaultPreset,
      date: today,
      sale: salePrice > 0 ? String(salePrice) : '',
      cost: item.buyCost !== null ? String(item.buyCost) : '',
      fees: String(fees),
      postage: '0',
      bumpUsed: false,
      bumpDays: 3,
      bumpCost: '',
      ref: '',
      notes: '',
    });
  };

  const quickSalePreview = useMemo(() => {
    if (!quickSale) return null;
    const salePence = toPence(quickSale.sale) ?? 0;
    const costPence = quickSale.cost.trim() === '' ? null : toPence(quickSale.cost);
    const feesPence = toPence(quickSale.fees) ?? 0;
    const postagePence = toPence(quickSale.postage) ?? 0;
    const isVintedBump = quickSale.marketplace === 'Vinted' && quickSale.bumpUsed;
    const estBumpPence = isVintedBump
      ? calcVintedBumpEstimatePence(fromPence(salePence), quickSale.bumpDays)
      : 0;
    const bumpPence = isVintedBump
      ? quickSale.bumpCost.trim() !== ''
        ? (toPence(quickSale.bumpCost) ?? 0)
        : (estBumpPence ?? 0)
      : 0;
    const estPayoutPence = calcEstimatedNetPayoutPence({
      id: 'qs',
      itemName: quickSale.item.name,
      marketplace: quickSale.marketplace,
      date: quickSale.date,
      sale: fromPence(salePence),
      cost: costPence !== null ? fromPence(costPence) : null,
      fees: fromPence(feesPence),
      postage: fromPence(postagePence),
      status: 'Awaiting dispatch',
      payoutStatus: 'Pending',
    });
    const profitPence =
      costPence !== null ? salePence - costPence - feesPence - postagePence - bumpPence : null;
    const roi =
      profitPence !== null && costPence !== null && costPence > 0
        ? Math.round((profitPence / costPence) * 10000) / 100
        : null;
    return {
      saleGbp: fromPence(salePence),
      profitGbp: profitPence !== null ? fromPence(profitPence) : null,
      roi,
      estPayoutGbp: fromPence(estPayoutPence),
      bumpGbp: fromPence(bumpPence),
    };
  }, [quickSale]);

  const handleConfirmQuickSale = () => {
    if (!quickSale) return;
    const isVintedBump = quickSale.marketplace === 'Vinted' && quickSale.bumpUsed;
    const saleNum = Number(quickSale.sale) || 0;
    const bumpEstPence = isVintedBump
      ? calcVintedBumpEstimatePence(saleNum, quickSale.bumpDays)
      : null;
    const resolvedBumpCost = isVintedBump
      ? quickSale.bumpCost.trim() !== ''
        ? Number(quickSale.bumpCost)
        : bumpEstPence !== null
          ? fromPence(bumpEstPence)
          : 0
      : 0;

    const parsed = SaleFormSchema.safeParse({
      itemName: quickSale.item.name,
      itemId: quickSale.item.id,
      marketplace: quickSale.marketplace,
      date: quickSale.date,
      purchaseDate: quickSale.item.purchaseDate ?? null,
      sale: Number(quickSale.sale),
      cost: quickSale.cost.trim() === '' ? null : Number(quickSale.cost),
      fees: Number(quickSale.fees) || 0,
      postage: Number(quickSale.postage) || 0,
      bumpUsed: isVintedBump,
      bumpDays: isVintedBump ? quickSale.bumpDays : null,
      bumpCost: resolvedBumpCost,
      status: 'Awaiting dispatch',
      payoutStatus: 'Pending',
      ref: quickSale.ref,
      notes: quickSale.notes,
    });
    if (!parsed.success) {
      setQuickSaleError(parsed.error.issues[0]?.message ?? 'Please check sale fields.');
      return;
    }
    const v = parsed.data;
    const created = addSaleOrder({
      itemId: quickSale.item.id,
      itemName: v.itemName,
      marketplace: v.marketplace,
      date: v.date,
      purchaseDate: quickSale.item.purchaseDate ?? null,
      sale: v.sale,
      cost: v.cost,
      fees: v.fees,
      postage: v.postage,
      bumpUsed: v.bumpUsed,
      bumpDays: v.bumpDays,
      bumpListingPrice: isVintedBump ? v.sale : null,
      bumpEstimate: bumpEstPence !== null ? fromPence(bumpEstPence) : null,
      bumpCost: v.bumpCost,
      status: 'Awaiting dispatch',
      payoutStatus: 'Pending',
      dispatchStatus: 'Awaiting dispatch',
      ref: v.ref || undefined,
      notes: v.notes || undefined,
    });
    const delistCount = created.delistRemainingPlatforms?.length ?? 0;
    pushToast({
      type: 'success',
      message:
        delistCount > 0
          ? `Recorded Sale #${created.saleNumber}. Reminder: delist from ${created.delistRemainingPlatforms!.join(', ')}.`
          : `Recorded Sale #${created.saleNumber} for "${v.itemName}".`,
    });
    setQuickSale(null);
  };

  const handleSaveReprice = () => {
    if (!repriceItem) return;
    const nextPrice = repriceTarget.trim() === '' ? null : Number(repriceTarget);
    if (nextPrice !== null && (!Number.isFinite(nextPrice) || nextPrice < 0)) {
      pushToast({ type: 'error', message: 'Enter a valid target price.' });
      return;
    }
    updateInventoryItem(repriceItem.id, {
      targetPrice: nextPrice,
      ...(repriceResetDate ? { listedAt: today, firstListedAt: today } : {}),
    });
    pushToast({
      type: 'success',
      message: `Updated "${repriceItem.name}"${repriceResetDate ? ' and refreshed listing date' : ''}.`,
    });
    setRepriceItem(null);
  };

  const handleSessionCopyAndMarkListed = async (markListed: boolean) => {
    if (!activeSessionPiece) return;
    const nextPrice = sessionPrice.trim() === '' ? null : Number(sessionPrice);
    if (nextPrice !== null && (!Number.isFinite(nextPrice) || nextPrice < 0)) {
      pushToast({ type: 'error', message: 'Enter a valid GBP price.' });
      return;
    }

    const vintedDraft = [
      sessionTitle.trim() || activeSessionPiece.name,
      sessionSize.trim() ? `Size: ${sessionSize.trim()}` : null,
      `Condition: ${sessionCondition}`,
      sessionNotes.trim() || 'Clean piece from curated UK wholesale bale. Fast dispatch!',
      nextPrice !== null ? `Price: ${formatGBP(nextPrice)}` : null,
    ]
      .filter(Boolean)
      .join('\n');

    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(vintedDraft);
      } catch {
        /* ignore clipboard permission issues */
      }
    }

    if (markListed) {
      updateInventoryItem(activeSessionPiece.id, {
        name: sessionTitle.trim() || activeSessionPiece.name,
        targetPrice: nextPrice,
        size: sessionSize.trim() || undefined,
        condition: sessionCondition,
        notes: sessionNotes.trim() || undefined,
        status: 'Listed',
        listedPlatforms: activeSessionPiece.listedPlatforms?.length
          ? activeSessionPiece.listedPlatforms
          : ['Vinted'],
        listedAt: today,
        firstListedAt: activeSessionPiece.firstListedAt ?? today,
      });
      pushToast({
        type: 'success',
        message: 'Copied Vinted draft & marked piece Listed!',
      });
      setSessionPieceIndex((idx) => Math.max(0, Math.min(idx, sessionUnlistedPieces.length - 2)));
    } else {
      pushToast({ type: 'info', message: 'Copied Vinted draft to clipboard.' });
    }
  };

  const totalIncomingRows = arrivingIncomingOrders.length + arrivingBundles.length;

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-5 pb-10">
      {/* Header + Quick Actions */}
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="sf-eyebrow">Stock Ledger &amp; Wholesale</p>
          <h2 className="mt-1 text-2xl font-extrabold tracking-tight sm:text-3xl">
            Inventory <span className="sf-serif font-normal">atelier</span>
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={openAddStock} className="sf-btn sf-btn-primary">
            <Plus size={16} />
            Add stock
          </button>
          <button
            type="button"
            onClick={() => {
              setIncomingForm(emptyIncomingForm());
              setIncomingModalOpen(true);
            }}
            className="sf-btn"
          >
            <Truck size={15} />
            Incoming order
          </button>
          <button
            type="button"
            onClick={() => {
              setBundleForm(emptyBundleForm());
              setBundleModalOpen(true);
            }}
            className="sf-btn"
          >
            <Layers size={15} />
            Wholesale bundle
          </button>
          <button type="button" onClick={handleExportCsv} className="sf-btn">
            <Download size={15} />
            Export CSV
          </button>
        </div>
      </header>

      {/* Top Analytics Row: Clickable Inventory Age Donut + Active KPI Summary */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="sf-card p-5 lg:col-span-7">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="sf-eyebrow">Stock Ageing Distribution</div>
              <p className="mt-0.5 text-xs" style={{ color: 'var(--sf-muted)' }}>
                Click any age band to filter your inventory table below
              </p>
            </div>
            {analytics.unknownAgeCount > 0 && (
              <StatusPill tone="neutral" className="sf-mono">
                {analytics.unknownAgeCount} unknown age
              </StatusPill>
            )}
          </div>

          <InventoryAgeDonut
            bands={analytics.bands}
            selectedBand={selectedAgeBand}
            onSelectBand={(band) => {
              setSelectedAgeBand(band);
              if (band !== null && statusFilter !== 'active' && statusFilter !== 'all') {
                setStatusFilter('active');
              }
            }}
          />
        </div>

        <div className="grid grid-cols-2 gap-3 lg:col-span-5">
          <div className="sf-card flex flex-col justify-between p-4">
            <span className="sf-eyebrow">On-hand cost</span>
            <div className="sf-mono mt-2 text-xl font-extrabold">
              {formatGBP(fromPence(analytics.onHandCostPence))}
            </div>
            <span className="mt-1 text-xs" style={{ color: 'var(--sf-muted)' }}>
              {activeItems.length} active {activeItems.length === 1 ? 'item' : 'items'}
            </span>
          </div>

          <div className="sf-card flex flex-col justify-between p-4">
            <span className="sf-eyebrow">Incoming cost</span>
            <div className="sf-mono mt-2 text-xl font-extrabold">
              {formatGBP(fromPence(analytics.incomingCostPence))}
            </div>
            <span className="mt-1 text-xs" style={{ color: 'var(--sf-muted)' }}>
              {totalIncomingRows} arriving {totalIncomingRows === 1 ? 'parcel' : 'parcels'}
            </span>
          </div>

          <div className="sf-card flex flex-col justify-between p-4">
            <span className="sf-eyebrow">Unpriced stock</span>
            <div
              className="sf-mono mt-2 text-xl font-extrabold"
              style={{
                color: analytics.unpricedCount > 0 ? 'var(--sf-warning)' : 'var(--sf-ink-strong)',
              }}
            >
              {analytics.unpricedCount}
            </div>
            <span className="mt-1 text-xs" style={{ color: 'var(--sf-muted)' }}>
              Missing target price
            </span>
          </div>

          <button
            type="button"
            onClick={() => setStatusFilter((prev) => (prev === 'stale' ? 'active' : 'stale'))}
            className="sf-card sf-card-interactive flex flex-col justify-between p-4 text-left"
          >
            <span className="sf-eyebrow">Stale 28d+</span>
            <div
              className="sf-mono mt-2 text-xl font-extrabold"
              style={{
                color: analytics.staleCount > 0 ? 'var(--sf-accent)' : 'var(--sf-ink-strong)',
              }}
            >
              {analytics.staleCount}
            </div>
            <span className="mt-1 text-xs" style={{ color: 'var(--sf-muted)' }}>
              Click to review &amp; reprice
            </span>
          </button>
        </div>
      </section>

      {/* Incoming Orders Panel (id="incoming") */}
      <section
        id="incoming"
        ref={incomingRef}
        className="sf-card overflow-hidden"
        aria-label="Incoming Orders"
      >
        <div
          className="flex flex-wrap items-center justify-between gap-3 px-5 py-4"
          style={{
            borderBottom: incomingExpanded && totalIncomingRows > 0 ? '1px solid var(--sf-line)' : 'none',
          }}
        >
          <button
            type="button"
            onClick={() => setIncomingExpanded((v) => !v)}
            className="flex min-h-[44px] items-center gap-2.5 text-left"
          >
            {incomingExpanded ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
            <Truck size={17} style={{ color: 'var(--sf-accent)' }} />
            <span className="text-base font-bold">Incoming Orders</span>
            <StatusPill tone={totalIncomingRows > 0 ? 'warning' : 'neutral'} className="sf-mono">
              {totalIncomingRows} arriving
            </StatusPill>
          </button>

          <div className="flex flex-wrap items-center gap-2">
            {selectedIncomingIds.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  markIncomingArrived(selectedIncomingIds);
                  setSelectedIncomingIds([]);
                }}
                className="sf-btn sf-btn-primary sf-btn-sm"
              >
                <PackageCheck size={15} />
                Mark selected arrived ({selectedIncomingIds.length})
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setIncomingForm(emptyIncomingForm());
                setIncomingModalOpen(true);
              }}
              className="sf-btn sf-btn-sm"
            >
              <Plus size={14} />
              Add incoming
            </button>
          </div>
        </div>

        {incomingExpanded && (
          <div className="p-4 pt-3">
            {totalIncomingRows === 0 ? (
              <p className="py-2 text-center text-xs" style={{ color: 'var(--sf-muted)' }}>
                No incoming parcels or arriving wholesale bundles right now.
              </p>
            ) : (
              <div className="flex flex-col gap-2">
                {arrivingIncomingOrders.map((inc) => {
                  const checked = selectedIncomingIds.includes(inc.id);
                  return (
                    <div
                      key={inc.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5"
                      style={{ background: 'var(--sf-panel-dim)', borderColor: 'var(--sf-line)' }}
                    >
                      <div className="flex min-w-[200px] flex-1 items-center gap-3">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setSelectedIncomingIds((prev) =>
                              prev.includes(inc.id)
                                ? prev.filter((x) => x !== inc.id)
                                : [...prev, inc.id],
                            )
                          }
                          aria-label={`Select ${inc.name}`}
                          className="h-5 w-5 cursor-pointer accent-[var(--sf-accent)]"
                        />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold">{inc.name}</span>
                            {inc.source && <StatusPill tone="neutral">{inc.source}</StatusPill>}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs" style={{ color: 'var(--sf-muted)' }}>
                            {inc.purchaseDate && <span>Bought {formatUkShortDate(inc.purchaseDate)}</span>}
                            {inc.size && <span>· Size {inc.size}</span>}
                            <span className="sf-mono font-semibold">
                              · Cost {formatGBP(inc.buyCost)}
                            </span>
                            {inc.targetPrice !== null && (
                              <span className="sf-mono">· Target {formatGBP(inc.targetPrice)}</span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            markIncomingArrived([inc.id]);
                            setSelectedIncomingIds((prev) => prev.filter((x) => x !== inc.id));
                          }}
                          className="sf-btn sf-btn-primary sf-btn-sm"
                        >
                          <PackageCheck size={14} />
                          Mark arrived
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setIncomingForm({
                              id: inc.id,
                              name: inc.name,
                              brand: inc.brand ?? '',
                              category: inc.category ?? '',
                              size: inc.size ?? '',
                              source: inc.source ?? '',
                              purchaseDate: inc.purchaseDate ?? today,
                              buyCost: inc.buyCost !== null ? String(inc.buyCost) : '',
                              targetPrice: inc.targetPrice !== null ? String(inc.targetPrice) : '',
                              notes: inc.notes ?? '',
                            });
                            setIncomingModalOpen(true);
                          }}
                          aria-label={`Edit ${inc.name}`}
                          className="sf-btn sf-btn-sm"
                          style={{ paddingLeft: 10, paddingRight: 10 }}
                        >
                          <Edit3 size={14} />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmState({
                              title: 'Remove incoming order?',
                              message: `Remove "${inc.name}" from incoming orders? You can undo from Settings.`,
                              onConfirm: () => deleteIncomingOrder(inc.id),
                            })
                          }
                          aria-label={`Delete ${inc.name}`}
                          className="sf-btn sf-btn-danger sf-btn-sm"
                          style={{ paddingLeft: 10, paddingRight: 10 }}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  );
                })}

                {arrivingBundles.map((bundle) => {
                  const checked = selectedIncomingIds.includes(bundle.id);
                  return (
                    <div
                      key={bundle.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5"
                      style={{
                        background: 'var(--sf-panel-tint)',
                        borderColor: 'var(--sf-line-active)',
                      }}
                    >
                      <div className="flex min-w-[200px] flex-1 items-center gap-3">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setSelectedIncomingIds((prev) =>
                              prev.includes(bundle.id)
                                ? prev.filter((x) => x !== bundle.id)
                                : [...prev, bundle.id],
                            )
                          }
                          aria-label={`Select bundle ${bundle.name}`}
                          className="h-5 w-5 cursor-pointer accent-[var(--sf-accent)]"
                        />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <StatusPill tone="accent">Wholesale Bundle</StatusPill>
                            <span className="font-semibold">{bundle.name}</span>
                          </div>
                          <div className="mt-0.5 text-xs" style={{ color: 'var(--sf-muted)' }}>
                            {bundle.supplier ? `${bundle.supplier} · ` : ''}
                            {bundle.quantity} pieces ·{' '}
                            <span className="sf-mono font-semibold">
                              {formatGBP(bundle.totalCost)}
                            </span>
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          markIncomingArrived([bundle.id]);
                          setSelectedIncomingIds((prev) => prev.filter((x) => x !== bundle.id));
                        }}
                        className="sf-btn sf-btn-primary sf-btn-sm"
                      >
                        <PackageCheck size={14} />
                        Mark arrived ({bundle.quantity} pcs)
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Wholesale Bundles Panel — AUTOMATICALLY HIDDEN when 0 bundles exist */}
      {visibleBundles.length > 0 && (
        <section className="flex flex-col gap-3" aria-label="Wholesale Bundles">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Layers size={17} style={{ color: 'var(--sf-accent)' }} />
              <h2 className="text-base font-bold">Wholesale Bundles</h2>
              <StatusPill tone="neutral" className="sf-mono">
                {visibleBundles.length}
              </StatusPill>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            {visibleBundles.map((bundle) => {
              const pieces = db.inventory.filter((i) => bundle.itemIds.includes(i.id));
              const pieceIdSet = new Set(bundle.itemIds);
              const soldOrders = db.orders.filter(
                (o) =>
                  o.itemId &&
                  pieceIdSet.has(o.itemId) &&
                  isCompletedSale(o) &&
                  !isRefundedOrder(o),
              );
              const realisedRevPence = soldOrders.reduce(
                (sum, o) => sum + calcNetSaleRevenuePence(o),
                0,
              );
              const realisedProfitPence = soldOrders.reduce(
                (sum, o) => sum + (calcOrderProfitPence(o) ?? 0),
                0,
              );
              const soldCount = pieces.filter((p) => p.status === 'Sold').length;
              const sellThroughPct = pieces.length > 0 ? (soldCount / pieces.length) * 100 : 0;
              const unsoldCostPence = pieces
                .filter((p) => p.status === 'In stock' || p.status === 'Listed')
                .reduce((sum, p) => sum + (toPence(p.buyCost) ?? 0), 0);
              const unlistedCount = pieces.filter((p) => p.status === 'In stock').length;
              const isExpanded = Boolean(expandedBundleIds[bundle.id]);
              const claimDraft = claimNoteDrafts[bundle.id] ?? bundle.claimNotes ?? '';

              return (
                <article key={bundle.id} className="sf-card flex flex-col gap-3.5 p-5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-bold">{bundle.name}</h3>
                        <StatusPill tone={toneForStatus(bundle.status)}>{bundle.status}</StatusPill>
                      </div>
                      <p className="mt-0.5 text-xs" style={{ color: 'var(--sf-muted)' }}>
                        {[
                          bundle.supplier,
                          bundle.reference ? `Ref: ${bundle.reference}` : null,
                          `${bundle.quantity} pieces`,
                          `Total ${formatGBP(bundle.totalCost)}`,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {unlistedCount > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setSessionBundleId(bundle.id);
                            setSessionPieceIndex(0);
                          }}
                          className="sf-btn sf-btn-primary sf-btn-sm"
                        >
                          <Sparkles size={14} />
                          Listing session ({unlistedCount})
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setCreditBundle(bundle);
                          setCreditAmount('');
                          setCreditNotes('');
                        }}
                        className="sf-btn sf-btn-sm"
                      >
                        Apply credit
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmState({
                            title: 'Delete wholesale bundle?',
                            message: `Delete bundle "${bundle.name}"? Individual inventory pieces will remain in stock.`,
                            onConfirm: () => deleteWholesaleBundle(bundle.id),
                          })
                        }
                        aria-label={`Delete bundle ${bundle.name}`}
                        className="sf-btn sf-btn-danger sf-btn-sm"
                        style={{ paddingLeft: 10, paddingRight: 10 }}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>

                  {/* Bundle KPIs */}
                  <div
                    className="grid grid-cols-2 gap-2.5 rounded-xl border p-3 sm:grid-cols-4"
                    style={{ background: 'var(--sf-panel-dim)', borderColor: 'var(--sf-line)' }}
                  >
                    <div>
                      <div className="text-[11px]" style={{ color: 'var(--sf-muted)' }}>
                        Realised rev
                      </div>
                      <div className="sf-mono mt-0.5 text-sm font-bold">
                        {formatGBP(fromPence(realisedRevPence))}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px]" style={{ color: 'var(--sf-muted)' }}>
                        Realised profit
                      </div>
                      <div
                        className="sf-mono mt-0.5 text-sm font-bold"
                        style={{
                          color:
                            realisedProfitPence >= 0 ? 'var(--sf-success)' : 'var(--sf-danger)',
                        }}
                      >
                        {formatGBP(fromPence(realisedProfitPence))}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px]" style={{ color: 'var(--sf-muted)' }}>
                        Sell-through
                      </div>
                      <div className="sf-mono mt-0.5 text-sm font-bold">
                        {formatPercent(sellThroughPct, 0)} ({soldCount}/{pieces.length})
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px]" style={{ color: 'var(--sf-muted)' }}>
                        Unsold cost
                      </div>
                      <div className="sf-mono mt-0.5 text-sm font-bold">
                        {formatGBP(fromPence(unsoldCostPence))}
                      </div>
                    </div>
                  </div>

                  {/* Delivery check & claim notes accordion */}
                  <div>
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedBundleIds((prev) => ({
                          ...prev,
                          [bundle.id]: !prev[bundle.id],
                        }))
                      }
                      className="flex min-h-[44px] w-full items-center justify-between rounded-xl border px-3 text-xs font-semibold"
                      style={{ background: 'var(--sf-soft)', borderColor: 'var(--sf-line)' }}
                    >
                      <span>
                        Delivery Check ({pieces.length} pieces) &amp; Supplier Claim Notes
                      </span>
                      {isExpanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                    </button>

                    {isExpanded && (
                      <div className="mt-3 flex flex-col gap-3">
                        {pieces.length > 0 && (
                          <div className="flex flex-col gap-1.5">
                            {pieces.map((piece) => (
                              <div
                                key={piece.id}
                                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs"
                                style={{
                                  background: 'var(--sf-panel-elevated)',
                                  borderColor: 'var(--sf-line-soft)',
                                }}
                              >
                                <div className="min-w-0">
                                  <span className="sf-mono mr-1.5 font-semibold" style={{ color: 'var(--sf-muted)' }}>
                                    #{piece.sku}
                                  </span>
                                  <span className="font-semibold">{piece.name}</span>
                                  <span className="sf-mono ml-2" style={{ color: 'var(--sf-muted)' }}>
                                    ({formatGBP(piece.buyCost)})
                                  </span>
                                </div>
                                <div className="flex items-center gap-1">
                                  {(['Ok', 'Damaged', 'Missing'] as DeliveryCheck[]).map((chk) => {
                                    const active = (piece.deliveryCheck ?? 'Ok') === chk;
                                    return (
                                      <button
                                        key={chk}
                                        type="button"
                                        onClick={() => setWholesaleDeliveryCheck(piece.id, chk)}
                                        aria-pressed={active}
                                        className="min-h-[44px] rounded-lg border px-2.5 text-[11px] font-semibold transition lg:min-h-[36px]"
                                        style={{
                                          background: active
                                            ? chk === 'Ok'
                                              ? 'var(--sf-success-tint)'
                                              : 'var(--sf-danger-tint)'
                                            : 'var(--sf-panel-dim)',
                                          borderColor: active
                                            ? chk === 'Ok'
                                              ? 'var(--sf-success-line)'
                                              : 'var(--sf-danger-line)'
                                            : 'var(--sf-line)',
                                          color: active
                                            ? chk === 'Ok'
                                              ? 'var(--sf-success)'
                                              : 'var(--sf-danger)'
                                            : 'var(--sf-muted)',
                                        }}
                                      >
                                        {chk}
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}

                        <div className="flex flex-col gap-1.5">
                          <label className="sf-label" style={{ marginBottom: 0 }} htmlFor={`claim-${bundle.id}`}>
                            Supplier claim notes
                          </label>
                          <div className="flex gap-2">
                            <input
                              id={`claim-${bundle.id}`}
                              type="text"
                              value={claimDraft}
                              onChange={(e) =>
                                setClaimNoteDrafts((prev) => ({
                                  ...prev,
                                  [bundle.id]: e.target.value,
                                }))
                              }
                              placeholder="e.g. 1 jacket had broken zip, requested £15 credit"
                              className="sf-input text-xs"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                updateWholesaleBundle(bundle.id, { claimNotes: claimDraft.trim() });
                                pushToast({ type: 'success', message: 'Saved supplier claim notes.' });
                              }}
                              className="sf-btn sf-btn-sm shrink-0"
                            >
                              Save note
                            </button>
                          </div>
                        </div>

                        {(bundle.credits?.length ?? 0) > 0 && (
                          <div className="text-xs" style={{ color: 'var(--sf-success)' }}>
                            Credits applied:{' '}
                            {bundle.credits!
                              .map((c) => `${formatGBP(c.amount)} (${formatUkShortDate(c.date)})`)
                              .join(', ')}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {/* Inventory Table Card */}
      <section className="sf-card overflow-hidden">
        {/* Filter Toolbar */}
        <div
          className="flex flex-col gap-3 border-b p-4"
          style={{ borderColor: 'var(--sf-line)' }}
        >
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            {/* Search */}
            <div className="relative flex-1 md:max-w-md">
              <Search
                size={16}
                className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2"
                style={{ color: 'var(--sf-subtle)' }}
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search SKU, item, brand, size, source..."
                className="sf-input"
                style={{ paddingLeft: 38 }}
              />
            </div>

            {/* Platform Filter */}
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by platform">
              {(
                [
                  ['all', 'All channels'],
                  ['Vinted', 'Vinted'],
                  ['eBay', 'eBay'],
                  ['Facebook Marketplace', 'FB'],
                ] as Array<[PlatformFilter, string]>
              ).map(([val, label]) => {
                const active = platformFilter === val;
                return (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setPlatformFilter(val)}
                    aria-pressed={active}
                    className="min-h-[44px] rounded-xl border px-3 text-xs font-semibold transition lg:min-h-[36px]"
                    style={{
                      background: active ? 'var(--sf-accent-tint)' : 'var(--sf-panel-dim)',
                      borderColor: active ? 'var(--sf-accent)' : 'var(--sf-line)',
                      color: active ? 'var(--sf-accent-deep)' : 'var(--sf-muted)',
                    }}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Status Filter Pills + Active Age Band Chip */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by status">
              {(
                [
                  ['active', 'Active'],
                  ['in-stock', 'In stock'],
                  ['listed', 'Listed'],
                  ['stale', 'Stale 28d+'],
                  ['archived', 'Sold / Archived'],
                  ['all', 'All'],
                ] as Array<[StatusFilter, string]>
              ).map(([id, label]) => {
                const active = statusFilter === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setStatusFilter(id)}
                    aria-pressed={active}
                    className="min-h-[44px] rounded-full border px-3.5 text-xs font-semibold transition lg:min-h-[36px]"
                    style={{
                      background: active ? 'var(--sf-ink-strong)' : 'var(--sf-panel-elevated)',
                      borderColor: active ? 'var(--sf-ink-strong)' : 'var(--sf-line)',
                      color: active ? 'var(--sf-panel)' : 'var(--sf-muted)',
                    }}
                  >
                    {label}
                  </button>
                );
              })}
            </div>

            {selectedAgeBand !== null && (
              <button
                type="button"
                onClick={() => setSelectedAgeBand(null)}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border px-3 text-xs font-semibold lg:min-h-[36px]"
                style={{
                  background: 'var(--sf-accent-tint)',
                  borderColor: 'var(--sf-accent)',
                  color: 'var(--sf-accent-deep)',
                }}
              >
                Filtered by age band: {analytics.bands[selectedAgeBand]!.label} · Clear
                <X size={13} />
              </button>
            )}
          </div>
        </div>

        {/* Table */}
        {filteredInventory.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={<Package size={22} />}
              title="No matching stock items"
              description={
                db.inventory.length === 0
                  ? 'Add your first item or load sample data from Overview to get started.'
                  : 'Try clearing your search, status filter, or age band selection.'
              }
              action={
                <>
                  <button type="button" onClick={openAddStock} className="sf-btn sf-btn-primary">
                    <Plus size={15} />
                    Add stock
                  </button>
                  {(searchQuery || selectedAgeBand !== null || platformFilter !== 'all' || statusFilter !== 'all') && (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery('');
                        setSelectedAgeBand(null);
                        setPlatformFilter('all');
                        setStatusFilter('active');
                      }}
                      className="sf-btn"
                    >
                      Reset filters
                    </button>
                  )}
                </>
              }
            />
          </div>
        ) : (
          <div className="sf-table-wrap">
            <table className="sf-table">
              <thead>
                <tr>
                  <th className="w-[72px]">SKU</th>
                  <th className="min-w-[240px]">Item</th>
                  <th className="w-[175px]">Cross-Listed</th>
                  <th className="whitespace-nowrap text-right">Buy Cost</th>
                  <th className="whitespace-nowrap text-right">Target Price</th>
                  <th className="w-[175px] text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredInventory.map((item) => {
                  const ageDays = getInventoryAgeDays(item, today);
                  const listedDays = getDaysListed(item, today);
                  const isStale =
                    (item.status === 'Listed' || item.status === 'In stock') &&
                    ((ageDays !== null && ageDays >= 28) || (listedDays !== null && listedDays >= 28));
                  const subline = buildDeduplicatedSubline(item);
                  const activePlatforms = item.listedPlatforms ?? [];

                  // Contextual primary button
                  let primaryLabel = 'Edit';
                  let onPrimary = () => openEditStock(item);
                  if (item.status === 'Listed' && isStale) {
                    primaryLabel = 'Reprice/Relist';
                    onPrimary = () => {
                      setRepriceItem(item);
                      setRepriceTarget(item.targetPrice !== null ? String(item.targetPrice) : '');
                      setRepriceResetDate(true);
                    };
                  } else if (item.status === 'Listed') {
                    primaryLabel = 'Record sale';
                    onPrimary = () => openQuickSaleModal(item);
                  } else if (item.status === 'In stock') {
                    primaryLabel = 'Mark listed';
                    onPrimary = () => {
                      updateInventoryItem(item.id, {
                        status: 'Listed',
                        listedPlatforms: activePlatforms.length ? activePlatforms : ['Vinted'],
                        listedAt: today,
                        firstListedAt: item.firstListedAt ?? today,
                      });
                      pushToast({ type: 'success', message: `Marked "${item.name}" Listed.` });
                    };
                  }

                  return (
                    <tr key={item.id}>
                      <td className="sf-mono whitespace-nowrap text-xs font-bold" style={{ color: 'var(--sf-muted)' }}>
                        #{item.sku ?? '—'}
                      </td>

                      {/* Item Column: never crushed on iPad (min-w-[240px]) */}
                      <td className="min-w-[240px]">
                        <div className="flex items-start gap-3">
                          <CoverThumb photoId={item.photoIds?.[0]} alt={item.name} size={40} />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-semibold leading-snug">{item.name}</span>
                              <StatusPill tone={toneForStatus(item.status)}>{item.status}</StatusPill>
                            </div>
                            {subline && (
                              <div className="mt-0.5 text-xs" style={{ color: 'var(--sf-muted)' }}>
                                {subline}
                              </div>
                            )}
                            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                              {ageDays !== null && (
                                <span
                                  className="sf-mono inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10.5px] font-semibold"
                                  style={{
                                    background:
                                      ageDays >= 28 ? 'var(--sf-warning-tint)' : 'var(--sf-panel-dim)',
                                    borderColor:
                                      ageDays >= 28 ? 'var(--sf-warning-line)' : 'var(--sf-line)',
                                    color: ageDays >= 28 ? 'var(--sf-warning)' : 'var(--sf-muted)',
                                  }}
                                >
                                  {ageDays}d held
                                </span>
                              )}
                              {listedDays !== null && item.status === 'Listed' && (
                                <span
                                  className="sf-mono inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10.5px] font-semibold"
                                  style={{
                                    background:
                                      listedDays >= 28
                                        ? 'var(--sf-accent-tint)'
                                        : 'var(--sf-panel-dim)',
                                    borderColor:
                                      listedDays >= 28 ? 'var(--sf-line-active)' : 'var(--sf-line)',
                                    color:
                                      listedDays >= 28 ? 'var(--sf-accent-deep)' : 'var(--sf-muted)',
                                  }}
                                >
                                  {listedDays}d listed
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      </td>

                      {/* Clickable Cross-Listing Chips */}
                      <td>
                        <div className="flex flex-wrap items-center gap-1">
                          {ALL_PLATFORMS.map((platform) => {
                            const isOn = activePlatforms.includes(platform);
                            const activeStyle =
                              platform === 'Vinted'
                                ? {
                                    bg: 'var(--sf-vinted-tint)',
                                    fg: 'var(--sf-vinted)',
                                    border: 'var(--sf-vinted)',
                                  }
                                : platform === 'eBay'
                                  ? {
                                      bg: 'var(--sf-ebay-tint)',
                                      fg: 'var(--sf-ebay)',
                                      border: 'var(--sf-ebay)',
                                    }
                                  : {
                                      bg: 'var(--sf-fb-tint)',
                                      fg: 'var(--sf-fb)',
                                      border: 'var(--sf-fb)',
                                    };
                            return (
                              <button
                                key={platform}
                                type="button"
                                onClick={() => toggleItemPlatform(item.id, platform)}
                                aria-pressed={isOn}
                                title={`Toggle ${platform} listing`}
                                className="min-h-[44px] rounded-lg border px-2 text-[11px] font-bold transition lg:min-h-[36px]"
                                style={{
                                  background: isOn ? activeStyle.bg : 'transparent',
                                  borderColor: isOn ? activeStyle.border : 'var(--sf-line)',
                                  color: isOn ? activeStyle.fg : 'var(--sf-subtle)',
                                }}
                              >
                                {shortPlatformLabel(platform)}
                              </button>
                            );
                          })}
                        </div>
                      </td>

                      {/* Buy Cost */}
                      <td className="sf-mono whitespace-nowrap text-right font-semibold">
                        {formatGBP(item.buyCost)}
                      </td>

                      {/* Target Price */}
                      <td className="sf-mono whitespace-nowrap text-right font-semibold">
                        {item.targetPrice !== null ? (
                          formatGBP(item.targetPrice)
                        ) : (
                          <span className="text-xs font-medium" style={{ color: 'var(--sf-warning)' }}>
                            Unpriced
                          </span>
                        )}
                      </td>

                      {/* Contextual Primary Button + ⋯ Menu (fixed-positioned outside table overflow) */}
                      <td className="text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={onPrimary}
                            className={`sf-btn sf-btn-compact text-xs ${
                              primaryLabel === 'Record sale' ? 'sf-btn-primary' : ''
                            }`}
                          >
                            {primaryLabel}
                          </button>

                          <button
                            type="button"
                            aria-label={`More actions for ${item.name}`}
                            aria-expanded={openMenu?.item.id === item.id}
                            aria-haspopup="menu"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (openMenu?.item.id === item.id) {
                                setOpenMenu(null);
                                return;
                              }
                              const rect = e.currentTarget.getBoundingClientRect();
                              const menuWidth = 192;
                              const estHeight = 232;
                              const left = Math.max(
                                12,
                                Math.min(window.innerWidth - menuWidth - 12, rect.right - menuWidth),
                              );
                              const openUp =
                                window.innerHeight - rect.bottom < estHeight &&
                                rect.top > estHeight;
                              setOpenMenu({
                                item,
                                top: openUp ? rect.top - 6 : rect.bottom + 6,
                                left,
                                openUp,
                              });
                            }}
                            className="sf-btn sf-btn-ghost sf-btn-compact"
                            style={{ minWidth: 44, paddingLeft: 0, paddingRight: 0 }}
                          >
                            <MoreHorizontal size={17} />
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
      </section>

      {/* FLOATING FIXED-POSITION ROW ACTION MENU (never clipped by .sf-table-wrap) */}
      {openMenu && (
        <div
          role="menu"
          onClick={(e) => e.stopPropagation()}
          className="sf-animate-in fixed z-50 w-48 overflow-hidden rounded-xl border py-1 text-left shadow-lg"
          style={{
            top: openMenu.top,
            left: openMenu.left,
            transform: openMenu.openUp ? 'translateY(-100%)' : undefined,
            background: 'var(--sf-panel-elevated)',
            borderColor: 'var(--sf-line-strong)',
          }}
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const target = openMenu.item;
              setOpenMenu(null);
              openEditStock(target);
            }}
            className="flex min-h-[44px] w-full items-center gap-2.5 px-3.5 text-xs font-semibold hover:bg-[var(--sf-soft)] lg:min-h-[38px]"
          >
            <Edit3 size={14} />
            Edit item
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const target = openMenu.item;
              setOpenMenu(null);
              setRepriceItem(target);
              setRepriceTarget(target.targetPrice !== null ? String(target.targetPrice) : '');
              setRepriceResetDate(true);
            }}
            className="flex min-h-[44px] w-full items-center gap-2.5 px-3.5 text-xs font-semibold hover:bg-[var(--sf-soft)] lg:min-h-[38px]"
          >
            <RefreshCw size={14} />
            Reprice / Relist
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const target = openMenu.item;
              setOpenMenu(null);
              openQuickSaleModal(target);
            }}
            className="flex min-h-[44px] w-full items-center gap-2.5 px-3.5 text-xs font-semibold hover:bg-[var(--sf-soft)] lg:min-h-[38px]"
          >
            <ShoppingBag size={14} />
            Record sale
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const target = openMenu.item;
              setOpenMenu(null);
              handleCopyToStudio(target);
            }}
            className="flex min-h-[44px] w-full items-center gap-2.5 px-3.5 text-xs font-semibold hover:bg-[var(--sf-soft)] lg:min-h-[38px]"
          >
            <Copy size={14} />
            Copy to Studio
          </button>
          <div className="my-1 border-t" style={{ borderColor: 'var(--sf-line-soft)' }} />
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const target = openMenu.item;
              setOpenMenu(null);
              setConfirmState({
                title: 'Delete inventory item?',
                message: `Delete "${target.name}" (#${target.sku ?? 'no SKU'})? You can restore it anytime from Settings > Recently Deleted.`,
                onConfirm: () => deleteInventoryItem(target.id),
              });
            }}
            className="flex min-h-[44px] w-full items-center gap-2.5 px-3.5 text-xs font-semibold hover:bg-[var(--sf-danger-tint)] lg:min-h-[38px]"
            style={{ color: 'var(--sf-danger)' }}
          >
            <Trash2 size={14} />
            Delete
          </button>
        </div>
      )}

      {/* ADD / EDIT STOCK MODAL */}
      <Modal
        open={stockModalOpen}
        onClose={() => setStockModalOpen(false)}
        title={stockForm.id ? 'Edit Inventory Item' : 'Add Stock Item'}
        subtitle="Compress & store photos locally in IndexedDB with UK landed cost & margin helpers."
        size="lg"
        footer={
          <>
            <button type="button" className="sf-btn" onClick={() => setStockModalOpen(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="sf-btn sf-btn-primary"
              onClick={handleSaveStock}
              disabled={uploadingPhoto}
            >
              <Check size={15} />
              {stockForm.id ? 'Save changes' : 'Add to inventory'}
            </button>
          </>
        }
      >
        <div className="flex flex-col gap-5">
          {stockError && (
            <div
              className="flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-semibold"
              style={{
                background: 'var(--sf-danger-tint)',
                borderColor: 'var(--sf-danger-line)',
                color: 'var(--sf-danger)',
              }}
            >
              <AlertTriangle size={15} />
              {stockError}
            </div>
          )}

          {/* Product Photos + Styled Bag SKU photo-picker */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <label className="sf-label">Product photos (first photo = cover thumbnail)</label>
              <label className="photo-picker">
                <div className="flex items-center gap-2.5">
                  <Upload size={17} style={{ color: 'var(--sf-accent)' }} />
                  <div className="text-xs">
                    <div className="font-semibold">
                      {uploadingPhoto ? 'Compressing & saving...' : 'Upload product photos'}
                    </div>
                    <div style={{ color: 'var(--sf-muted)' }}>
                      JPEG / PNG / WebP · auto-compressed &le;720 KB
                    </div>
                  </div>
                </div>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  multiple
                  className="sr-only"
                  onChange={(e) => {
                    void handleProductPhotoUpload(e.target.files);
                    e.target.value = '';
                  }}
                />
              </label>
              {stockForm.photoIds.length > 0 && (
                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  {stockForm.photoIds.map((pid, idx) => (
                    <div key={pid} className="relative">
                      <CoverThumb photoId={pid} alt={`Photo ${idx + 1}`} size={52} />
                      {idx === 0 && (
                        <span
                          className="absolute -bottom-1.5 left-1/2 -translate-x-1/2 rounded px-1 text-[9px] font-bold"
                          style={{ background: 'var(--sf-accent)', color: 'var(--sf-action-ink)' }}
                        >
                          Cover
                        </span>
                      )}
                      <button
                        type="button"
                        aria-label="Remove photo"
                        onClick={() =>
                          setStockForm((prev) => ({
                            ...prev,
                            photoIds: prev.photoIds.filter((id) => id !== pid),
                          }))
                        }
                        className="absolute -top-3 -right-3 flex h-11 w-11 items-center justify-center lg:-top-2 lg:-right-2 lg:h-6 lg:w-6"
                      >
                        <span
                          className="flex h-6 w-6 items-center justify-center rounded-full border shadow-xs"
                          style={{
                            background: 'var(--sf-panel-elevated)',
                            borderColor: 'var(--sf-line-strong)',
                          }}
                        >
                          <X size={12} />
                        </span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex flex-col gap-2.5">
              <div>
                <label className="sf-label">Bag SKU photo picker</label>
                <label className="photo-picker">
                  <div className="flex items-center gap-2.5">
                    <Camera size={17} style={{ color: 'var(--sf-muted)' }} />
                    <div className="text-xs">
                      <div className="font-semibold">
                        {bagSkuFileName ?? 'Snap or pick storage bag SKU label'}
                      </div>
                      <div style={{ color: 'var(--sf-muted)' }}>
                        Attaches reference for manual SKU entry
                      </div>
                    </div>
                  </div>
                  <input
                    type="file"
                    accept="image/*"
                    className="sr-only"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) {
                        setBagSkuFileName(f.name);
                        pushToast({
                          type: 'info',
                          message:
                            'Bag photo selected. Enter the numeric SKU below (AI OCR is offline in this initial draft).',
                        });
                      }
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>
              <div>
                <label className="sf-label" htmlFor="stock-sku-num">
                  Manual numeric SKU
                </label>
                <input
                  id="stock-sku-num"
                  type="number"
                  min="1"
                  step="1"
                  value={stockForm.skuNumber}
                  onChange={(e) => setStockForm((p) => ({ ...p, skuNumber: e.target.value }))}
                  className="sf-input sf-mono"
                />
              </div>
            </div>
          </div>

          {/* Non-functional AI Preview Card */}
          <div
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3"
            style={{
              background: 'var(--sf-panel-tint)',
              borderColor: 'var(--sf-line-active)',
            }}
          >
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <Sparkles size={15} style={{ color: 'var(--sf-accent)' }} />
                <span className="text-sm font-bold">AI Photo Identify &amp; Bag SKU OCR</span>
                <StatusPill tone="accent">AI Preview · Offline in Initial Draft</StatusPill>
              </div>
              <p className="mt-1 text-xs" style={{ color: 'var(--sf-muted)' }}>
                Auto-detect brand, size, condition, and storage bag number from photos in a future
                cloud-connected build.
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                pushToast({
                  type: 'info',
                  message:
                    'AI Photo Identify & Bag SKU OCR is in offline preview mode for this initial draft — fill item details manually below.',
                })
              }
              className="sf-btn sf-btn-sm opacity-75"
            >
              <Sparkles size={14} />
              Identify with AI (Preview)
            </button>
          </div>

          {/* Core Details */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="sf-label" htmlFor="stock-name">
                Item name *
              </label>
              <input
                id="stock-name"
                type="text"
                required
                placeholder="e.g. Polo Ralph Lauren Navy Cable Knit Quarter Zip"
                value={stockForm.name}
                onChange={(e) => setStockForm((p) => ({ ...p, name: e.target.value }))}
                className="sf-input"
              />
            </div>

            <div>
              <label className="sf-label" htmlFor="stock-brand">
                Brand
              </label>
              <input
                id="stock-brand"
                type="text"
                placeholder="e.g. Carhartt WIP"
                value={stockForm.brand}
                onChange={(e) => setStockForm((p) => ({ ...p, brand: e.target.value }))}
                className="sf-input"
              />
            </div>

            <div>
              <label className="sf-label" htmlFor="stock-category">
                Category
              </label>
              <input
                id="stock-category"
                type="text"
                placeholder="e.g. Jacket, Knitwear, Trainers"
                value={stockForm.category}
                onChange={(e) => setStockForm((p) => ({ ...p, category: e.target.value }))}
                className="sf-input"
              />
            </div>

            <div>
              <label className="sf-label" htmlFor="stock-size">
                Size
              </label>
              <input
                id="stock-size"
                type="text"
                placeholder="e.g. M, L, UK 9"
                value={stockForm.size}
                onChange={(e) => setStockForm((p) => ({ ...p, size: e.target.value }))}
                className="sf-input"
              />
            </div>

            <div>
              <label className="sf-label" htmlFor="stock-condition">
                Condition
              </label>
              <select
                id="stock-condition"
                value={stockForm.condition}
                onChange={(e) => setStockForm((p) => ({ ...p, condition: e.target.value }))}
                className="sf-select"
              >
                {CONDITIONS.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="sf-label" htmlFor="stock-source">
                Source / Supplier
              </label>
              <input
                id="stock-source"
                type="text"
                placeholder="e.g. Vinted, Charity Shop, Wholesale Bale"
                value={stockForm.source}
                onChange={(e) => setStockForm((p) => ({ ...p, source: e.target.value }))}
                className="sf-input"
              />
            </div>

            <div>
              <label className="sf-label" htmlFor="stock-status">
                Status
              </label>
              <select
                id="stock-status"
                value={stockForm.status}
                onChange={(e) =>
                  setStockForm((p) => ({ ...p, status: e.target.value as InventoryStatus }))
                }
                className="sf-select"
              >
                {(['In stock', 'Listed', 'Sold', 'Returned', 'Damaged', 'Missing'] as InventoryStatus[]).map(
                  (st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ),
                )}
              </select>
            </div>
          </div>

          {/* Pricing + Expandable UK Landed Cost Calculator */}
          <div className="flex flex-col gap-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label className="sf-label" style={{ marginBottom: 0 }} htmlFor="stock-buycost">
                    Buy cost (£)
                  </label>
                  <button
                    type="button"
                    onClick={() => setLandedCalcOpen((v) => !v)}
                    className="inline-flex min-h-[44px] items-center gap-1 px-1.5 text-xs font-bold lg:min-h-[32px]"
                    style={{ color: 'var(--sf-accent)' }}
                  >
                    <Calculator size={13} />
                    {landedCalcOpen ? 'Hide calculator' : 'UK Landed Cost Calc'}
                  </button>
                </div>
                <input
                  id="stock-buycost"
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder="0.00"
                  value={stockForm.buyCost}
                  onChange={(e) => setStockForm((p) => ({ ...p, buyCost: e.target.value }))}
                  className="sf-input sf-mono"
                />
              </div>

              <div>
                <label className="sf-label" htmlFor="stock-targetprice">
                  Target price (£)
                </label>
                <input
                  id="stock-targetprice"
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder="0.00"
                  value={stockForm.targetPrice}
                  onChange={(e) => setStockForm((p) => ({ ...p, targetPrice: e.target.value }))}
                  className="sf-input sf-mono"
                />
              </div>
            </div>

            {landedCalcOpen && (
              <div
                className="sf-animate-in rounded-xl border p-4"
                style={{ background: 'var(--sf-panel-dim)', borderColor: 'var(--sf-line-active)' }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold">UK Landed Cost Calculator</span>
                  <span className="sf-mono text-sm font-extrabold" style={{ color: 'var(--sf-accent)' }}>
                    Total {formatGBP(fromPence(landedCostCalc.totalPence))}
                  </span>
                </div>
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="sf-label" htmlFor="lc-item">
                      Item price (£)
                    </label>
                    <input
                      id="lc-item"
                      type="number"
                      min="0"
                      step="0.01"
                      placeholder="e.g. 18.00"
                      value={landedItemPrice}
                      onChange={(e) => setLandedItemPrice(e.target.value)}
                      className="sf-input sf-mono"
                    />
                  </div>
                  <div>
                    <label className="sf-label" htmlFor="lc-post">
                      Inbound postage (£)
                    </label>
                    <input
                      id="lc-post"
                      type="number"
                      min="0"
                      step="0.01"
                      value={landedPostage}
                      onChange={(e) => setLandedPostage(e.target.value)}
                      className="sf-input sf-mono"
                    />
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                  <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold">
                    <input
                      type="checkbox"
                      checked={landedVintedProtection}
                      onChange={(e) => setLandedVintedProtection(e.target.checked)}
                      className="h-4 w-4 accent-[var(--sf-accent)]"
                    />
                    Apply Vinted Buyer Protection (5% + £0.70 ={' '}
                    <span className="sf-mono">{formatGBP(fromPence(landedCostCalc.buyerFeePence))}</span>)
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setStockForm((p) => ({
                        ...p,
                        buyCost: fromPence(landedCostCalc.totalPence).toFixed(2),
                      }));
                      setLandedCalcOpen(false);
                      pushToast({
                        type: 'success',
                        message: `Applied ${formatGBP(fromPence(landedCostCalc.totalPence))} landed cost.`,
                      });
                    }}
                    className="sf-btn sf-btn-primary sf-btn-sm"
                  >
                    Apply to Buy Cost
                  </button>
                </div>
              </div>
            )}

            {/* Live Projected Margin Preview */}
            {projectedMargins && (
              <div
                className="rounded-xl border p-3.5"
                style={{ background: 'var(--sf-panel-dim)', borderColor: 'var(--sf-line)' }}
              >
                <div className="mb-2 text-xs font-bold" style={{ color: 'var(--sf-muted)' }}>
                  Live Projected Margin Preview (before postage)
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {projectedMargins.map((m) => (
                    <div
                      key={m.label}
                      className="rounded-lg border p-2.5"
                      style={{
                        background: 'var(--sf-panel-elevated)',
                        borderColor: 'var(--sf-line-soft)',
                      }}
                    >
                      <div className="text-[11px] font-semibold" style={{ color: 'var(--sf-muted)' }}>
                        {m.label}
                      </div>
                      <div
                        className="sf-mono mt-0.5 text-sm font-extrabold"
                        style={{
                          color: m.profitGbp >= 0 ? 'var(--sf-success)' : 'var(--sf-danger)',
                        }}
                      >
                        {formatGBP(m.profitGbp, { showSign: true })}
                      </div>
                      <div className="sf-mono text-[10.5px]" style={{ color: 'var(--sf-subtle)' }}>
                        {m.roi !== null ? `${formatPercent(m.roi, 0)} ROI` : '—'}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Cross-listing platforms & dates */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="sf-label" htmlFor="stock-pdate">
                Purchase date
              </label>
              <input
                id="stock-pdate"
                type="date"
                value={stockForm.purchaseDate}
                onChange={(e) => setStockForm((p) => ({ ...p, purchaseDate: e.target.value }))}
                className="sf-input"
              />
            </div>
            <div>
              <label className="sf-label" htmlFor="stock-adate">
                Arrived date
              </label>
              <input
                id="stock-adate"
                type="date"
                value={stockForm.arrivedAt}
                onChange={(e) => setStockForm((p) => ({ ...p, arrivedAt: e.target.value }))}
                className="sf-input"
              />
            </div>
            <div>
              <span className="sf-label">Cross-listed channels</span>
              <div className="flex flex-wrap gap-1.5">
                {ALL_PLATFORMS.map((pl) => {
                  const on = stockForm.listedPlatforms.includes(pl);
                  return (
                    <button
                      key={pl}
                      type="button"
                      aria-pressed={on}
                      onClick={() =>
                        setStockForm((prev) => {
                          const nextPlatforms = on
                            ? prev.listedPlatforms.filter((x) => x !== pl)
                            : [...prev.listedPlatforms, pl];
                          const nextStatus =
                            !on && prev.status === 'In stock' ? 'Listed' : prev.status;
                          return {
                            ...prev,
                            listedPlatforms: nextPlatforms,
                            status: nextStatus,
                          };
                        })
                      }
                      className="min-h-[44px] rounded-xl border px-3 text-xs font-semibold transition"
                      style={{
                        background: on ? 'var(--sf-accent-tint)' : 'var(--sf-panel-dim)',
                        borderColor: on ? 'var(--sf-accent)' : 'var(--sf-line)',
                        color: on ? 'var(--sf-accent-deep)' : 'var(--sf-muted)',
                      }}
                    >
                      {shortPlatformLabel(pl)}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="sf-label" htmlFor="stock-flaws">
                Flaws / defects
              </label>
              <input
                id="stock-flaws"
                type="text"
                placeholder="e.g. Faint mark on cuff"
                value={stockForm.flaws}
                onChange={(e) => setStockForm((p) => ({ ...p, flaws: e.target.value }))}
                className="sf-input"
              />
            </div>
            <div>
              <label className="sf-label" htmlFor="stock-notes">
                Notes
              </label>
              <input
                id="stock-notes"
                type="text"
                placeholder="Internal sourcing / relisting notes"
                value={stockForm.notes}
                onChange={(e) => setStockForm((p) => ({ ...p, notes: e.target.value }))}
                className="sf-input"
              />
            </div>
          </div>
        </div>
      </Modal>

      {/* ADD / EDIT INCOMING ORDER MODAL */}
      <Modal
        open={incomingModalOpen}
        onClose={() => setIncomingModalOpen(false)}
        title={incomingForm.id ? 'Edit Incoming Order' : 'Add Incoming Order'}
        subtitle="Track purchased parcels en route before assigning a SKU on arrival."
        size="md"
        footer={
          <>
            <button type="button" className="sf-btn" onClick={() => setIncomingModalOpen(false)}>
              Cancel
            </button>
            <button type="button" className="sf-btn sf-btn-primary" onClick={handleSaveIncoming}>
              <Check size={15} />
              Save incoming
            </button>
          </>
        }
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="sf-label" htmlFor="inc-name">
              Item name *
            </label>
            <input
              id="inc-name"
              type="text"
              value={incomingForm.name}
              onChange={(e) => setIncomingForm((p) => ({ ...p, name: e.target.value }))}
              placeholder="e.g. Patagonia Better Sweater Fleece"
              className="sf-input"
            />
          </div>
          <div>
            <label className="sf-label" htmlFor="inc-brand">
              Brand
            </label>
            <input
              id="inc-brand"
              type="text"
              value={incomingForm.brand}
              onChange={(e) => setIncomingForm((p) => ({ ...p, brand: e.target.value }))}
              className="sf-input"
            />
          </div>
          <div>
            <label className="sf-label" htmlFor="inc-category">
              Category
            </label>
            <input
              id="inc-category"
              type="text"
              placeholder="e.g. Jacket, Knitwear"
              value={incomingForm.category}
              onChange={(e) => setIncomingForm((p) => ({ ...p, category: e.target.value }))}
              className="sf-input"
            />
          </div>
          <div>
            <label className="sf-label" htmlFor="inc-size">
              Size
            </label>
            <input
              id="inc-size"
              type="text"
              value={incomingForm.size}
              onChange={(e) => setIncomingForm((p) => ({ ...p, size: e.target.value }))}
              className="sf-input"
            />
          </div>
          <div>
            <label className="sf-label" htmlFor="inc-source">
              Source
            </label>
            <input
              id="inc-source"
              type="text"
              value={incomingForm.source}
              onChange={(e) => setIncomingForm((p) => ({ ...p, source: e.target.value }))}
              className="sf-input"
            />
          </div>
          <div>
            <label className="sf-label" htmlFor="inc-date">
              Purchase date
            </label>
            <input
              id="inc-date"
              type="date"
              value={incomingForm.purchaseDate}
              onChange={(e) => setIncomingForm((p) => ({ ...p, purchaseDate: e.target.value }))}
              className="sf-input"
            />
          </div>
          <div>
            <label className="sf-label" htmlFor="inc-cost">
              Landed buy cost (£)
            </label>
            <input
              id="inc-cost"
              type="number"
              min="0"
              step="0.01"
              value={incomingForm.buyCost}
              onChange={(e) => setIncomingForm((p) => ({ ...p, buyCost: e.target.value }))}
              className="sf-input sf-mono"
            />
          </div>
          <div>
            <label className="sf-label" htmlFor="inc-target">
              Target resale (£)
            </label>
            <input
              id="inc-target"
              type="number"
              min="0"
              step="0.01"
              value={incomingForm.targetPrice}
              onChange={(e) => setIncomingForm((p) => ({ ...p, targetPrice: e.target.value }))}
              className="sf-input sf-mono"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="sf-label" htmlFor="inc-notes">
              Tracking / notes
            </label>
            <input
              id="inc-notes"
              type="text"
              value={incomingForm.notes}
              onChange={(e) => setIncomingForm((p) => ({ ...p, notes: e.target.value }))}
              className="sf-input"
            />
          </div>
        </div>
      </Modal>

      {/* ADD WHOLESALE BUNDLE MODAL */}
      <Modal
        open={bundleModalOpen}
        onClose={() => setBundleModalOpen(false)}
        title="Add Wholesale Bundle"
        subtitle="Split landed cost evenly across pieces using exact-pence accounting."
        size="md"
        footer={
          <>
            <button type="button" className="sf-btn" onClick={() => setBundleModalOpen(false)}>
              Cancel
            </button>
            <button type="button" className="sf-btn sf-btn-primary" onClick={handleSaveBundle}>
              <Layers size={15} />
              Create bundle
            </button>
          </>
        }
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="sf-label" htmlFor="wb-name">
              Bundle name *
            </label>
            <input
              id="wb-name"
              type="text"
              placeholder="e.g. Grade A Carhartt Workwear Bale"
              value={bundleForm.name}
              onChange={(e) => setBundleForm((p) => ({ ...p, name: e.target.value }))}
              className="sf-input"
            />
          </div>
          <div>
            <label className="sf-label" htmlFor="wb-supplier">
              Supplier
            </label>
            <input
              id="wb-supplier"
              type="text"
              placeholder="e.g. Vintage Wholesale UK"
              value={bundleForm.supplier}
              onChange={(e) => setBundleForm((p) => ({ ...p, supplier: e.target.value }))}
              className="sf-input"
            />
          </div>
          <div>
            <label className="sf-label" htmlFor="wb-ref">
              Invoice / Ref
            </label>
            <input
              id="wb-ref"
              type="text"
              placeholder="e.g. INV-8841"
              value={bundleForm.reference}
              onChange={(e) => setBundleForm((p) => ({ ...p, reference: e.target.value }))}
              className="sf-input"
            />
          </div>
          <div>
            <label className="sf-label" htmlFor="wb-qty">
              Piece quantity *
            </label>
            <input
              id="wb-qty"
              type="number"
              min="1"
              max="200"
              step="1"
              value={bundleForm.quantity}
              onChange={(e) => setBundleForm((p) => ({ ...p, quantity: e.target.value }))}
              className="sf-input sf-mono"
            />
          </div>
          <div>
            <label className="sf-label" htmlFor="wb-cost">
              Total landed cost (£) *
            </label>
            <input
              id="wb-cost"
              type="number"
              min="0"
              step="0.01"
              placeholder="e.g. 240.00"
              value={bundleForm.totalCost}
              onChange={(e) => setBundleForm((p) => ({ ...p, totalCost: e.target.value }))}
              className="sf-input sf-mono"
            />
          </div>
          <div>
            <label className="sf-label" htmlFor="wb-date">
              Purchase date
            </label>
            <input
              id="wb-date"
              type="date"
              value={bundleForm.purchaseDate}
              onChange={(e) => setBundleForm((p) => ({ ...p, purchaseDate: e.target.value }))}
              className="sf-input"
            />
          </div>
          <div>
            <label className="sf-label" htmlFor="wb-status">
              Delivery status
            </label>
            <select
              id="wb-status"
              value={bundleForm.status}
              onChange={(e) =>
                setBundleForm((p) => ({
                  ...p,
                  status: e.target.value as 'Arriving' | 'Arrived',
                }))
              }
              className="sf-select"
            >
              <option value="Arriving">Arriving (en route)</option>
              <option value="Arrived">Arrived (create pieces now)</option>
            </select>
          </div>
        </div>
      </Modal>

      {/* APPLY WHOLESALE CREDIT MODAL */}
      <Modal
        open={Boolean(creditBundle)}
        onClose={() => setCreditBundle(null)}
        title="Apply Supplier Credit"
        subtitle={
          creditBundle
            ? `Reduces total cost of "${creditBundle.name}" and prorates credit across active pieces.`
            : undefined
        }
        size="sm"
        footer={
          <>
            <button type="button" className="sf-btn" onClick={() => setCreditBundle(null)}>
              Cancel
            </button>
            <button type="button" className="sf-btn sf-btn-primary" onClick={handleApplyCredit}>
              Apply credit
            </button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <div>
            <label className="sf-label" htmlFor="cred-amt">
              Credit / refund amount (£)
            </label>
            <input
              id="cred-amt"
              type="number"
              min="0.01"
              step="0.01"
              value={creditAmount}
              onChange={(e) => setCreditAmount(e.target.value)}
              placeholder="e.g. 25.00"
              className="sf-input sf-mono"
            />
          </div>
          <div>
            <label className="sf-label" htmlFor="cred-note">
              Reason / claim note
            </label>
            <input
              id="cred-note"
              type="text"
              value={creditNotes}
              onChange={(e) => setCreditNotes(e.target.value)}
              placeholder="e.g. Damaged piece partial refund"
              className="sf-input"
            />
          </div>
        </div>
      </Modal>

      {/* WHOLESALE LISTING SESSION STEP-BY-STEP MODAL */}
      <Modal
        open={Boolean(sessionBundle)}
        onClose={() => setSessionBundleId(null)}
        title={sessionBundle ? `Listing Session · ${sessionBundle.name}` : 'Listing Session'}
        subtitle={
          sessionUnlistedPieces.length > 0
            ? `${sessionUnlistedPieces.length} un-listed ${sessionUnlistedPieces.length === 1 ? 'piece' : 'pieces'} remaining`
            : 'All pieces in this bundle are listed!'
        }
        size="md"
        footer={
          activeSessionPiece ? (
            <>
              <button
                type="button"
                className="sf-btn"
                onClick={() => void handleSessionCopyAndMarkListed(false)}
              >
                <Copy size={14} />
                Copy Vinted draft
              </button>
              <button
                type="button"
                className="sf-btn sf-btn-primary"
                onClick={() => void handleSessionCopyAndMarkListed(true)}
              >
                <CheckSquare size={15} />
                Copy &amp; Mark Listed
                <ChevronRight size={15} />
              </button>
            </>
          ) : (
            <button
              type="button"
              className="sf-btn sf-btn-primary"
              onClick={() => setSessionBundleId(null)}
            >
              Done
            </button>
          )
        }
      >
        {!activeSessionPiece ? (
          <EmptyState
            icon={<Check size={22} />}
            title="Bundle fully listed!"
            description="Every piece in this wholesale bundle has been listed or processed."
          />
        ) : (
          <div className="flex flex-col gap-3.5">
            <div className="flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-xs" style={{ background: 'var(--sf-panel-dim)', borderColor: 'var(--sf-line)' }}>
              <span className="font-bold">
                Piece {Math.min(sessionPieceIndex + 1, sessionUnlistedPieces.length)} of{' '}
                {sessionUnlistedPieces.length} ·{' '}
                <span className="sf-mono">SKU #{activeSessionPiece.sku}</span>
              </span>
              <span className="sf-mono font-semibold" style={{ color: 'var(--sf-muted)' }}>
                Unit cost {formatGBP(activeSessionPiece.buyCost)}
              </span>
            </div>

            <div>
              <label className="sf-label" htmlFor="sess-title">
                Listing title
              </label>
              <input
                id="sess-title"
                type="text"
                value={sessionTitle}
                onChange={(e) => setSessionTitle(e.target.value)}
                className="sf-input"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="sf-label" htmlFor="sess-price">
                  Target price (£)
                </label>
                <input
                  id="sess-price"
                  type="number"
                  min="0"
                  step="0.5"
                  value={sessionPrice}
                  onChange={(e) => setSessionPrice(e.target.value)}
                  className="sf-input sf-mono"
                />
              </div>
              <div>
                <label className="sf-label" htmlFor="sess-size">
                  Size
                </label>
                <input
                  id="sess-size"
                  type="text"
                  value={sessionSize}
                  onChange={(e) => setSessionSize(e.target.value)}
                  className="sf-input"
                />
              </div>
              <div>
                <label className="sf-label" htmlFor="sess-cond">
                  Condition
                </label>
                <select
                  id="sess-cond"
                  value={sessionCondition}
                  onChange={(e) => setSessionCondition(e.target.value)}
                  className="sf-select"
                >
                  {CONDITIONS.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="sf-label" htmlFor="sess-notes">
                Description / condition notes
              </label>
              <textarea
                id="sess-notes"
                value={sessionNotes}
                onChange={(e) => setSessionNotes(e.target.value)}
                className="sf-textarea"
                style={{ minHeight: 90 }}
              />
            </div>

            {sessionUnlistedPieces.length > 1 && (
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() =>
                    setSessionPieceIndex((idx) => (idx + 1) % sessionUnlistedPieces.length)
                  }
                  className="sf-btn sf-btn-ghost sf-btn-sm text-xs"
                >
                  Skip to next piece
                  <ChevronRight size={14} />
                </button>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* STALE REPRICE / RELIST MODAL */}
      <Modal
        open={Boolean(repriceItem)}
        onClose={() => setRepriceItem(null)}
        title="Reprice & Relist Stale Stock"
        subtitle={repriceItem ? `${repriceItem.name} (#${repriceItem.sku ?? '—'})` : undefined}
        size="sm"
        footer={
          <>
            <button type="button" className="sf-btn" onClick={() => setRepriceItem(null)}>
              Cancel
            </button>
            <button type="button" className="sf-btn sf-btn-primary" onClick={handleSaveReprice}>
              <Tag size={14} />
              Save reprice
            </button>
          </>
        }
      >
        {repriceItem && (
          <div className="flex flex-col gap-3.5">
            <div className="flex items-center justify-between text-xs" style={{ color: 'var(--sf-muted)' }}>
              <span>Buy cost: {formatGBP(repriceItem.buyCost)}</span>
              <span>Current target: {formatGBP(repriceItem.targetPrice)}</span>
            </div>
            <div>
              <label className="sf-label" htmlFor="reprice-val">
                New target price (£)
              </label>
              <input
                id="reprice-val"
                type="number"
                min="0"
                step="0.5"
                value={repriceTarget}
                onChange={(e) => setRepriceTarget(e.target.value)}
                className="sf-input sf-mono"
              />
              {repriceItem.targetPrice && repriceItem.targetPrice > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {[0.9, 0.85, 0.8].map((mult) => {
                    const suggested = Math.max(1, Math.round(repriceItem.targetPrice! * mult));
                    return (
                      <button
                        key={mult}
                        type="button"
                        onClick={() => setRepriceTarget(String(suggested))}
                        className="sf-btn sf-btn-compact text-xs"
                      >
                        -{Math.round((1 - mult) * 100)}% ({formatGBP(suggested)})
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
            <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold">
              <input
                type="checkbox"
                checked={repriceResetDate}
                onChange={(e) => setRepriceResetDate(e.target.checked)}
                className="h-4 w-4 accent-[var(--sf-accent)]"
              />
              Reset listed date to today ({formatUkShortDate(today)})
            </label>
          </div>
        )}
      </Modal>

      {/* QUICK RECORD SALE MODAL */}
      <Modal
        open={Boolean(quickSale)}
        onClose={() => setQuickSale(null)}
        title="Record Sale"
        subtitle={
          quickSale
            ? `Marks "${quickSale.item.name}" Sold & queues cross-listing delist reminders.`
            : undefined
        }
        size="lg"
        footer={
          <div className="flex w-full flex-col gap-3">
            {quickSalePreview && (
              <div
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-2.5"
                style={{
                  background: 'var(--sf-panel-elevated)',
                  borderColor: 'var(--sf-line-strong)',
                }}
              >
                <div className="flex flex-wrap items-center gap-4 text-xs">
                  <div>
                    <span style={{ color: 'var(--sf-muted)' }}>Sale</span>
                    <div className="sf-mono text-sm font-bold">
                      {formatGBP(quickSalePreview.saleGbp)}
                    </div>
                  </div>
                  <div>
                    <span style={{ color: 'var(--sf-muted)' }}>Live Net Profit</span>
                    <div
                      className="sf-mono text-sm font-extrabold"
                      style={{
                        color:
                          quickSalePreview.profitGbp === null
                            ? 'var(--sf-muted)'
                            : quickSalePreview.profitGbp >= 0
                              ? 'var(--sf-success)'
                              : 'var(--sf-danger)',
                      }}
                    >
                      {formatGBP(quickSalePreview.profitGbp, { showSign: true })}
                    </div>
                  </div>
                  <div>
                    <span style={{ color: 'var(--sf-muted)' }}>ROI</span>
                    <div className="sf-mono text-sm font-bold">
                      {formatPercent(quickSalePreview.roi)}
                    </div>
                  </div>
                  <div>
                    <span style={{ color: 'var(--sf-muted)' }}>Est. Payout</span>
                    <div className="sf-mono text-sm font-bold">
                      {formatGBP(quickSalePreview.estPayoutGbp)}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button type="button" className="sf-btn" onClick={() => setQuickSale(null)}>
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="sf-btn sf-btn-primary"
                    onClick={handleConfirmQuickSale}
                  >
                    <ShoppingBag size={15} />
                    Record sale
                  </button>
                </div>
              </div>
            )}
          </div>
        }
      >
        {quickSale && (
          <div className="flex flex-col gap-3.5">
            {quickSaleError && (
              <div
                className="rounded-xl border px-3 py-2 text-xs font-semibold"
                style={{
                  background: 'var(--sf-danger-tint)',
                  borderColor: 'var(--sf-danger-line)',
                  color: 'var(--sf-danger)',
                }}
              >
                {quickSaleError}
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="sf-label" htmlFor="qs-mp">
                  Marketplace
                </label>
                <select
                  id="qs-mp"
                  value={quickSale.marketplace}
                  onChange={(e) => {
                    const mp = e.target.value as Marketplace;
                    const preset: UkFeePresetId =
                      mp === 'Vinted'
                        ? 'vinted-standard'
                        : mp === 'eBay'
                          ? 'ebay-uk-private'
                          : mp === 'Facebook Marketplace'
                            ? 'fb-local-cash'
                            : 'custom';
                    const saleNum = Number(quickSale.sale) || 0;
                    setQuickSale({
                      ...quickSale,
                      marketplace: mp,
                      feePreset: preset,
                      fees: fromPence(calcUkMarketplaceFeePence(saleNum, preset)).toFixed(2),
                      bumpUsed: mp === 'Vinted' ? quickSale.bumpUsed : false,
                    });
                  }}
                  className="sf-select"
                >
                  <option value="Vinted">Vinted</option>
                  <option value="eBay">eBay</option>
                  <option value="Facebook Marketplace">Facebook Marketplace</option>
                  <option value="Other">Other</option>
                </select>
              </div>
              <div>
                <label className="sf-label" htmlFor="qs-date">
                  Sale date
                </label>
                <input
                  id="qs-date"
                  type="date"
                  value={quickSale.date}
                  onChange={(e) => setQuickSale({ ...quickSale, date: e.target.value })}
                  className="sf-input"
                />
              </div>
              <div>
                <label className="sf-label" htmlFor="qs-sale">
                  Sale price (£) *
                </label>
                <input
                  id="qs-sale"
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={quickSale.sale}
                  onChange={(e) => {
                    const val = e.target.value;
                    const saleNum = Number(val) || 0;
                    const nextFees =
                      quickSale.feePreset === 'custom'
                        ? quickSale.fees
                        : fromPence(calcUkMarketplaceFeePence(saleNum, quickSale.feePreset)).toFixed(2);
                    const nextBump =
                      quickSale.marketplace === 'Vinted' && quickSale.bumpUsed
                        ? (() => {
                            const est = calcVintedBumpEstimatePence(saleNum, quickSale.bumpDays);
                            return est !== null ? fromPence(est).toFixed(2) : quickSale.bumpCost;
                          })()
                        : quickSale.bumpCost;
                    setQuickSale({ ...quickSale, sale: val, fees: nextFees, bumpCost: nextBump });
                  }}
                  className="sf-input sf-mono font-bold"
                />
              </div>
              <div>
                <label className="sf-label" htmlFor="qs-cost">
                  Buy cost (£)
                </label>
                <input
                  id="qs-cost"
                  type="number"
                  min="0"
                  step="0.01"
                  value={quickSale.cost}
                  onChange={(e) => setQuickSale({ ...quickSale, cost: e.target.value })}
                  className="sf-input sf-mono"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="sf-label" htmlFor="qs-preset">
                  UK Fee preset
                </label>
                <select
                  id="qs-preset"
                  value={quickSale.feePreset}
                  onChange={(e) => {
                    const preset = e.target.value as UkFeePresetId;
                    setQuickSale({
                      ...quickSale,
                      feePreset: preset,
                      fees:
                        preset === 'custom'
                          ? quickSale.fees
                          : fromPence(
                              calcUkMarketplaceFeePence(Number(quickSale.sale) || 0, preset),
                            ).toFixed(2),
                    });
                  }}
                  className="sf-select"
                >
                  {UK_FEE_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="sf-label" htmlFor="qs-fees">
                  Marketplace fees (£)
                </label>
                <input
                  id="qs-fees"
                  type="number"
                  min="0"
                  step="0.01"
                  value={quickSale.fees}
                  onChange={(e) =>
                    setQuickSale({ ...quickSale, feePreset: 'custom', fees: e.target.value })
                  }
                  className="sf-input sf-mono"
                />
              </div>
              <div>
                <label className="sf-label" htmlFor="qs-post">
                  Seller postage (£)
                </label>
                <input
                  id="qs-post"
                  type="number"
                  min="0"
                  step="0.01"
                  value={quickSale.postage}
                  onChange={(e) => setQuickSale({ ...quickSale, postage: e.target.value })}
                  className="sf-input sf-mono"
                />
              </div>

              {/* Vinted Bump 3d/7d Toggle */}
              {quickSale.marketplace === 'Vinted' && (
                <div
                  className="sm:col-span-2 rounded-xl border p-3"
                  style={{
                    background: 'var(--sf-vinted-tint)',
                    borderColor: 'var(--sf-vinted)',
                  }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-bold">
                      <input
                        type="checkbox"
                        checked={quickSale.bumpUsed}
                        onChange={(e) => {
                          const enabled = e.target.checked;
                          const est = enabled
                            ? calcVintedBumpEstimatePence(
                                Number(quickSale.sale) || 0,
                                quickSale.bumpDays,
                              )
                            : null;
                          setQuickSale({
                            ...quickSale,
                            bumpUsed: enabled,
                            bumpCost: enabled && est !== null ? fromPence(est).toFixed(2) : '',
                          });
                        }}
                        className="h-4 w-4 accent-[var(--sf-vinted)]"
                      />
                      <span>Used a Vinted Bump</span>
                    </label>
                    {quickSale.bumpUsed && quickSalePreview && (
                      <span className="sf-mono text-xs font-bold" style={{ color: 'var(--sf-vinted)' }}>
                        Est. {formatGBP(quickSalePreview.bumpGbp)}
                      </span>
                    )}
                  </div>
                  {quickSale.bumpUsed && (
                    <div className="mt-2.5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <div className="flex items-center gap-1.5">
                        {([3, 7] as const).map((days) => (
                          <button
                            key={days}
                            type="button"
                            onClick={() => {
                              const est = calcVintedBumpEstimatePence(
                                Number(quickSale.sale) || 0,
                                days,
                              );
                              setQuickSale({
                                ...quickSale,
                                bumpDays: days,
                                bumpCost: est !== null ? fromPence(est).toFixed(2) : quickSale.bumpCost,
                              });
                            }}
                            className="sf-btn sf-btn-compact flex-1 text-xs"
                            style={
                              quickSale.bumpDays === days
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
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        aria-label="Vinted bump charge GBP"
                        placeholder="Bump cost (£)"
                        value={quickSale.bumpCost}
                        onChange={(e) =>
                          setQuickSale({ ...quickSale, bumpCost: e.target.value })
                        }
                        className="sf-input sf-mono"
                      />
                    </div>
                  )}
                </div>
              )}

              <div>
                <label className="sf-label" htmlFor="qs-ref">
                  Order ref (optional)
                </label>
                <input
                  id="qs-ref"
                  type="text"
                  placeholder="e.g. VTD-4821"
                  value={quickSale.ref}
                  onChange={(e) => setQuickSale({ ...quickSale, ref: e.target.value })}
                  className="sf-input"
                />
              </div>
              <div>
                <label className="sf-label" htmlFor="qs-notes">
                  Notes (optional)
                </label>
                <input
                  id="qs-notes"
                  type="text"
                  placeholder="Buyer offer or courier note"
                  value={quickSale.notes}
                  onChange={(e) => setQuickSale({ ...quickSale, notes: e.target.value })}
                  className="sf-input"
                />
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* CONFIRM DELETE MODAL */}
      <ConfirmModal
        open={Boolean(confirmState)}
        onClose={() => setConfirmState(null)}
        onConfirm={() => confirmState?.onConfirm()}
        title={confirmState?.title ?? 'Confirm action'}
        message={confirmState?.message ?? ''}
        confirmLabel="Delete"
        variant="danger"
      />
    </div>
  );
}
