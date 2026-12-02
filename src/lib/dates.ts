import type { InventoryItem } from '@/types/domain';

export interface UkTaxYearInfo {
  label: string;
  startDate: string;
  endDate: string;
  startYear: number;
}

export interface ProratedMtdRange {
  currentStart: string;
  currentEnd: string;
  previousStart: string;
  previousEnd: string;
  dayCount: number;
}

const MS_PER_DAY = 86_400_000;

export function todayIso(now: Date = new Date()): string {
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
}

export function parseIsoDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const candidate = String(value).trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(candidate)) return null;
  const parsed = new Date(`${candidate}T00:00:00Z`);
  if (!Number.isFinite(parsed.getTime())) return null;
  return parsed.toISOString().slice(0, 10) === candidate ? candidate : null;
}

export function addDaysIso(dateIso: string, days: number): string {
  const valid = parseIsoDate(dateIso);
  if (!valid) return dateIso;
  const ms = Date.parse(`${valid}T00:00:00Z`) + days * MS_PER_DAY;
  return new Date(ms).toISOString().slice(0, 10);
}

export function daysBetween(startIso: string, endIso: string): number | null {
  const start = parseIsoDate(startIso);
  const end = parseIsoDate(endIso);
  if (!start || !end) return null;
  return Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / MS_PER_DAY);
}

export function daysInMonth(year: number, month1Based: number): number {
  return new Date(Date.UTC(year, month1Based, 0)).getUTCDate();
}

/** UK Tax Year runs from 6 April (YYYY-04-06) to 5 April ((YYYY+1)-04-05). */
export function getUkTaxYearRange(startYear: number): UkTaxYearInfo {
  const shortNext = String((startYear + 1) % 100).padStart(2, '0');
  return {
    label: `${startYear}/${shortNext}`,
    startDate: `${startYear}-04-06`,
    endDate: `${startYear + 1}-04-05`,
    startYear,
  };
}

export function getUkTaxYear(dateIso: string = todayIso()): UkTaxYearInfo {
  const valid = parseIsoDate(dateIso) ?? todayIso();
  const year = Number(valid.slice(0, 4));
  const monthDay = valid.slice(5, 10);
  const startYear = monthDay < '04-06' ? year - 1 : year;
  return getUkTaxYearRange(startYear);
}

export function listUkTaxYears(referenceIso: string = todayIso(), count = 3): UkTaxYearInfo[] {
  const current = getUkTaxYear(referenceIso);
  return Array.from({ length: Math.max(1, count) }, (_, idx) =>
    getUkTaxYearRange(current.startYear - idx),
  );
}

/**
 * Prorated Month-to-Date vs same elapsed days of the prior month.
 * Eliminates false month-start drops (e.g., comparing Dec 1–2 against all 30 days of Nov).
 */
export function getProratedMtdRange(today: string = todayIso()): ProratedMtdRange {
  const valid = parseIsoDate(today) ?? todayIso();
  const year = Number(valid.slice(0, 4));
  const month = Number(valid.slice(5, 7));
  const day = Number(valid.slice(8, 10));

  const prevYear = month === 1 ? year - 1 : year;
  const prevMonth = month === 1 ? 12 : month - 1;
  const clampedPrevDay = Math.min(day, daysInMonth(prevYear, prevMonth));

  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    currentStart: `${year}-${pad(month)}-01`,
    currentEnd: valid,
    previousStart: `${prevYear}-${pad(prevMonth)}-01`,
    previousEnd: `${prevYear}-${pad(prevMonth)}-${pad(clampedPrevDay)}`,
    dayCount: day,
  };
}

export function formatUkDate(iso: string | null | undefined): string {
  const valid = parseIsoDate(iso);
  if (!valid) return '—';
  return new Date(`${valid}T12:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function formatUkShortDate(iso: string | null | undefined): string {
  const valid = parseIsoDate(iso);
  if (!valid) return '—';
  return new Date(`${valid}T12:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
  });
}

export function formatMonthLabel(monthIso: string): string {
  if (!/^\d{4}-\d{2}$/.test(monthIso)) return monthIso;
  return new Date(`${monthIso}-01T12:00:00Z`).toLocaleDateString('en-GB', {
    month: 'long',
    year: 'numeric',
  });
}

export function getInventoryAgeDays(
  item: Pick<InventoryItem, 'arrivedAt' | 'purchaseDate'>,
  today: string = todayIso(),
): number | null {
  const current = parseIsoDate(today);
  if (!current) return null;
  const arrived = parseIsoDate(item.arrivedAt);
  if (arrived) {
    const diff = daysBetween(arrived, current);
    return diff !== null && diff >= 0 ? diff : null;
  }
  const purchased = parseIsoDate(item.purchaseDate);
  if (!purchased) return null;
  const diff = daysBetween(purchased, current);
  if (diff === null || diff < 0) return null;
  return Math.max(0, diff - 5);
}

export function getInventoryAgeBand(
  days: number | null,
  thresholds: [number, number] = [14, 28],
): 0 | 1 | 2 | -1 {
  if (days === null || days < 0) return -1;
  if (days < thresholds[0]) return 0;
  if (days < thresholds[1]) return 1;
  return 2;
}

export function getDaysListed(
  item: Pick<InventoryItem, 'firstListedAt' | 'listedAt'>,
  today: string = todayIso(),
): number | null {
  const listed = parseIsoDate(item.firstListedAt ?? item.listedAt);
  if (!listed) return null;
  const diff = daysBetween(listed, today);
  return diff !== null && diff >= 0 ? diff : null;
}
