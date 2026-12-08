import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  Boxes,
  Package,
  Search,
  Sparkles,
  TrendingUp,
  Truck,
  X,
} from 'lucide-react';
import { StatusPill, toneForMarketplace, toneForStatus } from '@/components/ui/StatusPill';
import { formatGBP } from '@/lib/money';
import { useStockFlowStore } from '@/store/useStockFlowStore';

interface SearchResultItem {
  id: string;
  group: 'Inventory' | 'Sales' | 'Listing Drafts' | 'Wholesale Bundles' | 'Incoming Orders';
  title: string;
  subtitle: string;
  badge?: string;
  badgeTone?: 'neutral' | 'success' | 'warning' | 'danger' | 'accent' | 'vinted' | 'ebay' | 'fb';
  amount?: string;
  to: string;
}

const QUICK_ROUTES = [
  { label: 'Overview', to: '/', hint: 'KPIs, goal & monthly targets' },
  { label: 'Inventory', to: '/inventory', hint: 'Stock, incoming & wholesale bundles' },
  { label: 'Sales', to: '/sales', hint: 'Orders, payouts & margins' },
  { label: 'Listing Studio', to: '/listings', hint: 'Vinted, eBay UK & FB drafts' },
  { label: 'Expenses & Tax', to: '/expenses', hint: 'HMRC tax year & mileage' },
  { label: 'Settings & Data', to: '/settings', hint: 'Backups, theme & defaults' },
];

