import { useState } from 'react';
import { BarList, ChartReadout, ColumnChart, type ChartMarker, type ChartPoint } from '../charts/Charts';
import { ballsToOvers, dismissalLabel, type PaBatting, type PaBowling } from '../../lib/playerAnalytics';
import { inningsText, one, shortDate, shortSeasonLabel, spellText, two } from '../../lib/performances';

// Charts on a /performances player profile: runs per innings with strike rate under it,
// where the runs came from, batting positions, and wickets with economy per spell.
// Drawn with the shared hand-made SVG charts (components/charts/Charts.tsx).

export interface ChartMatch {
  key: string;
  season: string;
  date: string;
  opponent: string;
}

interface Props {
  name: string;
  /** Every innings, oldest first. */
  innings: PaBatting[];
  /** Every spell, oldest first. */
  spells: PaBowling[];
  /** The matches those innings and spells came from. */
  matches: ChartMatch[];
  runsPerInnings: number | null;
  strikeRate: number | null;
  economy: number | null;
}

const CHART = 'perf-chart';
const BARS = 'perf-chart-bars';
const READOUT = 'perf-chart-readout';
/** Narrowest an innings or spell may get on screen before the chart scrolls sideways. */
const MIN_BAND = 14;

/** A labelled divider wherever a new season starts. */
function seasonMarkers(items: { match: string }[], seasonOf: (match: string) => string): ChartMarker[] {
  const markers: ChartMarker[] = [];
  items.forEach((item, index) => {
    const season = seasonOf(item.match);
    if (index === 0 || seasonOf(items[index - 1]!.match) !== season) markers.push({ index, label: shortSeasonLabel(season) });
  });
  return markers.length > 1 ? markers : [];
}

const battingTone = (entry: PaBatting) => (entry.runs >= 50 ? 'fifty' : entry.out && entry.runs === 0 ? 'duck' : !entry.out ? 'muted' : undefined);

