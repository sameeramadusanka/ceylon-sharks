import { useEffect, useMemo, useState } from 'react';
import { ALL_GROUNDS, ALL_SEASONS, ballsToOvers, groundsPlayed, scopeData, summarisePlayers, type PlayerAnalyticsData, type PlayerSummary } from '../../lib/playerAnalytics';
import { QUALIFYING_INNINGS, initials, inningsText, one, seasonLabel, shortSeasonLabel, spellText, two, type PerformanceProfile } from '../../lib/performances';

// The /performances leaderboard: season and ground switchers, batting/bowling/fielding tabs, leader
// cards and a sortable table. Everything is re-worked in the browser from the build-time
// per-match records, so switching season needs no network call.

type Tab = 'batting' | 'bowling' | 'fielding';
type SortDir = 'asc' | 'desc';

interface Column {
  key: string;
  label: string;
  title: string;
  value: (summary: PlayerSummary) => number | null;
  display: (summary: PlayerSummary) => string;
  /** Lower is better (economy, bowling average): first click sorts ascending. */
  lowFirst?: boolean;
}

interface Leader {
  label: string;
  value: (summary: PlayerSummary) => number | null;
  display: (summary: PlayerSummary) => string;
  lowFirst?: boolean;
  qualified?: boolean;
}

interface Copy {
  allPlayers: string;
  qualifiedOnly: string;
  qualifiedOnlyBowling: string;
  qualifierNote: string;
  notOutsNote: string;
}

interface Props {
  data: PlayerAnalyticsData;
  profiles: PerformanceProfile[];
  /** URL of /performances/ with the site's base path, ending in a slash. */
  basePath: string;
  copy: Copy;
}

const TABS: { value: Tab; label: string }[] = [
  { value: 'batting', label: 'Batting' },
  { value: 'bowling', label: 'Bowling' },
  { value: 'fielding', label: 'Fielding' },
];

const dismissals = (summary: PlayerSummary) => summary.fielding.catches + summary.fielding.runOuts + summary.fielding.stumpings;
const highestRuns = (summary: PlayerSummary) => (summary.batting.highest ? summary.batting.highest.runs + (summary.batting.highest.out ? 0 : 0.5) : null);
const bestFigures = (summary: PlayerSummary) => (summary.bowling.best ? summary.bowling.best.wickets * 1000 - summary.bowling.best.runs : null);

