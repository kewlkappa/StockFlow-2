import { todayIso } from '@/lib/dates';
import { BackupV2EnvelopeSchema, RawDatabaseInputSchema } from '@/lib/schemas';
import type {
  BackupListingImage,
  BuyerOrder,
  ExpenseRecord,
  IncomingOrder,
  InventoryItem,
  InventoryStatus,
  ListingDraft,
  ListingPlatform,
  Marketplace,
  OrderStatus,
  PayoutStatus,
  PersonalRevenueGoal,
  SaleOrder,
  ShippingLabelRecord,
  StockFlowDatabase,
  StockFlowSettings,
  WholesaleBundle,
} from '@/types/domain';

export const DEFAULT_VINTED_WRITING_INSTRUCTIONS = `VINTED LISTINGS — CUSTOM INSTRUCTIONS

Write a short UK-English listing using verified item details.

TITLE: Confirmed brand, exact garment type, colour and size. Write standard clothing sizes in full, such as Medium. Add RRP only when the exact premium product's original UK retail price is verified.

DESCRIPTION: Start with Very good condition. unless the seller provides a different condition. Briefly disclose confirmed flaws. Where photos are available, use Measurements: see photos without inventing measurements.

Same day dispatch.
Feel free to message me with any questions.

Finish with 12 short, distinct buyer-search hashtags grounded in the product.`;

export const DEFAULT_VINTED_WRITING_EXAMPLES = `Title: Tommy Hilfiger Quarter Zip Sweatshirt Navy Medium
Description:
Very good condition.

Measurements: see photos

Same day dispatch.
Feel free to message me with any questions.

#tommyhilfiger #quarterzip #quarterzipsweatshirt #tommyhilfigerquarterzip #navyquarterzip #sweatshirt #tommyhilfigersweatshirt #navysweatshirt #zipneck #quarterzippullover #zipnecktop #quarterziptop

Use only as a style example. Never transfer item facts or retail prices to another product.`;

export const DEFAULT_PERSONAL_GOAL: PersonalRevenueGoal = {
  title: '£10,000 birthday revenue goal',
  targetAmount: 10000,
  deadlineDate: '2027-07-10',
};

export function createDefaultSettings(): StockFlowSettings {
  return {
    businessName: 'My Reselling Business',
    currency: 'GBP',
    nextSku: 1,
    nextSaleSku: 1,
    nextSaleNumber: 1,
    ebayStore: '',
    vintedProfile: '',
    notes: '',
    vintedWritingInstructions: DEFAULT_VINTED_WRITING_INSTRUCTIONS,
    vintedWritingExamples: DEFAULT_VINTED_WRITING_EXAMPLES,
    inventoryAgeThresholds: [14, 28],
    monthlyTargets: {},
    personalGoal: { ...DEFAULT_PERSONAL_GOAL },
    lastListingMarketplace: 'Vinted',
    dashboardRange: 'all',
    dashboardTargetMonth: todayIso().slice(0, 7),
    salesViewMode: 'normal',
    ebayPostalCode: '',
    ebayFulfillmentPolicyId: '',
    ebayPaymentPolicyId: '',
    ebayReturnPolicyId: '',
    productGroupMappings: {},
    recentDeletions: [],
    recurringExpenses: [],
  };
}

export function createDefaultDatabase(): StockFlowDatabase {
  return {
    settings: createDefaultSettings(),
    inventory: [],
    orders: [],
    expenses: [],
    drafts: [],
    wholesaleBundles: [],
    incomingOrders: [],
    buyerOrders: [],
    shippingLabels: [],
    salesHistoryReconciliationVersion: 10,
    workbookStockSkuVersion: 2,
  };
}

export function normalizeMarketplace(value: unknown): Marketplace {
  const raw = String(value ?? '').trim().toLowerCase();
  if (raw === 'vinted') return 'Vinted';
  if (raw === 'ebay' || raw === 'e-bay' || raw === 'ebay uk') return 'eBay';
  if (
    raw === 'facebook' ||
    raw === 'fb' ||
    raw === 'facebook marketplace' ||
    raw === 'fb marketplace'
  ) {
    return 'Facebook Marketplace';
  }
  return 'Other';
}

