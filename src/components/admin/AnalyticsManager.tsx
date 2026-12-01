import { useEffect, useState } from 'react';
import { fetchAnalytics, type AdminApiError, type AnalyticsPeriod, type AnalyticsReport } from '../../services/adminApi';

// Admin "Analytics" tab (captain, vice-captain and site owner only): unique visitors
// to the public site from Google Analytics, for a period, with a world map by country.
// The map (worldMap.json, ~100 KB, made by scripts/generate-world-map.mjs from Natural
// Earth outlines) is loaded only when this tab opens, never on the public site.

interface AnalyticsManagerProps {
  sessionToken: string;
  onSessionExpired: () => void;
}

interface WorldMap {
  viewBox: string;
  /** Lower-case ISO alpha-2 -> outline, or a dot for countries too small to draw. */
  countries: Record<string, { name: string; path?: string; dot?: [number, number] }>;
}

const PERIODS: { value: AnalyticsPeriod; label: string; previous: string }[] = [
  { value: '1d', label: '1 day', previous: 'the day before' },
  { value: '7d', label: '1 week', previous: 'the week before' },
  { value: '30d', label: '1 month', previous: 'the month before' },
  { value: '365d', label: '1 year', previous: 'the year before' },
];

const formatNumber = (value: number) => value.toLocaleString('en-GB');

function displayDay(date: string, withYear: boolean): string {
  const parsed = new Date(`${date}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? date : parsed.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}) });
}

function displayRange(from: string, to: string): string {
  if (from === to) return displayDay(to, true);
  return `${displayDay(from, from.slice(0, 4) !== to.slice(0, 4))} – ${displayDay(to, true)}`;
}

/** "▲ 18%", "▼ 5%", "No change", or "New" when there were none before. */
function change(current: number, previous: number): { text: string; direction: 'up' | 'down' | 'flat' } {
  if (previous === 0) return current > 0 ? { text: 'New', direction: 'up' } : { text: 'No change', direction: 'flat' };
  const percent = Math.round(((current - previous) / previous) * 100);
  if (percent === 0) return { text: 'No change', direction: 'flat' };
  return percent > 0 ? { text: `▲ ${percent}%`, direction: 'up' } : { text: `▼ ${Math.abs(percent)}%`, direction: 'down' };
}

/** Shade for a country: stronger with more visitors, on a log scale so one big country doesn't wash out the rest. */
function shade(visitors: number, max: number): string | undefined {
  if (!visitors || !max) return undefined;
  const strength = Math.log(visitors + 1) / Math.log(max + 1);
  return `rgba(255, 83, 16, ${(0.18 + 0.82 * strength ** 2).toFixed(2)})`;
}

export default function AnalyticsManager({ sessionToken, onSessionExpired }: AnalyticsManagerProps) {
  const [period, setPeriod] = useState<AnalyticsPeriod>('30d');
  const [report, setReport] = useState<AnalyticsReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [map, setMap] = useState<WorldMap | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);

  useEffect(() => {
    import('./worldMap.json').then((module) => setMap((module.default ?? module) as unknown as WorldMap)).catch(() => setMap(null));
  }, []);

  useEffect(() => {
    let current = true;
    setLoading(true);
    setError('');
    fetchAnalytics(sessionToken, period)
      .then((data) => current && setReport(data))
      .catch((caught: unknown) => {
        if (!current) return;
        const apiError = caught as AdminApiError;
        if (apiError.status === 401) onSessionExpired();
        else setError(apiError.message);
      })
      .finally(() => current && setLoading(false));
    return () => {
      current = false;
    };
  }, [sessionToken, period]);

  const periodInfo = PERIODS.find((item) => item.value === period) ?? PERIODS[2];
  const byCode = new Map((report?.countries ?? []).filter((country) => country.code).map((country) => [country.code!.toLowerCase(), country]));
  const max = Math.max(0, ...(report?.countries ?? []).map((country) => country.visitors));
  const hoveredName = hovered ? (byCode.get(hovered)?.name ?? map?.countries[hovered]?.name) : undefined;
  const delta = report ? change(report.visitors, report.previousVisitors) : null;

  return (
    <>
      <h1 className="ad-title">Analytics</h1>
      <p className="ad-subtitle">Unique visitors to the Ceylon Sharks website, from Google Analytics.</p>

      <div className="ad-period" role="group" aria-label="Period">
        {PERIODS.map((item) => (
          <button key={item.value} type="button" className={item.value === period ? 'ad-period__button ad-period__button--active' : 'ad-period__button'} aria-pressed={item.value === period} onClick={() => setPeriod(item.value)}>
            {item.label}
          </button>
        ))}
      </div>

      {error && (
        <p className="ad-error" role="alert">
          {error}
        </p>
      )}

      {!report && loading && (
        <p className="ad-status" role="status">
          Loading visitors…
        </p>
      )}

      {report && (
        <div className={loading ? 'ad-analytics ad-analytics--loading' : 'ad-analytics'} aria-busy={loading}>
          <div className="ad-analytics__total">
            <span className="ad-analytics__label">Visitors</span>
            <span className="ad-analytics__number">{formatNumber(report.visitors)}</span>
            <span className="ad-analytics__range">{displayRange(report.from, report.to)}</span>
            {delta && (
              <span className={`ad-analytics__change ad-analytics__change--${delta.direction}`}>
                {delta.text} <span>vs {periodInfo.previous} ({formatNumber(report.previousVisitors)})</span>
              </span>
            )}
          </div>

          <section className="ad-schedule-section">
            <h2 className="ad-schedule-section__title">Visitors by country</h2>
            {map && (
              <div className="ad-map">
                <svg viewBox={map.viewBox} role="img" aria-label="World map of visitors by country" onMouseLeave={() => setHovered(null)}>
                  {Object.entries(map.countries).map(([code, country]) => {
                    const visitors = byCode.get(code)?.visitors ?? 0;
                    const fill = shade(visitors, max);
                    const label = `${byCode.get(code)?.name ?? country.name}: ${formatNumber(visitors)}`;
                    const common = {
                      className: hovered === code ? 'ad-map__country ad-map__country--active' : 'ad-map__country',
                      style: fill ? { fill } : undefined,
                      onMouseEnter: () => setHovered(code),
                      onClick: () => setHovered(code),
                    };
                    return country.path ? (
                      <path key={code} d={country.path} {...common}>
                        <title>{label}</title>
                      </path>
                    ) : country.dot ? (
                      <circle key={code} cx={country.dot[0]} cy={country.dot[1]} r={visitors ? 4 : 2} {...common}>
                        <title>{label}</title>
                      </circle>
                    ) : null;
                  })}
                </svg>
                <p className="ad-map__caption" aria-live="polite">
                  {hoveredName ? `${hoveredName}: ${formatNumber(byCode.get(hovered!)?.visitors ?? 0)} visitors` : 'Tap or hover over a country to see its visitors.'}
                </p>
              </div>
            )}
            {report.countries.length === 0 ? (
              <p className="ad-empty">No visitors in this period.</p>
            ) : (
              <ol className="ad-country-list">
                {report.countries.map((country) => (
                  <li key={country.code ?? country.name}>
                    <span>{country.name}</span>
                    <span className="ad-country-list__count">{formatNumber(country.visitors)}</span>
                  </li>
                ))}
              </ol>
            )}
          </section>

          <p className="ad-analytics__note">
            Google Analytics can be a few hours behind, and doesn't count visitors who block it. Updated{' '}
            {new Date(report.fetchedAt).toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true }).toUpperCase()}.
          </p>
        </div>
      )}
    </>
  );
}
