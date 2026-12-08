export type Marketplace = 'Vinted' | 'eBay' | 'Facebook Marketplace' | 'Other';
export type ListingPlatform = 'Vinted' | 'eBay' | 'Facebook Marketplace';

export type InventoryStatus =
  | 'In stock'
  | 'Listed'
  | 'Sold'
  | 'Returned'
  | 'Damaged'
  | 'Missing'
  | 'Arriving';

export type DeliveryCheck = 'Ok' | 'Damaged' | 'Missing';

export type OrderStatus =
  | 'Paid'
  | 'Completed'
  | 'Awaiting completion'
  | 'Awaiting dispatch'
  | 'Dispatched'
  | 'Shipped'
  | 'Refunded'
  | 'Returned'
  | 'Cancelled';

export type PayoutStatus = 'Pending' | 'Received' | 'Refunded';
export type DispatchStatus = 'Awaiting dispatch' | 'Dispatched';
export type ReturnDisposition = 'Restocked' | 'Lost' | 'Pending';
export type ThemeMode = 'paper' | 'dark';
export type CloudSyncStatus = 'local-only' | 'checking' | 'synced' | 'syncing' | 'offline' | 'conflict';

export type UkCarrier =
  | 'Relay'
  | 'Royal Mail'
  | 'Evri'
  | 'InPost'
  | 'Yodel'
  | 'DPD'
  | 'UPS'
  | 'DHL'
  | 'Parcelforce';

export type DashboardRange = 'today' | '7days' | 'week' | 'month' | 'tax-year' | 'all' | 'custom';

export interface InventoryItem {
  id: string;
  sku?: string;
  skuNumber?: number;
  name: string;
  brand?: string;
  category?: string;
  size?: string;
  colour?: string;
  condition?: string;
  flaws?: string;
  source?: string;
  status: InventoryStatus;
  buyCost: number | null;
  originalBuyCost?: number | null;
  targetPrice: number | null;
  purchaseDate?: string | null;
  arrivedAt?: string | null;
  added?: string;
  firstListedAt?: string | null;
  listedAt?: string | null;
  ebayListedAt?: string | null;
  marketplaceListed?: string | null;
  listedPlatforms?: ListingPlatform[];
  photoIds?: string[];
  listingDraftId?: string | null;
  incomingOrderId?: string | null;
  wholesaleBundleId?: string | null;
  deliveryCheck?: DeliveryCheck | null;
  workbookImportId?: string | null;
  notes?: string;
}

export interface SaleOrder {
  id: string;
  saleNumber?: number | null;
  sku?: string;
  skuNumber?: number | null;
  itemId?: string | null;
  itemName: string;
  originalItemName?: string;
  buyerOrderId?: string | null;
  marketplace: Marketplace;
  date: string;
  purchaseDate?: string | null;
  completedDate?: string | null;
  sale: number;
  cost: number | null;
  fees: number;
  feeRefund?: number;
  postage: number;
  returnPostage?: number;
  bumpUsed?: boolean;
  bumpDays?: 3 | 7 | null;
  bumpListingPrice?: number | null;
  bumpEstimate?: number | null;
  bumpCost?: number | null;
  refundAmount?: number;
  refundDate?: string | null;
  refundSettledSeparately?: boolean;
  refundAmountBeforeRefund?: number;
  feeRefundBeforeRefund?: number;
  refundSettledSeparatelyBeforeRefund?: boolean;
  returnDisposition?: ReturnDisposition | null;
  returnReceivedAt?: string | null;
  status: OrderStatus;
  payoutStatus: PayoutStatus;
  payoutStatusBeforeRefund?: PayoutStatus | null;
  payoutAmount?: number | null;
  payoutAmountType?: 'actual' | 'estimated' | null;
  payoutDate?: string | null;
  dispatchStatus?: DispatchStatus | null;
  dispatchedAt?: string | null;
  dispatchDeadline?: string | null;
  delistRemainingPlatforms?: ListingPlatform[];
  inventoryStatusBeforeSale?: InventoryStatus | null;
  listingDateAtSale?: string | null;
  ref?: string;
  source?: string;
  notes?: string;
  productGroupOverride?: string | null;
  workbookImportId?: string | null;
  airtableId?: string | null;
  createdAt?: string;
}

export interface ExpenseRecord {
  id: string;
  date: string;
  name: string;
  category: string;
  amount: number;
  notes?: string;
  mileageMiles?: number | null;
  recurringTemplateId?: string | null;
}

export interface RecurringExpenseTemplate {
  id: string;
  name: string;
  category: string;
  amount: number;
  dayOfMonth: number;
  notes?: string;
  active: boolean;
  lastAppliedMonth?: string | null;
}

export interface ListingItemSpecific {
  name: string;
  value: string;
  source: 'provided' | 'photo' | 'inferred';
  needsConfirmation: boolean;
}

export interface ListingDraft {
  id: string;
  inventoryItemId?: string | null;
  incomingOrderId?: string | null;
  sku?: string;
  marketplace: Marketplace | 'Both';
  status: 'Draft' | 'Ready' | 'Listed' | 'Published';
  title: string;
  description: string;
  category?: string;
  price: number | null;
  photoIds?: string[];
  photoCount?: number;
  conditionLine?: string;
  conditionManuallyEdited?: boolean;
  generatedConditionLine?: string;
  generatedDescription?: string;
  itemSpecifics?: ListingItemSpecific[];
  rrp?: string;
  rrpSource?: { name: string; url: string } | null;
  vintedCopyReady?: boolean;
  sourceDetails?: Record<string, string>;
  ebayCategoryId?: string | null;
  ebayConditionId?: string | null;
  ebayImagePhotoIds?: string[];
  ebayImageUrls?: string[];
  ebayImageUrlsCreatedAt?: number | null;
  ebayListingId?: string | null;
  ebayPublishedAt?: string | null;
  ebayPreparedListing?: Record<string, unknown> | null;
  ebayPreparedSettings?: Record<string, unknown> | null;
  publishIdempotencyKey?: string | null;
  publishAttempted?: boolean;
  publishUncertain?: boolean;
}

