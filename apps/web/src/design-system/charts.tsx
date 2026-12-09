import { type KeyboardEvent, type ReactNode, useId, useMemo, useState } from 'react';
import { cn } from '@/lib/cn';

/*
 * Dependency-free SVG charts following the dataviz method: one axis, thin marks (2px lines, ≤24px bars
 * with 4px rounded data-ends), hairline recessive grid, text in text tokens, hover/focus tooltips, and
 * a data-table view so nothing depends on colour or pointer alone. Colours come from design tokens
 * (accent for the single highlighted series, muted for reference series), so light and dark modes use
 * each mode's validated values.
 */

export interface Point {
  label: string;
  value: number;
}
export interface Series {
  name: string;
  points: Point[];
  tone: 'accent' | 'muted';
  dashed?: boolean;
}

const W = 640;
const H = 220;
const PAD = { top: 12, right: 16, bottom: 28, left: 52 };

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const m = v / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
}

const TONE = { accent: 'var(--accent)', muted: 'var(--muted)' } as const;

export function DataTable({ caption, columns, rows }: { caption: string; columns: string[]; rows: ReactNode[][] }) {
  return (
    <details className="mt-2 text-sm">
      <summary className="cursor-pointer text-muted hover:text-ink">Show data table</summary>
      <div className="mt-2 max-h-64 overflow-auto rounded-md border border-border">
        <table className="w-full text-left">
          <caption className="sr-only">{caption}</caption>
          <thead className="sticky top-0 bg-surface-2 text-muted"><tr>{columns.map((c) => <th key={c} scope="col" className="px-3 py-1.5 font-medium">{c}</th>)}</tr></thead>
          <tbody>{rows.map((r, i) => <tr key={i} className="border-t border-border">{r.map((c, j) => <td key={j} className="tabular px-3 py-1">{c}</td>)}</tr>)}</tbody>
        </table>
      </div>
    </details>
  );
}

function Legend({ series }: { series: Series[] }) {
  if (series.length < 2) return null;
  return (
    <ul className="mb-2 flex flex-wrap gap-4 text-xs text-muted">
      {series.map((s) => (
        <li key={s.name} className="flex items-center gap-1.5">
          <svg width="18" height="6" aria-hidden="true"><line x1="1" y1="3" x2="17" y2="3" stroke={TONE[s.tone]} strokeWidth="2" strokeLinecap="round" strokeDasharray={s.dashed ? '4 3' : undefined} /></svg>
          {s.name}
        </li>
      ))}
    </ul>
  );
}

/** Line chart with a snapping crosshair (pointer and ←/→ keys) and a tooltip listing every series. */
export function LineChart({ title, series, format, axisFormat = format, xLabel }: { title: string; series: Series[]; format: (v: number) => string; axisFormat?: (v: number) => string; xLabel: string }) {
  const id = useId();
  const [active, setActive] = useState<number | null>(null);
  const labels = series[0]?.points.map((p) => p.label) ?? [];
  const n = labels.length;
  const max = niceMax(Math.max(0, ...series.flatMap((s) => s.points.map((p) => p.value))));
  const x = (i: number) => PAD.left + (n <= 1 ? 0 : (i / (n - 1)) * (W - PAD.left - PAD.right));
  const y = (v: number) => PAD.top + (1 - v / max) * (H - PAD.top - PAD.bottom);
  const ticks = [0, max / 2, max];
  const every = Math.max(1, Math.ceil(n / 7));
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowRight') setActive((a) => Math.min(n - 1, (a ?? -1) + 1));
    else if (e.key === 'ArrowLeft') setActive((a) => Math.max(0, (a ?? n) - 1));
    else if (e.key === 'Escape') setActive(null);
    else return;
    e.preventDefault();
  };
  const tip = active === null ? null : { left: (x(active) / W) * 100, label: labels[active] ?? '', values: series.map((s) => ({ s, v: s.points[active]?.value })) };

  return (
    <figure className="min-w-0">
      <Legend series={series} />
      <div className="relative">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="block h-auto w-full touch-pan-y rounded-md focus-visible:outline-2 focus-visible:outline-[var(--focus)]"
          role="img"
          aria-labelledby={`${id}-t`}
          tabIndex={0}
          onKeyDown={onKey}
          onBlur={() => setActive(null)}
          onPointerLeave={() => setActive(null)}
          onPointerMove={(e) => {
            const box = e.currentTarget.getBoundingClientRect();
            const px = ((e.clientX - box.left) / box.width) * W;
            const i = Math.round(((px - PAD.left) / (W - PAD.left - PAD.right)) * (n - 1));
            setActive(Math.min(n - 1, Math.max(0, i)));
          }}
        >
          <title id={`${id}-t`}>{title}. Use left and right arrow keys to read values.</title>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} stroke="var(--border)" strokeWidth="1" />
              <text x={PAD.left - 6} y={y(t)} dy="0.32em" textAnchor="end" fontSize="11" fill="var(--muted)">{axisFormat(t)}</text>
            </g>
          ))}
          {labels.map((l, i) => (i % every === 0 || i === n - 1 ? <text key={l} x={x(i)} y={H - 8} textAnchor="middle" fontSize="11" fill="var(--muted)">{l}</text> : null))}
          {active !== null ? <line x1={x(active)} x2={x(active)} y1={PAD.top} y2={H - PAD.bottom} stroke="var(--border-strong)" strokeWidth="1" /> : null}
          {series.map((s) => (
            <g key={s.name}>
              <polyline fill="none" stroke={TONE[s.tone]} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" strokeDasharray={s.dashed ? '6 4' : undefined}
                points={s.points.map((p, i) => `${x(i)},${y(p.value)}`).join(' ')} />
              {active !== null && s.points[active] ? <circle cx={x(active)} cy={y(s.points[active].value)} r="4.5" fill={TONE[s.tone]} stroke="var(--surface)" strokeWidth="2" /> : null}
            </g>
          ))}
        </svg>
        {tip ? (
          <div className="pointer-events-none absolute top-2 z-10 -translate-x-1/2 rounded-md border border-border bg-surface px-2.5 py-1.5 text-xs shadow-md" style={{ left: `${Math.min(85, Math.max(15, tip.left))}%` }} role="status">
            <div className="font-medium">{tip.label}</div>
            {tip.values.map(({ s, v }) => (
              <div key={s.name} className="flex items-center gap-1.5 text-muted">
                <span className="inline-block h-0.5 w-3 rounded" style={{ background: TONE[s.tone] }} aria-hidden="true" />
                {s.name}: <span className="tabular text-ink">{v === undefined ? '—' : format(v)}</span>
              </div>
            ))}
          </div>
        ) : null}
      </div>
      <DataTable caption={title} columns={[xLabel, ...series.map((s) => s.name)]} rows={labels.map((l, i) => [l, ...series.map((s) => { const v = s.points[i]?.value; return v === undefined ? '—' : format(v); })])} />
    </figure>
  );
}

