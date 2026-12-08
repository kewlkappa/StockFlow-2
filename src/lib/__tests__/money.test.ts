import { describe, expect, it } from 'vitest';
import {
  calcEstimatedNetPayoutPence,
  calcMileageExpensePence,
  calcNetSaleRevenuePence,
  calcOrderProfitPence,
  calcOrderROI,
  calcUkLandedCostPence,
  calcUkMarketplaceFeePence,
  calcUnrecoveredReturnCostPence,
  calcVintedBumpEstimatePence,
  formatGBP,
  fromPence,
  toPence,
} from '@/lib/money';
import type { SaleOrder } from '@/types/domain';

const baseOrder: SaleOrder = {
  id: 'ord_1',
  itemName: 'Polo Ralph Lauren Quarter Zip M',
  marketplace: 'Vinted',
  date: '2026-11-15',
  sale: 45,
  cost: 18.4,
  fees: 0,
  postage: 0,
  status: 'Completed',
  payoutStatus: 'Received',
};

describe('money.ts — exact-pence GBP arithmetic', () => {
  it('avoids classic floating-point drift on 0.1 + 0.2', () => {
    const sum = (toPence(0.1) ?? 0) + (toPence(0.2) ?? 0);
    expect(sum).toBe(30);
    expect(fromPence(sum)).toBe(0.3);
    expect(formatGBP(fromPence(sum))).toBe('£0.30');
  });

  it('computes net revenue, profit, and ROI accurately', () => {
    const order: SaleOrder = {
      ...baseOrder,
      sale: 45,
      cost: 18.4,
      fees: 2.1,
      postage: 3.39,
      bumpUsed: true,
      bumpCost: 1.65,
    };
    expect(calcNetSaleRevenuePence(order)).toBe(4500);
    expect(calcOrderProfitPence(order)).toBe(1946);
    expect(calcOrderROI(order)).toBe(105.76);
    expect(calcEstimatedNetPayoutPence(order)).toBe(3951);
  });

  it('handles partial refunds and full returns with lost stock', () => {
    const partial: SaleOrder = { ...baseOrder, sale: 50, refundAmount: 10, cost: 20 };
    expect(calcNetSaleRevenuePence(partial)).toBe(4000);
    expect(calcOrderProfitPence(partial)).toBe(2000);

    const lostReturn: SaleOrder = {
      ...baseOrder,
      status: 'Refunded',
      payoutStatus: 'Refunded',
      cost: 22.5,
      postage: 3.5,
      returnPostage: 3.5,
      bumpCost: 1.5,
      returnDisposition: 'Lost',
    };
    expect(calcOrderProfitPence(lostReturn)).toBeNull();
    expect(calcUnrecoveredReturnCostPence(lostReturn)).toBe(3100);
  });

  it('matches v1 Vinted 3-day and 7-day Bump estimates exactly', () => {
    expect(calcVintedBumpEstimatePence(5, 3)).toBe(100);
    expect(calcVintedBumpEstimatePence(15, 3)).toBe(105);
    expect(calcVintedBumpEstimatePence(45, 3)).toBe(155);
    expect(calcVintedBumpEstimatePence(45, 7)).toBe(214);
  });

  it('calculates UK Landed Cost with Vinted 5% + £0.70 buyer protection + inbound postage', () => {
    const landed = calcUkLandedCostPence({
      itemPriceGbp: 20,
      applyVintedBuyerProtection: true,
      inboundPostageGbp: 2.99,
    });
    expect(landed.itemPence).toBe(2000);
    expect(landed.buyerFeePence).toBe(170);
    expect(landed.postagePence).toBe(299);
    expect(landed.totalPence).toBe(2469);
  });

  it('calculates UK marketplace fee presets and HMRC 45p/mile mileage', () => {
    expect(calcUkMarketplaceFeePence(50, 'vinted-standard')).toBe(0);
    expect(calcUkMarketplaceFeePence(50, 'ebay-uk-private')).toBe(0);
    expect(calcUkMarketplaceFeePence(50, 'ebay-uk-business')).toBe(670);
    expect(calcUkMarketplaceFeePence(50, 'fb-local-cash')).toBe(0);
    expect(calcUkMarketplaceFeePence(50, 'fb-shipped')).toBe(100);
    expect(calcMileageExpensePence(34)).toBe(1530);
  });
});