export interface WholesaleCredit {
  id: string;
  amount: number;
  date: string;
  notes?: string;
  allocations?: Array<{ itemId: string; amount: number }>;
}

export interface WholesaleBundle {
  id: string;
  name: string;
  supplier?: string;
  reference?: string;
  purchaseDate?: string | null;
  arrivedAt?: string | null;
  quantity: number;
  totalCost: number;
  unitCost?: number | null;
  status: 'Arriving' | 'Arrived';
  itemIds: string[];
  photoIds?: string[];
  claimNotes?: string;
  credits?: WholesaleCredit[];
  listingSession?: Record<string, unknown> | null;
  deletedAt?: string | null;
  createdAt?: string;
}

export interface IncomingOrder {
  id: string;
  name: string;
  brand?: string;
  category?: string;
  size?: string;
  colour?: string;
  condition?: string;
  source?: string;
  purchaseDate?: string | null;
  buyCost: number | null;
  targetPrice: number | null;
  status: 'Arriving' | 'Arrived';
  arrivedAt?: string | null;
  itemId?: string | null;
  notes?: string;
  createdAt?: string;
}

export interface BuyerOrder {
  id: string;
  saleNumber?: number | null;
  marketplace: Marketplace;
  date: string;
  ref?: string;
  bumpUsed?: boolean;
  totals?: {
    gross?: number;
    fees?: number;
    postage?: number;
    bumpCost?: number;
  };
  createdAt?: string;
}

export interface ShippingLabelRecord {
  id: string;
  reference: string | null;
  saleKey: string | null;
  matchedByReference?: boolean;
  matchedByName?: boolean;
  suggestedSaleKey?: string | null;
  referenceConflict?: boolean;
  itemName: string | null;
  carrier: UkCarrier | null;
  messageAt: string | null;
  receivedAt: string;
  fileCount: number;
  fileDataUrl?: string | null;
  fileName?: string | null;
  read: boolean;
  usedAt?: string | null;
}

export interface DeletionChange {
  collection:
    | 'inventory'
    | 'orders'
    | 'expenses'
    | 'drafts'
    | 'wholesaleBundles'
    | 'incomingOrders'
    | 'buyerOrders';
  key: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
}

export interface RecentDeletionEntry {
  id: string;
  type: string;
  title: string;
  at: string;
  changes: DeletionChange[];
}

export interface NotificationState {
  baseline: { revenue: number; profit: number };
  peak: { revenue: number; profit: number };
  read: Record<string, boolean>;
}

export interface PersonalRevenueGoal {
  title: string;
  targetAmount: number;
  deadlineDate: string;
}

export interface MonthlyTarget {
  revenue?: number;
  profit?: number;
}

export interface StockFlowSettings {
  businessName: string;
  currency: 'GBP';
  nextSku: number;
  nextSaleSku: number;
  nextSaleNumber?: number;
  ebayStore: string;
  vintedProfile: string;
  notes: string;
  vintedWritingInstructions: string;
  vintedWritingExamples: string;
  inventoryAgeThresholds: [number, number];
  monthlyTargets: Record<string, MonthlyTarget>;
  personalGoal: PersonalRevenueGoal;
  lastListingMarketplace: Marketplace;
  dashboardRange?: DashboardRange;
  dashboardTaxYear?: number;
  dashboardStartDate?: string;
  dashboardEndDate?: string;
  dashboardTargetMonth?: string;
  salesViewMode?: 'normal' | 'detailed';
  ebayPostalCode?: string;
  ebayFulfillmentPolicyId?: string;
  ebayPaymentPolicyId?: string;
  ebayReturnPolicyId?: string;
  productGroupMappings?: Record<string, string>;
  recentDeletions?: RecentDeletionEntry[];
  notifications?: NotificationState;
  activeWholesaleListingBundleId?: string | null;
  recurringExpenses?: RecurringExpenseTemplate[];
}

export interface StockFlowDatabase {
  settings: StockFlowSettings;
  inventory: InventoryItem[];
  orders: SaleOrder[];
  expenses: ExpenseRecord[];
  drafts: ListingDraft[];
  wholesaleBundles: WholesaleBundle[];
  incomingOrders: IncomingOrder[];
  buyerOrders: BuyerOrder[];
  shippingLabels?: ShippingLabelRecord[];
  salesHistoryReconciliationVersion?: number;
  workbookStockSkuVersion?: number;
  airtableImported?: boolean;
  dataRecoveryRequired?: boolean;
  recoveryKey?: string;
}

export interface BackupListingImage {
  id: string;
  name?: string;
  addedAt?: string;
  dataUrl: string;
}

export interface StockFlowBackupV2 {
  format: 'stockflow-backup';
  version: 2;
  exportedAt: string;
  data: StockFlowDatabase;
  listingImages: BackupListingImage[];
}

export interface ToastItem {
  id: string;
  type: 'info' | 'success' | 'warning' | 'error';
  message: string;
  actionLabel?: string;
  onAction?: () => void;
  durationMs?: number;
}
