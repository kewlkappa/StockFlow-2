import { describe, expect, it } from 'vitest';
import {
  availableShippingSales,
  detectUkCarrier,
  matchShippingLabels,
  normalizeShippingWords,
} from '@/lib/shippingMatching';
import type { ShippingLabelRecord } from '@/types/domain';

describe('shippingMatching.ts — RRP stripping, rolling 45-day window, UK carriers', () => {
  it('strips | RRP: £... suffixes and filler words before matching', () => {
    const wordsA = normalizeShippingWords('Polo Ralph Lauren Cable Knit Quarter Zip Navy M | RRP: £165');
    const wordsB = normalizeShippingWords('Ralph Lauren Mens Vintage Cable Knit Quarter Zip Navy Medium');
    expect(wordsA).toEqual(wordsB);
  });

  it('uses a rolling 45-day eligibility window instead of a hardcoded 2026-11-30 date', () => {
    const sales = [
      { key: 'sale:old', orderId: 'old', number: 1, name: 'Old Coat', skus: ['1'], saleDate: '2026-09-01', marketplace: 'Vinted' },
      { key: 'sale:recent', orderId: 'recent', number: 2, name: 'New Coat', skus: ['2'], saleDate: '2026-11-28', marketplace: 'Vinted' },
    ];
    const eligible = availableShippingSales(sales, [], '2026-12-02', 45);
    expect(eligible.map((s) => s.key)).toEqual(['sale:recent']);
  });

  it('detects canonical UK carriers and auto-matches recent labels', () => {
    expect(detectUkCarrier('Your Evri ParcelShop label is ready')).toBe('Evri');
    expect(detectUkCarrier('Drop off at your nearest InPost Locker')).toBe('InPost');
    expect(detectUkCarrier('Royal Mail Tracked 48 postage label')).toBe('Royal Mail');

    const nowMs = Date.parse('2026-12-02T12:00:00Z');
    const labels: ShippingLabelRecord[] = [
      {
        id: 'lbl_1',
        reference: null,
        saleKey: null,
        itemName: 'Patagonia Better Sweater Fleece Quarter Zip Stonewash L | RRP: £130',
        carrier: 'InPost',
        messageAt: '2026-12-02T10:00:00Z',
        receivedAt: '2026-12-02T10:00:00Z',
        fileCount: 1,
        read: false,
      },
    ];
    const sales = [
      {
        key: 'sale:ord_1',
        orderId: 'ord_1',
        number: 107,
        name: 'Patagonia Better Sweater Fleece Quarter Zip Stonewash Large',
        skus: ['107'],
        saleDate: '2026-12-02',
        createdAt: '2026-12-02T09:00:00Z',
        marketplace: 'Vinted',
      },
    ];
    const matched = matchShippingLabels(labels, sales, nowMs);
    expect(matched[0]?.saleKey).toBe('sale:ord_1');
    expect(matched[0]?.matchedByName).toBe(true);
  });
});
