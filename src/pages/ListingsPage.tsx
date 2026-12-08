import { useMemo, useState, type ChangeEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Edit3,
  ImagePlus,
  Plus,
  Search,
  Sparkles,
  Tag,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import { ConfirmModal } from '@/components/ui/ConfirmModal';
import { CoverThumb } from '@/components/ui/CoverThumb';
import { EmptyState } from '@/components/ui/EmptyState';
import { Modal } from '@/components/ui/Modal';
import { StatusPill, toneForMarketplace, toneForStatus } from '@/components/ui/StatusPill';
import { createId } from '@/lib/ids';
import { formatGBP } from '@/lib/money';
import { compressImageFile, savePhoto } from '@/lib/photoDb';
import { useStockFlowStore } from '@/store/useStockFlowStore';
import type { InventoryItem, ListingDraft, Marketplace } from '@/types/domain';

type FilterPlatform = 'All' | Marketplace;

const FILTER_OPTIONS: FilterPlatform[] = [
  'All',
  'Vinted',
  'eBay',
  'Facebook Marketplace',
  'Other',
];

const MARKETPLACE_CHOICES: Marketplace[] = [
  'Vinted',
  'eBay',
  'Facebook Marketplace',
  'Other',
];

interface DraftFormState {
  inventoryItemId: string;
  marketplace: Marketplace;
  status: ListingDraft['status'];
  title: string;
  category: string;
  price: string;
  sku: string;
  description: string;
  photoIds: string[];
}

function createEmptyDraftForm(defaultMarketplace: Marketplace = 'Vinted'): DraftFormState {
  return {
    inventoryItemId: '',
    marketplace: defaultMarketplace,
    status: 'Draft',
    title: '',
    category: '',
    price: '',
    sku: '',
    description: '',
    photoIds: [],
  };
}

function stripHashtags(text: string): string {
  return text
    .replace(/(^|\s)#[a-z0-9_]+/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function buildHashtags(parts: Array<string | undefined>): string {
  const words = parts
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3);
  const unique = [...new Set(words)].slice(0, 10);
  const combined: string[] = [];
  for (const w of unique) combined.push(`#${w}`);
  if (unique.length >= 2) {
    combined.push(`#${unique[0]}${unique[1]}`);
  }
  if (!combined.includes('#ukreseller')) combined.push('#ukfashion');
  return [...new Set(combined)].slice(0, 12).join(' ');
}

function buildSmartUkTemplate(
  target: 'Vinted' | 'eBay' | 'Facebook Marketplace',
  details: {
    title: string;
    brand?: string;
    category?: string;
    size?: string;
    colour?: string;
    condition?: string;
    flaws?: string;
    price?: string;
    sku?: string;
  },
): { title: string; description: string } {
  const cleanTitle = details.title.trim() || 'Pre-loved UK Item';
  const conditionText = details.condition?.trim()
    ? `${details.condition.trim()} condition.`
    : 'Very good condition.';
  const flawLine = details.flaws?.trim() ? `Note: ${details.flaws.trim()}.` : '';

  if (target === 'Vinted') {
    const tags = buildHashtags([
      details.brand,
      details.category,
      details.colour,
      details.size,
      cleanTitle,
    ]);
    const lines = [
      conditionText,
      flawLine,
      '',
      'Measurements: see photos.',
      '',
      'Same day dispatch.',
      'Feel free to message me with any questions.',
      '',
      tags,
    ].filter((line, idx, arr) => !(line === '' && arr[idx - 1] === ''));
    return { title: cleanTitle, description: lines.join('\n').trim() };
  }

  if (target === 'eBay') {
    const ebayTitle = cleanTitle.slice(0, 80);
    const bullets = [
      details.brand ? `• Brand: ${details.brand}` : null,
      details.category ? `• Style / Category: ${details.category}` : null,
      details.size ? `• Size: ${details.size}` : null,
      details.colour ? `• Colour: ${details.colour}` : null,
      `• Condition: ${details.condition?.trim() || 'Very good pre-owned'}`,
      flawLine ? `• Disclosed details: ${details.flaws?.trim()}` : null,
      details.sku ? `• Seller SKU: ${details.sku}` : null,
    ].filter((x): x is string => Boolean(x));

    const desc = [
      ebayTitle,
      '',
      ...bullets,
      '',
      'Measurements are shown clearly in the photographs — please compare with a similar item for best fit.',
      '',
      'Postage & Dispatch:',
      'Dispatched promptly from the UK via Royal Mail Tracked 48 or Evri.',
      'Carefully packed from a smoke-free home. Any questions welcome.',
    ].join('\n');
    return { title: ebayTitle, description: desc };
  }

  // Facebook Marketplace — hashtag-free with UK collection / Royal Mail Tracked 48 line
  const fbDesc = [
    cleanTitle,
    details.price ? `Price: £${details.price}` : null,
    '',
    conditionText,
    flawLine || null,
    details.size ? `Size: ${details.size}` : null,
    details.colour ? `Colour: ${details.colour}` : null,
    'Measurements shown in photos.',
    '',
    'Local collection available (cash or bank transfer on pickup), or UK postage via Royal Mail Tracked 48.',
    'Message me if you would like to collect or reserve.',
  ]
    .filter((line): line is string => line !== null)
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { title: cleanTitle, description: fbDesc };
}

function formatDraftForCopy(
  draft: ListingDraft,
  targetPlatform: 'Vinted' | 'eBay' | 'Facebook Marketplace',
): string {
  const priceLine = draft.price !== null ? `Price: ${formatGBP(draft.price)}` : '';

  if (targetPlatform === 'Facebook Marketplace') {
    const cleaned = stripHashtags(draft.description);
    const hasPostageNote = /royal mail|collection|pickup/i.test(cleaned);
    return [
      draft.title,
      priceLine,
      '',
      cleaned,
      hasPostageNote
        ? ''
        : '\nLocal UK pickup available (cash / bank transfer) or posted via Royal Mail Tracked 48.',
    ]
      .filter(Boolean)
      .join('\n')
      .trim();
  }

  if (targetPlatform === 'eBay') {
    const cleaned = stripHashtags(draft.description);
    return [
      draft.title.slice(0, 80),
      draft.sku ? `SKU: ${draft.sku}` : '',
      priceLine,
      '',
      cleaned,
    ]
      .filter(Boolean)
      .join('\n')
      .trim();
  }

  // Vinted
  return [draft.title, priceLine, '', draft.description].filter(Boolean).join('\n').trim();
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function ListingsPage() {
  const db = useStockFlowStore((s) => s.db);
  const addListingDraft = useStockFlowStore((s) => s.addListingDraft);
  const updateListingDraft = useStockFlowStore((s) => s.updateListingDraft);
  const deleteListingDraft = useStockFlowStore((s) => s.deleteListingDraft);
  const markDraftListed = useStockFlowStore((s) => s.markDraftListed);
  const pushToast = useStockFlowStore((s) => s.pushToast);

  const [filterPlatform, setFilterPlatform] = useState<FilterPlatform>('All');
  const [search, setSearch] = useState('');

  // Write / Edit Draft Modal
  const [draftModalOpen, setDraftModalOpen] = useState(false);
  const [editingDraftId, setEditingDraftId] = useState<string | null>(null);
  const [form, setForm] = useState<DraftFormState>(() =>
    createEmptyDraftForm(db.settings.lastListingMarketplace),
  );
  const [uploadingPhotos, setUploadingPhotos] = useState(false);

  // AI Preview Modal (non-functional in initial draft)
  const [aiPreviewOpen, setAiPreviewOpen] = useState(false);
  const [aiPreviewPlatform, setAiPreviewPlatform] = useState<'Vinted' | 'eBay' | 'Facebook Marketplace'>('Vinted');

  // eBay UK Checklist Modal
  const [checklistDraft, setChecklistDraft] = useState<ListingDraft | null>(null);

  // Delete Confirm Modal
  const [deleteTarget, setDeleteTarget] = useState<ListingDraft | null>(null);

  const inventoryById = useMemo(
    () => new Map(db.inventory.map((i) => [i.id, i])),
    [db.inventory],
  );

  const filteredDrafts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return db.drafts.filter((draft) => {
      if (filterPlatform !== 'All') {
        if (draft.marketplace === 'Both') {
          if (filterPlatform !== 'Vinted' && filterPlatform !== 'eBay') return false;
        } else if (draft.marketplace !== filterPlatform) {
          return false;
        }
      }
      if (!q) return true;
      return (
        draft.title.toLowerCase().includes(q) ||
        draft.description.toLowerCase().includes(q) ||
        (draft.sku ?? '').toLowerCase().includes(q) ||
        (draft.category ?? '').toLowerCase().includes(q) ||
        draft.marketplace.toLowerCase().includes(q)
      );
    });
  }, [db.drafts, filterPlatform, search]);

  const openNewDraftModal = (initialPlatform?: Marketplace) => {
    setEditingDraftId(null);
    setForm(createEmptyDraftForm(initialPlatform ?? db.settings.lastListingMarketplace));
    setDraftModalOpen(true);
  };

  const openEditDraftModal = (draft: ListingDraft) => {
    setEditingDraftId(draft.id);
    setForm({
      inventoryItemId: draft.inventoryItemId ?? '',
      marketplace: draft.marketplace === 'Both' ? 'Vinted' : draft.marketplace,
      status: draft.status,
      title: draft.title,
      category: draft.category ?? '',
      price: draft.price !== null ? draft.price.toFixed(2) : '',
      sku: draft.sku ?? '',
      description: draft.description,
      photoIds: draft.photoIds ? [...draft.photoIds] : [],
    });
    setDraftModalOpen(true);
  };

  const handleLinkInventory = (itemId: string) => {
    const item: InventoryItem | undefined = inventoryById.get(itemId);
    if (!item) {
      setForm((prev) => ({ ...prev, inventoryItemId: '' }));
      return;
    }
    setForm((prev) => ({
      ...prev,
      inventoryItemId: item.id,
      sku: item.sku ?? prev.sku,
      title: prev.title.trim() ? prev.title : item.name,
      category: item.category ?? prev.category,
      price:
        prev.price.trim() === '' && item.targetPrice !== null
          ? item.targetPrice.toFixed(2)
          : prev.price,
      photoIds:
        prev.photoIds.length === 0 && item.photoIds?.length
          ? [...item.photoIds]
          : prev.photoIds,
    }));
  };

  const handleApplyTemplate = (target: 'Vinted' | 'eBay' | 'Facebook Marketplace') => {
    const linked = form.inventoryItemId ? inventoryById.get(form.inventoryItemId) : undefined;
    const generated = buildSmartUkTemplate(target, {
      title: form.title || linked?.name || '',
      brand: linked?.brand,
      category: form.category || linked?.category,
      size: linked?.size,
      colour: linked?.colour,
      condition: linked?.condition,
      flaws: linked?.flaws,
      price: form.price,
      sku: form.sku || linked?.sku,
    });
    setForm((prev) => ({
      ...prev,
      marketplace: target,
      title: generated.title,
      description: generated.description,
    }));
    pushToast({ type: 'info', message: `Applied smart UK ${target} template.` });
  };

  const handleUploadPhotos = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files;
    if (!files || files.length === 0) return;
    const maxPhotos = 15;
    const remainingSlots = Math.max(0, maxPhotos - form.photoIds.length);
    if (remainingSlots === 0) {
      pushToast({
        type: 'warning',
        message: 'Maximum of 15 photos per listing draft reached.',
      });
      event.target.value = '';
      return;
    }

    const fileList = Array.from(files);
    const toProcess = fileList.slice(0, remainingSlots);
    const skippedCount = fileList.length - toProcess.length;

    setUploadingPhotos(true);
    try {
      const addedIds: string[] = [];
      for (const file of toProcess) {
        const compressed = await compressImageFile(file);
        const photoId = createId('pho');
        await savePhoto(photoId, {
          blob: compressed,
          name: file.name,
          type: compressed.type || 'image/jpeg',
          addedAt: new Date().toISOString(),
        });
        addedIds.push(photoId);
      }
      setForm((prev) => ({
        ...prev,
        photoIds: [...prev.photoIds, ...addedIds].slice(0, maxPhotos),
      }));
      if (skippedCount > 0) {
        pushToast({
          type: 'warning',
          message: `Attached ${addedIds.length} ${addedIds.length === 1 ? 'photo' : 'photos'} (capped at 15 max; ${skippedCount} skipped).`,
        });
      } else {
        pushToast({
          type: 'success',
          message: `Attached ${addedIds.length} ${addedIds.length === 1 ? 'photo' : 'photos'} to draft.`,
        });
      }
    } catch {
      pushToast({ type: 'error', message: 'Could not save one or more photos to browser storage.' });
    } finally {
      setUploadingPhotos(false);
      event.target.value = '';
    }
  };

  const handleSaveDraft = () => {
    const trimmedTitle = form.title.trim();
    if (!trimmedTitle) {
      pushToast({ type: 'warning', message: 'Please enter a listing title.' });
      return;
    }

    let validPrice: number | null = null;
    if (form.price.trim() !== '') {
      const numericPrice = Number(form.price);
      if (!Number.isFinite(numericPrice) || numericPrice < 0) {
        pushToast({
          type: 'warning',
          message: 'Enter a valid non-negative GBP listing price (or leave blank).',
        });
        return;
      }
      validPrice = Math.round(numericPrice * 100) / 100;
    }

    const cappedPhotos = form.photoIds.slice(0, 15);
    const payload: Omit<ListingDraft, 'id'> = {
      inventoryItemId: form.inventoryItemId || null,
      sku: form.sku.trim() || undefined,
      marketplace: form.marketplace,
      status: form.status,
      title: trimmedTitle,
      description: form.description.trim(),
      category: form.category.trim() || undefined,
      price: validPrice,
      photoIds: cappedPhotos,
      photoCount: cappedPhotos.length,
    };

    if (editingDraftId) {
      updateListingDraft(editingDraftId, payload);
      pushToast({ type: 'success', message: `Saved changes to "${trimmedTitle}".` });
    } else {
      addListingDraft(payload);
      pushToast({ type: 'success', message: `Created listing draft "${trimmedTitle}".` });
    }
    setDraftModalOpen(false);
  };

  const handleCopyDraft = async (
    draft: ListingDraft,
    platform: 'Vinted' | 'eBay' | 'Facebook Marketplace',
  ) => {
    const text = formatDraftForCopy(draft, platform);
    const ok = await copyTextToClipboard(text);
    if (ok) {
      pushToast({
        type: 'success',
        message: `Copied ${platform} listing text for "${draft.title || 'Draft'}".`,
      });
    } else {
      pushToast({
        type: 'warning',
        message: 'Clipboard permission blocked — open Edit to copy manually.',
      });
    }
  };

  const getEbayChecklistItems = (draft: ListingDraft) => {
    const titleLen = draft.title.trim().length;
    const hasPostcode = Boolean(db.settings.ebayPostalCode?.trim());
    const hasPolicies = Boolean(
      db.settings.ebayFulfillmentPolicyId?.trim() &&
        db.settings.ebayPaymentPolicyId?.trim() &&
        db.settings.ebayReturnPolicyId?.trim(),
    );
    const hasPhotos = (draft.photoIds?.length ?? 0) > 0;
    const hasPrice = draft.price !== null && draft.price > 0;
    const hasSku = Boolean(draft.sku?.trim());

    return [
      {
        id: 'title',
        label: `Title length (${titleLen}/80 chars)`,
        ok: titleLen > 0 && titleLen <= 80,
        hint: titleLen > 80 ? 'Shorten title to 80 characters or fewer for eBay UK.' : 'Good UK search title length.',
      },
      {
        id: 'price',
        label: `Buy It Now price (${formatGBP(draft.price)})`,
        ok: hasPrice,
        hint: hasPrice ? 'Valid GBP listing price set.' : 'Set a price above £0.00.',
      },
      {
        id: 'sku',
        label: `Internal SKU (${draft.sku || 'Missing'})`,
        ok: hasSku,
        hint: hasSku ? 'Matches StockFlow bag/SKU tracking.' : 'Link an inventory item or add a SKU.',
      },
      {
        id: 'photos',
        label: `Listing photos (${draft.photoIds?.length ?? 0} attached)`,
        ok: hasPhotos,
        hint: hasPhotos ? 'Cover photo ready for upload.' : 'Attach at least 1 product photo.',
      },
      {
        id: 'postcode',
        label: `UK item location postcode (${db.settings.ebayPostalCode || 'Not set'})`,
        ok: hasPostcode,
        hint: hasPostcode ? 'Configured in Settings → eBay UK Defaults.' : 'Add your UK postcode in Settings.',
      },
      {
        id: 'policies',
        label: 'eBay UK Business Policies (Postage, Payment, Returns)',
        ok: hasPolicies,
        hint: hasPolicies
          ? 'All 3 eBay UK policy IDs configured.'
          : 'Configure your policy IDs in Settings before direct publishing.',
      },
    ];
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="sf-eyebrow">Cross-Platform Copy Studio</p>
          <p className="mt-1 text-sm" style={{ color: 'var(--sf-muted)' }}>
            Craft clean Vinted, eBay UK, and Facebook Marketplace drafts with 1-click formatting &amp; copy.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="sf-btn"
            onClick={() => setAiPreviewOpen(true)}
            style={{
              background: 'var(--sf-panel-tint)',
              borderColor: 'var(--sf-line-active)',
            }}
          >
            <Sparkles size={15} style={{ color: 'var(--sf-accent)' }} />
            <span>AI Listing Generator</span>
            <StatusPill tone="accent" className="ml-0.5 text-[10px]">
              Preview · Offline
            </StatusPill>
          </button>

          <button
            type="button"
            className="sf-btn sf-btn-primary"
            onClick={() => openNewDraftModal()}
          >
            <Plus size={16} />
            <span>Write draft</span>
          </button>
        </div>
      </div>

      {/* Filter Pills + Search */}
      <div className="sf-card flex flex-col gap-3 p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter drafts by marketplace">
          {FILTER_OPTIONS.map((mp) => {
            const active = filterPlatform === mp;
            return (
              <button
                key={mp}
                type="button"
                aria-pressed={active}
                onClick={() => setFilterPlatform(mp)}
                className="min-h-[44px] rounded-full border px-3.5 text-xs font-semibold transition lg:min-h-[38px]"
                style={
                  active
                    ? {
                        background: 'var(--sf-accent-tint)',
                        borderColor: 'var(--sf-accent)',
                        color: 'var(--sf-accent)',
                      }
                    : {
                        background: 'var(--sf-panel-dim)',
                        borderColor: 'var(--sf-line)',
                        color: 'var(--sf-muted)',
                      }
                }
              >
                {mp}
              </button>
            );
          })}
        </div>

        <div className="relative w-full lg:max-w-xs">
          <Search
            size={15}
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2"
            style={{ color: 'var(--sf-muted)' }}
          />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search title, SKU, category…"
            className="sf-input pl-9"
          />
        </div>
      </div>

      {/* Responsive Draft Cards Grid */}
      {filteredDrafts.length === 0 ? (
        <EmptyState
          icon={<Tag size={20} />}
          title={db.drafts.length === 0 ? 'No listing drafts yet' : 'No drafts match this filter'}
          description={
            db.drafts.length === 0
              ? 'Create your first listing draft using our instant UK templates for Vinted, eBay UK, and Facebook Marketplace.'
              : 'Try switching marketplace filters or clearing your search.'
          }
          action={
            <button
              type="button"
              className="sf-btn sf-btn-primary"
              onClick={() => openNewDraftModal()}
            >
              <Plus size={15} />
              <span>Write first draft</span>
            </button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-[repeat(auto-fill,minmax(340px,1fr))]">
          {filteredDrafts.map((draft) => {
            const defaultCopyPlatform: 'Vinted' | 'eBay' | 'Facebook Marketplace' =
              draft.marketplace === 'eBay'
                ? 'eBay'
                : draft.marketplace === 'Facebook Marketplace'
                  ? 'Facebook Marketplace'
                  : 'Vinted';
            const isListed = draft.status === 'Listed' || draft.status === 'Published';
            const isEbay = draft.marketplace === 'eBay' || draft.marketplace === 'Both';

            return (
              <article
                key={draft.id}
                className="sf-card sf-card-interactive flex flex-col justify-between p-4"
              >
                <div>
                  <div className="flex items-start gap-3">
                    <CoverThumb
                      photoId={draft.photoIds?.[0]}
                      alt={draft.title || 'Listing draft'}
                      size={52}
                    />
                    <div className="min-w-0 flex-1">
                      <h3 className="line-clamp-2 text-[15px] font-bold leading-snug">
                        {draft.title || 'Untitled draft'}
                      </h3>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        <StatusPill tone={toneForMarketplace(draft.marketplace)}>
                          {draft.marketplace}
                        </StatusPill>
                        <StatusPill tone={toneForStatus(draft.status)}>{draft.status}</StatusPill>
                        {draft.sku && (
                          <span
                            className="sf-mono text-[11px] font-semibold"
                            style={{ color: 'var(--sf-muted)' }}
                          >
                            SKU {draft.sku}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="sf-mono shrink-0 text-base font-extrabold">
                      {formatGBP(draft.price)}
                    </div>
                  </div>

                  {draft.category && (
                    <div className="mt-2.5 text-xs font-medium" style={{ color: 'var(--sf-muted)' }}>
                      {draft.category}
                      {(draft.photoIds?.length ?? 0) > 0 && (
                        <> · {draft.photoIds!.length} {draft.photoIds!.length === 1 ? 'photo' : 'photos'}</>
                      )}
                    </div>
                  )}

                  <p
                    className="mt-2.5 line-clamp-3 whitespace-pre-line rounded-xl border p-2.5 text-xs leading-relaxed"
                    style={{
                      borderColor: 'var(--sf-line-soft)',
                      background: 'var(--sf-panel-dim)',
                      color: 'var(--sf-muted)',
                    }}
                  >
                    {draft.description || 'No description written yet.'}
                  </p>
                </div>

                {/* Actions Footer */}
                <div className="mt-4 space-y-2 border-t pt-3" style={{ borderColor: 'var(--sf-line-soft)' }}>
                  {/* 1-click platform copy switcher */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleCopyDraft(draft, defaultCopyPlatform)}
                      className="sf-btn sf-btn-compact flex-1"
                    >
                      <Copy size={13} />
                      <span>Copy {defaultCopyPlatform === 'Facebook Marketplace' ? 'FB' : defaultCopyPlatform}</span>
                    </button>
                    {defaultCopyPlatform !== 'Vinted' && (
                      <button
                        type="button"
                        onClick={() => void handleCopyDraft(draft, 'Vinted')}
                        className="sf-btn sf-btn-compact"
                        title="Copy formatted for Vinted"
                      >
                        Vinted
                      </button>
                    )}
                    {defaultCopyPlatform !== 'eBay' && (
                      <button
                        type="button"
                        onClick={() => void handleCopyDraft(draft, 'eBay')}
                        className="sf-btn sf-btn-compact"
                        title="Copy formatted for eBay UK"
                      >
                        eBay
                      </button>
                    )}
                    {defaultCopyPlatform !== 'Facebook Marketplace' && (
                      <button
                        type="button"
                        onClick={() => void handleCopyDraft(draft, 'Facebook Marketplace')}
                        className="sf-btn sf-btn-compact"
                        title="Copy hashtag-free text for Facebook Marketplace"
                      >
                        FB
                      </button>
                    )}
                  </div>

                  {/* Mark listed, eBay Checklist, Edit, Delete */}
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {!isListed && (
                        <button
                          type="button"
                          onClick={() => markDraftListed(draft.id)}
                          className="sf-btn sf-btn-primary sf-btn-compact"
                        >
                          <Check size={14} />
                          <span>Mark listed</span>
                        </button>
                      )}
                      {isEbay && (
                        <button
                          type="button"
                          onClick={() => setChecklistDraft(draft)}
                          className="sf-btn sf-btn-compact"
                        >
                          <ClipboardCheck size={14} />
                          <span>eBay Checklist</span>
                        </button>
                      )}
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        aria-label={`Edit draft ${draft.title}`}
                        onClick={() => openEditDraftModal(draft)}
                        className="sf-btn sf-btn-ghost sf-btn-compact"
                      >
                        <Edit3 size={14} />
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete draft ${draft.title}`}
                        onClick={() => setDeleteTarget(draft)}
                        className="sf-btn sf-btn-ghost sf-btn-compact"
                        style={{ color: 'var(--sf-danger)' }}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* WRITE / EDIT DRAFT MODAL */}
      <Modal
        open={draftModalOpen}
        onClose={() => setDraftModalOpen(false)}
        title={editingDraftId ? 'Edit Listing Draft' : 'Write Listing Draft'}
        subtitle="Link stock, apply a 1-click UK template, and attach cover photos stored locally."
        size="lg"
        footer={
          <>
            <button type="button" className="sf-btn" onClick={() => setDraftModalOpen(false)}>
              Cancel
            </button>
            <button type="button" className="sf-btn sf-btn-primary" onClick={handleSaveDraft}>
              {editingDraftId ? 'Save draft' : 'Create draft'}
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="sf-label" htmlFor="draft-inv-link">
                Link Inventory item (optional)
              </label>
              <select
                id="draft-inv-link"
                value={form.inventoryItemId}
                onChange={(e) => handleLinkInventory(e.target.value)}
                className="sf-select"
              >
                <option value="">Standalone draft…</option>
                {db.inventory
                  .filter((i) => i.status !== 'Sold')
                  .map((item) => (
                    <option key={item.id} value={item.id}>
                      SKU {item.sku ?? '—'} · {item.name}
                    </option>
                  ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="sf-label" htmlFor="draft-mp">
                  Marketplace
                </label>
                <select
                  id="draft-mp"
                  value={form.marketplace}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, marketplace: e.target.value as Marketplace }))
                  }
                  className="sf-select"
                >
                  {MARKETPLACE_CHOICES.map((mp) => (
                    <option key={mp} value={mp}>
                      {mp}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="sf-label" htmlFor="draft-status">
                  Status
                </label>
                <select
                  id="draft-status"
                  value={form.status}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      status: e.target.value as ListingDraft['status'],
                    }))
                  }
                  className="sf-select"
                >
                  <option value="Draft">Draft</option>
                  <option value="Ready">Ready</option>
                  <option value="Listed">Listed</option>
                </select>
              </div>
            </div>
          </div>

          {/* Smart Non-AI UK Template Buttons */}
          <div
            className="rounded-xl border p-3.5"
            style={{ borderColor: 'var(--sf-line)', background: 'var(--sf-panel-dim)' }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold">Smart UK Templates (instant, offline)</span>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => handleApplyTemplate('Vinted')}
                  className="sf-btn sf-btn-compact"
                >
                  <Wand2 size={13} />
                  <span>Format for Vinted</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleApplyTemplate('eBay')}
                  className="sf-btn sf-btn-compact"
                >
                  <Wand2 size={13} />
                  <span>Format for eBay UK</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleApplyTemplate('Facebook Marketplace')}
                  className="sf-btn sf-btn-compact"
                >
                  <Wand2 size={13} />
                  <span>Format for FB Marketplace</span>
                </button>
              </div>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label className="sf-label" htmlFor="draft-title">
                Listing title
              </label>
              <span
                className="sf-mono text-[11px]"
                style={{
                  color:
                    form.marketplace === 'eBay' && form.title.length > 80
                      ? 'var(--sf-danger)'
                      : 'var(--sf-muted)',
                }}
              >
                {form.title.length}
                {form.marketplace === 'eBay' ? ' / 80' : ' chars'}
              </span>
            </div>
            <input
              id="draft-title"
              type="text"
              value={form.title}
              onChange={(e) => setForm((prev) => ({ ...prev, title: e.target.value }))}
              placeholder="e.g. Barbour Beaufort Waxed Jacket Olive Large"
              className="sf-input"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="sf-label" htmlFor="draft-price">
                Listing price (£)
              </label>
              <input
                id="draft-price"
                type="number"
                step="0.01"
                min="0"
                value={form.price}
                onChange={(e) => setForm((prev) => ({ ...prev, price: e.target.value }))}
                placeholder="0.00"
                className="sf-input sf-mono"
              />
            </div>
            <div>
              <label className="sf-label" htmlFor="draft-category">
                Category
              </label>
              <input
                id="draft-category"
                type="text"
                value={form.category}
                onChange={(e) => setForm((prev) => ({ ...prev, category: e.target.value }))}
                placeholder="e.g. Outerwear"
                className="sf-input"
              />
            </div>
            <div>
              <label className="sf-label" htmlFor="draft-sku">
                SKU
              </label>
              <input
                id="draft-sku"
                type="text"
                value={form.sku}
                onChange={(e) => setForm((prev) => ({ ...prev, sku: e.target.value }))}
                placeholder="e.g. 104"
                className="sf-input sf-mono"
              />
            </div>
          </div>

          <div>
            <label className="sf-label" htmlFor="draft-desc">
              Description
            </label>
            <textarea
              id="draft-desc"
              rows={7}
              value={form.description}
              onChange={(e) => setForm((prev) => ({ ...prev, description: e.target.value }))}
              placeholder="Write your listing copy or click a Smart UK Template above…"
              className="sf-textarea"
            />
          </div>

          {/* Photo Picker (IndexedDB) */}
          <div>
            <div className="sf-label">Listing photos (stored locally in IndexedDB)</div>
            <label className="photo-picker">
              <div className="flex items-center gap-2.5 text-sm font-semibold">
                <ImagePlus size={18} style={{ color: 'var(--sf-accent)' }} />
                <span>{uploadingPhotos ? 'Compressing & saving photos…' : 'Attach product photos (JPG, PNG, WebP)'}</span>
              </div>
              <span className="text-xs font-medium" style={{ color: 'var(--sf-muted)' }}>
                {form.photoIds.length} / 15 attached
              </span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                multiple
                disabled={uploadingPhotos}
                onChange={(e) => void handleUploadPhotos(e)}
                className="sr-only"
              />
            </label>

            {form.photoIds.length > 0 && (
              <div className="mt-2.5 flex flex-wrap gap-2">
                {form.photoIds.map((pid) => (
                  <div key={pid} className="relative">
                    <CoverThumb photoId={pid} alt="Draft attachment" size={60} />
                    <button
                      type="button"
                      aria-label="Remove attached photo"
                      onClick={() =>
                        setForm((prev) => ({
                          ...prev,
                          photoIds: prev.photoIds.filter((id) => id !== pid),
                        }))
                      }
                      className="absolute -top-1.5 -right-1.5 flex h-6 w-6 items-center justify-center rounded-full border shadow-sm"
                      style={{
                        background: 'var(--sf-panel-elevated)',
                        borderColor: 'var(--sf-line-strong)',
                        color: 'var(--sf-danger)',
                      }}
                    >
                      <X size={12} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </Modal>

      {/* NON-FUNCTIONAL AI LISTING GENERATOR PREVIEW MODAL */}
      <Modal
        open={aiPreviewOpen}
        onClose={() => setAiPreviewOpen(false)}
        title="AI Listing Generator"
        subtitle="Photo-first listing workflow preview"
        size="lg"
        footer={
          <>
            <button type="button" className="sf-btn" onClick={() => setAiPreviewOpen(false)}>
              Close preview
            </button>
            <button
              type="button"
              className="sf-btn sf-btn-primary"
              onClick={() => {
                setAiPreviewOpen(false);
                openNewDraftModal(aiPreviewPlatform);
              }}
            >
              <Wand2 size={15} />
              <span>Switch to Write Draft with Smart UK Templates</span>
            </button>
          </>
        }
      >
        <div className="space-y-4">
          {/* Mandatory Initial Draft Notice Banner */}
          <div
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-3"
            style={{
              background: 'var(--sf-accent-tint)',
              borderColor: 'var(--sf-line-active)',
            }}
          >
            <div className="flex items-center gap-2.5">
              <Sparkles size={17} style={{ color: 'var(--sf-accent)' }} />
              <div className="text-sm font-bold" style={{ color: 'var(--sf-accent-ink)' }}>
                AI Engine Paused in Initial Draft — Use Smart UK Templates Instead
              </div>
            </div>
            <StatusPill tone="accent">AI Preview · Offline in Initial Draft</StatusPill>
          </div>

          <p className="text-sm" style={{ color: 'var(--sf-muted)' }}>
            In the full backend release, drop garment photos here to automatically extract brand,
            size, fabric, flaws, verified UK RRP, and tailored copy in your custom Vinted writing
            voice. No external API calls are made in this local-first draft.
          </p>

          {/* Preview Dropzone */}
          <div
            className="flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-8 text-center opacity-75"
            style={{ borderColor: 'var(--sf-line-strong)', background: 'var(--sf-panel-dim)' }}
          >
            <Upload size={24} style={{ color: 'var(--sf-accent)' }} />
            <div className="mt-2 text-sm font-bold">Drop garment &amp; care-label photos</div>
            <div className="mt-1 text-xs" style={{ color: 'var(--sf-muted)' }}>
              Up to 8 photos · Auto-reads size tags, brand labels &amp; flaws (preview only)
            </div>
          </div>

          {/* Preview Controls */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="sf-surface-dim p-3.5">
              <div className="sf-eyebrow">Target Channel</div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {(['Vinted', 'eBay', 'Facebook Marketplace'] as const).map((mp) => (
                  <button
                    key={mp}
                    type="button"
                    onClick={() => setAiPreviewPlatform(mp)}
                    className="min-h-[44px] rounded-full border px-3 text-xs font-semibold transition lg:min-h-[38px]"
                    style={
                      aiPreviewPlatform === mp
                        ? {
                            background: 'var(--sf-accent-tint)',
                            borderColor: 'var(--sf-accent)',
                            color: 'var(--sf-accent)',
                          }
                        : {
                            background: 'var(--sf-panel-elevated)',
                            borderColor: 'var(--sf-line)',
                          }
                    }
                  >
                    {mp}
                  </button>
                ))}
              </div>
            </div>

            <div className="sf-surface-dim p-3.5">
              <div className="sf-eyebrow">Verified UK RRP Lookup</div>
              <label className="mt-2.5 flex cursor-not-allowed items-center justify-between gap-3 text-xs opacity-75">
                <span style={{ color: 'var(--sf-muted)' }}>
                  Verify original UK retail price from official brand store
                </span>
                <input type="checkbox" disabled checked readOnly className="h-4 w-4" />
              </label>
            </div>
          </div>

          <div className="flex justify-end">
            <button type="button" disabled className="sf-btn">
              <Sparkles size={14} />
              <span>Generate with AI (Paused in Initial Draft)</span>
            </button>
          </div>
        </div>
      </Modal>

      {/* EBAY UK READINESS CHECKLIST MODAL */}
      <Modal
        open={Boolean(checklistDraft)}
        onClose={() => setChecklistDraft(null)}
        title="eBay UK Readiness & Preview"
        subtitle="Verify listing compliance before copying or publishing to eBay UK."
        size="md"
        footer={
          <>
            <Link
              to="/settings"
              onClick={() => setChecklistDraft(null)}
              className="sf-btn"
            >
              Configure eBay Defaults
            </Link>
            <button
              type="button"
              className="sf-btn sf-btn-primary"
              onClick={() => {
                if (checklistDraft) {
                  void handleCopyDraft(checklistDraft, 'eBay');
                }
              }}
            >
              <Copy size={15} />
              <span>Copy eBay UK Listing</span>
            </button>
          </>
        }
      >
        {checklistDraft && (() => {
          const checks = getEbayChecklistItems(checklistDraft);
          const passed = checks.filter((c) => c.ok).length;
          return (
            <div className="space-y-4">
              <div className="flex items-center justify-between rounded-xl border px-3.5 py-2.5" style={{ borderColor: 'var(--sf-line)', background: 'var(--sf-panel-dim)' }}>
                <span className="text-sm font-bold">Readiness score</span>
                <StatusPill tone={passed === checks.length ? 'success' : 'warning'}>
                  {passed} / {checks.length} ready
                </StatusPill>
              </div>

              <ul className="space-y-2">
                {checks.map((item) => (
                  <li
                    key={item.id}
                    className="flex items-start gap-2.5 rounded-xl border p-3"
                    style={{ borderColor: 'var(--sf-line)', background: 'var(--sf-panel-elevated)' }}
                  >
                    {item.ok ? (
                      <CheckCircle2
                        size={17}
                        className="mt-0.5 shrink-0"
                        style={{ color: 'var(--sf-success)' }}
                      />
                    ) : (
                      <AlertCircle
                        size={17}
                        className="mt-0.5 shrink-0"
                        style={{ color: 'var(--sf-warning)' }}
                      />
                    )}
                    <div className="min-w-0 text-xs">
                      <div className="font-bold">{item.label}</div>
                      <div className="mt-0.5" style={{ color: 'var(--sf-muted)' }}>
                        {item.hint}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          );
        })()}
      </Modal>

      {/* DELETE DRAFT CONFIRMATION */}
      <ConfirmModal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) deleteListingDraft(deleteTarget.id);
        }}
        title="Delete Listing Draft?"
        message={
          deleteTarget
            ? `Delete "${deleteTarget.title || 'Untitled draft'}"? You can restore it later from Settings → Recently Deleted.`
            : ''
        }
        confirmLabel="Delete draft"
        variant="danger"
      />
    </div>
  );
}
