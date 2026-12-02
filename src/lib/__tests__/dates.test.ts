import { describe, expect, it } from 'vitest';
import {
  getInventoryAgeBand,
  getInventoryAgeDays,
  getProratedMtdRange,
  getUkTaxYear,
  listUkTaxYears,
  parseIsoDate,
} from '@/lib/dates';

describe('dates.ts — UK Tax Year & Prorated MTD', () => {
  it('resolves UK Tax Year 6 April – 5 April boundaries accurately', () => {
    expect(getUkTaxYear('2026-04-05')).toEqual({
      label: '2025/26',
      startDate: '2025-04-06',
      endDate: '2026-04-05',
      startYear: 2025,
    });
    expect(getUkTaxYear('2026-04-06')).toEqual({
      label: '2026/27',
      startDate: '2026-04-06',
      endDate: '2027-04-05',
      startYear: 2026,
    });
    expect(listUkTaxYears('2026-12-02', 2).map((t) => t.label)).toEqual(['2026/27', '2025/26']);
  });

  it('computes prorated MTD ranges including month-start, leap years, and Jan rollover', () => {
    expect(getProratedMtdRange('2026-04-01')).toEqual({
      currentStart: '2026-04-01',
      currentEnd: '2026-04-01',
      previousStart: '2026-03-01',
      previousEnd: '2026-03-01',
      dayCount: 1,
    });
    // Non-leap year Mar 31 -> Feb 28
    expect(getProratedMtdRange('2026-03-31').previousEnd).toBe('2026-02-28');
    // Leap year Mar 31 -> Feb 29
    expect(getProratedMtdRange('2024-03-31').previousEnd).toBe('2024-02-29');
    // Jan 15 -> Dec 15 prior year
    expect(getProratedMtdRange('2026-01-15')).toEqual({
      currentStart: '2026-01-01',
      currentEnd: '2026-01-15',
      previousStart: '2025-12-01',
      previousEnd: '2025-12-15',
      dayCount: 15,
    });
  });

  it('rejects impossible calendar dates and computes ageing bands', () => {
    expect(parseIsoDate('2026-02-30')).toBeNull();
    expect(parseIsoDate('2026-02-28')).toBe('2026-02-28');
    expect(getInventoryAgeDays({ arrivedAt: '2026-11-20', purchaseDate: '2026-11-10' }, '2026-12-02')).toBe(12);
    expect(getInventoryAgeBand(12)).toBe(0);
    expect(getInventoryAgeBand(20)).toBe(1);
    expect(getInventoryAgeBand(30)).toBe(2);
    expect(getInventoryAgeBand(null)).toBe(-1);
  });
});
