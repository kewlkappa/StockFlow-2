import { create } from 'zustand';
import { todayIso } from '@/lib/dates';
import { createId } from '@/lib/ids';
import {
  createDefaultDatabase,
  parseAndMigrateBackup,
} from '@/lib/migration';
import { fromPence, isRefundedOrder, toPence } from '@/lib/money';
import { createSampleUkResellerDatabase } from '@/lib/sampleData';
import type {
  BuyerOrder,
  CloudSyncStatus,
  DeliveryCheck,
  ExpenseRecord,
  IncomingOrder,
  InventoryItem,
  ListingDraft,
  ListingPlatform,
  Marketplace,
  MonthlyTarget,
  RecentDeletionEntry,
  RecurringExpenseTemplate,
  SaleOrder,
  ShippingLabelRecord,
  StockFlowDatabase,
  StockFlowSettings,
  ThemeMode,
  ToastItem,
  WholesaleBundle,
  WholesaleCredit,
} from '@/types/domain';

export const STORAGE_KEY = 'stockflow_reselling_v1';
export const THEME_STORAGE_KEY = 'stockflow-paperflow-dark';

export type ShellDialog = null | 'search' | 'notifications' | 'shipping';

function readInitialTheme(): ThemeMode {
  try {
    return localStorage.getItem(THEME_STORAGE_KEY) === 'true' ? 'dark' : 'paper';
  } catch {
    return 'paper';
  }
}

function applyThemeToDom(theme: ThemeMode): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.stockflowTheme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme === 'dark' ? '#181310' : '#fdfbf7');
}

function loadInitialDatabase(): StockFlowDatabase {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createDefaultDatabase();
    const parsed: unknown = JSON.parse(raw);
    const migrated = parseAndMigrateBackup(parsed);
    if (migrated.ok) return migrated.data;
    const recoveryKey = `${STORAGE_KEY}_recovery_${Date.now()}`;
    try {
      localStorage.setItem(recoveryKey, raw);
    } catch {
      /* storage quota full */
    }
    return {
      ...createDefaultDatabase(),
      dataRecoveryRequired: true,
      recoveryKey,
    };
  } catch {
    return createDefaultDatabase();
  }
}

function persistDatabase(db: StockFlowDatabase): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
    return true;
  } catch {
    return false;
  }
}

function allocateNextSku(db: StockFlowDatabase): { sku: string; skuNumber: number; next: number } {
  const highestInv = db.inventory.reduce((max, i) => Math.max(max, i.skuNumber ?? 0), 0);
  const highestOrd = db.orders.reduce(
    (max, o) => Math.max(max, o.skuNumber ?? 0, o.saleNumber ?? 0),
    0,
  );
  const next = Math.max(highestInv + 1, highestOrd + 1, db.settings.nextSku || 1, 1);
  return { sku: String(next), skuNumber: next, next: next + 1 };
}

function allocateNextSaleNumber(db: StockFlowDatabase): { saleNumber: number; next: number } {
  const highest = db.orders.reduce((max, o) => Math.max(max, o.saleNumber ?? 0), 0);
  const next = Math.max(highest + 1, db.settings.nextSaleNumber || 1, 1);
  return { saleNumber: next, next: next + 1 };
}

export interface StockFlowStoreState {
  db: StockFlowDatabase;
  theme: ThemeMode;
  cloudSync: {
    status: CloudSyncStatus;
    message: string;
    revision: number;
    lastSyncedAt: string | null;
  };
  toasts: ToastItem[];
  activeShellDialog: ShellDialog;

  // Theme & UI
  setTheme: (theme: ThemeMode) => void;
  toggleTheme: () => void;
  setCloudSync: (patch: Partial<StockFlowStoreState['cloudSync']>) => void;
  setActiveShellDialog: (dialog: ShellDialog) => void;
  pushToast: (toast: Omit<ToastItem, 'id'>) => string;
  dismissToast: (id: string) => void;

  // Database level
  replaceDatabase: (nextDb: StockFlowDatabase, message?: string) => boolean;
  loadSampleData: () => void;
  resetAllData: () => void;
  updateSettings: (patch: Partial<StockFlowSettings>) => boolean;
  saveMonthlyTarget: (month: string, target: MonthlyTarget) => void;
  deleteMonthlyTarget: (month: string) => void;
  markNotificationsRead: (keys: string[]) => void;

  // Inventory CRUD
  addInventoryItem: (
    input: Omit<InventoryItem, 'id' | 'sku' | 'skuNumber'> & { skuNumber?: number },
  ) => InventoryItem;
  updateInventoryItem: (id: string, patch: Partial<InventoryItem>) => void;
  toggleItemPlatform: (id: string, platform: ListingPlatform) => void;
  deleteInventoryItem: (id: string) => void;

  // Incoming Orders
  addIncomingOrder: (input: Omit<IncomingOrder, 'id' | 'status'>) => IncomingOrder;
  updateIncomingOrder: (id: string, patch: Partial<IncomingOrder>) => void;
  deleteIncomingOrder: (id: string) => void;
  markIncomingArrived: (ids: string[]) => InventoryItem[];

  // Wholesale Bundles
  addWholesaleBundle: (
    input: Omit<WholesaleBundle, 'id' | 'itemIds' | 'credits'>,
  ) => WholesaleBundle;
  updateWholesaleBundle: (id: string, patch: Partial<WholesaleBundle>) => void;
  deleteWholesaleBundle: (id: string) => void;
  setWholesaleDeliveryCheck: (itemId: string, check: DeliveryCheck) => void;
  applyWholesaleCredit: (bundleId: string, amount: number, notes: string) => void;

