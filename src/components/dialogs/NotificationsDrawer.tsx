import { useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  Bell,
  CheckCheck,
  Clock,
  Sparkles,
  Truck,
  X,
} from 'lucide-react';
import { StatusPill } from '@/components/ui/StatusPill';
import { formatUkDate, getInventoryAgeDays } from '@/lib/dates';
import {
  calcNetSaleRevenuePence,
  calcOrderProfitPence,
  formatGBP,
  fromPence,
  isCompletedSale,
  isRefundedOrder,
  orderPayoutStatus,
} from '@/lib/money';
import { useStockFlowStore } from '@/store/useStockFlowStore';

interface AlertEntry {
  key: string;
  title: string;
  subtitle: string;
  to: string;
}

export function NotificationsDrawer() {
  const open = useStockFlowStore((s) => s.activeShellDialog === 'notifications');
  const setActiveShellDialog = useStockFlowStore((s) => s.setActiveShellDialog);
  const db = useStockFlowStore((s) => s.db);
  const markNotificationsRead = useStockFlowStore((s) => s.markNotificationsRead);
  const pushToast = useStockFlowStore((s) => s.pushToast);
  const navigate = useNavigate();

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setActiveShellDialog(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, setActiveShellDialog]);

  const readMap = db.settings.notifications?.read ?? {};

  const groups = useMemo(() => {
    const [watchDays, staleDays] = db.settings.inventoryAgeThresholds ?? [14, 28];

    const awaitingDispatch: AlertEntry[] = db.orders
      .filter(
        (o) =>
          !isRefundedOrder(o) &&
          o.status !== 'Cancelled' &&
          !o.dispatchedAt &&
          (o.dispatchStatus === 'Awaiting dispatch' || o.status === 'Awaiting dispatch'),
      )
      .map((o) => ({
        key: `dispatch:${o.id}`,
        title: `${o.saleNumber ? `#${o.saleNumber} · ` : ''}${o.itemName}`,
        subtitle: `${o.marketplace} · Sold ${formatUkDate(o.date)} · ${formatGBP(o.sale)}`,
        to: '/sales?filter=dispatch',
      }));

    const salesToReview: AlertEntry[] = db.orders
      .filter(
        (o) =>
          isCompletedSale(o) &&
          !isRefundedOrder(o) &&
          (o.cost === null || (!o.purchaseDate && orderPayoutStatus(o) === 'Received')),
      )
      .map((o) => ({
        key: `review:${o.id}`,
        title: `${o.saleNumber ? `#${o.saleNumber} · ` : ''}${o.itemName}`,
        subtitle:
          o.cost === null
            ? 'Missing purchase cost — add buy cost for exact profit & ROI'
            : 'Missing purchase date — add date to track turnover days',
        to: '/sales?filter=review',
      }));

    const unsold4Plus: AlertEntry[] = [];
    const unsold2To4: AlertEntry[] = [];

    for (const item of db.inventory) {
      if (['Sold', 'Returned', 'Damaged', 'Missing', 'Arriving'].includes(item.status)) continue;
      const days = getInventoryAgeDays(item);
      if (days === null) continue;
      if (days >= staleDays) {
        unsold4Plus.push({
          key: `stale:${item.id}`,
          title: `${item.sku ? `SKU ${item.sku} · ` : ''}${item.name}`,
          subtitle: `${days} days in stock · ${item.status} · Target ${formatGBP(item.targetPrice)}`,
          to: '/inventory?filter=stale',
        });
      } else if (days >= watchDays) {
        unsold2To4.push({
          key: `watch:${item.id}`,
          title: `${item.sku ? `SKU ${item.sku} · ` : ''}${item.name}`,
          subtitle: `${days} days in stock · ${item.status} · Consider relisting or price drop`,
          to: '/inventory?ageBand=1',
        });
      }
    }

    // £1,000 Revenue & Profit milestones
    const completedNonRef = db.orders.filter((o) => isCompletedSale(o) && !isRefundedOrder(o));
    const totalRevGbp = fromPence(
      completedNonRef.reduce((sum, o) => sum + calcNetSaleRevenuePence(o), 0),
    );
    const totalProfitGbp = fromPence(
      completedNonRef.reduce((sum, o) => sum + (calcOrderProfitPence(o) ?? 0), 0),
    );

    const milestones: AlertEntry[] = [];
    const revThousands = Math.floor(totalRevGbp / 1000);
    if (revThousands >= 1) {
      milestones.push({
        key: `milestone:rev:${revThousands * 1000}`,
        title: `Reached ${formatGBP(revThousands * 1000)} Net Revenue Milestone`,
        subtitle: `Total completed sales revenue now at ${formatGBP(totalRevGbp)}.`,
        to: '/',
      });
    }
    const profitThousands = Math.floor(totalProfitGbp / 1000);
    if (profitThousands >= 1) {
      milestones.push({
        key: `milestone:profit:${profitThousands * 1000}`,
        title: `Reached ${formatGBP(profitThousands * 1000)} Recorded Profit Milestone`,
        subtitle: `Total recorded reseller net profit now at ${formatGBP(totalProfitGbp)}.`,
        to: '/',
      });
    }

    return [
      {
        id: 'dispatch',
        summaryKey: 'summary:dispatch',
        label: 'Awaiting dispatch',
        tone: 'warning' as const,
        icon: Truck,
        items: awaitingDispatch,
      },
      {
        id: 'review',
        summaryKey: 'summary:review',
        label: 'Sales to review',
        tone: 'danger' as const,
        icon: AlertCircle,
        items: salesToReview,
      },
      {
        id: 'stale',
        summaryKey: 'summary:stale',
        label: 'Unsold 4+ weeks',
        tone: 'danger' as const,
        icon: Clock,
        items: unsold4Plus,
      },
      {
        id: 'watch',
        summaryKey: 'summary:watch',
        label: 'Unsold 2–4 weeks',
        tone: 'warning' as const,
        icon: Clock,
        items: unsold2To4,
      },
      {
        id: 'milestones',
        summaryKey: 'summary:milestones',
        label: '£1,000 Revenue / Profit Milestones',
        tone: 'success' as const,
        icon: Sparkles,
        items: milestones,
      },
    ];
  }, [db]);

  const allKeys = useMemo(() => {
    const keys = ['summary:dispatch', 'summary:review', 'summary:stale', 'summary:watch', 'summary:milestones'];
    for (const group of groups) {
      for (const item of group.items) keys.push(item.key);
    }
    return keys;
  }, [groups]);

  const totalAlerts = groups.reduce((sum, g) => sum + g.items.length, 0);

  if (!open) return null;

  const closeDrawer = () => setActiveShellDialog(null);

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      style={{ background: 'var(--sf-scrim)', backdropFilter: 'blur(2px)' }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) closeDrawer();
      }}
      data-testid="notifications-drawer-backdrop"
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Notifications and alerts"
        className="sf-animate-in flex h-full w-full max-w-md flex-col border-l shadow-2xl"
        style={{
          background: 'var(--sf-panel)',
          borderColor: 'var(--sf-line)',
        }}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between gap-3 border-b px-5 py-4"
          style={{ borderColor: 'var(--sf-line)' }}
        >
          <div className="flex items-center gap-2.5">
            <Bell size={18} style={{ color: 'var(--sf-accent)' }} />
            <div>
              <h2 className="text-base font-bold">Notifications</h2>
              <p className="text-xs" style={{ color: 'var(--sf-muted)' }}>
                {totalAlerts} actionable {totalAlerts === 1 ? 'alert' : 'alerts'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                markNotificationsRead(allKeys);
                pushToast({ type: 'info', message: 'Marked all notifications read.' });
              }}
              className="sf-btn sf-btn-compact"
            >
              <CheckCheck size={14} />
              <span>Mark all read</span>
            </button>
            <button
              type="button"
              onClick={closeDrawer}
              aria-label="Close notifications"
              className="sf-btn sf-btn-ghost sf-btn-compact"
            >
              <X size={17} />
            </button>
          </div>
        </div>

        {/* Grouped Alerts Body */}
        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {totalAlerts === 0 ? (
            <div
              className="rounded-2xl border border-dashed px-5 py-10 text-center"
              style={{ borderColor: 'var(--sf-line-strong)', background: 'var(--sf-panel-dim)' }}
            >
              <div className="text-sm font-bold">All caught up</div>
              <p className="mt-1 text-xs" style={{ color: 'var(--sf-muted)' }}>
                No pending dispatches, uncosted sales, or ageing stock alerts right now.
              </p>
            </div>
          ) : (
            groups.map((group) => {
              if (group.items.length === 0) return null;
              const Icon = group.icon;
              const groupRead = Boolean(readMap[group.summaryKey]);
              return (
                <section key={group.id} className="space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--sf-muted)' }}>
                      <Icon size={14} />
                      <span>{group.label}</span>
                    </div>
                    <StatusPill tone={groupRead ? 'neutral' : group.tone}>
                      {group.items.length}
                    </StatusPill>
                  </div>

                  <div className="space-y-1.5">
                    {group.items.map((item) => {
                      const isRead = groupRead || Boolean(readMap[item.key]);
                      return (
                        <button
                          key={item.key}
                          type="button"
                          onClick={() => {
                            markNotificationsRead([item.key]);
                            navigate(item.to);
                            closeDrawer();
                          }}
                          className="flex min-h-[52px] w-full items-start gap-2.5 rounded-xl border p-3 text-left transition"
                          style={{
                            borderColor: isRead ? 'var(--sf-line-soft)' : 'var(--sf-line-strong)',
                            background: isRead ? 'var(--sf-panel-dim)' : 'var(--sf-panel-elevated)',
                          }}
                        >
                          <span
                            className="mt-1.5 h-2 w-2 shrink-0 rounded-full"
                            style={{
                              background: isRead ? 'var(--sf-line-strong)' : 'var(--sf-accent)',
                            }}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-sm font-semibold">{item.title}</div>
                            <div className="mt-0.5 text-xs" style={{ color: 'var(--sf-muted)' }}>
                              {item.subtitle}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>
              );
            })
          )}
        </div>
      </aside>
    </div>
  );
}