export default function PlayerCharts({ name, innings, spells, matches, runsPerInnings, strikeRate, economy }: Props) {
  const [activeInnings, setActiveInnings] = useState<number | null>(null);
  const [activeSpell, setActiveSpell] = useState<number | null>(null);
  const byKey = new Map(matches.map((match) => [match.key, match]));
  const about = (key: string) => byKey.get(key) ?? { key, season: '', date: key.split('/')[1] ?? '', opponent: 'Unknown' };
  const seasonOf = (key: string) => about(key).season;

  const inningsCaption = (entry: PaBatting) => {
    const { opponent, date } = about(entry.match);
    const strike = entry.balls ? `, SR ${one((entry.runs / entry.balls) * 100)}` : '';
    return `${shortDate(date)} vs ${opponent}: ${inningsText(entry)} off ${entry.balls}${strike} · batting #${entry.position}${entry.out ? ` · ${dismissalLabel(entry.dismissal).toLowerCase()}` : ' · not out'}`;
  };
  const runsPoints: ChartPoint[] = innings.map((entry) => ({ value: entry.runs, tone: battingTone(entry), date: about(entry.match).date, caption: inningsCaption(entry) }));
  const strikePoints: ChartPoint[] = innings.map((entry) => ({ value: entry.balls ? Math.round((entry.runs / entry.balls) * 1000) / 10 : 0, date: about(entry.match).date, caption: inningsCaption(entry) }));

  const spellCaption = (entry: PaBowling) => {
    const { opponent, date } = about(entry.match);
    return `${shortDate(date)} vs ${opponent}: ${spellText(entry)} off ${ballsToOvers(entry.balls)} overs · economy ${two((entry.runs / entry.balls) * 6)} · ${entry.dotBalls} dots`;
  };
  const wicketPoints: ChartPoint[] = spells.map((entry) => ({ value: entry.wickets, tone: entry.wickets >= 3 ? 'fifty' : undefined, date: about(entry.match).date, caption: spellCaption(entry) }));
  const economyPoints: ChartPoint[] = spells.map((entry) => ({ value: Math.round((entry.runs / entry.balls) * 6 * 100) / 100, date: about(entry.match).date, caption: spellCaption(entry) }));

  // Where the runs came from.
  const runs = innings.reduce((total, entry) => total + entry.runs, 0);
  const fourRuns = innings.reduce((total, entry) => total + entry.fours * 4, 0);
  const sixRuns = innings.reduce((total, entry) => total + entry.sixes * 6, 0);
  const otherRuns = Math.max(0, runs - fourRuns - sixRuns);
  const share = (part: number) => (runs ? Math.round((part / runs) * 100) : 0);
  const sources = [
    { key: 'sixes', label: 'Sixes', runs: sixRuns, count: innings.reduce((total, entry) => total + entry.sixes, 0) },
    { key: 'fours', label: 'Fours', runs: fourRuns, count: innings.reduce((total, entry) => total + entry.fours, 0) },
    { key: 'other', label: '1s, 2s & 3s', runs: otherRuns, count: null },
  ];

  const positions = new Map<number, PaBatting[]>();
  for (const entry of innings) positions.set(entry.position, [...(positions.get(entry.position) ?? []), entry]);
  const positionRows = [...positions.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([position, entries]) => {
      const total = entries.reduce((sum, entry) => sum + entry.runs, 0);
      const balls = entries.reduce((sum, entry) => sum + entry.balls, 0);
      return {
        key: position,
        label: `No. ${position}`,
        value: total / entries.length,
        valueText: one(total / entries.length),
        detail: `${entries.length} inn · ${total} runs · SR ${one(balls ? (total / balls) * 100 : null)}`,
      };
    });

  return (
    <>
      {innings.length > 0 && (
        <section className="perf-section" aria-labelledby="batting-charts-heading">
          <h2 id="batting-charts-heading">Batting, innings by innings</h2>

          <div className="perf-chart-card">
            <div className="perf-chart-card__head">
              <h3>Runs</h3>
              <div className="perf-legend">
                <span><i className="perf-swatch" /> Out</span>
                <span><i className="perf-swatch perf-swatch--fifty" /> 50+</span>
                <span><i className="perf-swatch perf-swatch--muted" /> Not out</span>
                <span><i className="perf-swatch perf-swatch--duck" /> Duck</span>
                {runsPerInnings !== null && <span><i className="perf-swatch perf-swatch--dashed" /> Runs per innings</span>}
              </div>
            </div>
            <ColumnChart
              classBase={CHART}
              kind="bar"
              points={runsPoints}
              ariaLabel={`Runs in each of ${name}'s innings, oldest first`}
              reference={runsPerInnings === null ? undefined : { value: runsPerInnings, label: `Avg ${one(runsPerInnings)}` }}
              markers={seasonMarkers(innings, seasonOf)}
              minBand={MIN_BAND}
              active={activeInnings}
              onActive={setActiveInnings}
              height={190}
            />
            <div className="perf-chart-card__head perf-chart-card__head--sub">
              <h3>Strike rate</h3>
              {strikeRate !== null && <div className="perf-legend"><span><i className="perf-swatch perf-swatch--dashed" /> Overall {one(strikeRate)}</span></div>}
            </div>
            <ColumnChart
              classBase={CHART}
              kind="line"
              points={strikePoints}
              ariaLabel={`${name}'s strike rate in each innings, oldest first`}
              reference={strikeRate === null ? undefined : { value: strikeRate, label: `Overall ${one(strikeRate)}` }}
              labelPeak={false}
              minBand={MIN_BAND}
              active={activeInnings}
              onActive={setActiveInnings}
              height={130}
            />
            <ChartReadout className={READOUT} text={activeInnings === null ? undefined : runsPoints[activeInnings]?.caption} fallback="Tap or hover over an innings to see it." />
          </div>

          <div className="perf-chart-grid">
            {runs > 0 && (
              <div className="perf-chart-card">
                <div className="perf-chart-card__head"><h3>Where the runs come from</h3></div>
                <div className="perf-stack" role="img" aria-label={sources.map((source) => `${source.label} ${share(source.runs)}%`).join(', ')}>
                  {sources.map((source) => (source.runs > 0 ? <span key={source.key} className={`perf-stack__part perf-stack__part--${source.key}`} style={{ width: `${(source.runs / runs) * 100}%` }} /> : null))}
                </div>
                <ul className="perf-stack-key">
                  {sources.map((source) => (
                    <li key={source.key}>
                      <i className={`perf-swatch perf-swatch--${source.key}`} />
                      <span>{source.label}{source.count !== null ? ` (${source.count})` : ''}</span>
                      <b>{source.runs} <small>{share(source.runs)}%</small></b>
                    </li>
                  ))}
                </ul>
                <p className="perf-footnote">{share(fourRuns + sixRuns)}% of runs in boundaries.</p>
              </div>
            )}

            {positionRows.length > 1 && (
              <div className="perf-chart-card">
                <div className="perf-chart-card__head"><h3>By batting position</h3><span className="perf-chart-card__note">Runs per innings</span></div>
                <BarList classBase={BARS} rows={positionRows} ariaLabel="Runs per innings at each batting position" />
              </div>
            )}
          </div>
        </section>
      )}

      {spells.length > 0 && (
        <section className="perf-section" aria-labelledby="bowling-charts-heading">
          <h2 id="bowling-charts-heading">Bowling, match by match</h2>
          <div className="perf-chart-card">
            <div className="perf-chart-card__head">
              <h3>Wickets</h3>
              <div className="perf-legend">
                <span><i className="perf-swatch" /> Wickets</span>
                <span><i className="perf-swatch perf-swatch--fifty" /> 3+</span>
              </div>
            </div>
            <ColumnChart
              classBase={CHART}
              kind="bar"
              points={wicketPoints}
              ariaLabel={`Wickets in each of ${name}'s spells, oldest first`}
              markers={seasonMarkers(spells, seasonOf)}
              minBand={MIN_BAND}
              active={activeSpell}
              onActive={setActiveSpell}
              height={150}
            />
            <div className="perf-chart-card__head perf-chart-card__head--sub">
              <h3>Economy</h3>
              <div className="perf-legend">
                <span><i className="perf-swatch perf-swatch--dot" /> Runs per over</span>
                {economy !== null && <span><i className="perf-swatch perf-swatch--dashed" /> Overall {two(economy)}</span>}
              </div>
            </div>
            <ColumnChart
              classBase={CHART}
              kind="line"
              points={economyPoints}
              ariaLabel={`${name}'s economy rate in each spell, oldest first`}
              reference={economy === null ? undefined : { value: economy, label: `Overall ${two(economy)}` }}
              labelPeak={false}
              minBand={MIN_BAND}
              active={activeSpell}
              onActive={setActiveSpell}
              height={140}
            />
            <ChartReadout className={READOUT} text={activeSpell === null ? undefined : wicketPoints[activeSpell]?.caption} fallback="Tap or hover over a spell to see it." />
          </div>
        </section>
      )}
    </>
  );
}
