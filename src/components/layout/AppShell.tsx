import { useEffect, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { Bell, Mail, Menu, Search } from 'lucide-react';
import { Sidebar } from '@/components/layout/Sidebar';
import { MobileBottomNav } from '@/components/layout/MobileBottomNav';
import { ToastContainer } from '@/components/ui/ToastContainer';
import { useStockFlowStore } from '@/store/useStockFlowStore';
import { getInventoryAgeDays } from '@/lib/dates';
import { isCompletedSale, isRefundedOrder, orderPayoutStatus } from '@/lib/money';

const PAGE_TITLES: Record<string, string> = {
  '/': 'Overview',
  '/inventory': 'Inventory',
  '/sales': 'Sales',
  '/listings': 'Listing Studio',
  '/expenses': 'Expenses & Tax',
  '/settings': 'Settings & Data',
};

interface AppShellProps {
  children: ReactNode;
  dialogs?: ReactNode;
}

export function AppShell({ children, dialogs }: AppShellProps) {
  const { pathname } = useLocation();
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);

  const db = useStockFlowStore((s) => s.db);
  const setActiveShellDialog = useStockFlowStore((s) => s.setActiveShellDialog);

  const pageTitle = PAGE_TITLES[pathname] ?? 'StockFlow 2';

  // Close mobile drawer on Escape; open Global Search on Cmd/Ctrl+K
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setActiveShellDialog('search');
        return;
      }
      if (event.key === 'Escape' && mobileDrawerOpen) {
        setMobileDrawerOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileDrawerOpen, setActiveShellDialog]);

  // Compute live unread badges for Shipping Labels & Notifications
  const unreadLabels = (db.shippingLabels ?? []).filter((l) => !l.usedAt && !l.read).length;

  const awaitingDispatchCount = db.orders.filter(
    (o) =>
      !isRefundedOrder(o) &&
      o.status !== 'Cancelled' &&
      !o.dispatchedAt &&
      (o.dispatchStatus === 'Awaiting dispatch' || o.status === 'Awaiting dispatch'),
  ).length;
  const reviewCount = db.orders.filter(
    (o) => isCompletedSale(o) && !isRefundedOrder(o) && (o.cost === null || (!o.purchaseDate && orderPayoutStatus(o) === 'Received')),
  ).length;
  const staleCount = db.inventory.filter((item) => {
    if (['Sold', 'Returned', 'Damaged', 'Missing', 'Arriving'].includes(item.status)) return false;
    const days = getInventoryAgeDays(item);
    return days !== null && days >= 28;
  }).length;
  const readMap = db.settings.notifications?.read ?? {};
  const notificationBadgeCount =
    (readMap['summary:dispatch'] ? 0 : awaitingDispatchCount) +
    (readMap['summary:review'] ? 0 : reviewCount) +
    (readMap['summary:stale'] ? 0 : staleCount);

  return (
    <div className="flex min-h-dvh w-full">
      <Sidebar mobileOpen={mobileDrawerOpen} onCloseMobile={() => setMobileDrawerOpen(false)} />

      <div className="flex min-w-0 flex-1 flex-col md:p-3.5 md:pl-3">
        <div
          className="flex min-h-dvh flex-1 flex-col md:min-h-0 md:rounded-[26px] md:border"
          style={{
            background:
              'linear-gradient(155deg, var(--sf-panel), var(--sf-panel-dim) 58%, var(--sf-panel))',
            borderColor: 'var(--sf-line)',
            boxShadow: 'var(--sf-shadow-md)',
          }}
        >
          {/* Sticky Topbar (Theme toggle moved to sidebar footer so mobile title never clips) */}
          <header
            className="sticky top-0 z-30 flex items-center justify-between gap-3 border-b px-4 py-3 sm:px-6 md:rounded-t-[26px]"
            style={{
              background: 'var(--sf-panel-float)',
              borderColor: 'var(--sf-line)',
              backdropFilter: 'blur(12px)',
            }}
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(true)}
                aria-label="Open navigation menu"
                className="sf-btn sf-btn-ghost !min-h-[44px] !min-w-[44px] !px-0 md:hidden"
              >
                <Menu size={20} />
              </button>
              <h1 className="truncate text-xl font-extrabold tracking-tight sm:text-2xl">
                {pageTitle}
              </h1>
            </div>

            <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
              <button
                type="button"
                onClick={() => setActiveShellDialog('search')}
                aria-label="Global search (Cmd+K)"
                className="sf-btn !min-h-[44px] !px-3"
              >
                <Search size={16} />
                <span className="hidden text-xs font-medium sm:inline" style={{ color: 'var(--sf-muted)' }}>
                  Search
                </span>
                <kbd
                  className="hidden rounded border px-1.5 py-0.5 text-[10px] font-semibold lg:inline"
                  style={{
                    borderColor: 'var(--sf-line)',
                    background: 'var(--sf-panel-dim)',
                    color: 'var(--sf-muted)',
                  }}
                >
                  ⌘K
                </kbd>
              </button>

              <button
                type="button"
                onClick={() => setActiveShellDialog('shipping')}
                aria-label={
                  unreadLabels > 0 ? `Shipping labels (${unreadLabels} unread)` : 'Shipping labels'
                }
                className="sf-btn relative !min-h-[44px] !min-w-[44px] !px-2.5"
              >
                <Mail size={17} />
                <span className="hidden text-xs font-semibold lg:inline">Labels</span>
                {unreadLabels > 0 && (
                  <span
                    className="sf-mono absolute -top-1 -right-1 flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[10px] font-bold"
                    style={{ background: 'var(--sf-accent)', color: 'var(--sf-action-ink)' }}
                  >
                    {unreadLabels > 99 ? '99+' : unreadLabels}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setActiveShellDialog('notifications')}
                aria-label={
                  notificationBadgeCount > 0
                    ? `Notifications (${notificationBadgeCount} alerts)`
                    : 'Notifications'
                }
                className="sf-btn relative !min-h-[44px] !min-w-[44px] !px-2.5"
              >
                <Bell size={17} />
                {notificationBadgeCount > 0 && (
                  <span
                    className="sf-mono absolute -top-1 -right-1 flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[10px] font-bold"
                    style={{ background: 'var(--sf-warning)', color: '#fff' }}
                  >
                    {notificationBadgeCount > 99 ? '99+' : notificationBadgeCount}
                  </span>
                )}
              </button>
            </div>
          </header>

          {/* Main scrollable content with extra bottom padding on mobile for 5-tab bar */}
          <main className="mx-auto w-full max-w-[1380px] flex-1 px-4 pt-5 pb-24 sm:px-6 md:pb-8">
            {children}
          </main>
        </div>
      </div>

      <MobileBottomNav onOpenMore={() => setMobileDrawerOpen(true)} />
      {dialogs}
      <ToastContainer />
    </div>
  );
}
