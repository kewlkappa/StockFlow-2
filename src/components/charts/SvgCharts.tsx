import { useId, useState } from 'react';
import { formatGBP, formatGBPCompact } from '@/lib/money';

export interface ChartPoint {
  x: number;
  y: number;
}

/**
 * Fritsch-Carlson monotone cubic interpolation — guarantees smooth curves
 * with ZERO overshoot above/below data points (fixes v1 spline overshoot).
 */
export function buildMonotonePath(points: ChartPoint[]): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0]!.x.toFixed(1)} ${points[0]!.y.toFixed(1)}`;
  if (points.length === 2) {
    return `M ${points[0]!.x.toFixed(1)} ${points[0]!.y.toFixed(1)} L ${points[1]!.x.toFixed(1)} ${points[1]!.y.toFixed(1)}`;
  }

  const n = points.length;
  const dx: number[] = [];
  const dy: number[] = [];
  const slopes: number[] = [];

  for (let i = 0; i < n - 1; i++) {
    const dxi = points[i + 1]!.x - points[i]!.x;
    const dyi = points[i + 1]!.y - points[i]!.y;
    dx.push(dxi);
    dy.push(dyi);
    slopes.push(dxi === 0 ? 0 : dyi / dxi);
  }

  const tangents: number[] = new Array(n).fill(0);
  tangents[0] = slopes[0]!;
  tangents[n - 1] = slopes[n - 2]!;

  for (let i = 1; i < n - 1; i++) {
    const sPrev = slopes[i - 1]!;
    const sNext = slopes[i]!;
    if (sPrev * sNext <= 0) {
      tangents[i] = 0;
    } else {
      const w1 = 2 * dx[i]! + dx[i - 1]!;
      const w2 = dx[i]! + 2 * dx[i - 1]!;
      tangents[i] = (w1 + w2) / (w1 / sPrev + w2 / sNext);
    }
  }

  let d = `M ${points[0]!.x.toFixed(1)} ${points[0]!.y.toFixed(1)}`;
  for (let i = 0; i < n - 1; i++) {
    const p0 = points[i]!;
    const p1 = points[i + 1]!;
    const seg = dx[i]! / 3;
    const cp1x = p0.x + seg;
    const cp1y = p0.y + tangents[i]! * seg;
    const cp2x = p1.x - seg;
    const cp2y = p1.y - tangents[i + 1]! * seg;
    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
  }
  return d;
}

export interface RevenueProfitPoint {
  key: string;
  label: string;
  revenue: number;
  profit: number;
}

interface RevenueProfitChartProps {
  points: RevenueProfitPoint[];
  height?: number;
}

export function RevenueProfitChart({ points, height = 250 }: RevenueProfitChartProps) {
  const gradId = useId();
  const [hovered, setHovered] = useState<number | null>(null);

  if (points.length === 0) {
    return (
      <div
        className="flex items-center justify-center rounded-xl border border-dashed text-sm"
        style={{ height, borderColor: 'var(--sf-line)', color: 'var(--sf-muted)' }}
      >
        Record a sale to see your Revenue &amp; Net Profit curve.
      </div>
    );
  }

  const width = 760;
  const pad = { top: 18, right: 20, bottom: 32, left: 60 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const allVals = points.flatMap((p) => [p.revenue, p.profit, 0]);
  const rawMin = Math.min(...allVals);
  const rawMax = Math.max(...allVals, 10);
  const minVal = rawMin < 0 ? Math.floor(rawMin * 1.15) : 0;
  const maxVal = Math.ceil(rawMax * 1.12);
  const span = Math.max(1, maxVal - minVal);

  const xFor = (idx: number) =>
    points.length === 1 ? pad.left + plotW / 2 : pad.left + (idx / (points.length - 1)) * plotW;
  const yFor = (val: number) => pad.top + ((maxVal - val) / span) * plotH;

  const revPts: ChartPoint[] = points.map((p, i) => ({ x: xFor(i), y: yFor(p.revenue) }));
  const profPts: ChartPoint[] = points.map((p, i) => ({ x: xFor(i), y: yFor(p.profit) }));

  const revPath = buildMonotonePath(revPts);
  const profPath = buildMonotonePath(profPts);
  const zeroY = yFor(0);
  const revArea =
    revPts.length > 1
      ? `${revPath} L ${revPts[revPts.length - 1]!.x.toFixed(1)} ${zeroY.toFixed(1)} L ${revPts[0]!.x.toFixed(1)} ${zeroY.toFixed(1)} Z`
      : '';

  const ticks = 4;
  const yTicks = Array.from({ length: ticks + 1 }, (_, i) => minVal + (span * i) / ticks);
  const labelStride = Math.max(1, Math.ceil(points.length / 7));

  const activePoint = hovered !== null ? points[hovered] : null;

  return (
    <div className="relative w-full select-none">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-auto w-full overflow-visible"
        role="img"
        aria-label="Revenue and net profit trend chart in GBP"
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--sf-chart-sales)" stopOpacity="0.22" />
            <stop offset="100%" stopColor="var(--sf-chart-sales)" stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {/* Horizontal grid & real GBP Y-axis */}
        {yTicks.map((val, idx) => {
          const y = yFor(val);
          return (
            <g key={idx}>
              <line
                x1={pad.left}
                x2={width - pad.right}
                y1={y}
                y2={y}
                stroke="var(--sf-chart-grid)"
                strokeDasharray={val === 0 ? undefined : '3 4'}
              />
              <text
                x={pad.left - 10}
                y={y + 4}
                textAnchor="end"
                fontSize="11"
                fill="var(--sf-muted)"
                className="sf-mono"
              >
                {formatGBPCompact(val)}
              </text>
            </g>
          );
        })}

        {revArea && <path d={revArea} fill={`url(#${gradId})`} />}

        <path
          d={revPath}
          fill="none"
          stroke="var(--sf-chart-sales)"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
        <path
          d={profPath}
          fill="none"
          stroke="var(--sf-chart-profit)"
          strokeWidth="2.5"
          strokeLinecap="round"
        />

        {/* Hover crosshair & hit zones */}
        {hovered !== null && revPts[hovered] && profPts[hovered] && (
          <g>
            <line
              x1={revPts[hovered]!.x}
              x2={revPts[hovered]!.x}
              y1={pad.top}
              y2={pad.top + plotH}
              stroke="var(--sf-line-active)"
              strokeDasharray="3 3"
            />
            <circle
              cx={revPts[hovered]!.x}
              cy={revPts[hovered]!.y}
              r="5"
              fill="var(--sf-panel-elevated)"
              stroke="var(--sf-chart-sales)"
              strokeWidth="2.5"
            />
            <circle
              cx={profPts[hovered]!.x}
              cy={profPts[hovered]!.y}
              r="5"
              fill="var(--sf-panel-elevated)"
              stroke="var(--sf-chart-profit)"
              strokeWidth="2.5"
            />
          </g>
        )}

        {points.map((pt, idx) => {
          const x = xFor(idx);
          const showLabel = idx === 0 || idx === points.length - 1 || idx % labelStride === 0;
          const slotW = points.length > 1 ? plotW / (points.length - 1) : plotW;
          return (
            <g key={pt.key}>
              {showLabel && (
                <text
                  x={x}
                  y={height - 8}
                  textAnchor="middle"
                  fontSize="11"
                  fill="var(--sf-muted)"
                >
                  {pt.label}
                </text>
              )}
              <rect
                x={Math.max(pad.left, x - slotW / 2)}
                y={pad.top}
                width={slotW}
                height={plotH}
                fill="transparent"
                className="cursor-pointer"
                tabIndex={0}
                aria-label={`${pt.label}: Revenue ${formatGBP(pt.revenue)}, Net profit ${formatGBP(pt.profit)}`}
                onMouseEnter={() => setHovered(idx)}
                onMouseLeave={() => setHovered(null)}
                onFocus={() => setHovered(idx)}
                onBlur={() => setHovered(null)}
              />
            </g>
          );
        })}
      </svg>

      {activePoint && (
        <div
          className="pointer-events-none absolute top-2 right-3 rounded-xl border px-3 py-2 text-xs shadow-md"
          style={{
            background: 'var(--sf-panel-elevated)',
            borderColor: 'var(--sf-line-strong)',
          }}
        >
          <div className="font-bold">{activePoint.label}</div>
          <div className="mt-1 flex items-center gap-3 sf-mono">
            <span style={{ color: 'var(--sf-chart-sales)' }}>
              Rev {formatGBP(activePoint.revenue)}
            </span>
            <span style={{ color: 'var(--sf-chart-profit)' }}>
              Profit {formatGBP(activePoint.profit)}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

export interface MultiMetricSeries {
  id: string;
  label: string;
  color: string;
  unit: 'gbp' | 'percent' | 'days';
  values: Array<number | null>;
}

interface MultiMetricChartProps {
  labels: string[];
  series: MultiMetricSeries[];
  height?: number;
}

export function MultiMetricChart({ labels, series, height = 240 }: MultiMetricChartProps) {
  const [hovered, setHovered] = useState<number | null>(null);
  const activeSeries = series.filter((s) => s.values.some((v) => v !== null));

  if (labels.length === 0 || activeSeries.length === 0) {
    return (
      <div
        className="flex items-center justify-center rounded-xl border border-dashed text-sm"
        style={{ height, borderColor: 'var(--sf-line)', color: 'var(--sf-muted)' }}
      >
        Toggle one or more metrics with recorded sales to inspect performance.
      </div>
    );
  }

  const width = 760;
  const pad = { top: 18, right: 20, bottom: 32, left: 62 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  // Real GBP (£) Y-axis whenever only currency metrics are active
  const allCurrency = activeSeries.every((s) => s.unit === 'gbp');
  const allPercent = activeSeries.every((s) => s.unit === 'percent');
  const allDays = activeSeries.every((s) => s.unit === 'days');
  const sharedScale = allCurrency || allPercent || allDays;

  const flatVals = activeSeries.flatMap((s) => s.values.filter((v): v is number => v !== null));
  const globalMin = Math.min(0, ...flatVals);
  const globalMax = Math.max(1, ...flatVals) * 1.12;
  const globalSpan = Math.max(1, globalMax - globalMin);

  const xFor = (idx: number) =>
    labels.length === 1 ? pad.left + plotW / 2 : pad.left + (idx / (labels.length - 1)) * plotW;

  const yForSeries = (s: MultiMetricSeries, val: number) => {
    if (sharedScale) {
      return pad.top + ((globalMax - val) / globalSpan) * plotH;
    }
    const vals = s.values.filter((v): v is number => v !== null);
    const min = Math.min(0, ...vals);
    const max = Math.max(1, ...vals) * 1.12;
    return pad.top + ((max - val) / Math.max(1, max - min)) * plotH;
  };

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => globalMin + globalSpan * t);
  const formatTick = (val: number) => {
    if (allCurrency) return formatGBPCompact(val);
    if (allPercent) return `${Math.round(val)}%`;
    if (allDays) return `${Math.round(val)}d`;
    return `${Math.round(val * 100)}%`;
  };

  const formatMetricVal = (unit: MultiMetricSeries['unit'], val: number | null) => {
    if (val === null) return '—';
    if (unit === 'gbp') return formatGBP(val);
    if (unit === 'percent') return `${val.toFixed(1)}%`;
    return `${val.toFixed(1)}d`;
  };

  const stride = Math.max(1, Math.ceil(labels.length / 8));

  return (
    <div className="relative w-full select-none">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-auto w-full overflow-visible"
        role="img"
        aria-label="Sales analytics chart"
      >
        {(sharedScale ? yTicks : [0, 0.25, 0.5, 0.75, 1]).map((tick, idx) => {
          const y = sharedScale
            ? pad.top + ((globalMax - tick) / globalSpan) * plotH
            : pad.top + (1 - tick) * plotH;
          return (
            <g key={idx}>
              <line
                x1={pad.left}
                x2={width - pad.right}
                y1={y}
                y2={y}
                stroke="var(--sf-chart-grid)"
                strokeDasharray="3 4"
              />
              <text
                x={pad.left - 10}
                y={y + 4}
                textAnchor="end"
                fontSize="11"
                fill="var(--sf-muted)"
                className="sf-mono"
              >
                {formatTick(tick)}
              </text>
            </g>
          );
        })}

        {activeSeries.map((s) => {
          const pts: ChartPoint[] = [];
          s.values.forEach((v, idx) => {
            if (v !== null) pts.push({ x: xFor(idx), y: yForSeries(s, v) });
          });
          return (
            <path
              key={s.id}
              d={buildMonotonePath(pts)}
              fill="none"
              stroke={s.color}
              strokeWidth="2.4"
              strokeLinecap="round"
            />
          );
        })}

        {hovered !== null && (
          <line
            x1={xFor(hovered)}
            x2={xFor(hovered)}
            y1={pad.top}
            y2={pad.top + plotH}
            stroke="var(--sf-line-active)"
            strokeDasharray="3 3"
          />
        )}

        {labels.map((label, idx) => {
          const x = xFor(idx);
          const slotW = labels.length > 1 ? plotW / (labels.length - 1) : plotW;
          const showLabel = idx === 0 || idx === labels.length - 1 || idx % stride === 0;
          return (
            <g key={`${label}-${idx}`}>
              {showLabel && (
                <text x={x} y={height - 8} textAnchor="middle" fontSize="11" fill="var(--sf-muted)">
                  {label}
                </text>
              )}
              <rect
                x={Math.max(pad.left, x - slotW / 2)}
                y={pad.top}
                width={slotW}
                height={plotH}
                fill="transparent"
                className="cursor-pointer"
                onMouseEnter={() => setHovered(idx)}
                onMouseLeave={() => setHovered(null)}
              />
            </g>
          );
        })}
      </svg>

      {hovered !== null && labels[hovered] && (
        <div
          className="pointer-events-none absolute top-2 right-3 rounded-xl border px-3 py-2 text-xs shadow-md"
          style={{
            background: 'var(--sf-panel-elevated)',
            borderColor: 'var(--sf-line-strong)',
          }}
        >
          <div className="font-bold">{labels[hovered]}</div>
          <div className="mt-1 flex flex-col gap-0.5 sf-mono">
            {activeSeries.map((s) => (
              <span key={s.id} style={{ color: s.color }}>
                {s.label}: {formatMetricVal(s.unit, s.values[hovered] ?? null)}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export interface AgeDonutBand {
  index: 0 | 1 | 2;
  label: string;
  count: number;
  cost: number;
  color: string;
}

interface InventoryAgeDonutProps {
  bands: AgeDonutBand[];
  selectedBand: 0 | 1 | 2 | null;
  onSelectBand: (band: 0 | 1 | 2 | null) => void;
}

export function InventoryAgeDonut({
  bands,
  selectedBand,
  onSelectBand,
}: InventoryAgeDonutProps) {
  const total = bands.reduce((sum, b) => sum + b.count, 0);
  const r = 48;
  const cx = 64;
  const cy = 64;
  const circumference = 2 * Math.PI * r;

  let offset = 0;

  return (
    <div className="flex flex-wrap items-center gap-5">
      <div className="relative h-32 w-32 shrink-0">
        <svg viewBox="0 0 128 128" className="h-full w-full -rotate-90" role="img" aria-label="Inventory age distribution">
          <circle
            cx={cx}
            cy={cy}
            r={r}
            fill="none"
            stroke="var(--sf-track)"
            strokeWidth="15"
          />
          {total > 0 &&
            bands.map((band) => {
              const frac = band.count / total;
              const dash = frac * circumference;
              const currentOffset = offset;
              offset += dash;
              const isSelected = selectedBand === band.index;
              return (
                <circle
                  key={band.index}
                  cx={cx}
                  cy={cy}
                  r={r}
                  fill="none"
                  stroke={band.color}
                  strokeWidth={isSelected ? 19 : 15}
                  strokeDasharray={`${dash} ${circumference - dash}`}
                  strokeDashoffset={-currentOffset}
                  className="cursor-pointer transition-all duration-150"
                  onClick={() => onSelectBand(isSelected ? null : band.index)}
                />
              );
            })}
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="sf-mono text-xl font-extrabold">{total}</span>
          <span className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: 'var(--sf-muted)' }}>
            Active
          </span>
        </div>
      </div>

      <div className="flex min-w-[200px] flex-1 flex-col gap-1.5">
        {bands.map((band) => {
          const isSelected = selectedBand === band.index;
          return (
            <button
              key={band.index}
              type="button"
              onClick={() => onSelectBand(isSelected ? null : band.index)}
              aria-pressed={isSelected}
              className="flex min-h-[44px] w-full items-center justify-between gap-3 rounded-xl border px-3 py-2 text-left text-xs transition"
              style={{
                background: isSelected ? 'var(--sf-accent-tint)' : 'var(--sf-panel-dim)',
                borderColor: isSelected ? 'var(--sf-accent)' : 'var(--sf-line)',
              }}
            >
              <span className="flex items-center gap-2 font-semibold">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ background: band.color }}
                />
                {band.label}
              </span>
              <span className="sf-mono font-semibold" style={{ color: 'var(--sf-muted)' }}>
                {band.count} · {formatGBP(band.cost)}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function Sparkline({
  values,
  color = 'var(--sf-chart-sales)',
}: {
  values: number[];
  color?: string;
}) {
  if (values.length < 2) return null;
  const w = 64;
  const h = 24;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(1, max - min);
  const pts = values.map((v, idx) => ({
    x: (idx / (values.length - 1)) * (w - 4) + 2,
    y: h - 3 - ((v - min) / span) * (h - 6),
  }));
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true" className="shrink-0">
      <path d={buildMonotonePath(pts)} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
