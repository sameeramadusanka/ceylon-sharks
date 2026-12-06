import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import {
  ALL_SEASONS,
  RECENT_COUNT,
  ballsToOvers,
  dismissalLabel,
  scopeData,
  summarisePartnerships,
  summarisePlayers,
  summarisePositions,
  type PaBatting,
  type PaBowling,
  type PlayerAnalyticsData,
  type PlayerSummary,
  type Trend,
} from '../../lib/playerAnalytics';

// Admin "Player stats" tab: performance analytics worked out from the match
// scorecards at build time (see lib/playerAnalyticsData.ts) - no backend call.
// Charts are hand-drawn SVG, like the public site's, with a hover/tap readout.

interface PlayerStatsManagerProps {
  data: PlayerAnalyticsData;
}

type View = 'players' | 'order';
type SortKey = 'runs' | 'average' | 'strikeRate' | 'wickets' | 'economy' | 'catches' | 'name';

const SORTS: { value: SortKey; label: string }[] = [
  { value: 'runs', label: 'Runs' },
  { value: 'average', label: 'Batting average' },
  { value: 'strikeRate', label: 'Strike rate' },
  { value: 'wickets', label: 'Wickets' },
  { value: 'economy', label: 'Economy' },
  { value: 'catches', label: 'Catches' },
  { value: 'name', label: 'Name' },
];

const seasonLabel = (season: string) =>
  season === ALL_SEASONS
    ? 'All seasons'
    : season
        .split('_')
        .map((part) => (/^\d+$/.test(part) ? part : part.charAt(0) + part.slice(1).toLowerCase()))
        .join(' ');

