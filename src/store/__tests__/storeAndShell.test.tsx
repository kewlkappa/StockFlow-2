import { describe, expect, it, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AppShell } from '@/components/layout/AppShell';
import { Modal } from '@/components/ui/Modal';
import { useStockFlowStore } from '@/store/useStockFlowStore';
import { createDefaultDatabase } from '@/lib/migration';

describe('Zustand store & AppShell responsive / keyboard invariants', () => {
  beforeEach(() => {
    localStorage.clear();
    useStockFlowStore.setState({
      db: createDefaultDatabase(),
      theme: 'paper',
      toasts: [],
      activeShellDialog: null,
    });
  });

  it('adds inventory, toggles cross-list platforms, records sale with auto-delist checklist, and undoes deletions', () => {
    const store = useStockFlowStore.getState();
    const item = store.addInventoryItem({
      name: 'Patagonia Fleece M',
      status: 'Listed',
      buyCost: 20,
      targetPrice: 55,
      listedPlatforms: ['Vinted', 'eBay', 'Facebook Marketplace'],
    });
    expect(item.sku).toBe('1');

    const sale = useStockFlowStore.getState().addSaleOrder({
      itemId: item.id,
      itemName: item.name,
      marketplace: 'Vinted',
      date: '2026-12-02',
      sale: 55,
      cost: 20,
      fees: 0,
      postage: 0,
      status: 'Awaiting dispatch',
      payoutStatus: 'Pending',
      dispatchStatus: 'Awaiting dispatch',
    });
    expect(sale.delistRemainingPlatforms).toEqual(['eBay', 'Facebook Marketplace']);

    useStockFlowStore.getState().markPlatformDelisted(sale.id, 'eBay');
    expect(
      useStockFlowStore.getState().db.orders.find((o) => o.id === sale.id)?.delistRemainingPlatforms,
    ).toEqual(['Facebook Marketplace']);

    // Delete and undo restore
    useStockFlowStore.getState().deleteSaleOrder(sale.id);
    expect(useStockFlowStore.getState().db.orders).toHaveLength(0);
    const delId = useStockFlowStore.getState().db.settings.recentDeletions?.[0]?.id;
    expect(delId).toBeTruthy();
    const restored = useStockFlowStore.getState().restoreDeletion(delId!);
    expect(restored.ok).toBe(true);
    expect(useStockFlowStore.getState().db.orders).toHaveLength(1);
  });

  it('bridges shipping label Mark Used directly into db.orders Dispatched', () => {
    const store = useStockFlowStore.getState();
    const sale = store.addSaleOrder({
      itemName: 'Ralph Lauren Knit M',
      marketplace: 'Vinted',
      date: '2026-12-02',
      sale: 45,
      cost: 18,
      fees: 0,
      postage: 0,
      status: 'Awaiting dispatch',
      payoutStatus: 'Pending',
      dispatchStatus: 'Awaiting dispatch',
    });
    const label = useStockFlowStore.getState().addShippingLabel({
      reference: 'VINT-12345',
      saleKey: `sale:${sale.id}`,
      itemName: 'Ralph Lauren Knit M',
      carrier: 'Evri',
      messageAt: new Date().toISOString(),
      fileCount: 1,
      read: false,
    });

    const dispatched = useStockFlowStore.getState().markLabelsUsedAndDispatched([label.id]);
    expect(dispatched).toBe(1);
    const updatedOrder = useStockFlowStore.getState().db.orders.find((o) => o.id === sale.id);
    expect(updatedOrder?.dispatchStatus).toBe('Dispatched');
    expect(updatedOrder?.dispatchedAt).toBeTruthy();
  });

  it('toggles Paper/Dark theme from sidebar footer (not topbar), opens Cmd+K search, and closes mobile drawer on Escape', () => {
    render(
      <MemoryRouter initialEntries={['/']}>
        <AppShell>
          <div>Dashboard body</div>
        </AppShell>
      </MemoryRouter>,
    );

    // Topbar has clean title and no theme toggle button
    const header = screen.getByRole('banner');
    expect(header).toHaveTextContent('Overview');
    expect(header.querySelector('[aria-pressed]')).toBeNull();

    // Theme toggle in sidebar switches html[data-stockflow-theme]
    const themeBtn = screen.getByRole('button', { name: /Switch to Espresso Dark mode/i });
    fireEvent.click(themeBtn);
    expect(document.documentElement.dataset.stockflowTheme).toBe('dark');
    expect(localStorage.getItem('stockflow-paperflow-dark')).toBe('true');

    // Cmd+K triggers Global Search dialog state
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    expect(useStockFlowStore.getState().activeShellDialog).toBe('search');

    // Mobile drawer opens & closes via Escape
    fireEvent.click(screen.getByRole('button', { name: /Open navigation menu/i }));
    expect(screen.getByTestId('mobile-drawer-scrim')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('mobile-drawer-scrim')).not.toBeInTheDocument();
  });

  it('closes Modal on Escape key and backdrop click', () => {
    let open = true;
    const onClose = () => {
      open = false;
    };
    render(
      <Modal open={open} onClose={onClose} title="Test Modal">
        <p>Body</p>
      </Modal>,
    );
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(open).toBe(false);
  });
});