const COLUMNS: Record<Tab, Column[]> = {
  batting: [
    { key: 'matches', label: 'M', title: 'Matches', value: (s) => s.matches, display: (s) => String(s.matches) },
    { key: 'innings', label: 'Inn', title: 'Innings', value: (s) => s.batting.innings, display: (s) => String(s.batting.innings) },
    { key: 'notOuts', label: 'NO', title: 'Not outs', value: (s) => s.batting.notOuts, display: (s) => String(s.batting.notOuts) },
    { key: 'runs', label: 'Runs', title: 'Runs', value: (s) => s.batting.runs, display: (s) => String(s.batting.runs) },
    { key: 'balls', label: 'BF', title: 'Balls faced', value: (s) => s.batting.balls, display: (s) => String(s.batting.balls) },
    { key: 'highest', label: 'HS', title: 'Highest score', value: highestRuns, display: (s) => (s.batting.highest ? inningsText(s.batting.highest) : '–') },
    { key: 'average', label: 'Avg', title: 'Batting average', value: (s) => s.batting.average, display: (s) => two(s.batting.average) },
    { key: 'strikeRate', label: 'SR', title: 'Strike rate', value: (s) => s.batting.strikeRate, display: (s) => one(s.batting.strikeRate) },
    { key: 'fifties', label: '50s', title: 'Fifties', value: (s) => s.batting.fifties, display: (s) => String(s.batting.fifties) },
    { key: 'fours', label: '4s', title: 'Fours', value: (s) => s.batting.fours, display: (s) => String(s.batting.fours) },
    { key: 'sixes', label: '6s', title: 'Sixes', value: (s) => s.batting.sixes, display: (s) => String(s.batting.sixes) },
    { key: 'ducks', label: '0s', title: 'Ducks', value: (s) => s.batting.ducks, display: (s) => String(s.batting.ducks), lowFirst: true },
  ],
  bowling: [
    { key: 'matches', label: 'M', title: 'Matches', value: (s) => s.matches, display: (s) => String(s.matches) },
    { key: 'overs', label: 'Ov', title: 'Overs', value: (s) => s.bowling.balls, display: (s) => ballsToOvers(s.bowling.balls) },
    { key: 'maidens', label: 'Md', title: 'Maidens', value: (s) => s.bowling.maidens, display: (s) => String(s.bowling.maidens) },
    { key: 'runs', label: 'Runs', title: 'Runs conceded', value: (s) => s.bowling.runs, display: (s) => String(s.bowling.runs), lowFirst: true },
    { key: 'wickets', label: 'Wkts', title: 'Wickets', value: (s) => s.bowling.wickets, display: (s) => String(s.bowling.wickets) },
    { key: 'best', label: 'Best', title: 'Best figures', value: bestFigures, display: (s) => (s.bowling.best ? spellText(s.bowling.best) : '–') },
    { key: 'average', label: 'Avg', title: 'Bowling average (runs per wicket)', value: (s) => s.bowling.average, display: (s) => two(s.bowling.average), lowFirst: true },
    { key: 'economy', label: 'Econ', title: 'Economy (runs per over)', value: (s) => s.bowling.economy, display: (s) => two(s.bowling.economy), lowFirst: true },
    { key: 'strikeRate', label: 'SR', title: 'Strike rate (balls per wicket)', value: (s) => s.bowling.strikeRate, display: (s) => one(s.bowling.strikeRate), lowFirst: true },
    { key: 'dotBalls', label: 'Dots', title: 'Dot balls bowled', value: (s) => s.bowling.dotBalls, display: (s) => String(s.bowling.dotBalls) },
    { key: 'extras', label: 'Wd+Nb', title: 'Wides and no-balls bowled', value: (s) => s.bowling.wides + s.bowling.noBalls, display: (s) => String(s.bowling.wides + s.bowling.noBalls), lowFirst: true },
  ],
  fielding: [
    { key: 'matches', label: 'M', title: 'Matches', value: (s) => s.matches, display: (s) => String(s.matches) },
    { key: 'catches', label: 'Ct', title: 'Catches', value: (s) => s.fielding.catches, display: (s) => String(s.fielding.catches) },
    { key: 'runOuts', label: 'RO', title: 'Run-outs', value: (s) => s.fielding.runOuts, display: (s) => String(s.fielding.runOuts) },
    { key: 'stumpings', label: 'St', title: 'Stumpings', value: (s) => s.fielding.stumpings, display: (s) => String(s.fielding.stumpings) },
    { key: 'total', label: 'Total', title: 'Total dismissals', value: dismissals, display: (s) => String(dismissals(s)) },
    { key: 'perMatch', label: 'Per M', title: 'Dismissals per match', value: (s) => (s.matches ? dismissals(s) / s.matches : null), display: (s) => (s.matches ? two(dismissals(s) / s.matches) : '–') },
  ],
};

const DEFAULT_SORT: Record<Tab, string> = { batting: 'runs', bowling: 'wickets', fielding: 'total' };

