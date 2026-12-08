import { describe, expect, it } from 'vitest';
import { DEFAULT_PERSONAL_GOAL, parseAndMigrateBackup } from '@/lib/migration';

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l2sAAAAASUVORK5CYII=';

describe('migration.ts — lossless v1 & v2 backup import', () => {
  it('migrates legacy v1 raw JSON backup cleanly without data loss', () => {
    const v1 = {
      settings: { businessName: 'Kappa Vintage', currency: 'GBP', nextSku: 10 },
      inventory: [
        {
          id: 'item_1',
          sku: 'SF-1001',
          name: 'Carhartt Jacket L',
          status: 'Listed',
          buyCost: 25,
          targetPrice: 75,
          buyCostConfirmed: true,
        },
      ],
      orders: [
        {
          id: 'ord_1',
          itemId: 'item_1',
          itemName: 'Carhartt Jacket L',
          marketplace: 'fb marketplace',
          date: '2026-11-01',
          sale: 70,
          cost: 25,
          fees: 0,
          postage: 0,
          status: 'Awaiting payout',
          costConfirmed: true,
        },
      ],
    };

    const res = parseAndMigrateBackup(v1);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.version).toBe(1);
    expect(res.data.orders[0]?.marketplace).toBe('Facebook Marketplace');
    expect(res.data.orders[0]?.status).toBe('Paid');
    expect(res.data.orders[0]?.payoutStatus).toBe('Pending');
    expect(res.data.settings.personalGoal).toEqual(DEFAULT_PERSONAL_GOAL);
    expect(res.data.inventory[0]?.sku).toBe('1');
  });

  it('validates v2 backup envelope including listingImages references', () => {
    const v2 = {
      format: 'stockflow-backup',
      version: 2,
      exportedAt: '2026-12-01T10:00:00Z',
      data: {
        settings: { businessName: 'Kappa' },
        inventory: [
          {
            id: 'inv_1',
            name: 'Nike Hoodie M',
            status: 'In stock',
            buyCost: 15,
            targetPrice: 40,
            photoIds: ['photo_abc123'],
          },
        ],
        orders: [],
      },
      listingImages: [
        { id: 'photo_abc123', name: 'hoodie.png', dataUrl: TINY_PNG_DATA_URL },
      ],
    };

    const okRes = parseAndMigrateBackup(v2);
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(okRes.version).toBe(2);
      expect(okRes.listingImages).toHaveLength(1);
    }

    // Reject negative money
    const negRes = parseAndMigrateBackup({
      ...v2,
      data: {
        ...v2.data,
        inventory: [{ ...v2.data.inventory[0], buyCost: -5 }],
      },
    });
    expect(negRes.ok).toBe(false);

    // Reject duplicate IDs
    const dupRes = parseAndMigrateBackup({
      ...v2,
      data: {
        ...v2.data,
        inventory: [v2.data.inventory[0], v2.data.inventory[0]],
      },
    });
    expect(dupRes.ok).toBe(false);

    // Reject recovery copies
    const recRes = parseAndMigrateBackup({
      ...v2,
      data: { ...v2.data, dataRecoveryRequired: true },
    });
    expect(recRes.ok).toBe(false);
  });
});