/** Single-series column chart; each column is a focusable hit target with its own tooltip. */
export function ColumnChart({ title, points, format, xLabel, yLabel }: { title: string; points: Point[]; format: (v: number) => string; xLabel: string; yLabel: string }) {
  const id = useId();
  const [active, setActive] = useState<number | null>(null);
  const n = points.length;
  const max = niceMax(Math.max(0, ...points.map((p) => p.value)));
  const inner = W - PAD.left - PAD.right;
  const band = n ? inner / n : inner;
  const bar = Math.max(2, Math.min(24, band - 2));
  const y = (v: number) => PAD.top + (1 - v / max) * (H - PAD.top - PAD.bottom);
  const base = H - PAD.bottom;
  const every = Math.max(1, Math.ceil(n / 7));
  const ticks = useMemo(() => [0, max / 2, max], [max]);
  const tip = active === null ? null : points[active];

  return (
    <figure className="min-w-0">
      <div className="relative">
        <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="group" aria-labelledby={`${id}-t`} onPointerLeave={() => setActive(null)}>
          <title id={`${id}-t`}>{title}</title>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} stroke="var(--border)" strokeWidth="1" />
              <text x={PAD.left - 6} y={y(t)} dy="0.32em" textAnchor="end" fontSize="11" fill="var(--muted)">{format(t)}</text>
            </g>
          ))}
          {points.map((p, i) => {
            const cx = PAD.left + band * i + band / 2;
            const h = Math.max(0, base - y(p.value));
            const r = Math.min(4, bar / 2, h);
            const x0 = cx - bar / 2;
            const top = base - h;
            const d = h <= 0 ? '' : `M${x0},${base} V${top + r} Q${x0},${top} ${x0 + r},${top} H${x0 + bar - r} Q${x0 + bar},${top} ${x0 + bar},${top + r} V${base} Z`;
            return (
              <g key={p.label}>
                {i % every === 0 || i === n - 1 ? <text x={cx} y={H - 8} textAnchor="middle" fontSize="11" fill="var(--muted)">{p.label}</text> : null}
                {d ? <path d={d} fill="var(--accent)" opacity={active === null || active === i ? 1 : 0.55} /> : null}
                <rect
                  x={PAD.left + band * i}
                  y={PAD.top}
                  width={band}
                  height={base - PAD.top}
                  fill="transparent"
                  tabIndex={0}
                  role="img"
                  aria-label={`${p.label}: ${format(p.value)} ${yLabel}`}
                  className="focus-visible:outline-2 focus-visible:outline-[var(--focus)]"
                  onPointerEnter={() => setActive(i)}
                  onFocus={() => setActive(i)}
                  onBlur={() => setActive(null)}
                />
              </g>
            );
          })}
        </svg>
        {tip && active !== null ? (
          <div className="pointer-events-none absolute top-2 z-10 -translate-x-1/2 rounded-md border border-border bg-surface px-2.5 py-1.5 text-xs shadow-md" style={{ left: `${Math.min(85, Math.max(15, ((PAD.left + band * active + band / 2) / W) * 100))}%` }}>
            <div className="font-medium">{tip.label}</div>
            <div className="text-muted"><span className="tabular text-ink">{format(tip.value)}</span> {yLabel}</div>
          </div>
        ) : null}
      </div>
      <DataTable caption={title} columns={[xLabel, yLabel]} rows={points.map((p) => [p.label, format(p.value)])} />
    </figure>
  );
}