const LEADERS: Record<Tab, Leader[]> = {
  batting: [
    { label: 'Most runs', value: (s) => s.batting.runs, display: (s) => String(s.batting.runs) },
    { label: 'Highest score', value: highestRuns, display: (s) => (s.batting.highest ? inningsText(s.batting.highest) : '–') },
    { label: 'Best average', value: (s) => s.batting.average, display: (s) => two(s.batting.average), qualified: true },
    { label: 'Best strike rate', value: (s) => s.batting.strikeRate, display: (s) => one(s.batting.strikeRate), qualified: true },
    { label: 'Most sixes', value: (s) => s.batting.sixes, display: (s) => String(s.batting.sixes) },
  ],
  bowling: [
    { label: 'Most wickets', value: (s) => s.bowling.wickets, display: (s) => String(s.bowling.wickets) },
    { label: 'Best figures', value: bestFigures, display: (s) => (s.bowling.best ? spellText(s.bowling.best) : '–') },
    { label: 'Best economy', value: (s) => s.bowling.economy, display: (s) => two(s.bowling.economy), lowFirst: true, qualified: true },
    { label: 'Best average', value: (s) => s.bowling.average, display: (s) => two(s.bowling.average), lowFirst: true, qualified: true },
    { label: 'Most dot balls', value: (s) => s.bowling.dotBalls, display: (s) => String(s.bowling.dotBalls) },
  ],
  fielding: [
    { label: 'Most catches', value: (s) => s.fielding.catches, display: (s) => String(s.fielding.catches) },
    { label: 'Most run-outs', value: (s) => s.fielding.runOuts, display: (s) => String(s.fielding.runOuts) },
    { label: 'Most dismissals', value: dismissals, display: (s) => String(dismissals(s)) },
  ],
};

/** "Sep 2026" - short enough that every season chip fits on one phone-width row. */
const chipLabel = (season: string) => (season === ALL_SEASONS ? seasonLabel(season) : shortSeasonLabel(season).replace(/^(\w{3})\w*/, '$1'));

const fill = (template: string, values: Record<string, string | number>) => Object.entries(values).reduce((result, [key, value]) => result.replaceAll(`{${key}}`, String(value)), template);

/** Innings for batting, spells for bowling: what decides whether a player qualifies. */
const attempts = (summary: PlayerSummary, tab: Tab) => (tab === 'bowling' ? summary.bowling.spells : tab === 'batting' ? summary.batting.innings : summary.matches);
const takesPart = (summary: PlayerSummary, tab: Tab) => (tab === 'batting' ? summary.batting.innings > 0 : tab === 'bowling' ? summary.bowling.balls > 0 : true);

function compare(a: PlayerSummary, b: PlayerSummary, value: (s: PlayerSummary) => number | null, dir: SortDir): number {
  const first = value(a);
  const second = value(b);
  // Players with no figure (e.g. no average yet) go last whichever way.
  if (first === null && second === null) return a.player.name.localeCompare(b.player.name);
  if (first === null) return 1;
  if (second === null) return -1;
  if (first === second) return a.player.name.localeCompare(b.player.name);
  return dir === 'asc' ? first - second : second - first;
}

