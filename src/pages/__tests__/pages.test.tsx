import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { OverviewPage } from '@/pages/OverviewPage';
import { InventoryPage } from '@/pages/InventoryPage';
import { SalesPage } from '@/pages/SalesPage';
import { ListingsPage } from '@/pages/ListingsPage';
import { ExpensesPage } from '@/pages/ExpensesPage';
import { SettingsPage } from '@/pages/SettingsPage';
import { ShippingMailboxModal } from '@/components/dialogs/ShippingMailboxModal';
import { useStockFlowStore } from '@/store/useStockFlowStore';
import { createSampleUkResellerDatabase } from '@/lib/sampleData';
import { createDefaultDatabase } from '@/lib/migration';

describe('StockFlow 2 pages & reseller workflows integration', () => {
  beforeEach(() => {
    localStorage.clear();
    useStockFlowStore.setState({
      db: createSampleUkResellerDatabase('2026-12-02'),
      theme: 'paper',
      toasts: [],
      activeShellDialog: null,
    });
  });

  it('OverviewPage renders Morning Action Queue, Delist Queue, KPIs, and Personal Revenue Goal', () => {
    render(
      <MemoryRouter initialEntries={['/']}>
        <OverviewPage />
      </MemoryRouter>,
    );

    expect(screen.getByText(/To dispatch/i)).toBeInTheDocument();
    expect(screen.getByText(/Labels ready/i)).toBeInTheDocument();
    expect(screen.getByText(/Payouts pending/i)).toBeInTheDocument();
    expect(screen.getByText(/Incoming arriving/i)).toBeInTheDocument();
    expect(screen.getByText(/Sales to review/i)).toBeInTheDocument();
    expect(screen.getByText(/£10,000 birthday revenue goal/i)).toBeInTheDocument();
    expect(screen.getByText(/Monthly targets/i)).toBeInTheDocument();
  });

  it('InventoryPage hides Wholesale Bundles section when empty and shows Add Stock with offline AI preview & UK Landed Cost', () => {
    useStockFlowStore.setState({ db: createDefaultDatabase() });
    render(
      <MemoryRouter initialEntries={['/inventory']}>
        <InventoryPage />
      </MemoryRouter>,
    );

    // Wholesale Bundles section heading must not render when 0 bundles exist
    expect(screen.queryByRole('heading', { name: /Wholesale bundles/i })).not.toBeInTheDocument();

    // Open Add stock modal
    fireEvent.click(screen.getAllByRole('button', { name: /Add stock/i })[0]!);
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/AI Preview · Offline in Initial Draft/i)).toBeInTheDocument();
    expect(within(dialog).getAllByText(/UK Landed Cost/i).length).toBeGreaterThan(0);
  });

  it('SalesPage renders tabbed workspace with Facebook Marketplace profitability and live profit bar in Record Sale modal', () => {
    render(
      <MemoryRouter initialEntries={['/sales']}>
        <SalesPage />
      </MemoryRouter>,
    );

    // Switch to Marketplace Profitability tab and confirm Facebook Marketplace is first-class
    fireEvent.click(screen.getByRole('tab', { name: /Marketplace Profitability/i }));
    expect(screen.getAllByText(/Facebook Marketplace/i).length).toBeGreaterThan(0);

    // Open Record Sale modal and verify always-visible Live Net Profit bar
    fireEvent.click(screen.getByRole('button', { name: /Record sale/i }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getAllByText(/Live Net Profit/i).length).toBeGreaterThan(0);
  });

  it('ListingsPage shows non-functional AI Listing Generator preview and supports FB Marketplace filter', () => {
    render(
      <MemoryRouter initialEntries={['/listings']}>
        <ListingsPage />
      </MemoryRouter>,
    );

    expect(screen.getByRole('button', { name: /Facebook Marketplace/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /AI Listing Generator/i }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/AI Engine Paused in Initial Draft/i)).toBeInTheDocument();
  });

  it('ExpensesPage supports UK Tax Year presets and 45p/mile mileage calculator', () => {
    render(
      <MemoryRouter initialEntries={['/expenses']}>
        <ExpensesPage />
      </MemoryRouter>,
    );

    expect(screen.getByRole('button', { name: /UK TY 2026\/27/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /HMRC Tax Year Pack/i })).toBeInTheDocument();
    expect(screen.getAllByText(/45p\/mile/i).length).toBeGreaterThan(0);
  });

  it('SettingsPage renders Personal Revenue Goal editor and backup/restore controls', () => {
    render(
      <MemoryRouter initialEntries={['/settings']}>
        <SettingsPage />
      </MemoryRouter>,
    );

    expect(screen.getByDisplayValue(/£10,000 birthday revenue goal/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Download JSON v2 Backup/i })).toBeInTheDocument();
  });

  it('ShippingMailboxModal displays UK carrier label and dispatches linked sale on Mark used & dispatched', () => {
    useStockFlowStore.setState({ activeShellDialog: 'shipping' });
    render(
      <MemoryRouter initialEntries={['/']}>
        <ShippingMailboxModal />
      </MemoryRouter>,
    );

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getAllByText(/InPost/i).length).toBeGreaterThan(0);
    fireEvent.click(within(dialog).getByRole('button', { name: /Mark used & dispatched/i }));
    const updatedOrder = useStockFlowStore
      .getState()
      .db.orders.find((o) => o.id === 'ord_107');
    expect(updatedOrder?.dispatchStatus).toBe('Dispatched');
  });
});