/** Horizontal bars for a ranked comparison (e.g. workload); value label at the tip in text ink. */
export function BarList({ title, rows, format, className }: { title: string; rows: Array<{ key: string; label: ReactNode; value: number; detail?: string }>; format: (v: number) => string; className?: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className={cn('flex flex-col gap-2.5', className)} aria-label={title}>
      {rows.map((r) => (
        <li key={r.key} className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)] items-center gap-3 text-sm" title={r.detail}>
          <span className="truncate">{r.label}</span>
          <span className="flex min-w-0 items-center gap-2">
            <span className="h-3 rounded-r-[4px] bg-accent" style={{ width: `${Math.max(r.value > 0 ? 2 : 0, (r.value / max) * 85)}%` }} aria-hidden="true" />
            <span className="tabular shrink-0 text-xs">{format(r.value)}</span>
            {r.detail ? <span className="sr-only">, {r.detail}</span> : null}
          </span>
        </li>
      ))}
    </ul>
  );
}

/* ---- Categorical status charts (contract 0.11.0 analytics) ------------------------------------------------------ */

/** One status (or other category) with its fixed series colour (a `--series-*` token, never cycled). */
export interface Category {
  key: string;
  label: string;
  color: string;
}

/** Legend: swatch + label in text ink (+ count). Always present for two or more categories. */
export function CategoryLegend({ title, categories, counts, className }: { title: string; categories: Category[]; counts?: ReadonlyMap<string, number>; className?: string }) {
  if (categories.length < 2) return null;
  return (
    <ul aria-label={title} className={cn('flex flex-wrap gap-x-4 gap-y-1.5 text-xs', className)}>
      {categories.map((c) => (
        <li key={c.key} className="flex items-center gap-1.5">
          <span aria-hidden="true" className="size-2.5 shrink-0 rounded-[3px] forced-colors:border forced-colors:border-[CanvasText]" style={{ background: c.color }} />
          <span>{c.label}</span>
          {counts ? <span className="tabular text-muted">{counts.get(c.key) ?? 0}</span> : null}
        </li>
      ))}
    </ul>
  );
}

const RING_R = 70;
const RING_W = 22;
const RING_C = 2 * Math.PI * RING_R;
const RING_GAP = 2;

/**
 * Doughnut of a whole split into categories: thin ring, 2px surface gaps between segments, the total in the centre.
 * Hovering a segment (or its legend entry) swaps the centre readout for that segment's count and share. Every count
 * is also in the legend and the data table, so nothing depends on colour or pointer alone.
 */