function normalizeInventoryStatus(value: unknown): InventoryStatus {
  const allowed: InventoryStatus[] = [
    'In stock',
    'Listed',
    'Sold',
    'Returned',
    'Damaged',
    'Missing',
    'Arriving',
  ];
  return allowed.includes(value as InventoryStatus) ? (value as InventoryStatus) : 'In stock';
}

function normalizeOrderStatus(value: unknown): { status: OrderStatus; awaitingPayout: boolean } {
  const raw = String(value ?? '').trim();
  if (raw === 'Awaiting payout') return { status: 'Paid', awaitingPayout: true };
  if (raw === 'Canceled') return { status: 'Cancelled', awaitingPayout: false };
  const allowed: OrderStatus[] = [
    'Paid',
    'Completed',
    'Awaiting completion',
    'Awaiting dispatch',
    'Dispatched',
    'Shipped',
    'Refunded',
    'Returned',
    'Cancelled',
  ];
  return {
    status: allowed.includes(raw as OrderStatus) ? (raw as OrderStatus) : 'Paid',
    awaitingPayout: false,
  };
}

function inferListedPlatforms(raw: Record<string, unknown>): ListingPlatform[] {
  if (Array.isArray(raw.listedPlatforms)) {
    const valid = raw.listedPlatforms.filter(
      (p): p is ListingPlatform =>
        p === 'Vinted' || p === 'eBay' || p === 'Facebook Marketplace',
    );
    return [...new Set(valid)];
  }
  const platforms = new Set<ListingPlatform>();
  const ml = String(raw.marketplaceListed ?? '').toLowerCase();
  if (ml.includes('vinted')) platforms.add('Vinted');
  if (ml.includes('ebay') || raw.ebayListedAt) platforms.add('eBay');
  if (ml.includes('facebook') || ml.includes('fb')) platforms.add('Facebook Marketplace');
  if (ml === 'both') {
    platforms.add('Vinted');
    platforms.add('eBay');
  }
  if (platforms.size === 0 && raw.status === 'Listed') {
    platforms.add('Vinted');
  }
  return [...platforms];
}

function readNumericSku(record: { sku?: unknown; skuNumber?: unknown }): number {
  const raw = String(record.sku ?? '').trim().toUpperCase();
  const stored = Number(record.skuNumber);
  const parsed = /^(?:SF-|SK-)?(\d+)$/.exec(raw);
  const candidate =
    Number.isSafeInteger(stored) && stored > 0 ? stored : parsed ? Number(parsed[1]) : 0;
  if (candidate >= 1000 && /^(?:SF-|SK-)/.test(raw)) return 0;
  return Number.isSafeInteger(candidate) && candidate > 0 ? candidate : 0;
}

