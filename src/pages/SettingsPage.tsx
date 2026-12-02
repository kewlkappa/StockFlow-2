import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { useLocation } from 'react-router-dom';
import {
  Check,
  Database,
  Download,
  FileJson,
  Moon,
  RotateCcw,
  Save,
  ShieldCheck,
  Sparkles,
  Sun,
  Target,
  Trash2,
  Upload,
} from 'lucide-react';
import { ConfirmModal } from '@/components/ui/ConfirmModal';
import { StatusPill } from '@/components/ui/StatusPill';
import { triggerFileDownload } from '@/lib/csv';
import { formatUkDate, todayIso } from '@/lib/dates';
import {
  DEFAULT_VINTED_WRITING_EXAMPLES,
  DEFAULT_VINTED_WRITING_INSTRUCTIONS,
  collectReferencedPhotoIds,
  parseAndMigrateBackup,
} from '@/lib/migration';
import {
  calcNetSaleRevenuePence,
  formatGBP,
  fromPence,
  isCompletedSale,
  isRefundedOrder,
} from '@/lib/money';
import { blobToDataUrl, decodeBackupDataUrl, getPhoto, savePhoto } from '@/lib/photoDb';
import { useStockFlowStore } from '@/store/useStockFlowStore';
import type {
  BackupListingImage,
  StockFlowBackupV2,
  StockFlowDatabase,
} from '@/types/domain';

interface PendingBackupImport {
  version: 1 | 2;
  data: StockFlowDatabase;
  listingImages: BackupListingImage[];
  fileName: string;
}

