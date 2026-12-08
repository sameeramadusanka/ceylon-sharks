import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';

// Hand-drawn SVG/HTML charts shared by the admin "Player stats" tab and the public
// /performances profile pages. No chart library: just enough to show a player's
// match-by-match numbers with a hover/tap readout. Every component takes a
// `classBase` so each page styles the charts its own way (e.g. "ad-ps-chart" in
// admin.css, "perf-chart" in performances.css) from the same markup.

/** Width of an element, kept up to date, so charts draw in real pixels (text stays readable on phones). */
export function useWidth<T extends HTMLElement>(): [RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    observer.observe(element);
    setWidth(Math.floor(element.getBoundingClientRect().width));
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

/** A nice round top for the y-axis. */
export function niceMax(value: number): number {
  if (value <= 0) return 1;
  const step = 10 ** Math.floor(Math.log10(value));
  for (const multiple of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (multiple * step >= value) return multiple * step;
  return 10 * step;
}

/** "7 Nov" for the ends of the x-axis. */
const axisDate = (date: string) => {
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) ? date : parsed.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
};

export interface ChartPoint {
  value: number;
  /** Readout shown when the point is hovered or tapped. */
  caption: string;
  /** Drawn lighter - e.g. a not-out innings. Same as tone "muted". */
  muted?: boolean;
  /** Extra bar modifier, styled as `${classBase}__bar--${tone}` (e.g. "fifty", "duck", "muted"). */
  tone?: string;
  date: string;
}

export interface ChartMarker {
  /** The point the marker sits just before. */
  index: number;
  label: string;
}

interface ColumnChartProps {
  classBase: string;
  points: ChartPoint[];
  kind: 'bar' | 'line';
  ariaLabel: string;
  reference?: { value: number; label: string };
  format?: (value: number) => string;
  /** Shared hover for charts drawn one above the other. */
  active: number | null;
  onActive: (index: number | null) => void;
  height?: number;
  /** Label the highest point - off where the highest isn't the best (economy). */
  labelPeak?: boolean;
  /** Labelled dividers, e.g. where a new season starts. */
  markers?: ChartMarker[];
  /** Narrowest a point may get before the chart scrolls sideways instead (0: never scroll). */
  minBand?: number;
}

export function ColumnChart({ classBase, points, kind, ariaLabel, reference, format = (value) => String(value), active, onActive, height = 150, labelPeak = true, markers = [], minBand = 0 }: ColumnChartProps) {
  const [ref, available] = useWidth<HTMLDivElement>();
  const pad = { left: 30, right: 8, top: markers.length ? 28 : 16, bottom: 22 };
  // Too many points for the space: draw wider and let the wrapper scroll, starting at the latest.
  const width = Math.max(available, minBand ? pad.left + pad.right + points.length * minBand : 0);
  const scrolls = available > 0 && width > available;
  useEffect(() => {
    if (scrolls && ref.current) ref.current.scrollLeft = ref.current.scrollWidth;
  }, [scrolls, ref]);

  const plotWidth = Math.max(0, width - pad.left - pad.right);
  const plotHeight = height - pad.top - pad.bottom;
  const max = niceMax(Math.max(...points.map((point) => point.value), reference?.value ?? 0));
  const band = points.length ? plotWidth / points.length : 0;
  const barWidth = Math.max(2, Math.min(28, band - 4));
  const x = (index: number) => pad.left + band * index + band / 2;
  const y = (value: number) => pad.top + plotHeight - (value / max) * plotHeight;
  // Counts (runs, wickets) only get whole-number ticks: no "0.5 wickets".
  const allWhole = points.every((point) => Number.isInteger(point.value));
  const ticks = [0, max / 2, max].filter((tick) => !allWhole || Number.isInteger(tick));
  const peak = points.reduce((best, point, index) => (point.value > (points[best]?.value ?? -1) ? index : best), 0);
  const c = (part: string) => `${classBase}__${part}`;

  return (
    <div className={scrolls ? `${classBase} ${classBase}--scroll` : classBase} ref={ref} onMouseLeave={() => onActive(null)}>
      {available > 0 && (
        <svg width={width} height={height} role="img" aria-label={ariaLabel}>
          {ticks.map((tick) => (
            <g key={tick}>
              <line className={c('grid')} x1={pad.left} x2={width - pad.right} y1={y(tick)} y2={y(tick)} />
              <text className={c('tick')} x={pad.left - 6} y={y(tick) + 3} textAnchor="end">
                {format(Math.round(tick * 10) / 10)}
              </text>
            </g>
          ))}
          {markers.map((marker) => (
            <g key={`${marker.index}-${marker.label}`}>
              {marker.index > 0 && <line className={c('marker')} x1={pad.left + band * marker.index} x2={pad.left + band * marker.index} y1={pad.top - 14} y2={pad.top + plotHeight} />}
              <text className={c('marker-label')} x={pad.left + band * marker.index + 4} y={pad.top - 16}>
                {marker.label}
              </text>
            </g>
          ))}
          {active !== null && <rect className={c('hover')} x={pad.left + band * active} y={pad.top} width={band} height={plotHeight} />}
          {kind === 'bar' &&
            points.map((point, index) => {
              const top = y(point.value);
              // A toned zero (e.g. a duck) still gets a stub, so it reads as "played, scored 0".
              const barHeight = Math.max(point.value > 0 ? 2 : point.tone ? 3 : 0, pad.top + plotHeight - top);
              const left = x(index) - barWidth / 2;
              const radius = Math.min(4, barWidth / 2, barHeight);
              const bottom = pad.top + plotHeight;
              const path = `M${left},${bottom} V${bottom - barHeight + radius} Q${left},${bottom - barHeight} ${left + radius},${bottom - barHeight} H${left + barWidth - radius} Q${left + barWidth},${bottom - barHeight} ${left + barWidth},${bottom - barHeight + radius} V${bottom} Z`;
              const tone = point.tone ?? (point.muted ? 'muted' : null);
              return barHeight > 0 ? <path key={index} d={path} className={tone ? `${c('bar')} ${c(`bar--${tone}`)}` : c('bar')} /> : null;
            })}
          {kind === 'line' && (
            <>
              <polyline className={c('line')} points={points.map((point, index) => `${x(index)},${y(point.value)}`).join(' ')} />
              {points.map((point, index) => (
                <circle key={index} className={c('dot')} cx={x(index)} cy={y(point.value)} r={4} />
              ))}
            </>
          )}
          {reference && (
            <g>
              <line className={c('reference')} x1={pad.left} x2={width - pad.right} y1={y(reference.value)} y2={y(reference.value)} />
              <text className={c('reference-label')} x={width - pad.right} y={y(reference.value) - 4} textAnchor="end">
                {reference.label}
              </text>
            </g>
          )}
          {/* One direct label: the highest value. Everything else is in the readout. */}
          {labelPeak && points.length > 0 && points[peak].value > 0 && (
            <text className={c('peak')} x={x(peak)} y={y(points[peak].value) - 5} textAnchor="middle">
              {format(points[peak].value)}
              {points[peak].muted || points[peak].tone === 'muted' ? '*' : ''}
            </text>
          )}
          {points.length > 0 && (
            <>
              <text className={c('tick')} x={x(0)} y={height - 6} textAnchor={points.length === 1 ? 'middle' : 'start'} dx={points.length === 1 ? 0 : -band / 2 + 2}>
                {axisDate(points[0].date)}
              </text>
              {points.length > 1 && (
                <text className={c('tick')} x={x(points.length - 1)} y={height - 6} textAnchor="end" dx={band / 2 - 2}>
                  {axisDate(points[points.length - 1].date)}
                </text>
              )}
            </>
          )}
          {points.map((point, index) => (
            <rect key={index} className={c('hit')} x={pad.left + band * index} y={pad.top} width={band} height={plotHeight} onMouseEnter={() => onActive(index)} onClick={() => onActive(index)}>
              <title>{point.caption}</title>
            </rect>
          ))}
        </svg>
      )}
    </div>
  );
}

export interface BarRow {
  key: string | number;
  label: ReactNode;
  value: number;
  valueText: string;
  detail?: ReactNode;
}

/** Horizontal bars in HTML: each row labelled, valued and explained in text, so no hover is needed. */
export function BarList({ classBase, rows, ariaLabel }: { classBase: string; rows: BarRow[]; ariaLabel: string }) {
  const max = Math.max(1, ...rows.map((row) => row.value));
  return (
    <ul className={classBase} aria-label={ariaLabel}>
      {rows.map((row) => (
        <li key={row.key} className={`${classBase}__row`}>
          <span className={`${classBase}__label`}>{row.label}</span>
          <span className={`${classBase}__track`}>
            <span className={`${classBase}__fill`} style={{ width: `${(row.value / max) * 100}%` }} />
          </span>
          <span className={`${classBase}__value`}>{row.valueText}</span>
          {row.detail && <span className={`${classBase}__detail`}>{row.detail}</span>}
        </li>
      ))}
    </ul>
  );
}

export function ChartReadout({ className, text, fallback }: { className: string; text?: string; fallback: string }) {
  return (
    <p className={className} aria-live="polite">
      {text ?? fallback}
    </p>
  );
}