export function DoughnutChart({ title, categories, counts, total, unit }: { title: string; categories: Category[]; counts: ReadonlyMap<string, number>; total: number; unit: string }) {
  const [active, setActive] = useState<string | null>(null);
  const present = categories.filter((c) => (counts.get(c.key) ?? 0) > 0);
  const sum = present.reduce((n, c) => n + (counts.get(c.key) ?? 0), 0);
  const gap = present.length > 1 ? RING_GAP : 0;
  const arcs = present.reduce<Array<{ c: Category; value: number; start: number; length: number }>>((acc, c) => {
    const value = counts.get(c.key) ?? 0;
    const prev = acc[acc.length - 1];
    acc.push({ c, value, start: prev ? prev.start + prev.length : 0, length: (value / sum) * RING_C });
    return acc;
  }, []);
  const focus = arcs.find((a) => a.c.key === active);
  const pct = (v: number) => `${Math.round((v / Math.max(1, sum)) * 100)}%`;
  const summary = `${title}: ${total} ${unit}${present.length ? `; ${present.map((c) => `${c.label} ${counts.get(c.key) ?? 0}`).join(', ')}` : ''}`;

  return (
    <figure className="flex flex-col items-center gap-4">
      <div className="relative w-full max-w-[200px]">
        <svg viewBox="0 0 180 180" role="img" aria-label={summary} className="block h-auto w-full" onPointerLeave={() => setActive(null)}>
          <circle cx="90" cy="90" r={RING_R} fill="none" stroke="var(--surface-3)" strokeWidth={RING_W} />
          <g transform="rotate(-90 90 90)">
            {arcs.map((a) => (
              <circle
                key={a.c.key}
                cx="90"
                cy="90"
                r={RING_R}
                fill="none"
                stroke={a.c.color}
                strokeWidth={active === a.c.key ? RING_W + 4 : RING_W}
                strokeDasharray={`${Math.max(0.75, a.length - gap)} ${RING_C}`}
                strokeDashoffset={-a.start}
                opacity={active === null || active === a.c.key ? 1 : 0.45}
                className="transition-[opacity,stroke-width] duration-[var(--dur-fast)]"
                onPointerEnter={() => setActive(a.c.key)}
              />
            ))}
          </g>
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center" aria-hidden="true">
          <span className="text-3xl font-semibold leading-none tracking-[-0.02em]">{focus ? focus.value : total}</span>
          <span className="mt-1 max-w-[7.5rem] text-xs leading-tight text-muted">{focus ? `${focus.c.label} · ${pct(focus.value)}` : unit}</span>
        </div>
      </div>
      <ul aria-label={`${title} legend`} className="grid w-full grid-cols-1 gap-x-4 gap-y-1 text-sm min-[420px]:grid-cols-2" onPointerLeave={() => setActive(null)}>
        {categories.map((c) => {
          const value = counts.get(c.key) ?? 0;
          return (
            <li key={c.key} className={cn('flex items-center gap-2 rounded-md px-1.5 py-0.5', active === c.key && 'bg-surface-2')} onPointerEnter={() => value > 0 && setActive(c.key)}>
              <span aria-hidden="true" className="size-2.5 shrink-0 rounded-[3px] forced-colors:border forced-colors:border-[CanvasText]" style={{ background: c.color }} />
              <span className="min-w-0 flex-1 truncate">{c.label}</span>
              <span className="tabular">{value}</span>
            </li>
          );
        })}
      </ul>
    </figure>
  );
}

export interface StackedRow {
  key: string;
  label: string;
  total: number;
  counts: ReadonlyMap<string, number>;
}

/**
 * Horizontal stacked bars, one per row (person), on one shared scale: segments in the fixed category order with 2px
 * surface gaps, a 4px rounded data end, the total at the tip in text ink and a per-segment hover tooltip. Each row
 * carries its breakdown as text for screen readers.
 */
export function StackedBars({ title, categories, rows, unit }: { title: string; categories: Category[]; rows: StackedRow[]; unit: string }) {
  const [tip, setTip] = useState<{ row: string; cat: string } | null>(null);
  const max = Math.max(1, ...rows.map((r) => r.total));
  const labelOf = new Map(categories.map((c) => [c.key, c.label]));
  return (
    <ul aria-label={title} className="flex flex-col gap-3" onPointerLeave={() => setTip(null)}>
      {rows.map((r) => {
        const segments = categories.filter((c) => (r.counts.get(c.key) ?? 0) > 0);
        const breakdown = segments.map((c) => `${r.counts.get(c.key) ?? 0} ${c.label}`).join(', ');
        const hovered = tip?.row === r.key ? segments.find((c) => c.key === tip.cat) : undefined;
        return (
          <li key={r.key} className="grid grid-cols-[minmax(0,7rem)_minmax(0,1fr)] items-center gap-3 text-sm sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)]">
            <span className="truncate" title={r.label}>{r.label}</span>
            <span className="relative flex min-w-0 items-center gap-2">
              <span className="flex h-3.5 gap-[2px]" style={{ width: `max(${segments.length * 4}px, ${(r.total / max) * 85}%)` }} aria-hidden="true">
                {segments.map((c) => (
                  <span
                    key={c.key}
                    className={cn('h-full min-w-[2px] last:rounded-r-[4px] forced-colors:border forced-colors:border-[CanvasText]', tip && !(tip.row === r.key && tip.cat === c.key) && 'opacity-60')}
                    style={{ flex: `${r.counts.get(c.key) ?? 0} 1 0`, background: c.color }}
                    onPointerEnter={() => setTip({ row: r.key, cat: c.key })}
                  />
                ))}
              </span>
              <span className="tabular shrink-0 text-xs">{r.total}</span>
              <span className="sr-only">{` ${unit}: ${breakdown}`}</span>
              {hovered ? (
                <span className="pointer-events-none absolute bottom-full left-0 z-10 mb-1.5 whitespace-nowrap rounded-md border border-border bg-surface px-2 py-1 text-xs shadow-md" aria-hidden="true">
                  <span className="font-medium">{labelOf.get(hovered.key)}</span> <span className="tabular">{r.counts.get(hovered.key) ?? 0}</span>
                  <span className="text-muted"> of {r.total} · {r.label}</span>
                </span>
              ) : null}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