export function GlobalSearchModal() {
  const open = useStockFlowStore((s) => s.activeShellDialog === 'search');
  const setActiveShellDialog = useStockFlowStore((s) => s.setActiveShellDialog);
  const db = useStockFlowStore((s) => s.db);
  const navigate = useNavigate();

  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setSelectedIndex(0);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const frame = requestAnimationFrame(() => inputRef.current?.focus());
    return () => {
      document.body.style.overflow = prevOverflow;
      cancelAnimationFrame(frame);
    };
  }, [open]);

  const results = useMemo<SearchResultItem[]>(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const numericToken = q.replace(/^sku\s*/i, '').replace(/^#/, '').trim();
    const out: SearchResultItem[] = [];

    for (const item of db.inventory) {
      const hit =
        item.name.toLowerCase().includes(q) ||
        (item.brand ?? '').toLowerCase().includes(q) ||
        (item.size ?? '').toLowerCase().includes(q) ||
        (item.category ?? '').toLowerCase().includes(q) ||
        (item.sku ? `sku ${item.sku}`.includes(q) || item.sku.toLowerCase() === numericToken : false);
      if (hit) {
        out.push({
          id: `inv-${item.id}`,
          group: 'Inventory',
          title: item.name,
          subtitle: [
            item.sku ? `SKU ${item.sku}` : null,
            item.brand,
            item.size ? `Size ${item.size}` : null,
          ]
            .filter(Boolean)
            .join(' · '),
          badge: item.status,
          badgeTone: toneForStatus(item.status),
          amount: item.targetPrice !== null ? formatGBP(item.targetPrice) : undefined,
          to: `/inventory?q=${encodeURIComponent(item.sku || item.name)}`,
        });
      }
      if (out.length >= 24) break;
    }

    for (const order of db.orders) {
      const hit =
        order.itemName.toLowerCase().includes(q) ||
        order.marketplace.toLowerCase().includes(q) ||
        (order.ref ?? '').toLowerCase().includes(q) ||
        (order.sku ? `sku ${order.sku}`.includes(q) || order.sku.toLowerCase() === numericToken : false) ||
        (order.saleNumber != null &&
          (`#${order.saleNumber}`.includes(q) || String(order.saleNumber) === numericToken));
      if (hit) {
        out.push({
          id: `ord-${order.id}`,
          group: 'Sales',
          title: order.itemName,
          subtitle: [
            order.saleNumber != null ? `Sale #${order.saleNumber}` : null,
            order.sku ? `SKU ${order.sku}` : null,
            order.date,
          ]
            .filter(Boolean)
            .join(' · '),
          badge: order.marketplace,
          badgeTone: toneForMarketplace(order.marketplace),
          amount: formatGBP(order.sale),
          to: `/sales?q=${encodeURIComponent(order.saleNumber != null ? `#${order.saleNumber}` : order.sku || order.itemName)}`,
        });
      }
      if (out.length >= 36) break;
    }

    for (const draft of db.drafts) {
      const hit =
        draft.title.toLowerCase().includes(q) ||
        draft.description.toLowerCase().includes(q) ||
        (draft.sku ?? '').toLowerCase().includes(q) ||
        (draft.category ?? '').toLowerCase().includes(q) ||
        draft.marketplace.toLowerCase().includes(q);
      if (hit) {
        out.push({
          id: `drf-${draft.id}`,
          group: 'Listing Drafts',
          title: draft.title || 'Untitled draft',
          subtitle: [draft.sku ? `SKU ${draft.sku}` : null, draft.category, draft.status]
            .filter(Boolean)
            .join(' · '),
          badge: draft.marketplace,
          badgeTone: toneForMarketplace(draft.marketplace),
          amount: draft.price !== null ? formatGBP(draft.price) : undefined,
          to: '/listings',
        });
      }
    }

    for (const bundle of db.wholesaleBundles) {
      if (bundle.deletedAt) continue;
      const hit =
        bundle.name.toLowerCase().includes(q) ||
        (bundle.supplier ?? '').toLowerCase().includes(q) ||
        (bundle.reference ?? '').toLowerCase().includes(q);
      if (hit) {
        out.push({
          id: `wb-${bundle.id}`,
          group: 'Wholesale Bundles',
          title: bundle.name,
          subtitle: [bundle.supplier, `${bundle.quantity} pcs`, bundle.reference]
            .filter(Boolean)
            .join(' · '),
          badge: bundle.status,
          badgeTone: toneForStatus(bundle.status),
          amount: formatGBP(bundle.totalCost),
          to: `/inventory?q=${encodeURIComponent(bundle.name)}`,
        });
      }
    }

    for (const inc of db.incomingOrders) {
      const hit =
        inc.name.toLowerCase().includes(q) ||
        (inc.brand ?? '').toLowerCase().includes(q) ||
        (inc.source ?? '').toLowerCase().includes(q);
      if (hit) {
        out.push({
          id: `inc-${inc.id}`,
          group: 'Incoming Orders',
          title: inc.name,
          subtitle: [inc.brand, inc.source, inc.size ? `Size ${inc.size}` : null]
            .filter(Boolean)
            .join(' · '),
          badge: inc.status,
          badgeTone: toneForStatus(inc.status),
          amount: inc.buyCost !== null ? formatGBP(inc.buyCost) : undefined,
          to: '/inventory#incoming',
        });
      }
    }

    return out.slice(0, 30);
  }, [query, db]);

  const closeModal = () => setActiveShellDialog(null);

  const goTo = (to: string) => {
    navigate(to);
    closeModal();
  };

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setActiveShellDialog(null);
        return;
      }
      if (results.length === 0) return;
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setSelectedIndex((idx) => (idx + 1) % results.length);
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        setSelectedIndex((idx) => (idx - 1 + results.length) % results.length);
      } else if (event.key === 'Enter') {
        const picked = results[selectedIndex];
        if (picked) {
          event.preventDefault();
          navigate(picked.to);
          setActiveShellDialog(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, results, selectedIndex, navigate, setActiveShellDialog]);

  if (!open) return null;

  const groupIcon = (group: SearchResultItem['group']) => {
    switch (group) {
      case 'Inventory':
        return <Package size={15} />;
      case 'Sales':
        return <TrendingUp size={15} />;
      case 'Listing Drafts':
        return <Sparkles size={15} />;
      case 'Wholesale Bundles':
        return <Boxes size={15} />;
      case 'Incoming Orders':
        return <Truck size={15} />;
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center p-3 pt-12 sm:p-6 sm:pt-20"
      style={{ background: 'var(--sf-scrim)', backdropFilter: 'blur(3px)' }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) closeModal();
      }}
      data-testid="global-search-backdrop"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Global StockFlow search"
        className="sf-animate-in flex max-h-[80dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border"
        style={{
          background: 'var(--sf-panel)',
          borderColor: 'var(--sf-line-strong)',
          boxShadow: 'var(--sf-shadow-lg)',
        }}
      >
        {/* Search Input Header */}
        <div
          className="flex items-center gap-3 border-b px-4 py-3 transition focus-within:border-[var(--sf-accent)] focus-within:ring-2 focus-within:ring-inset focus-within:ring-[var(--sf-focus-ring)]"
          style={{ borderColor: 'var(--sf-line)' }}
        >
          <Search size={18} style={{ color: 'var(--sf-accent)' }} />
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            placeholder="Search Inventory, SKU 101, Sale #107, Drafts, Wholesale, Incoming…"
            className="w-full bg-transparent text-sm font-medium outline-none"
          />
          <button
            type="button"
            onClick={closeModal}
            aria-label="Close search"
            className="sf-btn sf-btn-ghost sf-btn-compact"
          >
            <X size={16} />
          </button>
        </div>

        {/* Results Body */}
        <div className="flex-1 overflow-y-auto p-3">
          {query.trim() === '' ? (
            <div className="space-y-3 p-1">
              <div className="sf-eyebrow px-2">Jump to Workspace</div>
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {QUICK_ROUTES.map((rt) => (
                  <button
                    key={rt.to}
                    type="button"
                    onClick={() => goTo(rt.to)}
                    className="flex min-h-[48px] items-center justify-between rounded-xl border px-3 py-2 text-left transition"
                    style={{
                      borderColor: 'var(--sf-line)',
                      background: 'var(--sf-panel-elevated)',
                    }}
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-bold">{rt.label}</div>
                      <div className="truncate text-xs" style={{ color: 'var(--sf-muted)' }}>
                        {rt.hint}
                      </div>
                    </div>
                    <ArrowRight size={14} style={{ color: 'var(--sf-muted)' }} />
                  </button>
                ))}
              </div>
            </div>
          ) : results.length === 0 ? (
            <div className="px-4 py-10 text-center text-sm" style={{ color: 'var(--sf-muted)' }}>
              No matches found for &ldquo;{query.trim()}&rdquo;.
            </div>
          ) : (
            <div className="space-y-1">
              {results.map((item, idx) => {
                const active = idx === selectedIndex;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={() => goTo(item.to)}
                    className="flex min-h-[52px] w-full items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition"
                    style={{
                      background: active ? 'var(--sf-accent-tint)' : 'transparent',
                      borderColor: active ? 'var(--sf-line-active)' : 'transparent',
                    }}
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border"
                        style={{
                          background: 'var(--sf-panel-elevated)',
                          borderColor: 'var(--sf-line)',
                          color: 'var(--sf-accent)',
                        }}
                      >
                        {groupIcon(item.group)}
                      </span>
                      <div className="min-w-0">
                        <div className="truncate text-sm font-bold">{item.title}</div>
                        <div className="truncate text-xs" style={{ color: 'var(--sf-muted)' }}>
                          <span className="font-semibold">{item.group}</span>
                          {item.subtitle ? ` · ${item.subtitle}` : ''}
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      {item.amount && (
                        <span className="sf-mono text-xs font-bold">{item.amount}</span>
                      )}
                      {item.badge && (
                        <StatusPill tone={item.badgeTone ?? 'neutral'}>{item.badge}</StatusPill>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer Hints */}
        <div
          className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2.5 text-[11px]"
          style={{
            borderColor: 'var(--sf-line)',
            background: 'var(--sf-panel-dim)',
            color: 'var(--sf-muted)',
          }}
        >
          <div className="flex items-center gap-3">
            <span>
              <kbd className="rounded border px-1.5 py-0.5 font-semibold" style={{ borderColor: 'var(--sf-line-strong)' }}>
                ⌘K
              </kbd>{' '}
              to search anywhere
            </span>
            <span>
              <kbd className="rounded border px-1.5 py-0.5 font-semibold" style={{ borderColor: 'var(--sf-line-strong)' }}>
                ↑↓
              </kbd>{' '}
              navigate
            </span>
          </div>
          <span>
            <kbd className="rounded border px-1.5 py-0.5 font-semibold" style={{ borderColor: 'var(--sf-line-strong)' }}>
              Esc
            </kbd>{' '}
            to close
          </span>
        </div>
      </div>
    </div>
  );
}
