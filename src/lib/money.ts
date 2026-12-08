import type { SaleOrder } from '@/types/domain';

export type UkFeePresetId =
  | 'vinted-standard'
  | 'ebay-uk-private'
  | 'ebay-uk-business'
  | 'fb-local-cash'
  | 'fb-shipped'
  | 'custom';

export interface UkFeePreset {
  id: UkFeePresetId;
  label: string;
  shortLabel: string;
  description: string;
  defaultMarketplace: SaleOrder['marketplace'];
}

export const UK_FEE_PRESETS: UkFeePreset[] = [
  {
    id: 'vinted-standard',
    label: 'Vinted UK (0% seller fee)',
    shortLabel: 'Vinted £0',
    description: 'Standard UK seller fee (£0). Manual override always allowed.',
    defaultMarketplace: 'Vinted',
  },
  {
    id: 'ebay-uk-private',
    label: 'eBay UK Private (0% FVF)',
    shortLabel: 'eBay Private £0',
    description: 'UK private seller £0 final value fee.',
    defaultMarketplace: 'eBay',
  },
  {
    id: 'ebay-uk-business',
    label: 'eBay UK Business (12.8% + £0.30)',
    shortLabel: 'eBay 12.8% + 30p',
    description: 'Standard UK business seller fee preset.',
    defaultMarketplace: 'eBay',
  },
  {
    id: 'fb-local-cash',
    label: 'FB Marketplace Collection (£0)',
    shortLabel: 'FB Pickup £0',
    description: 'Local cash / bank transfer pickup (£0 fees).',
    defaultMarketplace: 'Facebook Marketplace',
  },
  {
    id: 'fb-shipped',
    label: 'FB Marketplace Shipped (2%)',
    shortLabel: 'FB Shipped 2%',
    description: 'Checkout shipping fee estimate (2%).',
    defaultMarketplace: 'Facebook Marketplace',
  },
  {
    id: 'custom',
    label: 'Custom manual fee',
    shortLabel: 'Custom',
    description: 'Enter exact fee charged.',
    defaultMarketplace: 'Other',
  },
];

export function toPence(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 100);
}

export function toSignedPence(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  const num = Number(value);
  if (!Number.isFinite(num)) return null;
  return Math.round(num * 100);
}

export function fromPence(pence: number): number {
  return Math.round(pence) / 100;
}

const gbpFormatter = new Intl.NumberFormat('en-GB', {
  style: 'currency',
  currency: 'GBP',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatGBP(
  value: number | null | undefined,
  options?: { showSign?: boolean; empty?: string },
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return options?.empty ?? '—';
  }
  const normalized = Object.is(value, -0) ? 0 : Math.round(value * 100) / 100;
  if (options?.showSign && normalized > 0) {
    return '+' + gbpFormatter.format(normalized);
  }
  return gbpFormatter.format(normalized);
}

export function formatGBPCompact(value: number): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 1000) {
    const k = abs / 1000;
    return `${sign}£${k >= 10 ? k.toFixed(0) : k.toFixed(1).replace(/\.0$/, '')}k`;
  }
  return `${sign}£${Math.round(abs)}`;
}

export function formatPercent(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return `${value.toFixed(digits)}%`;
}

export function isRefundedOrder(order: Pick<SaleOrder, 'status'> | null | undefined): boolean {
  return order?.status === 'Refunded' || order?.status === 'Returned';
}

export function isCompletedSale(order: Pick<SaleOrder, 'status'> | null | undefined): boolean {
  return Boolean(order && order.status !== 'Awaiting completion' && order.status !== 'Cancelled');
}

export function orderPayoutStatus(order: SaleOrder): SaleOrder['payoutStatus'] {
  if (isRefundedOrder(order)) return 'Refunded';
  return order.payoutStatus || (order.status === 'Awaiting completion' ? 'Pending' : 'Received');
}

export function calcNetSaleRevenuePence(order: SaleOrder): number {
  if (isRefundedOrder(order)) return 0;
  const sale = toPence(order.sale) ?? 0;
  const refund = Math.min(sale, toPence(order.refundAmount) ?? 0);
  return Math.max(0, sale - refund);
}

export function calcSalePromotionCostPence(order: SaleOrder): number | null {
  const explicit = toPence(order.bumpCost);
  if (explicit !== null) return explicit;
  if (order.bumpUsed === true) {
    return toPence(order.bumpEstimate);
  }
  return 0;
}

export function calcOrderProfitPence(
  order: SaleOrder,
  costOverride?: number | null,
): number | null {
  if (isRefundedOrder(order)) return null;
  const promotion = calcSalePromotionCostPence(order);
  const rawCost = costOverride !== undefined ? costOverride : order.cost;
  const cost = toPence(rawCost);
  if (promotion === null || cost === null) return null;

  const netRevenue = calcNetSaleRevenuePence(order);
  const fees = toPence(order.fees) ?? 0;
  const feeRefund = toPence(order.feeRefund) ?? 0;
  const postage = toPence(order.postage) ?? 0;
  const returnPostage = toPence(order.returnPostage) ?? 0;

  return netRevenue - cost - fees + feeRefund - promotion - postage - returnPostage;
}