  // Sales & Buyer Bundles
  addSaleOrder: (input: Omit<SaleOrder, 'id' | 'saleNumber'>) => SaleOrder;
  updateSaleOrder: (id: string, patch: Partial<SaleOrder>) => void;
  deleteSaleOrder: (id: string) => void;
  markSaleDispatched: (orderId: string) => void;
  confirmPayouts: (
    entries: Array<{ orderId: string; payoutAmount?: number | null; payoutDate?: string }>,
  ) => void;
  markReturnArrived: (orderId: string) => void;
  markPlatformDelisted: (orderId: string, platform: ListingPlatform) => void;
  addBuyerBundle: (input: {
    marketplace: Marketplace;
    date: string;
    ref?: string;
    totalSale: number;
    fees: number;
    postage: number;
    bumpUsed?: boolean;
    bumpCost?: number;
    items: Array<{ itemId?: string | null; itemName: string; cost: number | null; saleShare: number }>;
  }) => BuyerOrder;
  setProductGroupOverride: (sourceKey: string, groupName: string) => void;

  // Listing Drafts
  addListingDraft: (input: Omit<ListingDraft, 'id'>) => ListingDraft;
  updateListingDraft: (id: string, patch: Partial<ListingDraft>) => void;
  deleteListingDraft: (id: string) => void;
  markDraftListed: (draftId: string) => void;

  // Expenses & Recurring
  addExpense: (input: Omit<ExpenseRecord, 'id'>) => ExpenseRecord;
  updateExpense: (id: string, patch: Partial<ExpenseRecord>) => void;
  deleteExpense: (id: string) => void;
  addRecurringExpense: (input: Omit<RecurringExpenseTemplate, 'id'>) => void;
  toggleRecurringExpense: (id: string) => void;
  deleteRecurringExpense: (id: string) => void;
  logDueRecurringExpenses: (monthIso?: string) => number;

  // Shipping Labels
  addShippingLabel: (input: Omit<ShippingLabelRecord, 'id' | 'receivedAt'>) => ShippingLabelRecord;
  linkShippingLabel: (labelId: string, saleKey: string) => void;
  markShippingLabelRead: (labelId: string) => void;
  deleteShippingLabel: (labelId: string) => void;
  markLabelsUsedAndDispatched: (labelIds: string[]) => number;

  // Deletions / Undo
  restoreDeletion: (entryId: string) => { ok: boolean; error?: string };
}