export function SettingsPage() {
  const db = useStockFlowStore((s) => s.db);
  const theme = useStockFlowStore((s) => s.theme);
  const setTheme = useStockFlowStore((s) => s.setTheme);
  const updateSettings = useStockFlowStore((s) => s.updateSettings);
  const replaceDatabase = useStockFlowStore((s) => s.replaceDatabase);
  const loadSampleData = useStockFlowStore((s) => s.loadSampleData);
  const resetAllData = useStockFlowStore((s) => s.resetAllData);
  const restoreDeletion = useStockFlowStore((s) => s.restoreDeletion);
  const pushToast = useStockFlowStore((s) => s.pushToast);

  // Personal Goal local form state
  const [goalTitle, setGoalTitle] = useState(db.settings.personalGoal.title);
  const [goalTarget, setGoalTarget] = useState(String(db.settings.personalGoal.targetAmount));
  const [goalDeadline, setGoalDeadline] = useState(db.settings.personalGoal.deadlineDate);

  // Business & SKU settings
  const [businessName, setBusinessName] = useState(db.settings.businessName);
  const [nextSku, setNextSku] = useState(String(db.settings.nextSku));

  // eBay UK defaults
  const [ebayPostalCode, setEbayPostalCode] = useState(db.settings.ebayPostalCode ?? '');
  const [ebayFulfillmentPolicyId, setEbayFulfillmentPolicyId] = useState(
    db.settings.ebayFulfillmentPolicyId ?? '',
  );
  const [ebayPaymentPolicyId, setEbayPaymentPolicyId] = useState(
    db.settings.ebayPaymentPolicyId ?? '',
  );
  const [ebayReturnPolicyId, setEbayReturnPolicyId] = useState(
    db.settings.ebayReturnPolicyId ?? '',
  );

  // Vinted Writing Profile
  const [vintedInstructions, setVintedInstructions] = useState(
    db.settings.vintedWritingInstructions,
  );
  const [vintedExamples, setVintedExamples] = useState(db.settings.vintedWritingExamples);

  const location = useLocation();
  const goalSectionRef = useRef<HTMLElement | null>(null);

  // Backup & Demo Data modals
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [exportingBackup, setExportingBackup] = useState(false);
  const [pendingImport, setPendingImport] = useState<PendingBackupImport | null>(null);
  const [sampleConfirmOpen, setSampleConfirmOpen] = useState(false);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);

  useEffect(() => {
    if (location.hash === '#personal-goal' && goalSectionRef.current) {
      goalSectionRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [location.hash]);

  // Sync local form fields whenever db.settings is replaced (e.g. backup import or sample data)
  useEffect(() => {
    setGoalTitle(db.settings.personalGoal.title);
    setGoalTarget(String(db.settings.personalGoal.targetAmount));
    setGoalDeadline(db.settings.personalGoal.deadlineDate);
    setBusinessName(db.settings.businessName);
    setNextSku(String(db.settings.nextSku));
    setEbayPostalCode(db.settings.ebayPostalCode ?? '');
    setEbayFulfillmentPolicyId(db.settings.ebayFulfillmentPolicyId ?? '');
    setEbayPaymentPolicyId(db.settings.ebayPaymentPolicyId ?? '');
    setEbayReturnPolicyId(db.settings.ebayReturnPolicyId ?? '');
    setVintedInstructions(db.settings.vintedWritingInstructions);
    setVintedExamples(db.settings.vintedWritingExamples);
  }, [db.settings]);

  const totalCompletedRevenue = useMemo(() => {
    const pence = db.orders
      .filter((o) => isCompletedSale(o) && !isRefundedOrder(o))
      .reduce((sum, o) => sum + calcNetSaleRevenuePence(o), 0);
    return fromPence(pence);
  }, [db.orders]);

  const goalPct = useMemo(() => {
    const targetNum = Number(goalTarget);
    if (!Number.isFinite(targetNum) || targetNum <= 0) return 0;
    return Math.min(100, Math.round((totalCompletedRevenue / targetNum) * 1000) / 10);
  }, [totalCompletedRevenue, goalTarget]);

  const handleSaveGoal = () => {
    const targetNum = Number(goalTarget);
    if (!Number.isFinite(targetNum) || targetNum <= 0) {
      pushToast({ type: 'warning', message: 'Enter a revenue goal target above £0.' });
      return;
    }
    const ok = updateSettings({
      personalGoal: {
        title: goalTitle.trim() || 'Personal revenue goal',
        targetAmount: Math.round(targetNum * 100) / 100,
        deadlineDate: goalDeadline || '2027-07-10',
      },
    });
    if (ok) pushToast({ type: 'success', message: 'Updated personal revenue goal.' });
  };

  const handleSaveBusiness = () => {
    const parsedSku = Math.max(1, Math.floor(Number(nextSku) || 1));
    const ok = updateSettings({
      businessName: businessName.trim() || 'My Reselling Business',
      nextSku: parsedSku,
      nextSaleSku: Math.max(parsedSku, db.settings.nextSaleSku),
    });
    if (ok) pushToast({ type: 'success', message: 'Saved business & SKU settings.' });
  };

  const handleSaveEbayDefaults = () => {
    const ok = updateSettings({
      ebayPostalCode: ebayPostalCode.trim().toUpperCase(),
      ebayFulfillmentPolicyId: ebayFulfillmentPolicyId.trim(),
      ebayPaymentPolicyId: ebayPaymentPolicyId.trim(),
      ebayReturnPolicyId: ebayReturnPolicyId.trim(),
    });
    if (ok) pushToast({ type: 'success', message: 'Saved eBay UK seller defaults.' });
  };

  const handleSaveVintedProfile = () => {
    const ok = updateSettings({
      vintedWritingInstructions: vintedInstructions,
      vintedWritingExamples: vintedExamples,
    });
    if (ok) pushToast({ type: 'success', message: 'Saved Vinted writing profile.' });
  };

  const handleResetVintedProfile = () => {
    setVintedInstructions(DEFAULT_VINTED_WRITING_INSTRUCTIONS);
    setVintedExamples(DEFAULT_VINTED_WRITING_EXAMPLES);
    updateSettings({
      vintedWritingInstructions: DEFAULT_VINTED_WRITING_INSTRUCTIONS,
      vintedWritingExamples: DEFAULT_VINTED_WRITING_EXAMPLES,
    });
    pushToast({ type: 'info', message: 'Reset Vinted writing profile to UK defaults.' });
  };

  const handleExportBackupV2 = async () => {
    setExportingBackup(true);
    try {
      const referencedIds = collectReferencedPhotoIds(db);
      const listingImages: BackupListingImage[] = [];
      for (const photoId of referencedIds) {
        const record = await getPhoto(photoId);
        if (!record?.blob) continue;
        const dataUrl = await blobToDataUrl(record.blob);
        listingImages.push({
          id: photoId,
          name: record.name,
          addedAt: record.addedAt,
          dataUrl,
        });
      }

      const payload: StockFlowBackupV2 = {
        format: 'stockflow-backup',
        version: 2,
        exportedAt: new Date().toISOString(),
        data: db,
        listingImages,
      };

      triggerFileDownload(
        `stockflow-backup-v2-${todayIso()}.json`,
        JSON.stringify(payload, null, 2),
        'application/json;charset=utf-8',
      );
      pushToast({
        type: 'success',
        message: `Downloaded JSON v2 backup (${listingImages.length} ${listingImages.length === 1 ? 'photo' : 'photos'} embedded).`,
      });
    } catch {
      pushToast({ type: 'error', message: 'Could not build JSON backup file.' });
    } finally {
      setExportingBackup(false);
    }
  };

  const handleSelectBackupFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    try {
      const text = await file.text();
      const raw: unknown = JSON.parse(text);
      const parsed = parseAndMigrateBackup(raw);
      if (!parsed.ok) {
        pushToast({ type: 'error', message: parsed.error });
        return;
      }
      setPendingImport({
        version: parsed.version,
        data: parsed.data,
        listingImages: parsed.listingImages,
        fileName: file.name,
      });
    } catch {
      pushToast({
        type: 'error',
        message: 'Could not read that file. Please choose a valid StockFlow v1 or v2 JSON backup.',
      });
    }
  };

  const handleConfirmBackupImport = async () => {
    if (!pendingImport) return;
    const { data, listingImages, version } = pendingImport;
    let restoredPhotos = 0;

    for (const img of listingImages) {
      const decoded = decodeBackupDataUrl(img.dataUrl);
      if (!decoded) continue;
      try {
        await savePhoto(img.id, {
          blob: decoded.blob,
          name: img.name ?? `${img.id}.jpg`,
          type: decoded.type,
          addedAt: img.addedAt ?? new Date().toISOString(),
        });
        restoredPhotos++;
      } catch {
        // continue restoring remaining photos
      }
    }

    if (
      replaceDatabase(
        data,
        `Imported StockFlow v${version} backup (${data.inventory.length} items, ${data.orders.length} sales${restoredPhotos > 0 ? `, ${restoredPhotos} photos` : ''}).`,
      )
    ) {
      setPendingImport(null);
    }
  };

  const recentDeletions = db.settings.recentDeletions ?? [];
  const [ageWatch, ageStale] = db.settings.inventoryAgeThresholds ?? [14, 28];

  return (
    <div className="space-y-6">
      <div>
        <p className="sf-eyebrow">Workspace Preferences &amp; Data Safety</p>
        <p className="mt-1 text-sm" style={{ color: 'var(--sf-muted)' }}>
          Configure your personal revenue milestone, PaperFlow theme, eBay UK defaults, and JSON backups.
        </p>
      </div>

      {/* 1. Personal Revenue Goal Editor */}
      <section id="personal-goal" ref={goalSectionRef} className="sf-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div
              className="flex h-10 w-10 items-center justify-center rounded-xl border"
              style={{
                background: 'var(--sf-accent-tint)',
                borderColor: 'var(--sf-line-active)',
                color: 'var(--sf-accent)',
              }}
            >
              <Target size={19} />
            </div>
            <div>
              <h2 className="text-base font-bold">Personal Revenue Goal</h2>
              <p className="text-xs" style={{ color: 'var(--sf-muted)' }}>
                Shown on your Overview dashboard. Currently at{' '}
                <span className="sf-mono font-semibold">{formatGBP(totalCompletedRevenue)}</span> (
                <span className="sf-mono font-semibold">{goalPct}%</span>).
              </p>
            </div>
          </div>
          <StatusPill tone="accent">Deadline {formatUkDate(goalDeadline)}</StatusPill>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-12">
          <div className="md:col-span-5">
            <label className="sf-label" htmlFor="goal-title">
              Goal title
            </label>
            <input
              id="goal-title"
              type="text"
              value={goalTitle}
              onChange={(e) => setGoalTitle(e.target.value)}
              className="sf-input"
            />
          </div>
          <div className="md:col-span-3">
            <label className="sf-label" htmlFor="goal-target">
              Target amount (£)
            </label>
            <input
              id="goal-target"
              type="number"
              step="100"
              min="1"
              value={goalTarget}
              onChange={(e) => setGoalTarget(e.target.value)}
              className="sf-input sf-mono font-bold"
            />
          </div>
          <div className="md:col-span-2">
            <label className="sf-label" htmlFor="goal-deadline">
              Deadline date
            </label>
            <input
              id="goal-deadline"
              type="date"
              value={goalDeadline}
              onChange={(e) => setGoalDeadline(e.target.value)}
              className="sf-input"
            />
          </div>
          <div className="flex items-end md:col-span-2">
            <button type="button" onClick={handleSaveGoal} className="sf-btn sf-btn-primary w-full">
              <Save size={15} />
              <span>Save goal</span>
            </button>
          </div>
        </div>
      </section>

      {/* 2. Appearance & Business Settings */}
      <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="sf-card p-5">
          <h2 className="text-base font-bold">Appearance</h2>
          <p className="mt-0.5 text-xs" style={{ color: 'var(--sf-muted)' }}>
            Choose your PaperFlow Atelier tactile palette.
          </p>

          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => setTheme('paper')}
              aria-pressed={theme === 'paper'}
              className="flex flex-col items-start gap-2 rounded-2xl border p-4 text-left transition"
              style={{
                background: '#fdfbf7',
                color: '#221d18',
                borderColor: theme === 'paper' ? '#aa4208' : '#e2d9cb',
                boxShadow: theme === 'paper' ? '0 0 0 2px rgba(170, 66, 8, 0.22)' : undefined,
              }}
            >
              <div className="flex w-full items-center justify-between">
                <Sun size={18} style={{ color: '#aa4208' }} />
                {theme === 'paper' && (
                  <span
                    className="flex h-5 w-5 items-center justify-center rounded-full"
                    style={{ background: '#aa4208', color: '#fff' }}
                  >
                    <Check size={12} />
                  </span>
                )}
              </div>
              <div className="text-sm font-bold">Warm Paper</div>
              <div className="text-xs" style={{ color: '#665c52' }}>
                Crisp linen light mode with terracotta ink accents.
              </div>
            </button>

            <button
              type="button"
              onClick={() => setTheme('dark')}
              aria-pressed={theme === 'dark'}
              className="flex flex-col items-start gap-2 rounded-2xl border p-4 text-left transition"
              style={{
                background: '#241d18',
                color: '#f3eae2',
                borderColor: theme === 'dark' ? '#f4b181' : '#46382e',
                boxShadow: theme === 'dark' ? '0 0 0 2px rgba(244, 177, 129, 0.25)' : undefined,
              }}
            >
              <div className="flex w-full items-center justify-between">
                <Moon size={18} style={{ color: '#f4b181' }} />
                {theme === 'dark' && (
                  <span
                    className="flex h-5 w-5 items-center justify-center rounded-full"
                    style={{ background: '#f4b181', color: '#1e130b' }}
                  >
                    <Check size={12} />
                  </span>
                )}
              </div>
              <div className="text-sm font-bold">Warm Espresso</div>
              <div className="text-xs" style={{ color: '#c2b0a0' }}>
                Low-glare walnut espresso dark mode for late-night listing.
              </div>
            </button>
          </div>
        </div>

        <div className="sf-card p-5">
          <h2 className="text-base font-bold">Business &amp; SKU Defaults</h2>
          <p className="mt-0.5 text-xs" style={{ color: 'var(--sf-muted)' }}>
            Manage your workspace identity, internal bag/SKU counter, and ageing thresholds.
          </p>

          <div className="mt-4 space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="sf-label" htmlFor="biz-name">
                  Business name
                </label>
                <input
                  id="biz-name"
                  type="text"
                  value={businessName}
                  onChange={(e) => setBusinessName(e.target.value)}
                  className="sf-input"
                />
              </div>
              <div>
                <label className="sf-label" htmlFor="next-sku">
                  Next internal SKU #
                </label>
                <input
                  id="next-sku"
                  type="number"
                  min="1"
                  step="1"
                  value={nextSku}
                  onChange={(e) => setNextSku(e.target.value)}
                  className="sf-input sf-mono"
                />
              </div>
            </div>

            <div
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs"
              style={{ borderColor: 'var(--sf-line)', background: 'var(--sf-panel-dim)' }}
            >
              <span className="font-semibold">Inventory age thresholds</span>
              <span className="sf-mono font-bold" style={{ color: 'var(--sf-accent)' }}>
                {ageWatch}d / {ageStale}d
              </span>
              <span className="w-full text-[11px]" style={{ color: 'var(--sf-muted)' }}>
                Fresh (&lt;{ageWatch}d) · Watch ({ageWatch}–{ageStale - 1}d) · Stale ({ageStale}d+)
              </span>
            </div>

            <div className="flex justify-end">
              <button type="button" onClick={handleSaveBusiness} className="sf-btn sf-btn-primary">
                <Save size={15} />
                <span>Save business settings</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* 3. eBay UK Seller Defaults */}
      <section className="sf-card p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h2 className="text-base font-bold">eBay UK Seller Defaults</h2>
            <p className="mt-0.5 text-xs" style={{ color: 'var(--sf-muted)' }}>
              Used by the Listing Studio eBay UK Readiness Checklist and prepared for direct publishing.
            </p>
          </div>
          <div
            className="flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold"
            style={{
              background: 'var(--sf-ebay-tint)',
              borderColor: 'var(--sf-info-line)',
              color: 'var(--sf-ebay)',
            }}
          >
            <ShieldCheck size={15} />
            <span>eBay OAuth connects in backend deployment (Local draft mode)</span>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="sf-label" htmlFor="ebay-postcode">
              Item location UK postcode
            </label>
            <input
              id="ebay-postcode"
              type="text"
              value={ebayPostalCode}
              onChange={(e) => setEbayPostalCode(e.target.value)}
              placeholder="e.g. M1 4BT"
              className="sf-input sf-mono uppercase"
            />
          </div>
          <div>
            <label className="sf-label" htmlFor="ebay-fulfillment">
              Postage policy ID
            </label>
            <input
              id="ebay-fulfillment"
              type="text"
              value={ebayFulfillmentPolicyId}
              onChange={(e) => setEbayFulfillmentPolicyId(e.target.value)}
              placeholder="e.g. 24019283011"
              className="sf-input sf-mono"
            />
          </div>
          <div>
            <label className="sf-label" htmlFor="ebay-payment">
              Payment policy ID
            </label>
            <input
              id="ebay-payment"
              type="text"
              value={ebayPaymentPolicyId}
              onChange={(e) => setEbayPaymentPolicyId(e.target.value)}
              placeholder="e.g. 24019283012"
              className="sf-input sf-mono"
            />
          </div>
          <div>
            <label className="sf-label" htmlFor="ebay-returns">
              Returns policy ID
            </label>
            <input
              id="ebay-returns"
              type="text"
              value={ebayReturnPolicyId}
              onChange={(e) => setEbayReturnPolicyId(e.target.value)}
              placeholder="e.g. 24019283013"
              className="sf-input sf-mono"
            />
          </div>
        </div>

        <div className="mt-4 flex justify-end">
          <button type="button" onClick={handleSaveEbayDefaults} className="sf-btn sf-btn-primary">
            <Save size={15} />
            <span>Save eBay UK defaults</span>
          </button>
        </div>
      </section>

      {/* 4. Backup, Migration & Demo Data */}
      <section className="sf-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <Database size={18} style={{ color: 'var(--sf-accent)' }} />
            <div>
              <h2 className="text-base font-bold">Backup, Migration &amp; Demo Data</h2>
              <p className="text-xs" style={{ color: 'var(--sf-muted)' }}>
                Full v1 &amp; v2 JSON compatibility with embedded IndexedDB listing photos.
              </p>
            </div>
          </div>

          <div className="sf-mono flex flex-wrap gap-2 text-xs" style={{ color: 'var(--sf-muted)' }}>
            <span>{db.inventory.length} stock</span>
            <span>·</span>
            <span>{db.orders.length} sales</span>
            <span>·</span>
            <span>{db.drafts.length} drafts</span>
            <span>·</span>
            <span>{db.expenses.length} expenses</span>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap gap-2.5">
          <button
            type="button"
            disabled={exportingBackup}
            onClick={() => void handleExportBackupV2()}
            className="sf-btn sf-btn-primary"
          >
            <Download size={15} />
            <span>{exportingBackup ? 'Bundling photos…' : 'Download JSON v2 Backup'}</span>
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="sf-btn"
          >
            <Upload size={15} />
            <span>Import StockFlow v1 or v2 JSON</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            onChange={(e) => void handleSelectBackupFile(e)}
            className="hidden"
          />

          <button
            type="button"
            onClick={() => setSampleConfirmOpen(true)}
            className="sf-btn"
          >
            <Sparkles size={15} />
            <span>Load Sample UK Reseller Data</span>
          </button>

          <button
            type="button"
            onClick={() => setClearConfirmOpen(true)}
            className="sf-btn sf-btn-danger"
          >
            <Trash2 size={15} />
            <span>Clear All Local Data</span>
          </button>
        </div>
      </section>

      {/* 5. Recently Deleted */}
      <section className="sf-card p-5">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold">Recently Deleted</h2>
            <p className="mt-0.5 text-xs" style={{ color: 'var(--sf-muted)' }}>
              Up to 25 deleted items, sales, drafts, bundles, or expenses can be restored in one click.
            </p>
          </div>
          <StatusPill tone="neutral">{recentDeletions.length} stored</StatusPill>
        </div>

        {recentDeletions.length === 0 ? (
          <div
            className="mt-4 rounded-xl border border-dashed px-4 py-6 text-center text-xs"
            style={{ borderColor: 'var(--sf-line)', color: 'var(--sf-muted)' }}
          >
            No deleted records waiting in recovery.
          </div>
        ) : (
          <div className="mt-4 flex flex-col gap-2">
            {recentDeletions.map((entry) => (
              <div
                key={entry.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5"
                style={{ borderColor: 'var(--sf-line)', background: 'var(--sf-panel-dim)' }}
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusPill tone="neutral">{entry.type}</StatusPill>
                    <span className="truncate text-sm font-semibold">{entry.title}</span>
                  </div>
                  <div className="mt-0.5 text-xs" style={{ color: 'var(--sf-muted)' }}>
                    Deleted {formatUkDate(entry.at)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const res = restoreDeletion(entry.id);
                    if (res.ok) {
                      pushToast({ type: 'success', message: `Restored "${entry.title}".` });
                    } else {
                      pushToast({ type: 'error', message: res.error ?? 'Could not restore record.' });
                    }
                  }}
                  className="sf-btn sf-btn-compact"
                >
                  <RotateCcw size={14} />
                  <span>Restore</span>
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 6. Vinted Writing Profile */}
      <section className="sf-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold">Vinted Writing Profile</h2>
            <p className="mt-0.5 text-xs" style={{ color: 'var(--sf-muted)' }}>
              Custom UK tone, condition phrasing, and style examples preserved in backups.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={handleResetVintedProfile} className="sf-btn sf-btn-compact">
              <RotateCcw size={14} />
              <span>Reset to Defaults</span>
            </button>
            <button
              type="button"
              onClick={handleSaveVintedProfile}
              className="sf-btn sf-btn-primary sf-btn-compact"
            >
              <Save size={14} />
              <span>Save Profile</span>
            </button>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div>
            <label className="sf-label" htmlFor="vinted-instructions">
              Writing instructions
            </label>
            <textarea
              id="vinted-instructions"
              rows={9}
              value={vintedInstructions}
              onChange={(e) => setVintedInstructions(e.target.value)}
              className="sf-textarea text-xs"
            />
          </div>
          <div>
            <label className="sf-label" htmlFor="vinted-examples">
              Style example
            </label>
            <textarea
              id="vinted-examples"
              rows={9}
              value={vintedExamples}
              onChange={(e) => setVintedExamples(e.target.value)}
              className="sf-textarea text-xs"
            />
          </div>
        </div>
      </section>

      {/* IMPORT BACKUP CONFIRM MODAL */}
      <ConfirmModal
        open={Boolean(pendingImport)}
        onClose={() => setPendingImport(null)}
        onConfirm={() => {
          void handleConfirmBackupImport();
        }}
        title={
          pendingImport
            ? `Import StockFlow v${pendingImport.version} Backup?`
            : 'Import Backup?'
        }
        message={
          pendingImport
            ? `Replace your current local data with "${pendingImport.fileName}"? Validated records: ${pendingImport.data.inventory.length} inventory items, ${pendingImport.data.orders.length} sales, ${pendingImport.data.expenses.length} expenses, ${pendingImport.data.drafts.length} drafts, ${pendingImport.data.wholesaleBundles.length} wholesale bundles, ${pendingImport.data.incomingOrders.length} incoming orders, and ${pendingImport.listingImages.length} embedded photos.`
            : ''
        }
        confirmLabel="Import & replace data"
        variant="primary"
      />

      {/* LOAD SAMPLE DATA CONFIRM MODAL */}
      <ConfirmModal
        open={sampleConfirmOpen}
        onClose={() => setSampleConfirmOpen(false)}
        onConfirm={loadSampleData}
        title="Load Sample UK Reseller Data?"
        message="This replaces your current browser workspace with realistic UK reseller sample stock, Vinted/eBay/Facebook Marketplace sales, drafts, bundles, expenses, and shipping labels."
        confirmLabel="Load sample data"
        variant="primary"
      />

      {/* CLEAR ALL LOCAL DATA CONFIRM MODAL */}
      <ConfirmModal
        open={clearConfirmOpen}
        onClose={() => setClearConfirmOpen(false)}
        onConfirm={resetAllData}
        title="Clear All Local Data?"
        message="This permanently wipes your local StockFlow records in this browser. Download a JSON v2 backup first if you want to keep a copy."
        confirmLabel="Clear all data"
        variant="danger"
      />

      {/* Subtle footer version note */}
      <div className="flex items-center gap-2 text-xs" style={{ color: 'var(--sf-subtle)' }}>
        <FileJson size={14} />
        <span>StockFlow 2 · Local-first Draft · GBP Exact-Pence Ledger</span>
      </div>
    </div>
  );
}