export function calcUnrecoveredReturnCostPence(order: SaleOrder): number {
  if (!isRefundedOrder(order)) return 0;
  const shipping = (toPence(order.postage) ?? 0) + (toPence(order.returnPostage) ?? 0);
  const promotion = calcSalePromotionCostPence(order) ?? 0;
  const fees = Math.max(0, (toPence(order.fees) ?? 0) - (toPence(order.feeRefund) ?? 0));
  const lostStock =
    order.returnDisposition === 'Lost' && !order.returnReceivedAt ? (toPence(order.cost) ?? 0) : 0;
  return shipping + promotion + fees + lostStock;
}

export function calcOrderROI(order: SaleOrder, costOverride?: number | null): number | null {
  if (isRefundedOrder(order)) return null;
  const cost = toPence(costOverride !== undefined ? costOverride : order.cost);
  const profit = calcOrderProfitPence(order, costOverride);
  if (cost === null || cost <= 0 || profit === null) return null;
  return Math.round((profit / cost) * 10000) / 100;
}

export function calcEstimatedNetPayoutPence(order: SaleOrder): number {
  const sale = toPence(order.sale) ?? 0;
  const refund = toPence(order.refundAmount) ?? 0;
  const fees = toPence(order.fees) ?? 0;
  const feeRefund = toPence(order.feeRefund) ?? 0;
  const postage = toPence(order.postage) ?? 0;
  return sale - refund - fees + feeRefund - postage;
}

export function calcPayoutVariancePence(order: SaleOrder): number | null {
  if (isRefundedOrder(order) || orderPayoutStatus(order) !== 'Received') return null;
  if (order.payoutAmountType === 'estimated') return null;
  const actual = toPence(order.payoutAmount);
  if (actual === null) return null;
  return actual - calcEstimatedNetPayoutPence(order);
}

/**
 * Exact parity with StockFlow v1 Vinted Bump estimator (3-day & 7-day).
 * Returns estimated charge in integer pence.
 */
export function calcVintedBumpEstimatePence(
  listingPriceGbp: number | null | undefined,
  days: 3 | 7,
): number | null {
  const pence = toPence(listingPriceGbp);
  if (pence === null || (days !== 3 && days !== 7)) return null;
  const low = Math.min(1000, Math.max(0, pence - 500));
  const high = Math.max(0, pence - 2000);
  const thousandths = days === 3 ? 100000 + 5 * low + 20 * high : 155000 + 4 * low + 22 * high;
  return Number.isSafeInteger(thousandths) ? Math.round(thousandths / 1000) : null;
}

/**
 * UK Landed Cost calculator for sourcing stock (e.g. buying on Vinted to flip).
 * Vinted UK Buyer Protection = 5% of item price + £0.70.
 */
export function calcUkLandedCostPence(input: {
  itemPriceGbp: number;
  applyVintedBuyerProtection: boolean;
  inboundPostageGbp: number;
}): {
  itemPence: number;
  buyerFeePence: number;
  postagePence: number;
  totalPence: number;
} {
  const itemPence = toPence(input.itemPriceGbp) ?? 0;
  const postagePence = toPence(input.inboundPostageGbp) ?? 0;
  const buyerFeePence =
    input.applyVintedBuyerProtection && itemPence > 0 ? Math.round(itemPence * 0.05) + 70 : 0;
  return {
    itemPence,
    buyerFeePence,
    postagePence,
    totalPence: itemPence + buyerFeePence + postagePence,
  };
}

export function calcUkMarketplaceFeePence(salePriceGbp: number, preset: UkFeePresetId): number {
  const salePence = toPence(salePriceGbp) ?? 0;
  if (salePence <= 0) return 0;
  switch (preset) {
    case 'ebay-uk-business':
      return Math.round(salePence * 0.128) + 30;
    case 'fb-shipped':
      return Math.round(salePence * 0.02);
    case 'vinted-standard':
    case 'ebay-uk-private':
    case 'fb-local-cash':
    case 'custom':
    default:
      return 0;
  }
}

/** HMRC approved mileage rate: 45p per mile for first 10,000 business miles. */
export function calcMileageExpensePence(miles: number): number {
  if (!Number.isFinite(miles) || miles <= 0) return 0;
  return Math.round(miles * 45);
}

export function sumPence(values: Array<number | null | undefined>): number {
  let total = 0;
  for (const val of values) {
    if (typeof val === 'number' && Number.isFinite(val)) {
      total += Math.round(val);
    }
  }
  return total;
}
