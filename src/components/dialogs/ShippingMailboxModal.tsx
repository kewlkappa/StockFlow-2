import { useEffect, useMemo, useState, type ChangeEvent } from 'react';
import {
  Check,
  CheckCircle2,
  ExternalLink,
  FileText,
  Link2,
  Mail,
  Plus,
  Sparkles,
  Trash2,
  Truck,
  Upload,
} from 'lucide-react';
import { ConfirmModal } from '@/components/ui/ConfirmModal';
import { EmptyState } from '@/components/ui/EmptyState';
import { Modal } from '@/components/ui/Modal';
import { StatusPill } from '@/components/ui/StatusPill';
import { formatUkDate } from '@/lib/dates';
import { isRefundedOrder } from '@/lib/money';
import {
  availableShippingSales,
  detectUkCarrier,
  matchShippingLabels,
  type EligibleShippingSale,
} from '@/lib/shippingMatching';
import { useStockFlowStore } from '@/store/useStockFlowStore';
import type { ShippingLabelRecord, UkCarrier } from '@/types/domain';

const UK_CARRIERS: UkCarrier[] = [
  'Evri',
  'InPost',
  'Yodel',
  'Royal Mail',
  'DPD',
  'Relay',
  'Parcelforce',
  'UPS',
  'DHL',
];

function carrierTone(carrier: UkCarrier | null): 'vinted' | 'ebay' | 'fb' | 'accent' | 'neutral' {
  if (carrier === 'Royal Mail' || carrier === 'Parcelforce') return 'accent';
  if (carrier === 'Evri' || carrier === 'DPD') return 'ebay';
  if (carrier === 'InPost' || carrier === 'Yodel' || carrier === 'Relay') return 'vinted';
  return 'neutral';
}

