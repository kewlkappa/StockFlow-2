import { z } from 'zod';

const PHOTO_ID_REGEX = /^[a-z0-9_-]{6,80}$/i;
const DATA_URL_IMAGE_REGEX =
  /^data:(image\/(?:jpeg|png|webp));base64,((?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?)$/;

export const MAX_PHOTO_BYTES = 720 * 1024;

const optionalNonNegativeMoney = z
  .union([z.number(), z.string(), z.null(), z.undefined()])
  .transform((val, ctx): number | null => {
    if (val === null || val === undefined || val === '') return null;
    if (typeof val === 'string' && val.trim() === '') return null;
    const num = Number(val);
    if (!Number.isFinite(num) || num < 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Monetary amount must be a valid non-negative number.',
      });
      return z.NEVER;
    }
    return Math.round(num * 100) / 100;
  });

const requiredNonNegativeMoney = z
  .union([z.number(), z.string()])
  .transform((val, ctx): number => {
    const num = typeof val === 'string' && val.trim() === '' ? 0 : Number(val);
    if (!Number.isFinite(num) || num < 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Monetary amount must be a valid non-negative number.',
      });
      return z.NEVER;
    }
    return Math.round(num * 100) / 100;
  });

const recordIdSchema = z
  .string()
  .trim()
  .min(1, 'Record ID is required.')
  .max(100, 'Record ID is too long.');

const photoIdsSchema = z
  .array(z.string().regex(PHOTO_ID_REGEX, 'Invalid photo ID format.'))
  .max(15, 'A record can have at most 15 photos.')
  .optional();

export const BackupListingImageSchema = z
  .object({
    id: z.string().regex(PHOTO_ID_REGEX, 'Invalid photo ID.'),
    name: z.string().max(255).optional(),
    addedAt: z.string().max(40).optional(),
    dataUrl: z.string().regex(DATA_URL_IMAGE_REGEX, 'Invalid image data URL.'),
  })
  .superRefine((img, ctx) => {
    const match = DATA_URL_IMAGE_REGEX.exec(img.dataUrl);
    if (!match || !match[2]) return;
    const b64 = match[2];
    const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
    const bytes = (b64.length / 4) * 3 - padding;
    if (bytes <= 0 || bytes > MAX_PHOTO_BYTES) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Saved photo exceeds StockFlow 720 KB limit or is empty.',
      });
    }
  });

export const InventoryItemInputSchema = z
  .object({
    id: recordIdSchema,
    sku: z.string().max(50).optional(),
    skuNumber: z.number().int().positive().optional(),
    name: z.string().trim().min(1).max(200),
    brand: z.string().max(120).optional(),
    category: z.string().max(100).optional(),
    size: z.string().max(60).optional(),
    colour: z.string().max(80).optional(),
    condition: z.string().max(120).optional(),
    flaws: z.string().max(500).optional(),
    source: z.string().max(120).optional(),
    status: z.string().optional(),
    buyCost: optionalNonNegativeMoney,
    originalBuyCost: optionalNonNegativeMoney.optional(),
    targetPrice: optionalNonNegativeMoney,
    purchaseDate: z.string().nullable().optional(),
    arrivedAt: z.string().nullable().optional(),
    added: z.string().optional(),
    firstListedAt: z.string().nullable().optional(),
    listedAt: z.string().nullable().optional(),
    ebayListedAt: z.string().nullable().optional(),
    marketplaceListed: z.string().nullable().optional(),
    listedPlatforms: z.array(z.enum(['Vinted', 'eBay', 'Facebook Marketplace'])).optional(),
    photoIds: photoIdsSchema,
    listingDraftId: z.string().nullable().optional(),
    incomingOrderId: z.string().nullable().optional(),
    wholesaleBundleId: z.string().nullable().optional(),
    deliveryCheck: z.enum(['Ok', 'Damaged', 'Missing']).nullable().optional(),
    workbookImportId: z.string().nullable().optional(),
    notes: z.string().max(2000).optional(),
  })
  .passthrough();

export const SaleOrderInputSchema = z
  .object({
    id: recordIdSchema,
    itemName: z.string().optional(),
    sale: requiredNonNegativeMoney,
    cost: optionalNonNegativeMoney,
    fees: optionalNonNegativeMoney,
    feeRefund: optionalNonNegativeMoney,
    postage: optionalNonNegativeMoney,
    returnPostage: optionalNonNegativeMoney,
    bumpCost: optionalNonNegativeMoney,
    bumpEstimate: optionalNonNegativeMoney,
    bumpListingPrice: optionalNonNegativeMoney,
    refundAmount: optionalNonNegativeMoney,
    payoutAmount: optionalNonNegativeMoney,
  })
  .passthrough();

export const ExpenseInputSchema = z
  .object({
    id: recordIdSchema,
    date: z.string().min(4).max(40),
    name: z.string().trim().min(1).max(200),
    category: z.string().max(100).optional(),
    amount: requiredNonNegativeMoney,
    notes: z.string().max(1000).optional(),
    mileageMiles: z.number().nonnegative().nullable().optional(),
    recurringTemplateId: z.string().nullable().optional(),
  })
  .passthrough();

export const ListingDraftInputSchema = z
  .object({
    id: recordIdSchema,
    price: optionalNonNegativeMoney,
    photoIds: photoIdsSchema,
  })
  .passthrough();