export const useStockFlowStore = create<StockFlowStoreState>((set, get) => {
  const initialTheme = readInitialTheme();
  applyThemeToDom(initialTheme);

  const commitDb = (
    updater: (prev: StockFlowDatabase) => StockFlowDatabase,
    deletion?: RecentDeletionEntry,
  ): boolean => {
    const prev = get().db;
    if (prev.dataRecoveryRequired) {
      get().pushToast({
        type: 'warning',
        message: 'Data recovery mode is active. Export recovery data or import a valid backup first.',
      });
      return false;
    }
    const next = updater(prev);
    const withDeletion = deletion
      ? {
          ...next,
          settings: {
            ...next.settings,
            recentDeletions: [deletion, ...(next.settings.recentDeletions ?? [])].slice(0, 25),
          },
        }
      : next;
    if (!persistDatabase(withDeletion)) {
      get().pushToast({
        type: 'error',
        message: 'Could not save to browser storage. Export a JSON backup and free storage space.',
      });
      return false;
    }
    set({ db: withDeletion });
    return true;
  };

  return {
    db: loadInitialDatabase(),
    theme: initialTheme,
    cloudSync: {
      status: 'local-only',
      message: 'Local-first draft',
      revision: 0,
      lastSyncedAt: null,
    },
    toasts: [],
    activeShellDialog: null,

    setTheme: (theme) => {
      applyThemeToDom(theme);
      try {
        localStorage.setItem(THEME_STORAGE_KEY, String(theme === 'dark'));
      } catch {
        /* ignore */
      }
      set({ theme });
    },

    toggleTheme: () => {
      const next: ThemeMode = get().theme === 'dark' ? 'paper' : 'dark';
      get().setTheme(next);
    },

    setCloudSync: (patch) => set((s) => ({ cloudSync: { ...s.cloudSync, ...patch } })),

    setActiveShellDialog: (dialog) => set({ activeShellDialog: dialog }),

    pushToast: (toast) => {
      const id = createId('toast');
      const entry: ToastItem = { durationMs: 4200, ...toast, id };
      set((s) => ({ toasts: [...s.toasts.slice(-4), entry] }));
      if (entry.durationMs && entry.durationMs > 0 && typeof window !== 'undefined') {
        window.setTimeout(() => {
          get().dismissToast(id);
        }, entry.durationMs);
      }
      return id;
    },

    dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

    replaceDatabase: (nextDb, message) => {
      if (!persistDatabase(nextDb)) {
        get().pushToast({ type: 'error', message: 'Could not persist restored StockFlow data.' });
        return false;
      }
      set({ db: nextDb });
      if (message) get().pushToast({ type: 'success', message });
      return true;
    },

    loadSampleData: () => {
      const sample = createSampleUkResellerDatabase();
      if (persistDatabase(sample)) {
        set({ db: sample });
        get().pushToast({
          type: 'success',
          message: 'Loaded UK solo reseller sample workspace (Vinted, eBay UK & FB Marketplace).',
        });
      }
    },

    resetAllData: () => {
      const blank = createDefaultDatabase();
      if (persistDatabase(blank)) {
        set({ db: blank });
        get().pushToast({ type: 'info', message: 'All local StockFlow data cleared.' });
      }
    },

    updateSettings: (patch) =>
      commitDb((prev) => ({
        ...prev,
        settings: { ...prev.settings, ...patch },
      })),

    saveMonthlyTarget: (month, target) => {
      commitDb((prev) => ({
        ...prev,
        settings: {
          ...prev.settings,
          dashboardTargetMonth: month,
          monthlyTargets: { ...prev.settings.monthlyTargets, [month]: target },
        },
      }));
      get().pushToast({ type: 'success', message: `Saved monthly targets for ${month}.` });
    },

    deleteMonthlyTarget: (month) => {
      commitDb((prev) => {
        const nextTargets = { ...prev.settings.monthlyTargets };
        delete nextTargets[month];
        return {
          ...prev,
          settings: { ...prev.settings, monthlyTargets: nextTargets },
        };
      });
      get().pushToast({ type: 'info', message: `Removed monthly targets for ${month}.` });
    },

    markNotificationsRead: (keys) => {
      if (!keys.length) return;
      commitDb((prev) => {
        const existing = prev.settings.notifications ?? {
          baseline: { revenue: 0, profit: 0 },
          peak: { revenue: 0, profit: 0 },
          read: {},
        };
        const nextRead = { ...existing.read };
        for (const k of keys) nextRead[k] = true;
        return {
          ...prev,
          settings: {
            ...prev.settings,
            notifications: { ...existing, read: nextRead },
          },
        };
      });
    },

    addInventoryItem: (input) => {
      const current = get().db;
      const alloc = allocateNextSku(current);
      const skuNumber = input.skuNumber ?? alloc.skuNumber;
      const item: InventoryItem = {
        ...input,
        id: createId('inv'),
        sku: String(skuNumber),
        skuNumber,
        added: input.added ?? todayIso(),
        arrivedAt: input.arrivedAt ?? todayIso(),
        firstListedAt:
          input.status === 'Listed' ? (input.firstListedAt ?? todayIso()) : input.firstListedAt,
        listedAt: input.status === 'Listed' ? (input.listedAt ?? todayIso()) : input.listedAt,
        listedPlatforms:
          input.listedPlatforms?.length
            ? input.listedPlatforms
            : input.status === 'Listed'
              ? ['Vinted']
              : [],
      };
      commitDb((prev) => ({
        ...prev,
        settings: {
          ...prev.settings,
          nextSku: Math.max(prev.settings.nextSku, skuNumber + 1),
          nextSaleSku: Math.max(prev.settings.nextSaleSku, skuNumber + 1),
        },
        inventory: [item, ...prev.inventory],
      }));
      return item;
    },

    updateInventoryItem: (id, patch) => {
      commitDb((prev) => ({
        ...prev,
        inventory: prev.inventory.map((item) => {
          if (item.id !== id) return item;
          const nextStatus = patch.status ?? item.status;
          const becameListed = nextStatus === 'Listed' && !item.firstListedAt;
          return {
            ...item,
            ...patch,
            firstListedAt: becameListed ? todayIso() : (patch.firstListedAt ?? item.firstListedAt),
            listedAt:
              nextStatus === 'Listed' && !item.listedAt
                ? todayIso()
                : (patch.listedAt ?? item.listedAt),
          };
        }),
      }));
    },

    toggleItemPlatform: (id, platform) => {
      commitDb((prev) => ({
        ...prev,
        inventory: prev.inventory.map((item) => {
          if (item.id !== id) return item;
          const current = new Set<ListingPlatform>(item.listedPlatforms ?? []);
          if (current.has(platform)) current.delete(platform);
          else current.add(platform);
          const nextPlatforms = [...current];
          const nextStatus =
            item.status === 'In stock' && nextPlatforms.length > 0
              ? 'Listed'
              : item.status === 'Listed' && nextPlatforms.length === 0
                ? 'In stock'
                : item.status;
          return {
            ...item,
            listedPlatforms: nextPlatforms,
            status: nextStatus,
            firstListedAt:
              nextStatus === 'Listed' && !item.firstListedAt ? todayIso() : item.firstListedAt,
            listedAt: nextStatus === 'Listed' ? (item.listedAt ?? todayIso()) : item.listedAt,
          };
        }),
      }));
    },

    deleteInventoryItem: (id) => {
      const target = get().db.inventory.find((i) => i.id === id);
      if (!target) return;
      const deletionId = createId('del');
      const deletion: RecentDeletionEntry = {
        id: deletionId,
        type: 'Inventory item',
        title: `${target.name}${target.sku ? ` (SKU ${target.sku})` : ''}`,
        at: new Date().toISOString(),
        changes: [
          {
            collection: 'inventory',
            key: target.id,
            before: target as unknown as Record<string, unknown>,
            after: null,
          },
        ],
      };
      if (
        commitDb(
          (prev) => ({ ...prev, inventory: prev.inventory.filter((i) => i.id !== id) }),
          deletion,
        )
      ) {
        get().pushToast({
          type: 'info',
          message: `Deleted "${target.name}".`,
          actionLabel: 'Undo',
          onAction: () => {
            const res = get().restoreDeletion(deletionId);
            if (res.ok) get().pushToast({ type: 'success', message: `Restored "${target.name}".` });
          },
        });
      }
    },

    addIncomingOrder: (input) => {
      const order: IncomingOrder = {
        ...input,
        id: createId('inc'),
        status: 'Arriving',
        createdAt: new Date().toISOString(),
      };
      commitDb((prev) => ({
        ...prev,
        incomingOrders: [order, ...prev.incomingOrders],
      }));
      return order;
    },

    updateIncomingOrder: (id, patch) => {
      commitDb((prev) => ({
        ...prev,
        incomingOrders: prev.incomingOrders.map((o) => (o.id === id ? { ...o, ...patch } : o)),
      }));
    },

    deleteIncomingOrder: (id) => {
      const target = get().db.incomingOrders.find((o) => o.id === id);
      if (!target) return;
      const deletionId = createId('del');
      const deletion: RecentDeletionEntry = {
        id: deletionId,
        type: 'Incoming order',
        title: target.name,
        at: new Date().toISOString(),
        changes: [
          {
            collection: 'incomingOrders',
            key: target.id,
            before: target as unknown as Record<string, unknown>,
            after: null,
          },
        ],
      };
      if (
        commitDb(
          (prev) => ({ ...prev, incomingOrders: prev.incomingOrders.filter((o) => o.id !== id) }),
          deletion,
        )
      ) {
        get().pushToast({
          type: 'info',
          message: `Removed incoming order "${target.name}".`,
          actionLabel: 'Undo',
          onAction: () => {
            get().restoreDeletion(deletionId);
          },
        });
      }
    },

    markIncomingArrived: (ids) => {
      const created: InventoryItem[] = [];
      const idSet = new Set(ids);
      const today = todayIso();
      commitDb((prev) => {
        let nextSkuCounter = allocateNextSku(prev).skuNumber;
        const newInventory: InventoryItem[] = [];
        const updatedIncoming = prev.incomingOrders.map((inc) => {
          if (!idSet.has(inc.id) || inc.status === 'Arrived') return inc;
          const skuNum = nextSkuCounter++;
          const newItem: InventoryItem = {
            id: createId('inv'),
            sku: String(skuNum),
            skuNumber: skuNum,
            name: inc.name,
            brand: inc.brand,
            category: inc.category,
            size: inc.size,
            colour: inc.colour,
            condition: inc.condition,
            source: inc.source,
            status: 'In stock',
            buyCost: inc.buyCost,
            targetPrice: inc.targetPrice,
            purchaseDate: inc.purchaseDate ?? today,
            arrivedAt: today,
            added: today,
            incomingOrderId: inc.id,
            listedPlatforms: [],
            notes: inc.notes,
          };
          newInventory.push(newItem);
          created.push(newItem);
          return { ...inc, status: 'Arrived' as const, arrivedAt: today, itemId: newItem.id };
        });

        const updatedBundles = prev.wholesaleBundles.map((bundle) => {
          if (!idSet.has(bundle.id) || bundle.status === 'Arrived') return bundle;
          const qty = Math.max(1, bundle.quantity);
          const totalPence = toPence(bundle.totalCost) ?? 0;
          const baseUnit = Math.floor(totalPence / qty);
          const remainder = totalPence - baseUnit * qty;
          const pieceIds: string[] = [];
          for (let i = 0; i < qty; i++) {
            const skuNum = nextSkuCounter++;
            const unitCost = fromPence(baseUnit + (i < remainder ? 1 : 0));
            const piece: InventoryItem = {
              id: createId('inv'),
              sku: String(skuNum),
              skuNumber: skuNum,
              name: `${bundle.name} · Piece ${i + 1}`,
              source: bundle.supplier || 'Wholesale',
              status: 'In stock',
              buyCost: unitCost,
              originalBuyCost: unitCost,
              targetPrice: null,
              purchaseDate: bundle.purchaseDate ?? today,
              arrivedAt: today,
              added: today,
              wholesaleBundleId: bundle.id,
              deliveryCheck: 'Ok',
              listedPlatforms: [],
            };
            newInventory.push(piece);
            created.push(piece);
            pieceIds.push(piece.id);
          }
          return {
            ...bundle,
            status: 'Arrived' as const,
            arrivedAt: today,
            itemIds: [...bundle.itemIds, ...pieceIds],
          };
        });

        return {
          ...prev,
          settings: {
            ...prev.settings,
            nextSku: nextSkuCounter,
            nextSaleSku: nextSkuCounter,
          },
          inventory: [...newInventory, ...prev.inventory],
          incomingOrders: updatedIncoming,
          wholesaleBundles: updatedBundles,
        };
      });
      if (created.length > 0) {
        get().pushToast({
          type: 'success',
          message: `Marked arrived: added ${created.length} stock ${created.length === 1 ? 'item' : 'items'} to Inventory.`,
        });
      }
      return created;
    },

    addWholesaleBundle: (input) => {
      const today = todayIso();
      const bundleId = createId('wb');
      const qty = Math.max(1, input.quantity);
      const totalPence = toPence(input.totalCost) ?? 0;
      const unitCost = fromPence(Math.round(totalPence / qty));

      const bundle: WholesaleBundle = {
        ...input,
        id: bundleId,
        quantity: qty,
        unitCost,
        itemIds: [],
        credits: [],
        createdAt: new Date().toISOString(),
      };

      commitDb((prev) => {
        let nextSkuCounter = allocateNextSku(prev).skuNumber;
        const createdPieces: InventoryItem[] = [];
        if (bundle.status === 'Arrived') {
          const baseUnit = Math.floor(totalPence / qty);
          const rem = totalPence - baseUnit * qty;
          for (let i = 0; i < qty; i++) {
            const skuNum = nextSkuCounter++;
            const pieceCost = fromPence(baseUnit + (i < rem ? 1 : 0));
            const piece: InventoryItem = {
              id: createId('inv'),
              sku: String(skuNum),
              skuNumber: skuNum,
              name: `${bundle.name} · Piece ${i + 1}`,
              source: bundle.supplier || 'Wholesale',
              status: 'In stock',
              buyCost: pieceCost,
              originalBuyCost: pieceCost,
              targetPrice: null,
              purchaseDate: bundle.purchaseDate ?? today,
              arrivedAt: bundle.arrivedAt ?? today,
              added: today,
              wholesaleBundleId: bundleId,
              deliveryCheck: 'Ok',
              listedPlatforms: [],
            };
            createdPieces.push(piece);
            bundle.itemIds.push(piece.id);
          }
        }
        return {
          ...prev,
          settings: {
            ...prev.settings,
            nextSku: nextSkuCounter,
            nextSaleSku: nextSkuCounter,
          },
          wholesaleBundles: [bundle, ...prev.wholesaleBundles],
          inventory: [...createdPieces, ...prev.inventory],
        };
      });
      return bundle;
    },

    updateWholesaleBundle: (id, patch) => {
      commitDb((prev) => ({
        ...prev,
        wholesaleBundles: prev.wholesaleBundles.map((b) => (b.id === id ? { ...b, ...patch } : b)),
      }));
    },

    deleteWholesaleBundle: (id) => {
      const target = get().db.wholesaleBundles.find((b) => b.id === id);
      if (!target) return;
      const deletionId = createId('del');
      const deletion: RecentDeletionEntry = {
        id: deletionId,
        type: 'Wholesale bundle',
        title: target.name,
        at: new Date().toISOString(),
        changes: [
          {
            collection: 'wholesaleBundles',
            key: target.id,
            before: target as unknown as Record<string, unknown>,
            after: null,
          },
        ],
      };
      if (
        commitDb(
          (prev) => ({
            ...prev,
            wholesaleBundles: prev.wholesaleBundles.filter((b) => b.id !== id),
          }),
          deletion,
        )
      ) {
        get().pushToast({
          type: 'info',
          message: `Deleted wholesale bundle "${target.name}".`,
          actionLabel: 'Undo',
          onAction: () => {
            get().restoreDeletion(deletionId);
          },
        });
      }
    },

    setWholesaleDeliveryCheck: (itemId, check) => {
      commitDb((prev) => ({
        ...prev,
        inventory: prev.inventory.map((item) => {
          if (item.id !== itemId) return item;
          const nextStatus =
            check === 'Damaged'
              ? 'Damaged'
              : check === 'Missing'
                ? 'Missing'
                : item.status === 'Damaged' || item.status === 'Missing'
                  ? 'In stock'
                  : item.status;
          return { ...item, deliveryCheck: check, status: nextStatus };
        }),
      }));
    },

    applyWholesaleCredit: (bundleId, amount, notes) => {
      const creditPence = toPence(amount);
      if (!creditPence || creditPence <= 0) return;
      commitDb((prev) => {
        const bundle = prev.wholesaleBundles.find((b) => b.id === bundleId);
        if (!bundle) return prev;
        const pieces = prev.inventory.filter(
          (item) => bundle.itemIds.includes(item.id) && item.buyCost !== null && item.buyCost > 0,
        );
        const totalBasisPence = pieces.reduce((sum, p) => sum + (toPence(p.buyCost) ?? 0), 0);
        const allocations: Array<{ itemId: string; amount: number }> = [];
        let remaining = Math.min(creditPence, totalBasisPence);
        const adjustmentByItem = new Map<string, number>();

        pieces.forEach((piece, idx) => {
          const piecePence = toPence(piece.buyCost) ?? 0;
          const share =
            idx === pieces.length - 1
              ? Math.min(remaining, piecePence)
              : Math.min(
                  remaining,
                  piecePence,
                  Math.round((creditPence * piecePence) / Math.max(1, totalBasisPence)),
                );
          remaining -= share;
          if (share > 0) {
            adjustmentByItem.set(piece.id, fromPence(piecePence - share));
            allocations.push({ itemId: piece.id, amount: fromPence(share) });
          }
        });

        const credit: WholesaleCredit = {
          id: createId('cred'),
          amount: fromPence(creditPence),
          date: todayIso(),
          notes,
          allocations,
        };

        return {
          ...prev,
          wholesaleBundles: prev.wholesaleBundles.map((b) =>
            b.id === bundleId
              ? {
                  ...b,
                  totalCost: fromPence(Math.max(0, (toPence(b.totalCost) ?? 0) - creditPence)),
                  credits: [...(b.credits ?? []), credit],
                }
              : b,
          ),
          inventory: prev.inventory.map((item) =>
            adjustmentByItem.has(item.id)
              ? { ...item, buyCost: adjustmentByItem.get(item.id)! }
              : item,
          ),
        };
      });
      get().pushToast({ type: 'success', message: `Applied £${amount.toFixed(2)} supplier credit.` });
    },

    addSaleOrder: (input) => {
      const current = get().db;
      const saleAlloc = allocateNextSaleNumber(current);
      const linkedItem = input.itemId
        ? current.inventory.find((i) => i.id === input.itemId)
        : undefined;

      // Cross-listing auto-delist checklist: find other platforms the item was listed on
      const otherPlatforms: ListingPlatform[] = linkedItem?.listedPlatforms
        ? linkedItem.listedPlatforms.filter((p) => p !== input.marketplace)
        : [];

      const order: SaleOrder = {
        ...input,
        id: createId('ord'),
        saleNumber: saleAlloc.saleNumber,
        sku: linkedItem?.sku ?? input.sku,
        skuNumber: linkedItem?.skuNumber ?? input.skuNumber,
        purchaseDate: input.purchaseDate ?? linkedItem?.purchaseDate ?? null,
        inventoryStatusBeforeSale: linkedItem?.status ?? null,
        delistRemainingPlatforms:
          input.delistRemainingPlatforms !== undefined
            ? input.delistRemainingPlatforms
            : otherPlatforms,
        createdAt: new Date().toISOString(),
      };

      commitDb((prev) => ({
        ...prev,
        settings: { ...prev.settings, nextSaleNumber: saleAlloc.next },
        orders: [order, ...prev.orders],
        inventory: linkedItem
          ? prev.inventory.map((i) =>
              i.id === linkedItem.id
                ? { ...i, status: isRefundedOrder(order) ? 'Returned' : 'Sold' }
                : i,
            )
          : prev.inventory,
      }));
      return order;
    },

    updateSaleOrder: (id, patch) => {
      commitDb((prev) => {
        const existing = prev.orders.find((o) => o.id === id);
        if (!existing) return prev;
        const updated: SaleOrder = { ...existing, ...patch };
        return {
          ...prev,
          orders: prev.orders.map((o) => (o.id === id ? updated : o)),
          inventory: updated.itemId
            ? prev.inventory.map((i) =>
                i.id === updated.itemId
                  ? { ...i, status: isRefundedOrder(updated) ? 'Returned' : 'Sold' }
                  : i,
              )
            : prev.inventory,
        };
      });
    },

    deleteSaleOrder: (id) => {
      const target = get().db.orders.find((o) => o.id === id);
      if (!target) return;
      const linkedItem = target.itemId
        ? get().db.inventory.find((i) => i.id === target.itemId)
        : undefined;
      const deletionId = createId('del');
      const deletion: RecentDeletionEntry = {
        id: deletionId,
        type: 'Sale',
        title: `${target.itemName}${target.saleNumber ? ` (Sale #${target.saleNumber})` : ''}`,
        at: new Date().toISOString(),
        changes: [
          {
            collection: 'orders',
            key: target.id,
            before: target as unknown as Record<string, unknown>,
            after: null,
          },
        ],
      };

      if (
        commitDb(
          (prev) => ({
            ...prev,
            orders: prev.orders.filter((o) => o.id !== id),
            inventory: linkedItem
              ? prev.inventory.map((i) =>
                  i.id === linkedItem.id
                    ? { ...i, status: target.inventoryStatusBeforeSale ?? 'Listed' }
                    : i,
                )
              : prev.inventory,
          }),
          deletion,
        )
      ) {
        get().pushToast({
          type: 'info',
          message: `Deleted sale "${target.itemName}".`,
          actionLabel: 'Undo',
          onAction: () => {
            const res = get().restoreDeletion(deletionId);
            if (res.ok) get().pushToast({ type: 'success', message: `Restored sale "${target.itemName}".` });
          },
        });
      }
    },

    markSaleDispatched: (orderId) => {
      const today = todayIso();
      commitDb((prev) => ({
        ...prev,
        orders: prev.orders.map((o) =>
          o.id === orderId
            ? {
                ...o,
                dispatchStatus: 'Dispatched',
                dispatchedAt: today,
                status: o.status === 'Awaiting dispatch' ? 'Dispatched' : o.status,
              }
            : o,
        ),
      }));
      get().pushToast({ type: 'success', message: 'Marked sale dispatched.' });
    },

    confirmPayouts: (entries) => {
      if (!entries.length) return;
      const today = todayIso();
      const map = new Map(entries.map((e) => [e.orderId, e]));
      commitDb((prev) => ({
        ...prev,
        orders: prev.orders.map((o) => {
          const hit = map.get(o.id);
          if (!hit) return o;
          return {
            ...o,
            payoutStatus: 'Received',
            payoutDate: hit.payoutDate ?? today,
            completedDate: o.completedDate ?? hit.payoutDate ?? today,
            status: o.status === 'Awaiting completion' || o.status === 'Paid' ? 'Completed' : o.status,
            payoutAmount: hit.payoutAmount !== undefined ? hit.payoutAmount : o.payoutAmount,
            payoutAmountType:
              hit.payoutAmount !== undefined && hit.payoutAmount !== null
                ? 'actual'
                : (o.payoutAmountType ?? 'estimated'),
          };
        }),
      }));
      get().pushToast({
        type: 'success',
        message: `Confirmed ${entries.length} ${entries.length === 1 ? 'payout' : 'payouts'} received.`,
      });
    },

    markReturnArrived: (orderId) => {
      const today = todayIso();
      commitDb((prev) => {
        const order = prev.orders.find((o) => o.id === orderId);
        if (!order) return prev;
        return {
          ...prev,
          orders: prev.orders.map((o) =>
            o.id === orderId
              ? { ...o, returnReceivedAt: today, returnDisposition: 'Restocked' }
              : o,
          ),
          inventory: order.itemId
            ? prev.inventory.map((i) =>
                i.id === order.itemId
                  ? { ...i, status: 'In stock', arrivedAt: today }
                  : i,
              )
            : prev.inventory,
        };
      });
      get().pushToast({ type: 'success', message: 'Returned item marked arrived and restocked.' });
    },

    markPlatformDelisted: (orderId, platform) => {
      commitDb((prev) => ({
        ...prev,
        orders: prev.orders.map((o) =>
          o.id === orderId
            ? {
                ...o,
                delistRemainingPlatforms: (o.delistRemainingPlatforms ?? []).filter(
                  (p) => p !== platform,
                ),
              }
            : o,
        ),
      }));
    },

    addBuyerBundle: (input) => {
      const current = get().db;
      const saleAlloc = allocateNextSaleNumber(current);
      const bundleId = createId('buy');
      const buyerOrder: BuyerOrder = {
        id: bundleId,
        saleNumber: saleAlloc.saleNumber,
        marketplace: input.marketplace,
        date: input.date,
        ref: input.ref,
        bumpUsed: input.bumpUsed,
        totals: {
          gross: input.totalSale,
          fees: input.fees,
          postage: input.postage,
          bumpCost: input.bumpCost,
        },
        createdAt: new Date().toISOString(),
      };

      const totalPence = Math.max(1, toPence(input.totalSale) ?? 1);
      const feePence = toPence(input.fees) ?? 0;
      const postPence = toPence(input.postage) ?? 0;
      const bumpPence = toPence(input.bumpCost) ?? 0;
      let remFee = feePence;
      let remPost = postPence;
      let remBump = bumpPence;

      const lines: SaleOrder[] = input.items.map((line, idx) => {
        const linePence = toPence(line.saleShare) ?? 0;
        const isLast = idx === input.items.length - 1;
        const lineFee = isLast ? remFee : Math.round((feePence * linePence) / totalPence);
        const linePost = isLast ? remPost : Math.round((postPence * linePence) / totalPence);
        const lineBump = isLast ? remBump : Math.round((bumpPence * linePence) / totalPence);
        remFee -= lineFee;
        remPost -= linePost;
        remBump -= lineBump;

        const inv = line.itemId ? current.inventory.find((i) => i.id === line.itemId) : undefined;
        const otherPlatforms: ListingPlatform[] = inv?.listedPlatforms
          ? inv.listedPlatforms.filter((p) => p !== input.marketplace)
          : [];

        return {
          id: createId('ord'),
          saleNumber: saleAlloc.saleNumber,
          buyerOrderId: bundleId,
          sku: inv?.sku,
          skuNumber: inv?.skuNumber,
          itemId: line.itemId ?? null,
          itemName: line.itemName,
          marketplace: input.marketplace,
          date: input.date,
          purchaseDate: inv?.purchaseDate ?? null,
          sale: fromPence(linePence),
          cost: line.cost,
          fees: fromPence(lineFee),
          postage: fromPence(linePost),
          bumpUsed: Boolean(input.bumpUsed),
          bumpCost: fromPence(lineBump),
          status: 'Awaiting dispatch',
          payoutStatus: 'Pending',
          dispatchStatus: 'Awaiting dispatch',
          delistRemainingPlatforms: otherPlatforms,
          ref: input.ref,
          createdAt: new Date().toISOString(),
        };
      });

      const soldIds = new Set(lines.map((l) => l.itemId).filter((x): x is string => Boolean(x)));
      commitDb((prev) => ({
        ...prev,
        settings: { ...prev.settings, nextSaleNumber: saleAlloc.next },
        buyerOrders: [buyerOrder, ...prev.buyerOrders],
        orders: [...lines, ...prev.orders],
        inventory: prev.inventory.map((i) => (soldIds.has(i.id) ? { ...i, status: 'Sold' } : i)),
      }));
      get().pushToast({
        type: 'success',
        message: `Recorded buyer bundle Sale #${saleAlloc.saleNumber} (${lines.length} items).`,
      });
      return buyerOrder;
    },

    setProductGroupOverride: (sourceKey, groupName) => {
      commitDb((prev) => ({
        ...prev,
        settings: {
          ...prev.settings,
          productGroupMappings: {
            ...(prev.settings.productGroupMappings ?? {}),
            [sourceKey]: groupName.trim(),
          },
        },
      }));
    },

    addListingDraft: (input) => {
      const draft: ListingDraft = { ...input, id: createId('drf') };
      commitDb((prev) => ({ ...prev, drafts: [draft, ...prev.drafts] }));
      return draft;
    },

    updateListingDraft: (id, patch) => {
      commitDb((prev) => ({
        ...prev,
        drafts: prev.drafts.map((d) => (d.id === id ? { ...d, ...patch } : d)),
      }));
    },

    deleteListingDraft: (id) => {
      const target = get().db.drafts.find((d) => d.id === id);
      if (!target) return;
      const deletionId = createId('del');
      const deletion: RecentDeletionEntry = {
        id: deletionId,
        type: 'Listing draft',
        title: target.title || 'Untitled draft',
        at: new Date().toISOString(),
        changes: [
          {
            collection: 'drafts',
            key: target.id,
            before: target as unknown as Record<string, unknown>,
            after: null,
          },
        ],
      };
      if (
        commitDb(
          (prev) => ({ ...prev, drafts: prev.drafts.filter((d) => d.id !== id) }),
          deletion,
        )
      ) {
        get().pushToast({
          type: 'info',
          message: `Deleted draft "${target.title || 'Untitled'}".`,
          actionLabel: 'Undo',
          onAction: () => {
            get().restoreDeletion(deletionId);
          },
        });
      }
    },

    markDraftListed: (draftId) => {
      const today = todayIso();
      commitDb((prev) => {
        const draft = prev.drafts.find((d) => d.id === draftId);
        if (!draft) return prev;
        const platformsToAdd: ListingPlatform[] =
          draft.marketplace === 'Both'
            ? ['Vinted', 'eBay']
            : draft.marketplace === 'Vinted' ||
                draft.marketplace === 'eBay' ||
                draft.marketplace === 'Facebook Marketplace'
              ? [draft.marketplace]
              : [];

        return {
          ...prev,
          drafts: prev.drafts.map((d) => (d.id === draftId ? { ...d, status: 'Listed' } : d)),
          inventory: draft.inventoryItemId
            ? prev.inventory.map((item) => {
                if (item.id !== draft.inventoryItemId) return item;
                const merged = [...new Set([...(item.listedPlatforms ?? []), ...platformsToAdd])];
                return {
                  ...item,
                  status: item.status === 'In stock' ? 'Listed' : item.status,
                  firstListedAt: item.firstListedAt ?? today,
                  listedAt: today,
                  listedPlatforms: merged,
                  targetPrice: item.targetPrice ?? draft.price,
                };
              })
            : prev.inventory,
        };
      });
      get().pushToast({ type: 'success', message: 'Draft marked listed & synced with Inventory.' });
    },

    addExpense: (input) => {
      const expense: ExpenseRecord = { ...input, id: createId('exp') };
      commitDb((prev) => ({ ...prev, expenses: [expense, ...prev.expenses] }));
      return expense;
    },

    updateExpense: (id, patch) => {
      commitDb((prev) => ({
        ...prev,
        expenses: prev.expenses.map((e) => (e.id === id ? { ...e, ...patch } : e)),
      }));
    },

    deleteExpense: (id) => {
      const target = get().db.expenses.find((e) => e.id === id);
      if (!target) return;
      const deletionId = createId('del');
      const deletion: RecentDeletionEntry = {
        id: deletionId,
        type: 'Expense',
        title: target.name,
        at: new Date().toISOString(),
        changes: [
          {
            collection: 'expenses',
            key: target.id,
            before: target as unknown as Record<string, unknown>,
            after: null,
          },
        ],
      };
      if (
        commitDb(
          (prev) => ({ ...prev, expenses: prev.expenses.filter((e) => e.id !== id) }),
          deletion,
        )
      ) {
        get().pushToast({
          type: 'info',
          message: `Deleted expense "${target.name}".`,
          actionLabel: 'Undo',
          onAction: () => {
            get().restoreDeletion(deletionId);
          },
        });
      }
    },

    addRecurringExpense: (input) => {
      const tpl: RecurringExpenseTemplate = { ...input, id: createId('rec') };
      commitDb((prev) => ({
        ...prev,
        settings: {
          ...prev.settings,
          recurringExpenses: [tpl, ...(prev.settings.recurringExpenses ?? [])],
        },
      }));
      get().pushToast({ type: 'success', message: `Added recurring expense "${tpl.name}".` });
    },

    toggleRecurringExpense: (id) => {
      commitDb((prev) => ({
        ...prev,
        settings: {
          ...prev.settings,
          recurringExpenses: (prev.settings.recurringExpenses ?? []).map((t) =>
            t.id === id ? { ...t, active: !t.active } : t,
          ),
        },
      }));
    },

    deleteRecurringExpense: (id) => {
      commitDb((prev) => ({
        ...prev,
        settings: {
          ...prev.settings,
          recurringExpenses: (prev.settings.recurringExpenses ?? []).filter((t) => t.id !== id),
        },
      }));
    },

    logDueRecurringExpenses: (monthIso = todayIso().slice(0, 7)) => {
      let createdCount = 0;
      commitDb((prev) => {
        const templates = prev.settings.recurringExpenses ?? [];
        const newExpenses: ExpenseRecord[] = [];
        const updatedTemplates = templates.map((tpl) => {
          if (!tpl.active || tpl.lastAppliedMonth === monthIso) return tpl;
          const day = String(Math.min(28, Math.max(1, tpl.dayOfMonth))).padStart(2, '0');
          newExpenses.push({
            id: createId('exp'),
            date: `${monthIso}-${day}`,
            name: tpl.name,
            category: tpl.category,
            amount: tpl.amount,
            notes: tpl.notes ? `${tpl.notes} (Recurring)` : 'Recurring monthly expense',
            recurringTemplateId: tpl.id,
          });
          createdCount++;
          return { ...tpl, lastAppliedMonth: monthIso };
        });
        if (!newExpenses.length) return prev;
        return {
          ...prev,
          settings: { ...prev.settings, recurringExpenses: updatedTemplates },
          expenses: [...newExpenses, ...prev.expenses],
        };
      });
      if (createdCount > 0) {
        get().pushToast({
          type: 'success',
          message: `Logged ${createdCount} recurring monthly ${createdCount === 1 ? 'expense' : 'expenses'} for ${monthIso}.`,
        });
      }
      return createdCount;
    },

    addShippingLabel: (input) => {
      const label: ShippingLabelRecord = {
        ...input,
        id: createId('lbl'),
        receivedAt: new Date().toISOString(),
      };
      commitDb((prev) => ({
        ...prev,
        shippingLabels: [label, ...(prev.shippingLabels ?? [])],
      }));
      return label;
    },

    linkShippingLabel: (labelId, saleKey) => {
      commitDb((prev) => ({
        ...prev,
        shippingLabels: (prev.shippingLabels ?? []).map((l) =>
          l.id === labelId ? { ...l, saleKey, matchedByName: false } : l,
        ),
      }));
      get().pushToast({ type: 'success', message: 'Linked shipping label to sale.' });
    },

    markShippingLabelRead: (labelId) => {
      commitDb((prev) => ({
        ...prev,
        shippingLabels: (prev.shippingLabels ?? []).map((l) =>
          l.id === labelId ? { ...l, read: true } : l,
        ),
      }));
    },

    deleteShippingLabel: (labelId) => {
      commitDb((prev) => ({
        ...prev,
        shippingLabels: (prev.shippingLabels ?? []).filter((l) => l.id !== labelId),
      }));
      get().pushToast({ type: 'info', message: 'Shipping label removed.' });
    },

    markLabelsUsedAndDispatched: (labelIds) => {
      const idSet = new Set(labelIds);
      const nowIso = new Date().toISOString();
      const today = todayIso();
      let dispatchedCount = 0;

      commitDb((prev) => {
        const labels = prev.shippingLabels ?? [];
        const matchedSaleIds = new Set<string>();
        const matchedBundleIds = new Set<string>();

        const nextLabels = labels.map((l) => {
          if (!idSet.has(l.id)) return l;
          if (l.saleKey?.startsWith('sale:')) matchedSaleIds.add(l.saleKey.slice(5));
          if (l.saleKey?.startsWith('bundle:')) matchedBundleIds.add(l.saleKey.slice(7));
          return { ...l, usedAt: nowIso, read: true };
        });

        const nextOrders = prev.orders.map((o) => {
          const hit =
            matchedSaleIds.has(o.id) || (o.buyerOrderId && matchedBundleIds.has(o.buyerOrderId));
          if (!hit) return o;
          dispatchedCount++;
          return {
            ...o,
            dispatchStatus: 'Dispatched' as const,
            dispatchedAt: o.dispatchedAt ?? today,
            status: o.status === 'Awaiting dispatch' ? ('Dispatched' as const) : o.status,
          };
        });

        return {
          ...prev,
          shippingLabels: nextLabels,
          orders: nextOrders,
        };
      });

      get().pushToast({
        type: 'success',
        message:
          dispatchedCount > 0
            ? `Marked label used & ${dispatchedCount} linked ${dispatchedCount === 1 ? 'sale' : 'sales'} dispatched.`
            : 'Marked shipping label used.',
      });
      return dispatchedCount;
    },

    restoreDeletion: (entryId) => {
      const current = get().db;
      const entries = current.settings.recentDeletions ?? [];
      const entry = entries.find((e) => e.id === entryId);
      if (!entry) return { ok: false, error: 'Deletion record not found.' };

      const restored = structuredClone(current);
      for (const change of entry.changes) {
        const list = restored[change.collection] as unknown as Array<Record<string, unknown>>;
        if (!Array.isArray(list)) continue;
        if (change.before && change.after === null) {
          if (list.some((r) => r.id === change.key)) {
            return { ok: false, error: 'A record with this ID already exists.' };
          }
          list.unshift(structuredClone(change.before));
        }
      }
      restored.settings.recentDeletions = entries.filter((e) => e.id !== entryId);
      if (!persistDatabase(restored)) {
        return { ok: false, error: 'Could not save restored record.' };
      }
      set({ db: restored });
      return { ok: true };
    },
  };
});
