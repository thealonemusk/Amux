import { Fragment, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
import type { AggRow, HeatmapData, StageBucket, TimeBucket } from '../lib/data';
import { fmtAxisM, fmtCapital, fmtDealAmount, fmtInt, fmtPct } from '../lib/data';

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

function useElementWidth<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const w = Math.floor(el.getBoundingClientRect().width);
      // Ignore transient 0 widths (e.g. while the container is being laid out).
      if (w > 0) setWidth(w);
    };
    update();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update);
      return () => window.removeEventListener('resize', update);
    }
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(Math.max(v, lo), Math.max(lo, hi));
}

function niceScale(max: number, targetTicks = 4): { top: number; ticks: number[] } {
  if (!Number.isFinite(max) || max <= 0) return { top: 1, ticks: [0, 1] };
  const raw = max / targetTicks;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
  const top = Math.ceil(max / step - 1e-9) * step;
  const ticks: number[] = [];
  for (let v = 0; v <= top + step / 2; v += step) ticks.push(Number(v.toFixed(10)));
  return { top, ticks };
}

/** Place x labels; the last tick is end-anchored so it never clips, and near neighbours are dropped. */
function placeXTicks(
  indices: number[],
  n: number,
  band: number,
  left: number,
  plotW: number,
  endLabelWidth: number,
): { i: number; x: number; anchor: 'start' | 'middle' | 'end' }[] {
  const out: { i: number; x: number; anchor: 'start' | 'middle' | 'end' }[] = [];
  for (const i of indices) {
    const cx = left + (i + 0.5) * band;
    if (i === n - 1) {
      out.push({ i, x: left + plotW, anchor: 'end' });
      continue;
    }
    if (left + plotW - cx < endLabelWidth + 34) continue;
    out.push({ i, x: cx, anchor: 'middle' });
  }
  return out;
}

function xTickIndices(n: number, plotW: number, pxPerLabel: number): number[] {
  if (n <= 0) return [];
  const maxLabels = Math.max(2, Math.floor(plotW / pxPerLabel));
  if (n <= maxLabels + 1) return Array.from({ length: n }, (_, i) => i);
  const step = Math.ceil(n / maxLabels);
  const out: number[] = [];
  for (let i = n - 1; i >= 0; i -= step) out.unshift(i);
  return out;
}

/** Bar with rounded top corners and a square baseline. */
function topRoundedBar(x: number, yTop: number, w: number, h: number, r: number): string {
  if (h <= 0.2) return '';
  const rr = Math.min(r, w / 2, h);
  return `M${x},${yTop + h} L${x},${yTop + rr} Q${x},${yTop} ${x + rr},${yTop} L${x + w - rr},${yTop} Q${x + w},${yTop} ${x + w},${yTop + rr} L${x + w},${yTop + h} Z`;
}

function bottomSquareTopRounded(x: number, yTop: number, w: number, h: number, r: number): string {
  if (h <= 0.2) return '';
  const rr = Math.min(r, w / 2, h);
  return `M${x},${yTop + h} L${x},${yTop + rr} Q${x},${yTop} ${x + rr},${yTop} L${x + w - rr},${yTop} Q${x + w},${yTop} ${x + w},${yTop + rr} L${x + w},${yTop + h} Z`;
}

// ---------------------------------------------------------------------------
// TimeBars — columns over time (capital) or a histogram (count)
// ---------------------------------------------------------------------------

interface TimeBarsProps {
  data: TimeBucket[];
  height?: number;
  avgWindow?: number;
  avgLabel?: string;
  mode?: 'capital' | 'count';
  emptyText?: string;
}