export default function PerformanceLeaderboard({ data, profiles, basePath, copy }: Props) {
  const seasons = useMemo(() => [...data.seasons, ALL_SEASONS], [data.seasons]);
  const [season, setSeason] = useState(seasons[0] ?? ALL_SEASONS);
  const [chosenGround, setGround] = useState(ALL_GROUNDS);
  const [tab, setTab] = useState<Tab>('batting');
  const [sort, setSort] = useState<{ key: string; dir: SortDir }>({ key: DEFAULT_SORT.batting, dir: 'desc' });
  const [qualifiedOnly, setQualifiedOnly] = useState(false);

  // ?season=...&tab=... so a link to a particular table can be shared.
  useEffect(() => {
    const params = new URL(window.location.href).searchParams;
    const wantedSeason = params.get('season');
    const wantedGround = params.get('ground');
    if (wantedGround) setGround(wantedGround.toUpperCase());
    const wantedTab = params.get('tab') as Tab | null;
    if (wantedSeason && seasons.includes(wantedSeason)) setSeason(wantedSeason);
    if (wantedTab && wantedTab in COLUMNS) {
      setTab(wantedTab);
      setSort({ key: DEFAULT_SORT[wantedTab], dir: 'desc' });
    }
  }, [seasons]);

  // Grounds played at in the chosen season; a ground not in it falls back to all grounds.
  const seasonData = useMemo(() => scopeData(data, season), [data, season]);
  const grounds = useMemo(() => groundsPlayed(seasonData.matches), [seasonData]);
  const ground = grounds.includes(chosenGround) ? chosenGround : ALL_GROUNDS;
  const groundMatches = useMemo(() => new Map(grounds.map((code) => [code, seasonData.matches.filter((match) => match.ground === code).length])), [grounds, seasonData]);

  useEffect(() => {
    const url = new URL(window.location.href);
    url.searchParams.set('season', season);
    url.searchParams.set('tab', tab);
    if (ground === ALL_GROUNDS) url.searchParams.delete('ground');
    else url.searchParams.set('ground', ground);
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  }, [season, tab, ground]);

  const profileByKey = useMemo(() => new Map(profiles.map((profile) => [profile.key, profile])), [profiles]);
  const scoped = useMemo(() => (ground === ALL_GROUNDS ? seasonData : scopeData(data, season, ground)), [data, season, ground, seasonData]);
  const summaries = useMemo(() => summarisePlayers(scoped), [scoped]);
  const columns = COLUMNS[tab];
  const column = columns.find((entry) => entry.key === sort.key) ?? columns[0]!;

  const rows = useMemo(() => {
    const playing = summaries.filter((summary) => takesPart(summary, tab) && (!qualifiedOnly || tab === 'fielding' || attempts(summary, tab) >= QUALIFYING_INNINGS));
    return [...playing].sort((a, b) => compare(a, b, column.value, sort.dir));
  }, [summaries, tab, qualifiedOnly, column, sort.dir]);

  const leaders = useMemo(
    () =>
      LEADERS[tab]
        .map((leader) => {
          const pool = summaries.filter((summary) => takesPart(summary, tab) && (!leader.qualified || attempts(summary, tab) >= QUALIFYING_INNINGS));
          const best = [...pool].sort((a, b) => compare(a, b, leader.value, leader.lowFirst ? 'asc' : 'desc'))[0];
          const value = best ? leader.value(best) : null;
          return best && value !== null && value > 0 ? { leader, summary: best } : null;
        })
        .filter((entry) => entry !== null),
    [summaries, tab],
  );

  const chooseTab = (next: Tab) => {
    setTab(next);
    setSort({ key: DEFAULT_SORT[next], dir: 'desc' });
  };
  const chooseSort = (next: Column) => {
    setSort((current) => (current.key === next.key ? { key: next.key, dir: current.dir === 'asc' ? 'desc' : 'asc' } : { key: next.key, dir: next.lowFirst ? 'asc' : 'desc' }));
  };

  const profileLink = (summary: PlayerSummary) => {
    const profile = profileByKey.get(summary.player.key);
    return profile ? `${basePath}${profile.slug}/` : undefined;
  };
  const avatar = (summary: PlayerSummary) => {
    const photo = profileByKey.get(summary.player.key)?.photo;
    return photo ? <img src={photo} alt="" loading="lazy" decoding="async" /> : <span aria-hidden="true">{initials(summary.player.name)}</span>;
  };

  return (
    <div className="perf-board">
      <div className="perf-controls">
        <div className="perf-control">
          <span className="perf-control__label" id="perf-season-label">Season</span>
          <div className="perf-seasons" role="group" aria-labelledby="perf-season-label">
            {seasons.map((value) => (
              <button key={value} type="button" title={seasonLabel(value)} className={value === season ? 'is-active' : ''} aria-pressed={value === season} onClick={() => setSeason(value)}>
                {chipLabel(value)}
              </button>
            ))}
          </div>
        </div>
        {grounds.length > 1 && (
          <div className="perf-control">
            <span className="perf-control__label" id="perf-ground-label">Ground</span>
            <div className="perf-seasons" role="group" aria-labelledby="perf-ground-label">
              {[ALL_GROUNDS, ...grounds].map((value) => {
                const count = value === ALL_GROUNDS ? seasonData.matches.length : groundMatches.get(value)!;
                return (
                  <button key={value} type="button" title={`${count} ${count === 1 ? 'match' : 'matches'}`} className={value === ground ? 'is-active' : ''} aria-pressed={value === ground} onClick={() => setGround(value)}>
                    {value === ALL_GROUNDS ? 'All grounds' : value}
                    <span className="perf-chip-count">{count}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
        <div className="perf-control">
          <span className="perf-control__label" id="perf-tab-label">Stats</span>
          <div className="perf-tabs" role="tablist" aria-labelledby="perf-tab-label">
            {TABS.map((entry) => (
              <button key={entry.value} type="button" role="tab" aria-selected={entry.value === tab} className={entry.value === tab ? 'is-active' : ''} onClick={() => chooseTab(entry.value)}>
                {entry.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {leaders.length > 0 && (
        <ol className="perf-leaders" aria-label={`${TABS.find((entry) => entry.value === tab)!.label} leaders`}>
          {leaders.map(({ leader, summary }) => {
            const href = profileLink(summary);
            const body = (
              <>
                <span className="perf-leader__label">{leader.label}</span>
                <strong className="perf-leader__value">{leader.display(summary)}</strong>
                <span className="perf-leader__player">
                  <span className="perf-avatar perf-avatar--small">{avatar(summary)}</span>
                  {summary.player.name}
                </span>
              </>
            );
            return <li key={leader.label} className="perf-leader">{href ? <a href={href}>{body}</a> : body}</li>;
          })}
        </ol>
      )}

      <div className="perf-table-head">
        {tab !== 'fielding' && (
          <label className="perf-toggle">
            <input type="checkbox" checked={qualifiedOnly} onChange={(event) => setQualifiedOnly(event.target.checked)} />
            {fill(tab === 'bowling' ? copy.qualifiedOnlyBowling : copy.qualifiedOnly, { count: QUALIFYING_INNINGS })}
          </label>
        )}
        <span className="perf-count">
          {rows.length} players · {scoped.matches.length} {scoped.matches.length === 1 ? 'match' : 'matches'}
          {ground !== ALL_GROUNDS && ` at ${ground}`}
        </span>
      </div>

      <div className="perf-table-wrap">
        <table className="perf-table">
          <thead>
            <tr>
              <th scope="col" className="perf-rank">#</th>
              <th scope="col" className="perf-name">Player</th>
              {columns.map((entry) => (
                <th key={entry.key} scope="col" aria-sort={entry.key === column.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'} className={entry.key === column.key ? 'is-sorted' : ''}>
                  <button type="button" title={entry.title} onClick={() => chooseSort(entry)}>
                    {entry.label}
                    <span className="perf-sort" aria-hidden="true">{entry.key === column.key ? (sort.dir === 'asc' ? '↑' : '↓') : ''}</span>
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((summary, index) => {
              const href = profileLink(summary);
              return (
                <tr key={summary.player.key}>
                  <td className="perf-rank">{column.value(summary) === null ? '–' : index + 1}</td>
                  <th scope="row" className="perf-name">
                    {href ? (
                      <a href={href}>
                        <span className="perf-avatar perf-avatar--small">{avatar(summary)}</span>
                        {summary.player.name}
                      </a>
                    ) : (
                      summary.player.name
                    )}
                  </th>
                  {columns.map((entry) => (
                    <td key={entry.key} className={entry.key === column.key ? 'is-sorted' : ''}>
                      {entry.display(summary)}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="perf-footnote">
        {tab === 'batting' && `${copy.notOutsNote} · `}
        {fill(copy.qualifierNote, { count: QUALIFYING_INNINGS })}
      </p>
    </div>
  );
}
