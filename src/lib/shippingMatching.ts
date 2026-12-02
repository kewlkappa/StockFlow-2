import { addDaysIso, todayIso } from '@/lib/dates';
import type { ShippingLabelRecord, UkCarrier } from '@/types/domain';

export interface EligibleShippingSale {
  key: string;
  orderId: string;
  buyerOrderId?: string | null;
  number: number | null;
  name: string;
  skus: string[];
  saleDate: string;
  createdAt?: string;
  marketplace: string;
}

const HOUR_MS = 60 * 60 * 1000;

const SIZE_ALIASES: Record<string, string> = {
  xs: 'extrasmall',
  s: 'small',
  sm: 'small',
  m: 'medium',
  med: 'medium',
  l: 'large',
  lg: 'large',
  xl: 'extralarge',
  xxl: 'doubleextralarge',
  '2xl': 'doubleextralarge',
};

const FILLER_WORDS = new Set([
  'size',
  'the',
  'and',
  'in',
  'mens',
  'men',
  'womens',
  'women',
  'unisex',
  'vintage',
  'authentic',
  'genuine',
  'bnwt',
  'nwt',
  'rrp',
]);

const CARRIER_PATTERNS: Array<[UkCarrier, RegExp]> = [
  ['Relay', /\brelay\b/i],
  ['Royal Mail', /\broyal\s+mail\b/i],
  ['Evri', /\bevri\b/i],
  ['InPost', /\bin\s*post\b/i],
  ['Yodel', /\byodel\b/i],
  ['DPD', /\bdpd\b/i],
  ['UPS', /\bUPS\b/],
  ['DHL', /\bdhl\b/i],
  ['Parcelforce', /\bparcel\s*force\b/i],
];

export function detectUkCarrier(text: string): UkCarrier | null {
  const matches = CARRIER_PATTERNS.filter(([, re]) => re.test(text));
  return matches.length === 1 ? matches[0]![0] : null;
}

/**
 * Normalizes item titles for shipping-label matching:
 * - Strips Vinted "| RRP: £..." suffixes
 * - Normalizes "Polo Ralph Lauren" -> "Ralph Lauren" and "Polo Shirt" -> "Polo"
 * - Strips garment filler words & normalizes UK size abbreviations
 */
export function normalizeShippingWords(value: string | null | undefined): string[] {
  const stripped = String(value ?? '')
    .replace(/\|\s*rrp\s*[:：]?\s*£?\s*[\d,.]+/gi, ' ')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\bpolo\s+ralph\s+lauren\b/g, 'ralph lauren')
    .replace(/\bpolo\s+shirt\b/g, 'polo')
    .replace(/\bone\s+size\b/g, ' ')
    .replace(/\bextra\s+small\b/g, 'extrasmall')
    .replace(/\bextra\s+large\b/g, 'extralarge');

  const tokens = stripped.match(/[a-z0-9]+/g) ?? [];
  const normalized = tokens
    .filter((w) => !FILLER_WORDS.has(w))
    .map((w) => SIZE_ALIASES[w] ?? w);

  return [...new Set(normalized)].sort();
}

function oneLetterApart(first: string, second: string): boolean {
  if (Math.min(first.length, second.length) < 6 || Math.abs(first.length - second.length) > 1) {
    return false;
  }
  const shorter = first.length <= second.length ? first : second;
  const longer = shorter === first ? second : first;
  let diff = 0;
  while (diff < shorter.length && shorter[diff] === longer[diff]) diff++;
  return (
    shorter.slice(diff + (first.length === second.length ? 1 : 0)) === longer.slice(diff + 1)
  );
}

function similarity(first: string[], second: string[]): { exact: boolean; similar: boolean } {
  const inCommon = first.filter((w) => second.includes(w)).length;
  const same = inCommon >= 2 && inCommon === first.length && inCommon === second.length;
  const firstDiff = first.find((w) => !second.includes(w));
  const secondDiff = second.find((w) => !first.includes(w));
  const typo =
    inCommon >= 3 &&
    first.length === inCommon + 1 &&
    second.length === inCommon + 1 &&
    Boolean(firstDiff && secondDiff && oneLetterApart(firstDiff, secondDiff));

  const exact = same || typo;
  const maxLen = Math.max(first.length, second.length);
  const similar = maxLen > 0 && inCommon >= 3 && inCommon / maxLen >= 0.72;
  return { exact, similar };
}

/**
 * Rolling 45-day eligibility window (replaces v1's hardcoded 2026-11-30 cutoff).
 */
export function availableShippingSales(
  sales: EligibleShippingSale[],
  usedKeys: string[] = [],
  today: string = todayIso(),
  windowDays = 45,
): EligibleShippingSale[] {
  const used = new Set(usedKeys);
  const cutoff = addDaysIso(today, -Math.max(1, windowDays));
  return sales
    .filter((sale) => {
      const dateStr = (sale.saleDate || sale.createdAt || '').slice(0, 10);
      return dateStr >= cutoff && !used.has(sale.key);
    })
    .sort(
      (a, b) =>
        (b.saleDate || b.createdAt || '').localeCompare(a.saleDate || a.createdAt || '') ||
        (b.number ?? 0) - (a.number ?? 0),
    );
}

export function matchShippingLabels(
  labels: ShippingLabelRecord[],
  sales: EligibleShippingSale[],
  nowMs: number = Date.now(),
): ShippingLabelRecord[] {
  const occupied = new Set(labels.map((l) => l.saleKey).filter((k): k is string => Boolean(k)));
  const indexed = sales.map((sale) => ({
    sale,
    words: normalizeShippingWords(sale.name),
    time: Date.parse(sale.createdAt || `${sale.saleDate}T12:00:00Z`),
  }));

  const contenders = new Map<string, number>();
  const evaluated = labels.map((label) => {
    if (label.saleKey || label.referenceConflict || !label.itemName) {
      return { label, candidates: [] as Array<{ key: string; exact: boolean }> };
    }
    const timestamp = Date.parse(label.messageAt || label.receivedAt);
    if (!Number.isFinite(timestamp) || Math.abs(nowMs - timestamp) > 72 * HOUR_MS) {
      return { label, candidates: [] as Array<{ key: string; exact: boolean }> };
    }
    const words = normalizeShippingWords(label.itemName);
    const candidates: Array<{ key: string; exact: boolean }> = [];
    for (const { sale, words: saleWords, time } of indexed) {
      if (!sale.key.startsWith('sale:') || !Number.isFinite(time)) continue;
      if (Math.abs(time - timestamp) > 48 * HOUR_MS) continue;
      const { exact, similar } = similarity(words, saleWords);
      if (!exact && !similar) continue;
      candidates.push({ key: sale.key, exact });
      contenders.set(sale.key, (contenders.get(sale.key) ?? 0) + 1);
    }
    return { label, candidates };
  });

  return evaluated.map(({ label, candidates }) => {
    if (candidates.length !== 1) return label;
    const only = candidates[0]!;
    if (only.exact && !occupied.has(only.key) && contenders.get(only.key) === 1) {
      return { ...label, saleKey: only.key, matchedByName: true };
    }
    return { ...label, suggestedSaleKey: only.key };
  });
}