export function migrateSaleSkuNumbers(input: StockFlowDatabase): StockFlowDatabase {
  const data = structuredClone(input);
  const inventoryById = new Map(data.inventory.map((item) => [item.id, item]));
  const skuByItem = new Map<string, number>();
  const ownerByNumber = new Map<number, string>();
  let maxNumber = 0;

  const reserve = (key: string, value: number): boolean => {
    if (!key || !Number.isSafeInteger(value) || value < 1) return false;
    const owner = ownerByNumber.get(value);
    if (owner && owner !== key) return false;
    if (!skuByItem.has(key)) {
      skuByItem.set(key, value);
      ownerByNumber.set(value, key);
    }
    maxNumber = Math.max(maxNumber, value);
    return true;
  };

  for (const item of data.inventory) {
    if (item.status !== 'Arriving') {
      reserve(item.id, readNumericSku(item));
    }
  }

  for (const order of data.orders) {
    if (order.saleNumber == null && readNumericSku(order)) {
      order.saleNumber = readNumericSku(order);
    }
  }

  const chronological = data.orders
    .map((order, index) => ({ order, index }))
    .sort((a, b) => (a.order.date || '').localeCompare(b.order.date || '') || a.index - b.index);

  for (const { order } of chronological) {
    const item = order.itemId ? inventoryById.get(order.itemId) : undefined;
    if (item && item.status !== 'Arriving') {
      if (!skuByItem.has(item.id)) reserve(item.id, readNumericSku(order));
      continue;
    }
    reserve('sale:' + order.id, readNumericSku(order));
  }

  let next = Math.max(maxNumber + 1, 1);
  const allocate = (key: string): number => {
    while (ownerByNumber.has(next)) next++;
    const num = next++;
    skuByItem.set(key, num);
    ownerByNumber.set(num, key);
    maxNumber = Math.max(maxNumber, num);
    return num;
  };

  const stockOrder = [...data.inventory].sort((a, b) =>
    (a.added || a.purchaseDate || '').localeCompare(b.added || b.purchaseDate || ''),
  );
  for (const item of stockOrder) {
    if (item.status === 'Arriving') continue;
    const num = skuByItem.get(item.id) ?? allocate(item.id);
    item.skuNumber = num;
    item.sku = String(num);
  }

  for (const { order } of chronological) {
    const item = order.itemId ? inventoryById.get(order.itemId) : undefined;
    if (item && item.status !== 'Arriving' && item.skuNumber) {
      order.skuNumber = item.skuNumber;
      order.sku = String(item.skuNumber);
      continue;
    }
    const num = skuByItem.get('sale:' + order.id) ?? allocate('sale:' + order.id);
    order.skuNumber = num;
    order.sku = String(num);
  }

  const configured = Number(data.settings.nextSaleSku);
  const nextSku = Math.max(
    next,
    maxNumber + 1,
    Number.isSafeInteger(configured) && configured > 0 ? configured : 1,
  );
  data.settings.nextSaleSku = nextSku;
  data.settings.nextSku = nextSku;

  const maxSaleNo = data.orders.reduce(
    (max, o) => Math.max(max, Number.isSafeInteger(o.saleNumber) ? Number(o.saleNumber) : 0),
    0,
  );
  data.settings.nextSaleNumber = Math.max(
    maxSaleNo + 1,
    Number.isSafeInteger(data.settings.nextSaleNumber) ? Number(data.settings.nextSaleNumber) : 1,
  );

  return data;
}

export function collectReferencedPhotoIds(db: StockFlowDatabase): string[] {
  const ids = new Set<string>();
  for (const record of [...db.inventory, ...db.drafts, ...db.wholesaleBundles]) {
    if (Array.isArray(record.photoIds)) {
      for (const pid of record.photoIds) ids.add(pid);
    }
  }
  return [...ids];
}

export type ParseBackupResult =
  | {
      ok: true;
      version: 1 | 2;
      data: StockFlowDatabase;
      listingImages: BackupListingImage[];
    }
  | {
      ok: false;
      error: string;
    };

