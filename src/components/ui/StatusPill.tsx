import type { ReactNode } from 'react';

type PillTone = 'neutral' | 'success' | 'warning' | 'danger' | 'accent' | 'vinted' | 'ebay' | 'fb';

interface StatusPillProps {
  children: ReactNode;
  tone?: PillTone;
  className?: string;
}

const TONE_STYLES: Record<PillTone, { bg: string; fg: string; border: string }> = {
  neutral: { bg: 'var(--sf-soft)', fg: 'var(--sf-muted)', border: 'var(--sf-line)' },
  success: { bg: 'var(--sf-success-tint)', fg: 'var(--sf-success)', border: 'var(--sf-success-line)' },
  warning: { bg: 'var(--sf-warning-tint)', fg: 'var(--sf-warning)', border: 'var(--sf-warning-line)' },
  danger: { bg: 'var(--sf-danger-tint)', fg: 'var(--sf-danger)', border: 'var(--sf-danger-line)' },
  accent: { bg: 'var(--sf-accent-tint)', fg: 'var(--sf-accent)', border: 'var(--sf-line-active)' },
  vinted: { bg: 'var(--sf-vinted-tint)', fg: 'var(--sf-vinted)', border: 'transparent' },
  ebay: { bg: 'var(--sf-ebay-tint)', fg: 'var(--sf-ebay)', border: 'transparent' },
  fb: { bg: 'var(--sf-fb-tint)', fg: 'var(--sf-fb)', border: 'transparent' },
};

export function toneForStatus(status: string): PillTone {
  if (['Sold', 'Completed', 'Paid', 'Received', 'Dispatched', 'Shipped', 'Published', 'Ok'].includes(status)) {
    return 'success';
  }
  if (['Listed', 'Pending', 'Waiting', 'Arriving', 'Awaiting dispatch', 'Awaiting completion', 'Ready'].includes(status)) {
    return 'warning';
  }
  if (['Returned', 'Refunded', 'Damaged', 'Missing', 'Cancelled'].includes(status)) {
    return 'danger';
  }
  return 'neutral';
}

export function toneForMarketplace(marketplace: string): PillTone {
  if (marketplace === 'Vinted') return 'vinted';
  if (marketplace === 'eBay') return 'ebay';
  if (marketplace === 'Facebook Marketplace') return 'fb';
  return 'neutral';
}

export function StatusPill({ children, tone = 'neutral', className = '' }: StatusPillProps) {
  const s = TONE_STYLES[tone];
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11.5px] font-semibold whitespace-nowrap ${className}`}
      style={{ background: s.bg, color: s.fg, borderColor: s.border }}
    >
      {children}
    </span>
  );
}
