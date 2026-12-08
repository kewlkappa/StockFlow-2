import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from '@/components/layout/AppShell';
import { GlobalSearchModal } from '@/components/dialogs/GlobalSearchModal';
import { NotificationsDrawer } from '@/components/dialogs/NotificationsDrawer';
import { ShippingMailboxModal } from '@/components/dialogs/ShippingMailboxModal';

const OverviewPage = lazy(() =>
  import('@/pages/OverviewPage').then((m) => ({ default: m.OverviewPage })),
);
const InventoryPage = lazy(() =>
  import('@/pages/InventoryPage').then((m) => ({ default: m.InventoryPage })),
);
const SalesPage = lazy(() =>
  import('@/pages/SalesPage').then((m) => ({ default: m.SalesPage })),
);
const ListingsPage = lazy(() =>
  import('@/pages/ListingsPage').then((m) => ({ default: m.ListingsPage })),
);
const ExpensesPage = lazy(() =>
  import('@/pages/ExpensesPage').then((m) => ({ default: m.ExpensesPage })),
);
const SettingsPage = lazy(() =>
  import('@/pages/SettingsPage').then((m) => ({ default: m.SettingsPage })),
);

function RouteLoadingFallback() {
  return (
    <div
      className="flex min-h-[240px] items-center justify-center rounded-2xl border text-sm"
      style={{ borderColor: 'var(--sf-line)', color: 'var(--sf-muted)' }}
    >
      Loading workspace…
    </div>
  );
}

export function App() {
  return (
    <AppShell
      dialogs={
        <>
          <GlobalSearchModal />
          <NotificationsDrawer />
          <ShippingMailboxModal />
        </>
      }
    >
      <Suspense fallback={<RouteLoadingFallback />}>
        <Routes>
          <Route path="/" element={<OverviewPage />} />
          <Route path="/inventory" element={<InventoryPage />} />
          <Route path="/sales" element={<SalesPage />} />
          <Route path="/listings" element={<ListingsPage />} />
          <Route path="/expenses" element={<ExpensesPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </AppShell>
  );
}