export const WholesaleBundleInputSchema = z
  .object({
    id: recordIdSchema,
    name: z.string().trim().min(1).max(200),
    totalCost: requiredNonNegativeMoney,
    unitCost: optionalNonNegativeMoney,
    quantity: z.number().int().nonnegative().optional(),
    photoIds: photoIdsSchema,
  })
  .passthrough();

export const IncomingOrderInputSchema = z
  .object({
    id: recordIdSchema,
    name: z.string().trim().min(1).max(200),
    buyCost: optionalNonNegativeMoney,
    targetPrice: optionalNonNegativeMoney,
  })
  .passthrough();

export const BuyerOrderInputSchema = z
  .object({
    id: recordIdSchema,
  })
  .passthrough();

export const RawDatabaseInputSchema = z
  .object({
    settings: z.record(z.unknown()),
    inventory: z.array(InventoryItemInputSchema),
    orders: z.array(SaleOrderInputSchema),
    expenses: z.array(ExpenseInputSchema).optional().default([]),
    drafts: z.array(ListingDraftInputSchema).optional().default([]),
    wholesaleBundles: z.array(WholesaleBundleInputSchema).optional().default([]),
    incomingOrders: z.array(IncomingOrderInputSchema).optional().default([]),
    buyerOrders: z.array(BuyerOrderInputSchema).optional().default([]),
    shippingLabels: z.array(z.record(z.unknown())).optional(),
    dataRecoveryRequired: z.boolean().optional(),
  })
  .passthrough()
  .superRefine((data, ctx) => {
    if (data.dataRecoveryRequired === true) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'This file is a recovery copy, not a complete backup.',
      });
    }
    const collections: Array<[string, Array<{ id: string }>]> = [
      ['inventory', data.inventory],
      ['orders', data.orders],
      ['expenses', data.expenses],
      ['drafts', data.drafts],
      ['wholesaleBundles', data.wholesaleBundles],
      ['incomingOrders', data.incomingOrders],
      ['buyerOrders', data.buyerOrders],
    ];
    for (const [name, list] of collections) {
      const seen = new Set<string>();
      for (const item of list) {
        if (seen.has(item.id)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Duplicate record ID "${item.id}" in ${name}.`,
          });
        }
        seen.add(item.id);
      }
    }
  });

export const BackupV2EnvelopeSchema = z.object({
  format: z.literal('stockflow-backup'),
  version: z.literal(2),
  exportedAt: z.string().optional(),
  data: RawDatabaseInputSchema,
  listingImages: z.array(BackupListingImageSchema).optional().default([]),
});

export const InventoryFormSchema = z.object({
  name: z.string().trim().min(1, 'Item name is required.').max(200),
  brand: z.string().trim().max(120).optional().default(''),
  category: z.string().trim().max(100).optional().default(''),
  size: z.string().trim().max(60).optional().default(''),
  colour: z.string().trim().max(80).optional().default(''),
  condition: z.string().trim().max(120).optional().default(''),
  flaws: z.string().trim().max(500).optional().default(''),
  source: z.string().trim().max(120).optional().default(''),
  status: z.enum(['In stock', 'Listed', 'Sold', 'Returned', 'Damaged', 'Missing', 'Arriving']),
  buyCost: optionalNonNegativeMoney,
  targetPrice: optionalNonNegativeMoney,
  purchaseDate: z.string().nullable().optional(),
  arrivedAt: z.string().nullable().optional(),
  listedPlatforms: z.array(z.enum(['Vinted', 'eBay', 'Facebook Marketplace'])).default([]),
  notes: z.string().trim().max(2000).optional().default(''),
});

export const SaleFormSchema = z.object({
  itemName: z.string().trim().min(1, 'Item name is required.').max(200),
  itemId: z.string().nullable().optional(),
  marketplace: z.enum(['Vinted', 'eBay', 'Facebook Marketplace', 'Other']),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a valid sale date.'),
  purchaseDate: z.string().nullable().optional(),
  sale: z.number().positive('Sale price must be greater than £0.'),
  cost: z.number().nonnegative().nullable(),
  fees: z.number().nonnegative(),
  postage: z.number().nonnegative(),
  returnPostage: z.number().nonnegative().default(0),
  feeRefund: z.number().nonnegative().default(0),
  bumpUsed: z.boolean().default(false),
  bumpDays: z.union([z.literal(3), z.literal(7), z.null()]).default(null),
  bumpCost: z.number().nonnegative().nullable().default(0),
  refundAmount: z.number().nonnegative().default(0),
  status: z.enum([
    'Paid',
    'Completed',
    'Awaiting completion',
    'Awaiting dispatch',
    'Dispatched',
    'Shipped',
    'Refunded',
    'Returned',
    'Cancelled',
  ]),
  payoutStatus: z.enum(['Pending', 'Received', 'Refunded']),
  ref: z.string().trim().max(100).optional().default(''),
  notes: z.string().trim().max(2000).optional().default(''),
});

export const ExpenseFormSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a valid date.'),
  name: z.string().trim().min(1, 'Expense description is required.').max(200),
  category: z.string().trim().min(1, 'Category is required.').max(100),
  amount: z.number().positive('Amount must be greater than £0.'),
  notes: z.string().trim().max(1000).optional().default(''),
  mileageMiles: z.number().nonnegative().nullable().optional(),
});
