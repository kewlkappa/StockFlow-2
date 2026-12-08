import { formatGBP, calcNetSaleRevenuePence, calcOrderProfitPence, fromPence, isCompletedSale, isRefundedOrder, calcUnrecoveredReturnCostPence, toPence } from '@/lib/money';
import type { ExpenseRecord, SaleOrder } from '@/types/domain';
import type { UkTaxYearInfo } from '@/lib/dates';

export function buildCsv(rows: Array<Record<string, unknown>>): string {
  if (rows.length === 0) return '';
  const keys = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  const escapeCell = (value: unknown): string => {
    const raw = String(value ?? '');
    // Guard spreadsheet formula injection on exported CSV cells
    const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  return [
    keys.map(escapeCell).join(','),
    ...rows.map((row) => keys.map((k) => escapeCell(row[k])).join(',')),
  ].join('\r\n');
}

export function triggerFileDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function buildHmrcTaxYearSummary(
  taxYear: UkTaxYearInfo,
  orders: SaleOrder[],
  expenses: ExpenseRecord[],
): { summaryText: string; csvRows: Array<Record<string, unknown>> } {
  const inRange = (d: string | null | undefined) =>
    Boolean(d && d >= taxYear.startDate && d <= taxYear.endDate);

  const periodOrders = orders.filter((o) => isCompletedSale(o) && inRange(o.date));
  const periodExpenses = expenses.filter((e) => inRange(e.date));

  let grossSalesPence = 0;
  let refundsPence = 0;
  let cogsPence = 0;
  let feesPence = 0;
  let postagePence = 0;
  let promoPence = 0;
  let returnLossPence = 0;

  for (const order of periodOrders) {
    if (isRefundedOrder(order)) {
      refundsPence += toPence(order.refundAmount ?? order.sale) ?? 0;
      returnLossPence += calcUnrecoveredReturnCostPence(order);
      continue;
    }
    grossSalesPence += toPence(order.sale) ?? 0;
    refundsPence += toPence(order.refundAmount) ?? 0;
    cogsPence += toPence(order.cost) ?? 0;
    feesPence += Math.max(0, (toPence(order.fees) ?? 0) - (toPence(order.feeRefund) ?? 0));
    postagePence += (toPence(order.postage) ?? 0) + (toPence(order.returnPostage) ?? 0);
    promoPence += toPence(order.bumpCost) ?? 0;
  }

  const netTurnoverPence = Math.max(0, grossSalesPence - refundsPence);
  const generalExpensesPence = periodExpenses.reduce((sum, e) => sum + (toPence(e.amount) ?? 0), 0);
  const allowableCostsPence = cogsPence + feesPence + postagePence + promoPence + generalExpensesPence + returnLossPence;
  const taxableProfitPence = netTurnoverPence - allowableCostsPence;

  const summaryText = [
    `StockFlow 2 — UK HMRC Self-Assessment Summary (Tax Year ${taxYear.label})`,
    `Period: ${taxYear.startDate} to ${taxYear.endDate}`,
    `------------------------------------------------------------`,
    `Gross Sales:                   ${formatGBP(fromPence(grossSalesPence))}`,
    `Less Refunds Issued:           ${formatGBP(fromPence(refundsPence))}`,
    `Net Trading Turnover:          ${formatGBP(fromPence(netTurnoverPence))}`,
    ``,
    `Allowable Trading Costs:`,
    `  Cost of Goods Sold (COGS):   ${formatGBP(fromPence(cogsPence))}`,
    `  Marketplace Fees (net):      ${formatGBP(fromPence(feesPence))}`,
    `  Postage & Packaging (sales): ${formatGBP(fromPence(postagePence))}`,
    `  Bumps & Promotions:          ${formatGBP(fromPence(promoPence))}`,
    `  Unrecovered Return Costs:    ${formatGBP(fromPence(returnLossPence))}`,
    `  General Business Expenses:   ${formatGBP(fromPence(generalExpensesPence))}`,
    `Total Allowable Costs:         ${formatGBP(fromPence(allowableCostsPence))}`,
    `------------------------------------------------------------`,
    `Estimated Net Profit:          ${formatGBP(fromPence(taxableProfitPence))}`,
    `UK Trading Allowance Note:     £1,000 gross trading income threshold (informational only; verify with HMRC/accountant).`,
  ].join('\n');

  const csvRows: Array<Record<string, unknown>> = [
    ...periodOrders.map((o) => ({
      RecordType: 'Sale',
      Date: o.date,
      Reference: o.saleNumber ? `Sale #${o.saleNumber}` : o.id,
      ChannelOrCategory: o.marketplace,
      Description: o.itemName,
      NetRevenueGBP: fromPence(calcNetSaleRevenuePence(o)).toFixed(2),
      CostOfGoodsGBP: o.cost !== null ? o.cost.toFixed(2) : '',
      FeesGBP: o.fees.toFixed(2),
      PostageGBP: o.postage.toFixed(2),
      PromoGBP: (o.bumpCost ?? 0).toFixed(2),
      ExpenseGBP: '',
      NetProfitGBP:
        calcOrderProfitPence(o) !== null ? fromPence(calcOrderProfitPence(o)!).toFixed(2) : '',
    })),
    ...periodExpenses.map((e) => ({
      RecordType: 'Expense',
      Date: e.date,
      Reference: e.id,
      ChannelOrCategory: e.category,
      Description: e.name,
      NetRevenueGBP: '',
      CostOfGoodsGBP: '',
      FeesGBP: '',
      PostageGBP: '',
      PromoGBP: '',
      ExpenseGBP: e.amount.toFixed(2),
      NetProfitGBP: (-e.amount).toFixed(2),
    })),
  ];

  return { summaryText, csvRows };
}