export function parseAndMigrateBackup(rawJson: unknown): ParseBackupResult {
  if (!rawJson || typeof rawJson !== 'object' || Array.isArray(rawJson)) {
    return { ok: false, error: 'Invalid StockFlow backup format. Expected a JSON object.' };
  }

  const candidate = rawJson as Record<string, unknown>;
  const isV2 = candidate.format === 'stockflow-backup' && candidate.version === 2;

  let rawData: Record<string, unknown>;
  let listingImages: BackupListingImage[] = [];

  if (isV2) {
    const parsedV2 = BackupV2EnvelopeSchema.safeParse(rawJson);
    if (!parsedV2.success) {
      return {
        ok: false,
        error: parsedV2.error.issues[0]?.message ?? 'Invalid StockFlow v2 backup file.',
      };
    }
    rawData = parsedV2.data.data;
    listingImages = parsedV2.data.listingImages;
  } else {
    const parsedV1 = RawDatabaseInputSchema.safeParse(rawJson);
    if (!parsedV1.success) {
      return {
        ok: false,
        error: parsedV1.error.issues[0]?.message ?? 'Invalid StockFlow backup file.',
      };
    }
    rawData = parsedV1.data;
  }

  const defaults = createDefaultSettings();
  const rawSettings = (rawData.settings ?? {}) as Record<string, unknown>;
  const rawGoal = rawSettings.personalGoal as Record<string, unknown> | undefined;
  const personalGoal: PersonalRevenueGoal =
    rawGoal &&
    typeof rawGoal.title === 'string' &&
    typeof rawGoal.targetAmount === 'number' &&
    rawGoal.targetAmount > 0 &&
    typeof rawGoal.deadlineDate === 'string'
      ? {
          title: rawGoal.title.trim() || DEFAULT_PERSONAL_GOAL.title,
          targetAmount: rawGoal.targetAmount,
          deadlineDate: rawGoal.deadlineDate,
        }
      : { ...DEFAULT_PERSONAL_GOAL };

  const thresholds = Array.isArray(rawSettings.inventoryAgeThresholds)
    ? rawSettings.inventoryAgeThresholds.slice(0, 2).map(Number)
    : [14, 28];
  const validThresholds: [number, number] =
    thresholds.length === 2 &&
    Number.isInteger(thresholds[0]) &&
    Number.isInteger(thresholds[1]) &&
    (thresholds[0] ?? 0) >= 1 &&
    (thresholds[0] ?? 0) < (thresholds[1] ?? 0)
      ? [thresholds[0]!, thresholds[1]!]
      : [14, 28];

  const settings: StockFlowSettings = {
    ...defaults,
    ...(rawSettings as Partial<StockFlowSettings>),
    currency: 'GBP',
    businessName:
      typeof rawSettings.businessName === 'string' && rawSettings.businessName.trim()
        ? rawSettings.businessName.trim()
        : defaults.businessName,
    inventoryAgeThresholds: validThresholds,
    personalGoal,
    lastListingMarketplace: normalizeMarketplace(rawSettings.lastListingMarketplace ?? 'Vinted'),
    vintedWritingInstructions:
      typeof rawSettings.vintedWritingInstructions === 'string' &&
      rawSettings.vintedWritingInstructions.trim()
        ? rawSettings.vintedWritingInstructions
        : DEFAULT_VINTED_WRITING_INSTRUCTIONS,
    vintedWritingExamples:
      typeof rawSettings.vintedWritingExamples === 'string'
        ? rawSettings.vintedWritingExamples
        : DEFAULT_VINTED_WRITING_EXAMPLES,
    monthlyTargets:
      rawSettings.monthlyTargets &&
      typeof rawSettings.monthlyTargets === 'object' &&
      !Array.isArray(rawSettings.monthlyTargets)
        ? (rawSettings.monthlyTargets as StockFlowSettings['monthlyTargets'])
        : {},
    productGroupMappings:
      rawSettings.productGroupMappings &&
      typeof rawSettings.productGroupMappings === 'object' &&
      !Array.isArray(rawSettings.productGroupMappings)
        ? (rawSettings.productGroupMappings as Record<string, string>)
        : {},
    recentDeletions: Array.isArray(rawSettings.recentDeletions)
      ? (rawSettings.recentDeletions as StockFlowSettings['recentDeletions'])
      : [],
    recurringExpenses: Array.isArray(rawSettings.recurringExpenses)
      ? (rawSettings.recurringExpenses as StockFlowSettings['recurringExpenses'])
      : [],
  };

  const inventory: InventoryItem[] = (rawData.inventory as Array<Record<string, unknown>>).map(
    (raw) => {
      const { buyCostConfirmed: _ignored, ...rest } = raw;
      void _ignored;
      return {
        ...(rest as unknown as InventoryItem),
        id: String(raw.id),
        name: String(raw.name ?? 'Untitled item'),
        status: normalizeInventoryStatus(raw.status),
        buyCost: (raw.buyCost as number | null | undefined) ?? null,
        targetPrice: (raw.targetPrice as number | null | undefined) ?? null,
        listedPlatforms: inferListedPlatforms(raw),
      };
    },
  );

  const orders: SaleOrder[] = (rawData.orders as Array<Record<string, unknown>>).map((raw) => {
    const { costConfirmed: _ignored, ...rest } = raw;
    void _ignored;
    const { status, awaitingPayout } = normalizeOrderStatus(raw.status);
    const payoutStatus: PayoutStatus =
      status === 'Refunded' || status === 'Returned'
        ? 'Refunded'
        : ((raw.payoutStatus as PayoutStatus | undefined) ??
          (awaitingPayout || status === 'Awaiting completion' ? 'Pending' : 'Received'));

    return {
      ...(rest as unknown as SaleOrder),
      id: String(raw.id),
      itemName: String(raw.itemName ?? 'Untitled sale'),
      marketplace: normalizeMarketplace(raw.marketplace),
      date: String(raw.date ?? raw.saleDate ?? todayIso()).slice(0, 10),
      sale: Number(raw.sale ?? 0),
      cost: (raw.cost as number | null | undefined) ?? null,
      fees: Number(raw.fees ?? 0),
      postage: Number(raw.postage ?? 0),
      status,
      payoutStatus,
    };
  });

  const expenses: ExpenseRecord[] = (
    (rawData.expenses as Array<Record<string, unknown>>) ?? []
  ).map((raw) => ({
    ...(raw as unknown as ExpenseRecord),
    id: String(raw.id),
    date: String(raw.date ?? todayIso()).slice(0, 10),
    name: String(raw.name ?? 'Business expense'),
    category: String(raw.category ?? 'General'),
    amount: Number(raw.amount ?? 0),
  }));

  const drafts: ListingDraft[] = ((rawData.drafts as Array<Record<string, unknown>>) ?? []).map(
    (raw) => ({
      ...(raw as unknown as ListingDraft),
      id: String(raw.id),
      marketplace:
        raw.marketplace === 'Both' ? 'Both' : normalizeMarketplace(raw.marketplace ?? 'Vinted'),
      status: (['Draft', 'Ready', 'Listed', 'Published'].includes(String(raw.status))
        ? raw.status
        : 'Draft') as ListingDraft['status'],
      title: String(raw.title ?? ''),
      description: String(raw.description ?? ''),
      price: (raw.price as number | null | undefined) ?? null,
    }),
  );

  const wholesaleBundles: WholesaleBundle[] = (
    (rawData.wholesaleBundles as Array<Record<string, unknown>>) ?? []
  ).map((raw) => ({
    ...(raw as unknown as WholesaleBundle),
    id: String(raw.id),
    name: String(raw.name ?? 'Wholesale bundle'),
    quantity: Number(raw.quantity ?? 0),
    totalCost: Number(raw.totalCost ?? 0),
    status: raw.status === 'Arrived' ? 'Arrived' : 'Arriving',
    itemIds: Array.isArray(raw.itemIds) ? raw.itemIds.map(String) : [],
  }));

  const incomingOrders: IncomingOrder[] = (
    (rawData.incomingOrders as Array<Record<string, unknown>>) ?? []
  ).map((raw) => ({
    ...(raw as unknown as IncomingOrder),
    id: String(raw.id),
    name: String(raw.name ?? 'Incoming stock'),
    buyCost: (raw.buyCost as number | null | undefined) ?? null,
    targetPrice: (raw.targetPrice as number | null | undefined) ?? null,
    status: raw.status === 'Arrived' ? 'Arrived' : 'Arriving',
  }));

  const buyerOrders: BuyerOrder[] = (
    (rawData.buyerOrders as Array<Record<string, unknown>>) ?? []
  ).map((raw) => ({
    ...(raw as unknown as BuyerOrder),
    id: String(raw.id),
    marketplace: normalizeMarketplace(raw.marketplace),
    date: String(raw.date ?? todayIso()).slice(0, 10),
  }));

  const shippingLabels: ShippingLabelRecord[] = Array.isArray(rawData.shippingLabels)
    ? (rawData.shippingLabels as unknown as ShippingLabelRecord[])
    : [];

  const normalizedDb = migrateSaleSkuNumbers({
    settings,
    inventory,
    orders,
    expenses,
    drafts,
    wholesaleBundles,
    incomingOrders,
    buyerOrders,
    shippingLabels,
    salesHistoryReconciliationVersion: Math.max(
      10,
      Number(rawData.salesHistoryReconciliationVersion) || 10,
    ),
    workbookStockSkuVersion: Math.max(2, Number(rawData.workbookStockSkuVersion) || 2),
  });

  if (isV2 && listingImages.length > 0) {
    const seenImgIds = new Set<string>();
    for (const img of listingImages) {
      if (seenImgIds.has(img.id)) {
        return { ok: false, error: `Duplicate listing photo ID "${img.id}" in backup.` };
      }
      seenImgIds.add(img.id);
    }
    const referenced = new Set(collectReferencedPhotoIds(normalizedDb));
    for (const reqId of referenced) {
      if (!seenImgIds.has(reqId)) {
        return {
          ok: false,
          error: 'Backup photo metadata does not match the photos referenced by its records.',
        };
      }
    }
  }

  return {
    ok: true,
    version: isV2 ? 2 : 1,
    data: normalizedDb,
    listingImages,
  };
}