export function TimeBars({
  data,
  height = 286,
  avgWindow = 0,
  avgLabel = '',
  mode = 'capital',
  emptyText = 'No data for the current selection.',
}: TimeBarsProps) {
  const [wrapRef, width] = useElementWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);

  useEffect(() => {
    setActive(null);
  }, [data]);

  const n = data.length;
  const m = { top: 16, right: 14, bottom: 30, left: 48 };
  const plotW = Math.max(0, width - m.left - m.right);
  const plotH = Math.max(40, height - m.top - m.bottom);

  const measure = (d: TimeBucket) => (mode === 'count' ? d.deals : d.value);
  const maxVal = useMemo(() => Math.max(0, ...data.map(measure)), [data, mode]);
  const { top, ticks } = useMemo(() => niceScale(maxVal, 4), [maxVal]);
  const y = (v: number) => m.top + plotH * (1 - v / top);
  const band = n ? plotW / n : 0;
  const barW = Math.min(24, Math.max(2, band * 0.62));

  const gradId = useId();
  const avg = useMemo<(number | null)[]>(() => {
    if (!avgWindow || n < avgWindow + 1) return [];
    const out: (number | null)[] = [];
    for (let i = 0; i < n; i++) {
      if (i < avgWindow - 1) {
        out.push(null);
        continue;
      }
      let s = 0;
      for (let j = i - avgWindow + 1; j <= i; j++) s += measure(data[j]);
      out.push(s / avgWindow);
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, avgWindow, mode, n]);

  if (!n) {
    return (
      <div ref={wrapRef} className="viz-wrap">
        <div className="chart-empty">{emptyText}</div>
      </div>
    );
  }

  const tickFmt = mode === 'count' ? (v: number) => fmtInt(v) : (v: number) => fmtAxisM(v);
  const lastTickW = Math.min(66, Math.max(30, data[n - 1].axisLabel.length * 6.6));
  const xTicks = placeXTicks(
    xTickIndices(n, plotW, n <= 12 ? 46 : 62),
    n,
    band,
    m.left,
    plotW,
    lastTickW,
  );
  const avgPoints = avg
    .map((v, i) => (v == null ? null : { x: m.left + (i + 0.5) * band, y: y(v), v }))
    .filter((p): p is { x: number; y: number; v: number } => p != null);
  const lastAvg = avgPoints.length ? avgPoints[avgPoints.length - 1] : null;

  const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!band) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left - m.left;
    if (x < 0 || x > plotW) {
      setActive(null);
      return;
    }
    setActive(clamp(Math.floor(x / band), 0, n - 1));
  };

  const onKeyDown = (e: ReactKeyboardEvent<SVGSVGElement>) => {
    if (e.key === 'Escape') {
      setActive(null);
      return;
    }
    let next: number | null = null;
    if (e.key === 'ArrowRight') next = Math.min(n - 1, (active ?? n - 1) + 1);
    else if (e.key === 'ArrowLeft') next = Math.max(0, (active ?? n) - 1);
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = n - 1;
    if (next != null) {
      e.preventDefault();
      setActive(next);
    }
  };

  const activeDatum = active != null ? data[active] : null;
  let tipX = 0;
  let tipTop = 0;
  let tipBelow = false;
  if (active != null && activeDatum) {
    const cx = m.left + (active + 0.5) * band;
    tipX = clamp(cx, 92, Math.max(92, width - 92));
    const barY = y(Math.max(measure(activeDatum), 0));
    tipBelow = barY < 96;
    tipTop = tipBelow ? barY + 10 : Math.max(barY - 8, 0);
  }

  return (
    <div ref={wrapRef} className="viz-wrap">
      <svg
        className="viz-svg"
        width={width || 640}
        height={height}
        role="img"
        tabIndex={0}
        aria-label={`${mode === 'count' ? 'Deal count' : 'Capital deployed'} by period. Use arrow keys to inspect values.`}
        onPointerMove={onPointerMove}
        onPointerLeave={() => setActive(null)}
        onKeyDown={onKeyDown}
        onFocus={() => setActive((prev) => (prev == null ? n - 1 : prev))}
        onBlur={() => setActive(null)}
        style={{ touchAction: 'pan-y' }}
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--series-1-top)" />
            <stop offset="1" stopColor="var(--series-1-bottom)" />
          </linearGradient>
        </defs>

        {/* Gridlines + y ticks */}
        {ticks.map((t) => (
          <g key={t}>
            <line
              x1={m.left}
              x2={m.left + plotW}
              y1={y(t)}
              y2={y(t)}
              stroke={t === 0 ? 'var(--axis)' : 'var(--grid)'}
              strokeWidth={1}
            />
            <text x={m.left - 8} y={y(t) + 3.5} textAnchor="end" className="viz-tick">
              {tickFmt(t)}
            </text>
          </g>
        ))}

        {/* Active column wash */}
        {active != null && (
          <rect
            x={m.left + active * band}
            y={m.top}
            width={Math.max(band, 2)}
            height={plotH}
            fill="var(--surface-3)"
            opacity={0.7}
          />
        )}

        {/* Bars */}
        {data.map((d, i) => {
          const val = measure(d);
          if (val <= 0) return null;
          const yTop = y(val);
          const h = y(0) - yTop;
          const x = m.left + i * band + (band - barW) / 2;
          const fill = d.external
            ? i === active
              ? 'var(--series-external-strong)'
              : 'var(--series-external)'
            : i === active
              ? 'var(--series-1-strong)'
              : `url(#${gradId})`;
          return (
            <path
              key={d.key}
              d={topRoundedBar(x, yTop, barW, h, Math.min(6, barW / 2))}
              fill={fill}
            />
          );
        })}

        {/* Rolling-average reference line (same axis, same unit) */}
        {avgPoints.length > 1 && (
          <>
            <polyline
              points={avgPoints.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}
              fill="none"
              stroke="var(--ink-2)"
              strokeWidth={1.5}
              strokeDasharray="6 4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {lastAvg && (
              <text
                x={Math.min(lastAvg.x + 2, m.left + plotW)}
                y={Math.max(m.top + 10, lastAvg.y - 8)}
                textAnchor="end"
                className="viz-ref-label"
              >
                {avgLabel} {mode === 'count' ? fmtInt(Math.round(lastAvg.v)) : fmtCapital(lastAvg.v)}
              </text>
            )}
          </>
        )}

        {/* X ticks */}
        {xTicks.map((t) => (
          <text
            key={data[t.i].key}
            x={t.x}
            y={height - 10}
            textAnchor={t.anchor}
            className="viz-tick"
          >
            {data[t.i].axisLabel}
          </text>
        ))}
      </svg>

      {active != null && activeDatum && (
        <div
          className={`viz-tip${tipBelow ? ' below' : ''}`}
          style={{ left: tipX, top: tipTop }}
          role="presentation"
        >
          <div className="tip-title">{activeDatum.label}</div>
          <div className="tip-sub">{activeDatum.sub}</div>
          <div className="tip-rows">
            {mode === 'capital' ? (
              <>
                <div className="tip-row">
                  <span className="tip-val">{fmtCapital(activeDatum.value)}</span>
                  <span className="tip-lab">capital raised</span>
                </div>
                <div className="tip-row">
                  <span className="tip-val">{fmtInt(activeDatum.deals)}</span>
                  <span className="tip-lab">deals</span>
                </div>
                {activeDatum.avgM != null && (
                  <div className="tip-row">
                    <span className="tip-val">{fmtCapital(activeDatum.avgM)}</span>
                    <span className="tip-lab">avg ticket</span>
                  </div>
                )}
                {avg[active] != null && (
                  <div className="tip-row tip-row-muted">
                    <span className="tip-val">{fmtCapital(avg[active])}</span>
                    <span className="tip-lab">{avgLabel}</span>
                  </div>
                )}
              </>
            ) : (
              <>
                <div className="tip-row">
                  <span className="tip-val">{fmtInt(activeDatum.deals)}</span>
                  <span className="tip-lab">deals</span>
                </div>
                <div className="tip-row">
                  <span className="tip-val">{fmtCapital(activeDatum.value)}</span>
                  <span className="tip-lab">capital</span>
                </div>
                {activeDatum.avgM != null && (
                  <div className="tip-row">
                    <span className="tip-val">{fmtDealAmount(activeDatum.avgM)}</span>
                    <span className="tip-lab">avg deal</span>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// RankBars — ranked horizontal bars (single hue, value at the tip)
// ---------------------------------------------------------------------------

interface RankBarsProps {
  rows: AggRow[];
  valueFmt?: (v: number) => string;
  colorFor?: (row: AggRow) => string;
  emptyText?: string;
}

export function RankBars({
  rows,
  valueFmt = fmtCapital,
  colorFor,
  emptyText = 'No data for the current selection.',
}: RankBarsProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [tip, setTip] = useState<{ idx: number; x: number; y: number; below: boolean } | null>(null);

  useEffect(() => {
    setTip(null);
  }, [rows]);

  if (!rows.length) return <div className="chart-empty">{emptyText}</div>;

  const max = Math.max(...rows.map((r) => r.value), 1);
  const total = rows.reduce((s, r) => s + r.value, 0) || 1;

  const show = (idx: number, el: HTMLElement) => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const wr = wrap.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const x = clamp(r.right - wr.left - 76, 92, Math.max(92, wr.width - 92));
    const y = r.top - wr.top + 6;
    setTip({ idx, x, y, below: y < 92 });
  };

  return (
    <div className="rank-wrap" ref={wrapRef}>
      <div className="rank-list" role="list">
        {rows.map((row, i) => {
          const pctW = Math.max(1.5, (row.value / max) * 100);
          const color = colorFor ? colorFor(row) : '';
          return (
            <div
              key={row.key}
              role="listitem"
              tabIndex={0}
              className="rank-row"
              onPointerEnter={(e) => show(i, e.currentTarget)}
              onPointerLeave={() => setTip(null)}
              onFocus={(e) => show(i, e.currentTarget)}
              onBlur={() => setTip(null)}
            >
              <div className="rank-head">
                <span className="rank-label">{row.label}</span>
                <span className="rank-val">{valueFmt(row.value)}</span>
              </div>
              <div className="rank-track" aria-hidden="true">
                <div className="rank-fill" style={{ width: `${pctW}%`, background: color || undefined }} />
              </div>
            </div>
          );
        })}
      </div>
      {tip && rows[tip.idx] && (
        <div
          className={`viz-tip${tip.below ? ' below' : ''}`}
          style={{ left: tip.x, top: tip.y }}
          role="presentation"
        >
          <div className="tip-title">{rows[tip.idx].label}</div>
          <div className="tip-rows">
            <div className="tip-row">
              <span className="tip-val">{valueFmt(rows[tip.idx].value)}</span>
              <span className="tip-lab">capital · {fmtPct(rows[tip.idx].value / total)}</span>
            </div>
            <div className="tip-row">
              <span className="tip-val">{fmtInt(rows[tip.idx].deals)}</span>
              <span className="tip-lab">deals</span>
            </div>
            <div className="tip-row">
              <span className="tip-val">{fmtInt(rows[tip.idx].companies)}</span>
              <span className="tip-lab">companies</span>
            </div>
            {rows[tip.idx].avgM != null && (
              <div className="tip-row">
                <span className="tip-val">{fmtCapital(rows[tip.idx].avgM)}</span>
                <span className="tip-lab">avg ticket</span>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// StackedColumns — quarterly capital split by stage (categorical, fixed order)
// ---------------------------------------------------------------------------

export interface StackDatum {
  key: string;
  label: string;
  axisLabel: string;
  sub: string;
  total: number;
  deals: number;
  parts: { key: StageBucket; value: number; deals: number }[];
}

interface StackedColumnsProps {
  data: StackDatum[];
  seriesOrder: readonly StageBucket[];
  colorFor: (key: StageBucket) => string;
  height?: number;
  emptyText?: string;
}

export function StackedColumns({
  data,
  seriesOrder,
  colorFor,
  height = 300,
  emptyText = 'No data for the current selection.',
}: StackedColumnsProps) {
  const [wrapRef, width] = useElementWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);

  useEffect(() => {
    setActive(null);
  }, [data]);

  const n = data.length;
  const m = { top: 16, right: 12, bottom: 30, left: 48 };
  const plotW = Math.max(0, width - m.left - m.right);
  const plotH = Math.max(40, height - m.top - m.bottom);

  const activeSeries = useMemo(
    () =>
      seriesOrder.filter((k) =>
        data.some((d) => (d.parts.find((p) => p.key === k)?.value ?? 0) > 0),
      ),
    [data, seriesOrder],
  );

  const totals = useMemo(() => data.map((d) => d.total), [data]);
  const maxVal = useMemo(() => Math.max(0, ...totals), [totals]);
  const { top, ticks } = useMemo(() => niceScale(maxVal, 4), [maxVal]);
  const y = (v: number) => m.top + plotH * (1 - v / top);
  const yBase = y(0);
  const band = n ? plotW / n : 0;
  const barW = Math.min(24, Math.max(4, band * 0.55));
  const gap = 2;

  if (!n) {
    return (
      <div ref={wrapRef} className="viz-wrap">
        <div className="chart-empty">{emptyText}</div>
      </div>
    );
  }

  const xTicks = placeXTicks(xTickIndices(n, plotW, 58), n, band, m.left, plotW, 34);
  const activeDatum = active != null ? data[active] : null;
  const colTotal = active != null ? data[active].total || 1 : 1;
  let tipX = 0;
  let tipTop = 0;
  let tipBelow = false;
  if (active != null && activeDatum) {
    const cx = m.left + (active + 0.5) * band;
    tipX = clamp(cx, 100, Math.max(100, width - 100));
    const topY = y(activeDatum.total);
    tipBelow = topY < 110;
    tipTop = tipBelow ? topY + 10 : Math.max(topY - 8, 0);
  }

  const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!band) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left - m.left;
    if (x < 0 || x > plotW) {
      setActive(null);
      return;
    }
    setActive(clamp(Math.floor(x / band), 0, n - 1));
  };

  const onKeyDown = (e: ReactKeyboardEvent<SVGSVGElement>) => {
    if (e.key === 'Escape') {
      setActive(null);
      return;
    }
    let next: number | null = null;
    if (e.key === 'ArrowRight') next = Math.min(n - 1, (active ?? n - 1) + 1);
    else if (e.key === 'ArrowLeft') next = Math.max(0, (active ?? n) - 1);
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = n - 1;
    if (next != null) {
      e.preventDefault();
      setActive(next);
    }
  };

  return (
    <div ref={wrapRef} className="viz-wrap">
      <div className="legend" aria-label="Stage legend">
        {activeSeries.map((key) => (
          <span className="legend-item" key={key}>
            <span className="legend-swatch" style={{ background: colorFor(key) }} />
            {key}
          </span>
        ))}
      </div>
      <svg
        className="viz-svg"
        width={width || 640}
        height={height}
        role="img"
        tabIndex={0}
        aria-label="Quarterly capital deployed by funding stage. Use arrow keys to inspect quarters."
        onPointerMove={onPointerMove}
        onPointerLeave={() => setActive(null)}
        onKeyDown={onKeyDown}
        onFocus={() => setActive((prev) => (prev == null ? n - 1 : prev))}
        onBlur={() => setActive(null)}
        style={{ touchAction: 'pan-y' }}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line
              x1={m.left}
              x2={m.left + plotW}
              y1={y(t)}
              y2={y(t)}
              stroke={t === 0 ? 'var(--axis)' : 'var(--grid)'}
              strokeWidth={1}
            />
            <text x={m.left - 8} y={y(t) + 3.5} textAnchor="end" className="viz-tick">
              {fmtAxisM(t)}
            </text>
          </g>
        ))}

        {active != null && (
          <rect
            x={m.left + active * band}
            y={m.top}
            width={Math.max(band, 2)}
            height={plotH}
            fill="var(--surface-3)"
            opacity={0.7}
          />
        )}

        {data.map((d, i) => {
          const x = m.left + i * band + (band - barW) / 2;
          const stack = activeSeries
            .map((key) => ({ key, value: d.parts.find((p) => p.key === key)?.value ?? 0 }))
            .filter((p) => p.value > 0);
          let cursor = yBase;
          return (
            <g key={d.key}>
              {stack.map((seg, j) => {
                const hSeg = (seg.value / top) * plotH;
                const yTop = cursor - hSeg;
                const isTop = j === stack.length - 1;
                const drawTop = j > 0 ? yTop + gap : yTop;
                const hDraw = cursor - gap - drawTop;
                cursor = yTop;
                if (hDraw <= 0.4) return null;
                const fill = colorFor(seg.key);
                return isTop ? (
                  <path
                    key={seg.key}
                    d={bottomSquareTopRounded(x, drawTop, barW, hDraw, 4)}
                    fill={fill}
                    opacity={active == null || active === i ? 1 : 0.82}
                  />
                ) : (
                  <rect
                    key={seg.key}
                    x={x}
                    y={drawTop}
                    width={barW}
                    height={hDraw}
                    fill={fill}
                    opacity={active == null || active === i ? 1 : 0.82}
                  />
                );
              })}
            </g>
          );
        })}

        {xTicks.map((t) => (
          <g key={data[t.i].key}>
            <text x={t.x} y={height - 18} textAnchor={t.anchor} className="viz-tick">
              {data[t.i].axisLabel.split(' ')[0]}
            </text>
            <text
              x={t.x}
              y={height - 6}
              textAnchor={t.anchor}
              className="viz-tick viz-tick-sub"
            >
              {data[t.i].axisLabel.split(' ').slice(1).join(' ')}
            </text>
          </g>
        ))}
      </svg>

      {active != null && activeDatum && (
        <div
          className={`viz-tip${tipBelow ? ' below' : ''}`}
          style={{ left: tipX, top: tipTop }}
          role="presentation"
        >
          <div className="tip-title">{activeDatum.label}</div>
          <div className="tip-sub">{activeDatum.sub}</div>
          <div className="tip-rows">
            <div className="tip-row tip-row-total">
              <span className="tip-val">{fmtCapital(activeDatum.total)}</span>
              <span className="tip-lab">total · {fmtInt(activeDatum.deals)} deals</span>
            </div>
            {activeSeries.map((key) => {
              const part = activeDatum.parts.find((p) => p.key === key);
              if (!part || part.value <= 0) return null;
              return (
                <div className="tip-row" key={key}>
                  <span className="tip-key">
                    <i style={{ background: colorFor(key) }} />
                    <span className="tip-lab">{key}</span>
                  </span>
                  <span className="tip-val">
                    {fmtCapital(part.value)}
                    <span className="tip-share"> · {fmtPct(part.value / colTotal, 0)}</span>
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Heatmap — sector × quarter capital on a single-hue sequential ramp
// ---------------------------------------------------------------------------

interface HeatmapProps {
  data: HeatmapData;
  emptyText?: string;
}

export function Heatmap({ data, emptyText = 'No data for the current selection.' }: HeatmapProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [tip, setTip] = useState<{
    title: string;
    sub: string;
    value: number;
    deals: number;
    share: number;
    x: number;
    y: number;
    below: boolean;
  } | null>(null);

  useEffect(() => {
    setTip(null);
  }, [data]);

  if (!data.rows.length || !data.cols.length) {
    return <div className="chart-empty">{emptyText}</div>;
  }

  const colTotals = data.cols.map((_, ci) =>
    data.rows.reduce((s, __, ri) => s + data.cells[ri][ci].value, 0),
  );

  const show = (
    e: { currentTarget: HTMLElement },
    rowLabel: string,
    col: string,
    ci: number,
    value: number,
    deals: number,
  ) => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const wr = wrap.getBoundingClientRect();
    const r = e.currentTarget.getBoundingClientRect();
    const x = clamp(r.left - wr.left + r.width / 2, 110, Math.max(110, wr.width - 110));
    const y = r.top - wr.top + r.height / 2;
    setTip({
      title: rowLabel,
      sub: col,
      value,
      deals,
      share: colTotals[ci] ? value / colTotals[ci] : 0,
      x,
      y: y - 6,
      below: y < 120,
    });
  };

  return (
    <div className="hm-wrap" ref={wrapRef}>
      <div className="hm-scroll">
        <div
          className="hm-grid"
          style={{
            gridTemplateColumns: `minmax(148px, 190px) repeat(${data.cols.length}, minmax(48px, 1fr))`,
          }}
        >
          <div className="hm-corner">Sector</div>
          {data.cols.map((c) => (
            <div className="hm-col-label" key={c}>
              {c}
            </div>
          ))}
          {data.rows.map((rowLabel, ri) => (
            <Fragment key={rowLabel}>
              <div className="hm-row-label" title={rowLabel}>
                {rowLabel}
              </div>
              {data.cols.map((col, ci) => {
                const cell = data.cells[ri][ci];
                const t = data.max > 0 ? cell.value / data.max : 0;
                const step = cell.value <= 0 ? 0 : Math.min(7, Math.max(1, Math.ceil(t * 7)));
                return (
                  <div
                    key={col}
                    className="hm-cell"
                    tabIndex={0}
                    style={{ background: `var(--seq-${step})` }}
                    onPointerEnter={(e) => show(e, rowLabel, col, ci, cell.value, cell.deals)}
                    onPointerLeave={() => setTip(null)}
                    onFocus={(e) => show(e, rowLabel, col, ci, cell.value, cell.deals)}
                    onBlur={() => setTip(null)}
                    aria-label={`${rowLabel}, ${col}: ${fmtCapital(cell.value)}, ${cell.deals} deals`}
                  />
                );
              })}
            </Fragment>
          ))}
        </div>
      </div>
      <div className="hm-scale">
        <span className="hm-scale-label">$0</span>
        <span className="hm-scale-bar" aria-hidden="true" />
        <span className="hm-scale-label">{fmtCapital(data.max)}</span>
      </div>
      {tip && (
        <div
          className={`viz-tip${tip.below ? ' below' : ''}`}
          style={{ left: tip.x, top: tip.y }}
          role="presentation"
        >
          <div className="tip-title">{tip.title}</div>
          <div className="tip-sub">{tip.sub}</div>
          <div className="tip-rows">
            <div className="tip-row">
              <span className="tip-val">{fmtCapital(tip.value)}</span>
              <span className="tip-lab">capital · {fmtPct(tip.share, 0)} of qtr</span>
            </div>
            <div className="tip-row">
              <span className="tip-val">{fmtInt(tip.deals)}</span>
              <span className="tip-lab">deals</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sparkline — de-emphasis trend with the current point in accent
// ---------------------------------------------------------------------------

export function Sparkline({
  values,
  width = 68,
  height = 28,
}: {
  values: number[];
  width?: number;
  height?: number;
}) {
  if (values.length < 2) return null;
  const max = Math.max(...values);
  const min = Math.min(...values, 0);
  const pad = 4;
  const x = (i: number) => pad + (i / (values.length - 1)) * (width - 2 * pad);
  const y = (v: number) => height - pad - ((v - min) / (max - min || 1)) * (height - 2 * pad);
  const pts = values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const area = `${pad},${height - pad} ${pts} ${width - pad},${height - pad}`;
  const lastX = x(values.length - 1);
  const lastY = y(values[values.length - 1]);
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="spark" aria-hidden="true">
      <polygon points={area} fill="var(--demph)" opacity={0.28} />
      <polyline
        points={pts}
        fill="none"
        stroke="var(--ink-3)"
        strokeWidth={1.5}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <circle cx={lastX} cy={lastY} r={3.4} fill="var(--series-1)" stroke="var(--surface)" strokeWidth={2} />
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Donut — one whole split into <= 6 parts, with a linked readout legend
// ---------------------------------------------------------------------------

export interface DonutDatum {
  key: string;
  label: string;
  value: number;
  deals: number;
  color: string;
}

interface DonutProps {
  data: DonutDatum[];
  centerValue: string;
  centerLabel: string;
  ariaLabel?: string;
  emptyText?: string;
}

export function Donut({
  data,
  centerValue,
  centerLabel,
  ariaLabel = 'Part-to-whole breakdown',
  emptyText = 'No data for the current selection.',
}: DonutProps) {
  const [active, setActive] = useState<number | null>(null);

  useEffect(() => {
    setActive(null);
  }, [data]);

  const total = data.reduce((s, d) => s + d.value, 0);
  if (!total) return <div className="chart-empty">{emptyText}</div>;

  const R = 62;
  const W = 20;
  const C = 2 * Math.PI * R;
  const GAP = 4;
  let acc = 0;
  const segs = data
    .filter((d) => d.value > 0)
    .map((d) => {
      const frac = d.value / total;
      const start = acc;
      acc += frac;
      const dash = Math.max(0.5, frac * C - GAP);
      return { ...d, frac, dash, offset: start * C };
    });
  const act = active != null ? segs[active] : null;

  return (
    <div className="donut-wrap">
      <div className="donut-layout">
        <div className="donut-ring">
          <svg viewBox="0 0 160 160" className="donut-svg" role="img" aria-label={ariaLabel}>
            {segs.map((s, i) => (
              <circle
                key={s.key}
                cx="80"
                cy="80"
                r={R}
                fill="none"
                stroke={s.color}
                strokeWidth={active === i ? W + 4 : W}
                strokeDasharray={`${s.dash} ${Math.max(0, C - s.dash)}`}
                strokeDashoffset={-s.offset}
                transform="rotate(-90 80 80)"
                className="donut-seg"
                opacity={active == null || active === i ? 1 : 0.3}
                tabIndex={0}
                onPointerEnter={() => setActive(i)}
                onPointerLeave={() => setActive(null)}
                onFocus={() => setActive(i)}
                onBlur={() => setActive(null)}
                aria-label={`${s.label}: ${fmtCapital(s.value)}, ${fmtPct(s.frac)} of capital`}
              />
            ))}
          </svg>
          <div className="donut-center" aria-live="polite">
            <span className="donut-center-val">{act ? fmtCapital(act.value) : centerValue}</span>
            <span className="donut-center-lab">
              {act ? `${act.label} · ${fmtPct(act.frac, 0)}` : centerLabel}
            </span>
          </div>
        </div>
        <div className="donut-legend" role="list">
          {segs.map((s, i) => (
            <div
              key={s.key}
              role="listitem"
              tabIndex={0}
              className={`donut-row${active === i ? ' active' : ''}`}
              onPointerEnter={() => setActive(i)}
              onPointerLeave={() => setActive(null)}
              onFocus={() => setActive(i)}
              onBlur={() => setActive(null)}
            >
              <span className="donut-swatch" style={{ background: s.color }} />
              <span className="donut-row-label">{s.label}</span>
              <span className="donut-row-val tab-num">{fmtCapital(s.value)}</span>
              <span className="donut-row-share tab-num">{fmtPct(s.frac, 0)}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