export function ShippingMailboxModal() {
  const open = useStockFlowStore((s) => s.activeShellDialog === 'shipping');
  const setActiveShellDialog = useStockFlowStore((s) => s.setActiveShellDialog);
  const db = useStockFlowStore((s) => s.db);
  const addShippingLabel = useStockFlowStore((s) => s.addShippingLabel);
  const linkShippingLabel = useStockFlowStore((s) => s.linkShippingLabel);
  const markShippingLabelRead = useStockFlowStore((s) => s.markShippingLabelRead);
  const deleteShippingLabel = useStockFlowStore((s) => s.deleteShippingLabel);
  const markLabelsUsedAndDispatched = useStockFlowStore((s) => s.markLabelsUsedAndDispatched);
  const pushToast = useStockFlowStore((s) => s.pushToast);

  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [showAddForm, setShowAddForm] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ShippingLabelRecord | null>(null);

  // Add / Upload Label form state
  const [itemName, setItemName] = useState('');
  const [reference, setReference] = useState('');
  const [carrier, setCarrier] = useState<UkCarrier | ''>('');
  const [linkedSaleKey, setLinkedSaleKey] = useState('');
  const [fileName, setFileName] = useState<string | null>(null);
  const [fileDataUrl, setFileDataUrl] = useState<string | null>(null);

  // Build eligible sales list from orders + buyer bundles (rolling 45-day window)
  const eligibleSales = useMemo<EligibleShippingSale[]>(() => {
    const sales: EligibleShippingSale[] = [];
    const seenBundles = new Set<string>();

    for (const order of db.orders) {
      if (isRefundedOrder(order) || order.status === 'Cancelled') continue;
      if (order.buyerOrderId) {
        if (seenBundles.has(order.buyerOrderId)) continue;
        seenBundles.add(order.buyerOrderId);
        const bundleLines = db.orders.filter((o) => o.buyerOrderId === order.buyerOrderId);
        sales.push({
          key: `bundle:${order.buyerOrderId}`,
          orderId: order.id,
          buyerOrderId: order.buyerOrderId,
          number: order.saleNumber ?? null,
          name: `Bundle (${bundleLines.length} items): ${bundleLines.map((l) => l.itemName).join(', ')}`,
          skus: bundleLines.map((l) => l.sku).filter((x): x is string => Boolean(x)),
          saleDate: order.date,
          createdAt: order.createdAt,
          marketplace: order.marketplace,
        });
      } else {
        sales.push({
          key: `sale:${order.id}`,
          orderId: order.id,
          number: order.saleNumber ?? null,
          name: order.itemName,
          skus: order.sku ? [order.sku] : [],
          saleDate: order.date,
          createdAt: order.createdAt,
          marketplace: order.marketplace,
        });
      }
    }

    const usedSaleKeys = (db.shippingLabels ?? [])
      .filter((l) => Boolean(l.usedAt) && Boolean(l.saleKey))
      .map((l) => l.saleKey!);

    return availableShippingSales(sales, usedSaleKeys, undefined, 45);
  }, [db.orders, db.shippingLabels]);

  const saleByKey = useMemo(
    () => new Map(eligibleSales.map((s) => [s.key, s])),
    [eligibleSales],
  );

  // Active (!usedAt) labels run through matchShippingLabels for auto/suggested matching
  const activeLabels = useMemo(() => {
    const rawActive = (db.shippingLabels ?? []).filter((l) => !l.usedAt);
    return matchShippingLabels(rawActive, eligibleSales);
  }, [db.shippingLabels, eligibleSales]);

  // Mark visible unread labels as read when opening the mailbox so the topbar badge clears
  useEffect(() => {
    if (!open) return;
    const unreadIds = (db.shippingLabels ?? [])
      .filter((l) => !l.usedAt && !l.read)
      .map((l) => l.id);
    for (const id of unreadIds) {
      markShippingLabelRead(id);
    }
  }, [open, db.shippingLabels, markShippingLabelRead]);

  const usedLabels = useMemo(
    () => (db.shippingLabels ?? []).filter((l) => Boolean(l.usedAt)).slice(0, 8),
    [db.shippingLabels],
  );

  const selectedLabelIds = activeLabels
    .filter((l) => selectedIds[l.id])
    .map((l) => l.id);

  const allSelected =
    activeLabels.length > 0 && activeLabels.every((l) => Boolean(selectedIds[l.id]));

  const handleToggleAll = () => {
    if (allSelected) {
      setSelectedIds({});
    } else {
      const next: Record<string, boolean> = {};
      for (const l of activeLabels) next[l.id] = true;
      setSelectedIds(next);
    }
  };

  const handleLabelFileUpload = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'application/pdf'].includes(file.type)) {
      pushToast({ type: 'warning', message: 'Upload a PNG, JPEG, or PDF shipping label.' });
      return;
    }

    setFileName(file.name);
    const detected = detectUkCarrier(`${file.name} ${itemName} ${reference}`);
    if (detected && !carrier) {
      setCarrier(detected);
    }
    if (!itemName.trim()) {
      const cleaned = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
      setItemName(cleaned);
    }

    const reader = new FileReader();
    reader.onload = () => {
      setFileDataUrl(String(reader.result));
    };
    reader.readAsDataURL(file);
  };

  const handleAddLabel = () => {
    const combinedText = `${itemName} ${reference} ${fileName ?? ''}`;
    const resolvedCarrier: UkCarrier | null =
      carrier !== '' ? carrier : detectUkCarrier(combinedText);

    if (!itemName.trim() && !fileName) {
      pushToast({
        type: 'warning',
        message: 'Upload a label file or enter the item / label description.',
      });
      return;
    }

    addShippingLabel({
      itemName: itemName.trim() || fileName || 'Shipping label',
      reference: reference.trim() || null,
      carrier: resolvedCarrier,
      saleKey: linkedSaleKey || null,
      messageAt: new Date().toISOString(),
      fileCount: fileDataUrl ? 1 : 0,
      fileName: fileName,
      fileDataUrl: fileDataUrl,
      read: true,
    });

    pushToast({
      type: 'success',
      message: `Added ${resolvedCarrier ?? 'UK'} shipping label to mailbox.`,
    });

    setItemName('');
    setReference('');
    setCarrier('');
    setLinkedSaleKey('');
    setFileName(null);
    setFileDataUrl(null);
    setShowAddForm(false);
  };

  const handleMarkSingleUsed = (labelId: string, autoMatchedSaleKey?: string | null) => {
    const stored = (db.shippingLabels ?? []).find((l) => l.id === labelId);
    if (stored && !stored.saleKey && autoMatchedSaleKey) {
      linkShippingLabel(labelId, autoMatchedSaleKey);
    }
    markLabelsUsedAndDispatched([labelId]);
    setSelectedIds((prev) => {
      const next = { ...prev };
      delete next[labelId];
      return next;
    });
  };

  const handleMarkSelectedUsed = () => {
    if (selectedLabelIds.length === 0) return;
    for (const label of activeLabels) {
      if (!selectedIds[label.id]) continue;
      const stored = (db.shippingLabels ?? []).find((l) => l.id === label.id);
      if (stored && !stored.saleKey && label.saleKey) {
        linkShippingLabel(label.id, label.saleKey);
      }
    }
    markLabelsUsedAndDispatched(selectedLabelIds);
    setSelectedIds({});
  };

  return (
    <Modal
      open={open}
      onClose={() => setActiveShellDialog(null)}
      title="Shipping Label Mailbox"
      subtitle="Rolling 45-day UK sale matching (strips | RRP & garment fillers). Mark labels used & dispatched in 1 tap."
      size="lg"
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {activeLabels.length > 0 && (
              <label
                className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-xl border px-3 text-xs font-semibold"
                style={{ borderColor: 'var(--sf-line)', background: 'var(--sf-panel-elevated)' }}
              >
                <input
                  type="checkbox"
                  checked={allSelected}
                  onChange={handleToggleAll}
                  className="h-4 w-4 accent-[var(--sf-accent)]"
                />
                <span>Select all ({activeLabels.length})</span>
              </label>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {selectedLabelIds.length > 0 && (
              <button
                type="button"
                className="sf-btn sf-btn-primary"
                onClick={handleMarkSelectedUsed}
              >
                <Truck size={15} />
                <span>Mark selected used &amp; dispatched ({selectedLabelIds.length})</span>
              </button>
            )}
            <button
              type="button"
              className="sf-btn"
              onClick={() => setActiveShellDialog(null)}
            >
              Close
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Top Action Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs" style={{ color: 'var(--sf-muted)' }}>
            <span className="sf-mono font-bold">{activeLabels.length}</span> active{' '}
            {activeLabels.length === 1 ? 'label' : 'labels'} ·{' '}
            <span className="sf-mono font-bold">{eligibleSales.length}</span> eligible sales in last 45 days
          </div>
          <button
            type="button"
            className="sf-btn sf-btn-primary sf-btn-compact"
            onClick={() => setShowAddForm((v) => !v)}
          >
            <Plus size={15} />
            <span>{showAddForm ? 'Hide upload form' : 'Add / Upload Label'}</span>
          </button>
        </div>

        {/* Add / Upload Label Form */}
        {showAddForm && (
          <div
            className="space-y-3 rounded-2xl border p-4"
            style={{ borderColor: 'var(--sf-line-active)', background: 'var(--sf-panel-dim)' }}
          >
            <div className="text-sm font-bold">Upload or Log UK Shipping Label</div>

            <label className="photo-picker">
              <div className="flex items-center gap-2.5 text-sm font-semibold">
                <Upload size={17} style={{ color: 'var(--sf-accent)' }} />
                <span>{fileName ?? 'Upload label file (PNG, JPEG, or PDF)'}</span>
              </div>
              <span className="text-xs" style={{ color: 'var(--sf-muted)' }}>
                Auto-detects UK carrier
              </span>
              <input
                type="file"
                accept="image/png,image/jpeg,application/pdf"
                onChange={handleLabelFileUpload}
                className="sr-only"
              />
            </label>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="sf-label" htmlFor="lbl-item-name">
                  Item / label title
                </label>
                <input
                  id="lbl-item-name"
                  type="text"
                  value={itemName}
                  onChange={(e) => {
                    const next = e.target.value;
                    setItemName(next);
                    if (!carrier) {
                      const det = detectUkCarrier(`${next} ${reference} ${fileName ?? ''}`);
                      if (det) setCarrier(det);
                    }
                  }}
                  placeholder="e.g. Evri Label - Carhartt Jacket Black L"
                  className="sf-input"
                />
              </div>

              <div>
                <label className="sf-label" htmlFor="lbl-carrier">
                  UK Carrier
                </label>
                <select
                  id="lbl-carrier"
                  value={carrier}
                  onChange={(e) => setCarrier(e.target.value as UkCarrier | '')}
                  className="sf-select"
                >
                  <option value="">Auto-detect carrier…</option>
                  {UK_CARRIERS.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="sf-label" htmlFor="lbl-ref">
                  Tracking / reference (optional)
                </label>
                <input
                  id="lbl-ref"
                  type="text"
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                  placeholder="e.g. EVRI-9482104"
                  className="sf-input sf-mono"
                />
              </div>

              <div>
                <label className="sf-label" htmlFor="lbl-sale-link">
                  Link to sale (45-day window)
                </label>
                <select
                  id="lbl-sale-link"
                  value={linkedSaleKey}
                  onChange={(e) => setLinkedSaleKey(e.target.value)}
                  className="sf-select"
                >
                  <option value="">Auto-match by item name…</option>
                  {eligibleSales.map((s) => (
                    <option key={s.key} value={s.key}>
                      {s.number ? `#${s.number} · ` : ''}
                      {s.name} ({s.marketplace})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                className="sf-btn sf-btn-compact"
                onClick={() => setShowAddForm(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="sf-btn sf-btn-primary sf-btn-compact"
                onClick={handleAddLabel}
              >
                <Check size={14} />
                <span>Add label</span>
              </button>
            </div>
          </div>
        )}

        {/* Active Labels List */}
        {activeLabels.length === 0 ? (
          <EmptyState
            icon={<Mail size={20} />}
            title="No active shipping labels"
            description="Upload a PNG, JPEG, or PDF courier label from Vinted, eBay UK, Evri, InPost, Yodel, or Royal Mail to auto-match it to recent sales."
            action={
              !showAddForm ? (
                <button
                  type="button"
                  className="sf-btn sf-btn-primary"
                  onClick={() => setShowAddForm(true)}
                >
                  <Plus size={15} />
                  <span>Add / Upload Label</span>
                </button>
              ) : undefined
            }
          />
        ) : (
          <div className="space-y-3">
            {activeLabels.map((label) => {
              const matchedSale = label.saleKey ? saleByKey.get(label.saleKey) : undefined;
              const suggestedSale =
                !matchedSale && label.suggestedSaleKey
                  ? saleByKey.get(label.suggestedSaleKey)
                  : undefined;

              return (
                <div
                  key={label.id}
                  className="rounded-2xl border p-4"
                  style={{
                    borderColor: 'var(--sf-line)',
                    background: 'var(--sf-panel-elevated)',
                  }}
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="flex min-w-0 items-start gap-3">
                      <input
                        type="checkbox"
                        aria-label={`Select shipping label ${label.itemName ?? label.id}`}
                        checked={Boolean(selectedIds[label.id])}
                        onChange={(e) =>
                          setSelectedIds((prev) => ({ ...prev, [label.id]: e.target.checked }))
                        }
                        className="mt-1 h-4 w-4 shrink-0 accent-[var(--sf-accent)]"
                      />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <StatusPill tone={carrierTone(label.carrier)}>
                            {label.carrier ?? 'UK Courier'}
                          </StatusPill>
                          {label.matchedByName && (
                            <StatusPill tone="success">
                              <Sparkles size={11} />
                              <span>Auto-matched</span>
                            </StatusPill>
                          )}
                          {label.reference && (
                            <span className="sf-mono text-xs" style={{ color: 'var(--sf-muted)' }}>
                              Ref {label.reference}
                            </span>
                          )}
                        </div>

                        <div className="mt-1.5 text-sm font-bold">
                          {label.itemName ?? 'Untitled shipping label'}
                        </div>
                        <div className="mt-0.5 text-xs" style={{ color: 'var(--sf-muted)' }}>
                          Received {formatUkDate(label.receivedAt)}
                          {label.fileName ? ` · ${label.fileName}` : ''}
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-1.5 pl-7 sm:pl-0">
                      {label.fileDataUrl && (
                        <a
                          href={label.fileDataUrl}
                          download={label.fileName ?? `label-${label.id}`}
                          className="sf-btn sf-btn-compact"
                        >
                          <FileText size={14} />
                          <span>Label file</span>
                          <ExternalLink size={12} />
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => handleMarkSingleUsed(label.id, label.saleKey)}
                        className="sf-btn sf-btn-primary sf-btn-compact"
                      >
                        <Truck size={14} />
                        <span>Mark used &amp; dispatched</span>
                      </button>
                      <button
                        type="button"
                        aria-label="Delete shipping label"
                        onClick={() => setDeleteTarget(label)}
                        className="sf-btn sf-btn-ghost sf-btn-compact"
                        style={{ color: 'var(--sf-danger)' }}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>

                  {/* Match / Suggested Sale / Manual Linker Row */}
                  <div
                    className="mt-3 flex flex-col gap-2 rounded-xl border p-3 sm:flex-row sm:items-center sm:justify-between"
                    style={{ borderColor: 'var(--sf-line-soft)', background: 'var(--sf-panel-dim)' }}
                  >
                    <div className="min-w-0 text-xs">
                      {matchedSale ? (
                        <div className="flex items-center gap-1.5 font-semibold" style={{ color: 'var(--sf-success)' }}>
                          <CheckCircle2 size={14} className="shrink-0" />
                          <span className="truncate">
                            Linked to {matchedSale.number ? `#${matchedSale.number} · ` : ''}
                            {matchedSale.name}
                          </span>
                        </div>
                      ) : suggestedSale ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <span style={{ color: 'var(--sf-warning)' }} className="font-semibold">
                            Suggested match: {suggestedSale.number ? `#${suggestedSale.number} · ` : ''}
                            {suggestedSale.name}
                          </span>
                          <button
                            type="button"
                            onClick={() => linkShippingLabel(label.id, suggestedSale.key)}
                            className="sf-btn sf-btn-compact"
                          >
                            <Link2 size={13} />
                            <span>Accept match</span>
                          </button>
                        </div>
                      ) : (
                        <span style={{ color: 'var(--sf-muted)' }}>
                          Not linked to a sale yet — select below to auto-dispatch on use.
                        </span>
                      )}
                    </div>

                    <select
                      aria-label={`Link sale for ${label.itemName ?? 'shipping label'}`}
                      value={label.saleKey ?? ''}
                      onChange={(e) => {
                        if (e.target.value) linkShippingLabel(label.id, e.target.value);
                      }}
                      className="sf-select text-xs sm:max-w-[260px]"
                    >
                      <option value="">Link to eligible sale…</option>
                      {eligibleSales.map((s) => (
                        <option key={s.key} value={s.key}>
                          {s.number ? `#${s.number} · ` : ''}
                          {s.name} ({s.marketplace})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Recently Used Labels */}
        {usedLabels.length > 0 && (
          <div className="pt-2">
            <div className="sf-eyebrow mb-2">Recently Dispatched Labels</div>
            <div className="space-y-1.5">
              {usedLabels.map((lbl) => (
                <div
                  key={lbl.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs opacity-75"
                  style={{ borderColor: 'var(--sf-line-soft)', background: 'var(--sf-panel-dim)' }}
                >
                  <div className="flex items-center gap-2">
                    <StatusPill tone="neutral">{lbl.carrier ?? 'Courier'}</StatusPill>
                    <span className="font-semibold">{lbl.itemName ?? 'Label'}</span>
                  </div>
                  <span style={{ color: 'var(--sf-muted)' }}>
                    Dispatched {formatUkDate(lbl.usedAt)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) deleteShippingLabel(deleteTarget.id);
        }}
        title="Delete Shipping Label?"
        message={
          deleteTarget
            ? `Remove shipping label "${deleteTarget.itemName ?? 'Untitled label'}"${deleteTarget.carrier ? ` (${deleteTarget.carrier})` : ''}? Linked sales will remain untouched.`
            : ''
        }
        confirmLabel="Delete label"
        variant="danger"
      />
    </Modal>
  );
}