const one = (value: number | null) => (value === null ? '–' : value.toFixed(1));
const two = (value: number | null) => (value === null ? '–' : value.toFixed(2));
const shortDate = (date: string) => {
  const parsed = new Date(`${date}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? date : parsed.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
};
const inningsText = (entry: PaBatting) => `${entry.runs}${entry.out ? '' : '*'}`;
const spellText = (entry: PaBowling) => `${entry.wickets}/${entry.runs}`;

/** Sort value; null sorts last whichever way. */
function sortValue(player: PlayerSummary, key: SortKey): number | null {
  switch (key) {
    case 'runs':
      return player.batting.innings ? player.batting.runs : null;
    case 'average':
      return player.batting.average;
    case 'strikeRate':
      return player.batting.strikeRate;
    case 'wickets':
      return player.bowling.spells ? player.bowling.wickets : null;
    case 'economy':
      return player.bowling.economy;
    case 'catches':
      return player.fielding.catches;
    default:
      return null;
  }
}

function sortPlayers(players: PlayerSummary[], key: SortKey): PlayerSummary[] {
  const byName = (a: PlayerSummary, b: PlayerSummary) => a.player.name.localeCompare(b.player.name);
  if (key === 'name') return [...players].sort(byName);
  const ascending = key === 'economy';
  return [...players].sort((a, b) => {
    const left = sortValue(a, key);
    const right = sortValue(b, key);
    if (left === null || right === null) return left === right ? byName(a, b) : left === null ? 1 : -1;
    return (ascending ? left - right : right - left) || byName(a, b);
  });
}

function TrendBadge({ trend, kind }: { trend: Trend | null; kind: 'batting' | 'bowling' }) {
  if (!trend) return null;
  const text = trend === 'up' ? '▲ In form' : trend === 'down' ? '▼ Below par' : '● Steady';
  const detail = kind === 'batting' ? 'runs per innings' : 'economy';
  return (
    <span className={`ad-ps-trend ad-ps-trend--${trend}`} title={`Last ${RECENT_COUNT} against the whole period, by ${detail}`}>
      {text}
    </span>
  );
}

/** Width of an element, kept up to date, so charts draw in real pixels (text stays readable on phones). */
function useWidth<T extends HTMLElement>(): [RefObject<T | null>, number] {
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
function niceMax(value: number): number {
  if (value <= 0) return 1;
  const step = 10 ** Math.floor(Math.log10(value));
  for (const multiple of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (multiple * step >= value) return multiple * step;
  return 10 * step;
}

interface ChartPoint {
  value: number;
  /** Readout shown when the point is hovered or tapped. */
  caption: string;
  /** Drawn lighter - e.g. a not-out innings. */
  muted?: boolean;
  date: string;
}

interface ColumnChartProps {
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
}

function ColumnChart({ points, kind, ariaLabel, reference, format = (value) => String(value), active, onActive, height = 150, labelPeak = true }: ColumnChartProps) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const pad = { left: 30, right: 8, top: 16, bottom: 22 };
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

  return (
    <div className="ad-ps-chart" ref={ref} onMouseLeave={() => onActive(null)}>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label={ariaLabel}>
          {ticks.map((tick) => (
            <g key={tick}>
              <line className="ad-ps-chart__grid" x1={pad.left} x2={width - pad.right} y1={y(tick)} y2={y(tick)} />
              <text className="ad-ps-chart__tick" x={pad.left - 6} y={y(tick) + 3} textAnchor="end">
                {format(Math.round(tick * 10) / 10)}
              </text>
            </g>
          ))}
          {active !== null && <rect className="ad-ps-chart__hover" x={pad.left + band * active} y={pad.top} width={band} height={plotHeight} />}
          {kind === 'bar' &&
            points.map((point, index) => {
              const top = y(point.value);
              const barHeight = Math.max(point.value > 0 ? 2 : 0, pad.top + plotHeight - top);
              const left = x(index) - barWidth / 2;
              const radius = Math.min(4, barWidth / 2, barHeight);
              const bottom = pad.top + plotHeight;
              const path = `M${left},${bottom} V${bottom - barHeight + radius} Q${left},${bottom - barHeight} ${left + radius},${bottom - barHeight} H${left + barWidth - radius} Q${left + barWidth},${bottom - barHeight} ${left + barWidth},${bottom - barHeight + radius} V${bottom} Z`;
              return barHeight > 0 ? <path key={index} d={path} className={point.muted ? 'ad-ps-chart__bar ad-ps-chart__bar--muted' : 'ad-ps-chart__bar'} /> : null;
            })}
          {kind === 'line' && (
            <>
              <polyline className="ad-ps-chart__line" points={points.map((point, index) => `${x(index)},${y(point.value)}`).join(' ')} />
              {points.map((point, index) => (
                <circle key={index} className="ad-ps-chart__dot" cx={x(index)} cy={y(point.value)} r={4} />
              ))}
            </>
          )}
          {reference && (
            <g>
              <line className="ad-ps-chart__reference" x1={pad.left} x2={width - pad.right} y1={y(reference.value)} y2={y(reference.value)} />
              <text className="ad-ps-chart__reference-label" x={width - pad.right} y={y(reference.value) - 4} textAnchor="end">
                {reference.label}
              </text>
            </g>
          )}
          {/* One direct label: the highest value. Everything else is in the readout. */}
          {labelPeak && points.length > 0 && points[peak].value > 0 && (
            <text className="ad-ps-chart__peak" x={x(peak)} y={y(points[peak].value) - 5} textAnchor="middle">
              {format(points[peak].value)}
              {points[peak].muted ? '*' : ''}
            </text>
          )}
          {points.length > 0 && (
            <>
              <text className="ad-ps-chart__tick" x={x(0)} y={height - 6} textAnchor={points.length === 1 ? 'middle' : 'start'} dx={points.length === 1 ? 0 : -band / 2 + 2}>
                {shortDate(points[0].date)}
              </text>
              {points.length > 1 && (
                <text className="ad-ps-chart__tick" x={x(points.length - 1)} y={height - 6} textAnchor="end" dx={band / 2 - 2}>
                  {shortDate(points[points.length - 1].date)}
                </text>
              )}
            </>
          )}
          {points.map((point, index) => (
            <rect
              key={index}
              className="ad-ps-chart__hit"
              x={pad.left + band * index}
              y={pad.top}
              width={band}
              height={plotHeight}
              onMouseEnter={() => onActive(index)}
              onClick={() => onActive(index)}
            >
              <title>{point.caption}</title>
            </rect>
          ))}
        </svg>
      )}
    </div>
  );
}

function Sparkline({ values, label }: { values: number[]; label: string }) {
  if (values.length < 2) return <span className="ad-ps-spark ad-ps-spark--empty" aria-hidden="true" />;
  const width = 64;
  const height = 20;
  const max = Math.max(1, ...values);
  const step = width / (values.length - 1);
  const points = values.map((value, index) => `${(index * step).toFixed(1)},${(height - 2 - (value / max) * (height - 4)).toFixed(1)}`);
  const last = points[points.length - 1].split(',');
  return (
    <svg className="ad-ps-spark" width={width + 4} height={height} viewBox={`-2 0 ${width + 4} ${height}`} role="img" aria-label={label}>
      <polyline points={points.join(' ')} />
      <circle cx={last[0]} cy={last[1]} r={2.5} />
    </svg>
  );
}

interface BarRow {
  key: string | number;
  label: ReactNode;
  value: number;
  valueText: string;
  detail?: ReactNode;
}

/** Horizontal bars in HTML: each row labelled, valued and explained in text, so no hover is needed. */
function BarList({ rows, ariaLabel }: { rows: BarRow[]; ariaLabel: string }) {
  const max = Math.max(1, ...rows.map((row) => row.value));
  return (
    <ul className="ad-ps-bars" aria-label={ariaLabel}>
      {rows.map((row) => (
        <li key={row.key} className="ad-ps-bars__row">
          <span className="ad-ps-bars__label">{row.label}</span>
          <span className="ad-ps-bars__track">
            <span className="ad-ps-bars__fill" style={{ width: `${(row.value / max) * 100}%` }} />
          </span>
          <span className="ad-ps-bars__value">{row.valueText}</span>
          {row.detail && <span className="ad-ps-bars__detail">{row.detail}</span>}
        </li>
      ))}
    </ul>
  );
}

function Tiles({ items }: { items: [string, string][] }) {
  return (
    <dl className="ad-ps-tiles">
      {items.map(([label, value]) => (
        <div key={label} className="ad-ps-tile">
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function ChartReadout({ text, fallback }: { text?: string; fallback: string }) {
  return (
    <p className="ad-ps-readout" aria-live="polite">
      {text ?? fallback}
    </p>
  );
}

function PlayerProfile({ summary, opponents, season, onBack }: { summary: PlayerSummary; opponents: Map<string, { opponent: string; date: string }>; season: string; onBack: () => void }) {
  const [activeInnings, setActiveInnings] = useState<number | null>(null);
  const [activeSpell, setActiveSpell] = useState<number | null>(null);
  const { batting, bowling, fielding, innings, spells } = summary;
  const about = (match: string) => opponents.get(match) ?? { opponent: 'Unknown', date: match.split('/')[1] ?? '' };

  const inningsPoints: ChartPoint[] = innings.map((entry) => {
    const { opponent, date } = about(entry.match);
    return {
      value: entry.runs,
      muted: !entry.out,
      date,
      caption: `${shortDate(date)} vs ${opponent}: ${inningsText(entry)} off ${entry.balls} (No. ${entry.position}${entry.out ? `, ${dismissalLabel(entry.dismissal).toLowerCase()}` : ''})`,
    };
  });
  const spellCaption = (entry: PaBowling) => {
    const { opponent, date } = about(entry.match);
    return `${shortDate(date)} vs ${opponent}: ${spellText(entry)} off ${ballsToOvers(entry.balls)} overs, economy ${two((entry.runs / entry.balls) * 6)}`;
  };
  const wicketPoints: ChartPoint[] = spells.map((entry) => ({ value: entry.wickets, date: about(entry.match).date, caption: spellCaption(entry) }));
  const economyPoints: ChartPoint[] = spells.map((entry) => ({ value: Math.round((entry.runs / entry.balls) * 6 * 100) / 100, date: about(entry.match).date, caption: spellCaption(entry) }));

  const positions = new Map<number, PaBatting[]>();
  for (const entry of innings) positions.set(entry.position, [...(positions.get(entry.position) ?? []), entry]);
  const dismissalRows = Object.entries(batting.dismissals)
    .sort((a, b) => b[1] - a[1])
    .map(([type, count]) => ({ key: type, label: dismissalLabel(type), value: count, valueText: String(count), detail: `${Math.round((count / (batting.innings - batting.notOuts)) * 100)}% of dismissals` }));

  // Match log: every match they played in scope, newest first.
  const matchKeys = [...new Set([...innings.map((entry) => entry.match), ...spells.map((entry) => entry.match), ...summary.fieldingByMatch.map((entry) => entry.match)])];
  const ordered = [...opponents.keys()].filter((key) => matchKeys.includes(key)).reverse();

  return (
    <>
      <button type="button" className="ad-link-button ad-back" onClick={onBack}>
        ← All players
      </button>
      <h1 className="ad-title">{summary.player.name}</h1>
      <p className="ad-subtitle">
        {seasonLabel(season)} · {summary.matches} {summary.matches === 1 ? 'match' : 'matches'}
      </p>

      <section className="ad-schedule-section">
        <h2 className="ad-schedule-section__title">
          Batting <TrendBadge trend={summary.battingTrend} kind="batting" />
        </h2>
        {batting.innings === 0 ? (
          <p className="ad-empty">Didn't bat.</p>
        ) : (
          <>
            <Tiles
              items={[
                ['Innings', String(batting.innings)],
                ['Runs', String(batting.runs)],
                ['Average', one(batting.average)],
                ['Strike rate', one(batting.strikeRate)],
                ['Highest', batting.highest ? inningsText(batting.highest) : '–'],
                ['4s / 6s', `${batting.fours} / ${batting.sixes}`],
                ['Boundary %', batting.boundaryPercent === null ? '–' : `${Math.round(batting.boundaryPercent)}%`],
                ['50s / Ducks', `${batting.fifties} / ${batting.ducks}`],
              ]}
            />
            <h3 className="ad-ps-subtitle">Runs per innings</h3>
            <div className="ad-ps-legend">
              <span><i className="ad-ps-swatch" /> Out</span>
              <span><i className="ad-ps-swatch ad-ps-swatch--muted" /> Not out (*)</span>
              <span><i className="ad-ps-swatch ad-ps-swatch--dashed" /> Average per innings</span>
            </div>
            <ColumnChart
              kind="bar"
              points={inningsPoints}
              ariaLabel={`Runs in each of ${summary.player.name}'s innings, oldest first`}
              reference={batting.runsPerInnings === null ? undefined : { value: batting.runsPerInnings, label: `Avg ${one(batting.runsPerInnings)}` }}
              active={activeInnings}
              onActive={setActiveInnings}
            />
            <ChartReadout text={activeInnings === null ? undefined : inningsPoints[activeInnings]?.caption} fallback="Hover or tap a bar for that innings." />

            {dismissalRows.length > 0 && (
              <>
                <h3 className="ad-ps-subtitle">How they got out</h3>
                <BarList rows={dismissalRows} ariaLabel="Dismissals by type" />
              </>
            )}

            <h3 className="ad-ps-subtitle">By batting position</h3>
            <BarList
              ariaLabel="Runs per innings at each batting position"
              rows={[...positions.entries()]
                .sort((a, b) => a[0] - b[0])
                .map(([position, entries]) => {
                  const runs = entries.reduce((total, entry) => total + entry.runs, 0);
                  const balls = entries.reduce((total, entry) => total + entry.balls, 0);
                  return {
                    key: position,
                    label: `No. ${position}`,
                    value: runs / entries.length,
                    valueText: one(runs / entries.length),
                    detail: `${entries.length} inn · ${runs} runs · SR ${one(balls ? (runs / balls) * 100 : null)}`,
                  };
                })}
            />
          </>
        )}
      </section>

      <section className="ad-schedule-section">
        <h2 className="ad-schedule-section__title">
          Bowling <TrendBadge trend={summary.bowlingTrend} kind="bowling" />
        </h2>
        {bowling.spells === 0 ? (
          <p className="ad-empty">Didn't bowl.</p>
        ) : (
          <>
            <Tiles
              items={[
                ['Overs', ballsToOvers(bowling.balls)],
                ['Wickets', String(bowling.wickets)],
                ['Economy', two(bowling.economy)],
                ['Average', one(bowling.average)],
                ['Best', bowling.best ? spellText(bowling.best) : '–'],
                ['Dot balls', bowling.dotPercent === null ? '–' : `${Math.round(bowling.dotPercent)}%`],
                ['Wides + no-balls / over', two(bowling.extrasPerOver)],
                ['Maidens', String(bowling.maidens)],
              ]}
            />
            <h3 className="ad-ps-subtitle">Wickets per match</h3>
            <ColumnChart kind="bar" points={wicketPoints} ariaLabel="Wickets in each spell, oldest first" active={activeSpell} onActive={setActiveSpell} height={120} />
            <h3 className="ad-ps-subtitle">Economy per match</h3>
            <div className="ad-ps-legend">
              <span><i className="ad-ps-swatch ad-ps-swatch--dot" /> Runs per over</span>
              <span><i className="ad-ps-swatch ad-ps-swatch--dashed" /> Overall economy</span>
            </div>
            <ColumnChart
              kind="line"
              points={economyPoints}
              ariaLabel="Economy rate in each spell, oldest first"
              reference={bowling.economy === null ? undefined : { value: bowling.economy, label: `Overall ${two(bowling.economy)}` }}
              labelPeak={false}
              active={activeSpell}
              onActive={setActiveSpell}
              height={140}
            />
            <ChartReadout text={activeSpell === null ? undefined : wicketPoints[activeSpell]?.caption} fallback="Hover or tap a match for that spell." />
          </>
        )}
      </section>

      <section className="ad-schedule-section">
        <h2 className="ad-schedule-section__title">Fielding</h2>
        <Tiles
          items={[
            ['Catches', String(fielding.catches)],
            ['Run outs', String(fielding.runOuts)],
            ['Stumpings', String(fielding.stumpings)],
          ]}
        />
      </section>

      <section className="ad-schedule-section">
        <h2 className="ad-schedule-section__title">Match by match</h2>
        <div className="ad-ps-table-wrap">
          <table className="ad-player-table ad-ps-log">
            <thead>
              <tr>
                <th>Date</th>
                <th>Opponent</th>
                <th>Bat</th>
                <th>Bowl</th>
                <th>Field</th>
              </tr>
            </thead>
            <tbody>
              {ordered.map((key) => {
                const { opponent, date } = about(key);
                const bat = innings.find((entry) => entry.match === key);
                const bowl = spells.find((entry) => entry.match === key);
                const field = summary.fieldingByMatch.find((entry) => entry.match === key);
                const fieldText = field ? [field.catches && `${field.catches} ct`, field.runOuts && `${field.runOuts} ro`, field.stumpings && `${field.stumpings} st`].filter(Boolean).join(', ') : '';
                return (
                  <tr key={key}>
                    <td>{shortDate(date)}</td>
                    <td>{opponent}</td>
                    <td>{bat ? `${inningsText(bat)} (${bat.balls})` : '–'}</td>
                    <td>{bowl ? `${spellText(bowl)} (${ballsToOvers(bowl.balls)})` : '–'}</td>
                    <td>{fieldText || '–'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

export default function PlayerStatsManager({ data }: PlayerStatsManagerProps) {
  const [season, setSeason] = useState(data.seasons[0] ?? ALL_SEASONS);
  const [view, setView] = useState<View>('players');
  const [sort, setSort] = useState<SortKey>('runs');
  const [selected, setSelected] = useState<string | null>(null);

  const scoped = useMemo(() => scopeData(data, season), [data, season]);
  const players = useMemo(() => summarisePlayers(scoped), [scoped]);
  const sorted = useMemo(() => sortPlayers(players, sort), [players, sort]);
  const positions = useMemo(() => summarisePositions(scoped), [scoped]);
  const partnerships = useMemo(() => summarisePartnerships(scoped), [scoped]);
  const opponents = useMemo(() => new Map(scoped.matches.map((match) => [match.key, { opponent: match.opponent, date: match.date }])), [scoped]);
  const profile = selected ? players.find((player) => player.player.key === selected) : undefined;

  // Back to the top when switching between the list and a profile, as a new page would.
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [selected]);

  if (data.matches.length === 0) {
    return (
      <>
        <h1 className="ad-title">Player stats</h1>
        <p className="ad-empty">No scorecards yet.</p>
      </>
    );
  }

  if (profile) return <PlayerProfile summary={profile} opponents={opponents} season={season} onBack={() => setSelected(null)} />;

  return (
    <>
      <h1 className="ad-title">Player stats</h1>
      <p className="ad-subtitle">
        From {scoped.matches.length} match scorecards{season === ALL_SEASONS ? '' : ` in ${seasonLabel(season)}`}. Abandoned matches aren't counted.
      </p>

      <div className="ad-ps-controls">
        <div className="ad-field">
          <label htmlFor="ad-ps-season">Season</label>
          <select id="ad-ps-season" value={season} onChange={(event) => setSeason(event.target.value)}>
            {data.seasons.map((option) => (
              <option key={option} value={option}>
                {seasonLabel(option)}
              </option>
            ))}
            {data.seasons.length > 1 && <option value={ALL_SEASONS}>All seasons</option>}
          </select>
        </div>
        {view === 'players' && (
          <div className="ad-field">
            <label htmlFor="ad-ps-sort">Sort by</label>
            <select id="ad-ps-sort" value={sort} onChange={(event) => setSort(event.target.value as SortKey)}>
              {SORTS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      <div className="ad-period" role="group" aria-label="View">
        {(
          [
            ['players', 'Players'],
            ['order', 'Batting order'],
          ] as [View, string][]
        ).map(([value, label]) => (
          <button key={value} type="button" className={value === view ? 'ad-period__button ad-period__button--active' : 'ad-period__button'} aria-pressed={value === view} onClick={() => setView(value)}>
            {label}
          </button>
        ))}
      </div>

      {view === 'players' && (
        <>
          <p className="ad-ps-note">
            Last {RECENT_COUNT} innings and spells, oldest to newest (* = not out). ▲/▼ compares the last {RECENT_COUNT} with the whole period. Tap a player for their charts.
          </p>
          <ul className="ad-ps-list">
            {sorted.map((summary) => {
              const { batting, bowling, fielding } = summary;
              const recentBat = summary.innings.slice(-RECENT_COUNT);
              const recentBowl = summary.spells.slice(-RECENT_COUNT);
              const fieldParts = [fielding.catches && `${fielding.catches} ct`, fielding.runOuts && `${fielding.runOuts} ro`, fielding.stumpings && `${fielding.stumpings} st`].filter(Boolean);
              return (
                <li key={summary.player.key}>
                  <button type="button" className="ad-ps-row" onClick={() => setSelected(summary.player.key)}>
                    <span className="ad-ps-row__head">
                      <span className="ad-ps-row__name">{summary.player.name}</span>
                      <span className="ad-ps-row__meta">
                        {summary.matches} {summary.matches === 1 ? 'match' : 'matches'}
                        {fieldParts.length > 0 && ` · ${fieldParts.join(', ')}`}
                      </span>
                    </span>
                    <span className="ad-ps-line">
                      <span className="ad-ps-line__tag">Bat</span>
                      {batting.innings === 0 ? (
                        <span className="ad-ps-line__stats ad-ps-line__stats--none">Didn't bat</span>
                      ) : (
                        <>
                          <span className="ad-ps-line__stats">
                            <strong>{batting.runs}</strong> runs · avg {one(batting.average)} · SR {one(batting.strikeRate)}
                            <span className="ad-ps-line__recent">Last {recentBat.length}: {recentBat.map(inningsText).join(' · ')}</span>
                          </span>
                          <Sparkline values={summary.innings.slice(-10).map((entry) => entry.runs)} label={`Runs in the last ${Math.min(10, summary.innings.length)} innings`} />
                          <TrendBadge trend={summary.battingTrend} kind="batting" />
                        </>
                      )}
                    </span>
                    <span className="ad-ps-line">
                      <span className="ad-ps-line__tag">Bowl</span>
                      {bowling.spells === 0 ? (
                        <span className="ad-ps-line__stats ad-ps-line__stats--none">Didn't bowl</span>
                      ) : (
                        <>
                          <span className="ad-ps-line__stats">
                            <strong>{bowling.wickets}</strong> {bowling.wickets === 1 ? 'wkt' : 'wkts'} · econ {two(bowling.economy)} · {ballsToOvers(bowling.balls)} ov
                            <span className="ad-ps-line__recent">Last {recentBowl.length}: {recentBowl.map(spellText).join(' · ')}</span>
                          </span>
                          <Sparkline values={summary.spells.slice(-10).map((entry) => entry.wickets)} label={`Wickets in the last ${Math.min(10, summary.spells.length)} spells`} />
                          <TrendBadge trend={summary.bowlingTrend} kind="bowling" />
                        </>
                      )}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}

      {view === 'order' && (
        <>
          <section className="ad-schedule-section">
            <h2 className="ad-schedule-section__title">Runs per innings by batting position</h2>
            <BarList
              ariaLabel="Runs per innings at each batting position"
              rows={positions.map((position) => ({
                key: position.position,
                label: `No. ${position.position}`,
                value: position.runsPerInnings,
                valueText: one(position.runsPerInnings),
                detail: (
                  <>
                    {position.innings} inn · SR {one(position.strikeRate)} · most often {position.regulars.map((regular) => `${regular.name} (${regular.innings})`).join(', ')}
                  </>
                ),
              }))}
            />
          </section>
          <section className="ad-schedule-section">
            <h2 className="ad-schedule-section__title">Average partnership by wicket</h2>
            <BarList
              ariaLabel="Average partnership for each wicket"
              rows={partnerships.map((stand) => ({
                key: stand.wicket,
                label: stand.wicket === 1 ? 'Opening' : `${ordinal(stand.wicket)} wkt`,
                value: stand.average,
                valueText: one(stand.average),
                detail: `${stand.count} ${stand.count === 1 ? 'stand' : 'stands'} · best ${stand.best.runs}${stand.best.unbroken ? '*' : ''} vs ${opponents.get(stand.best.match)?.opponent ?? 'Unknown'}`,
              }))}
            />
            <p className="ad-ps-note">Worked out from the fall of wickets; the stand still going at the end of an innings counts too (* = unbroken).</p>
          </section>
        </>
      )}
    </>
  );
}

function ordinal(value: number): string {
  const suffix = value % 100 >= 11 && value % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][value % 10] ?? 'th';
  return `${value}${suffix}`;
}
