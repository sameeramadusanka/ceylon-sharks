// Player performance analytics for the admin panel's "Player stats" tab. Pure
// functions only (no node:fs), so the browser can re-aggregate when the season
// changes. The raw per-match records come from playerAnalyticsData.ts at build time.

export interface PaMatch {
  /** `${season}/${date}` - unique, as each season has at most one match a day. */
  key: string;
  season: string;
  date: string;
  opponent: string;
  /** Ground code from the season's schedule file (e.g. SCL1, BCG); null if the schedule doesn't list the match. */
  ground: string | null;
}

export interface PaPlayer {
  /** Lower-case, trimmed name: how scorecards and squads are joined. */
  key: string;
  name: string;
}

/** One innings by one of our batters who actually batted (did-not-bat entries are left out). */
export interface PaBatting {
  match: string;
  player: string;
  /** 1-based place in the batting order. */
  position: number;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  out: boolean;
  /** Dismissal type from the scorecard, e.g. CAUGHT, BOWLED; NOT_OUT when unbeaten. */
  dismissal: string;
}

/** One bowling spell by one of our bowlers. */
export interface PaBowling {
  match: string;
  player: string;
  balls: number;
  maidens: number;
  runs: number;
  wickets: number;
  wides: number;
  noBalls: number;
  dotBalls: number;
}

export interface PaFielding {
  match: string;
  player: string;
  catches: number;
  runOuts: number;
  stumpings: number;
}

/** One of our partnerships, from the fall of wickets. */
export interface PaPartnership {
  match: string;
  /** The wicket the partnership was for: 1 = opening stand. */
  wicket: number;
  runs: number;
  unbroken: boolean;
}

export interface PlayerAnalyticsData {
  /** Season folders with at least one played match, newest first. */
  seasons: string[];
  /** Played matches (abandoned ones left out), oldest first. */
  matches: PaMatch[];
  players: PaPlayer[];
  /** Who was in our XI for each match, batting or not. */
  appearances: { match: string; player: string }[];
  batting: PaBatting[];
  bowling: PaBowling[];
  fielding: PaFielding[];
  partnerships: PaPartnership[];
}

export const ALL_SEASONS = 'ALL';
export const ALL_GROUNDS = 'ALL';

export interface BattingSummary {
  innings: number;
  notOuts: number;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  fifties: number;
  ducks: number;
  highest: PaBatting | null;
  /** Runs per dismissal; null until they've been out. */
  average: number | null;
  /** Runs per 100 balls; null with no balls faced. */
  strikeRate: number | null;
  /** Runs per innings, outs or not - what the runs chart's dashed line shows. */
  runsPerInnings: number | null;
  /** Share of runs from fours and sixes, 0-100. */
  boundaryPercent: number | null;
  /** Dismissal type -> count, outs only. */
  dismissals: Record<string, number>;
}

export interface BowlingSummary {
  spells: number;
  balls: number;
  maidens: number;
  runs: number;
  wickets: number;
  wides: number;
  noBalls: number;
  dotBalls: number;
  best: PaBowling | null;
  economy: number | null;
  average: number | null;
  /** Balls per wicket. */
  strikeRate: number | null;
  dotPercent: number | null;
  /** Wides + no-balls per over. */
  extrasPerOver: number | null;
}

export interface FieldingSummary {
  catches: number;
  runOuts: number;
  stumpings: number;
}

export type Trend = 'up' | 'down' | 'flat';

export interface PlayerSummary {
  player: PaPlayer;
  matches: number;
  batting: BattingSummary;
  bowling: BowlingSummary;
  fielding: FieldingSummary;
  /** Every innings / spell in the scope, oldest first. */
  innings: PaBatting[];
  spells: PaBowling[];
  fieldingByMatch: PaFielding[];
  /** Last 5 innings' runs per innings against the whole scope's; null with 5 innings or fewer. */
  battingTrend: Trend | null;
  /** Last 5 spells' economy against the whole scope's (lower is better); null with 5 spells or fewer. */
  bowlingTrend: Trend | null;
}

export interface PositionSummary {
  position: number;
  innings: number;
  runs: number;
  balls: number;
  outs: number;
  runsPerInnings: number;
  strikeRate: number | null;
  /** The players who batted here most often, with how many times. */
  regulars: { name: string; innings: number }[];
}

export interface PartnershipSummary {
  wicket: number;
  count: number;
  average: number;
  best: PaPartnership;
}

export const RECENT_COUNT = 5;
/** Recent form has to differ from the norm by this share before it counts as a change. */
const TREND_THRESHOLD = 0.2;

const sum = <T>(items: T[], pick: (item: T) => number) => items.reduce((total, item) => total + pick(item), 0);
const ratio = (top: number, bottom: number) => (bottom > 0 ? top / bottom : null);

/** Records in the chosen season (or all) and, optionally, at one ground, in match order. */
export function scopeData(data: PlayerAnalyticsData, season: string, ground: string = ALL_GROUNDS): PlayerAnalyticsData {
  const matches = data.matches.filter((match) => (season === ALL_SEASONS || match.season === season) && (ground === ALL_GROUNDS || match.ground === ground));
  const keep = new Set(matches.map((match) => match.key));
  const order = new Map(matches.map((match, index) => [match.key, index]));
  const inScope = <T extends { match: string }>(items: T[]) => items.filter((item) => keep.has(item.match)).sort((a, b) => order.get(a.match)! - order.get(b.match)!);
  return {
    ...data,
    matches,
    appearances: inScope(data.appearances),
    batting: inScope(data.batting),
    bowling: inScope(data.bowling),
    fielding: inScope(data.fielding),
    partnerships: inScope(data.partnerships),
  };
}

export function summariseBatting(innings: PaBatting[]): BattingSummary {
  const outs = innings.filter((entry) => entry.out);
  const runs = sum(innings, (entry) => entry.runs);
  const balls = sum(innings, (entry) => entry.balls);
  const fours = sum(innings, (entry) => entry.fours);
  const sixes = sum(innings, (entry) => entry.sixes);
  const dismissals: Record<string, number> = {};
  for (const entry of outs) dismissals[entry.dismissal] = (dismissals[entry.dismissal] ?? 0) + 1;
  const highest = innings.reduce<PaBatting | null>((best, entry) => (!best || entry.runs > best.runs || (entry.runs === best.runs && !entry.out && best.out) ? entry : best), null);
  return {
    innings: innings.length,
    notOuts: innings.length - outs.length,
    runs,
    balls,
    fours,
    sixes,
    fifties: innings.filter((entry) => entry.runs >= 50).length,
    ducks: outs.filter((entry) => entry.runs === 0).length,
    highest,
    average: ratio(runs, outs.length),
    strikeRate: balls > 0 ? (runs / balls) * 100 : null,
    runsPerInnings: ratio(runs, innings.length),
    boundaryPercent: runs > 0 ? ((fours * 4 + sixes * 6) / runs) * 100 : null,
    dismissals,
  };
}

export function summariseBowling(spells: PaBowling[]): BowlingSummary {
  const balls = sum(spells, (entry) => entry.balls);
  const runs = sum(spells, (entry) => entry.runs);
  const wickets = sum(spells, (entry) => entry.wickets);
  const wides = sum(spells, (entry) => entry.wides);
  const noBalls = sum(spells, (entry) => entry.noBalls);
  const dotBalls = sum(spells, (entry) => entry.dotBalls);
  const best = spells.reduce<PaBowling | null>((top, entry) => (!top || entry.wickets > top.wickets || (entry.wickets === top.wickets && entry.runs < top.runs) ? entry : top), null);
  return {
    spells: spells.length,
    balls,
    maidens: sum(spells, (entry) => entry.maidens),
    runs,
    wickets,
    wides,
    noBalls,
    dotBalls,
    best,
    economy: balls > 0 ? (runs / balls) * 6 : null,
    average: ratio(runs, wickets),
    strikeRate: ratio(balls, wickets),
    dotPercent: balls > 0 ? (dotBalls / balls) * 100 : null,
    extrasPerOver: balls > 0 ? ((wides + noBalls) / balls) * 6 : null,
  };
}

/** Compares recent with overall; `higherIsBetter` false for economy. */
function trend(recent: number | null, overall: number | null, higherIsBetter: boolean): Trend | null {
  if (recent === null || overall === null || overall === 0) return null;
  const change = (recent - overall) / overall;
  if (Math.abs(change) < TREND_THRESHOLD) return 'flat';
  return change > 0 === higherIsBetter ? 'up' : 'down';
}

export function summarisePlayers(scoped: PlayerAnalyticsData): PlayerSummary[] {
  const byPlayer = <T extends { player: string }>(items: T[]) => {
    const grouped = new Map<string, T[]>();
    for (const item of items) grouped.set(item.player, [...(grouped.get(item.player) ?? []), item]);
    return grouped;
  };
  const appearances = byPlayer(scoped.appearances);
  const batting = byPlayer(scoped.batting);
  const bowling = byPlayer(scoped.bowling);
  const fielding = byPlayer(scoped.fielding);

  return scoped.players
    .filter((player) => appearances.has(player.key))
    .map((player) => {
      const innings = batting.get(player.key) ?? [];
      const spells = bowling.get(player.key) ?? [];
      const fieldingByMatch = fielding.get(player.key) ?? [];
      const recentInnings = innings.slice(-RECENT_COUNT);
      const recentSpells = spells.slice(-RECENT_COUNT);
      const battingSummary = summariseBatting(innings);
      const bowlingSummary = summariseBowling(spells);
      return {
        player,
        matches: new Set(appearances.get(player.key)!.map((entry) => entry.match)).size,
        batting: battingSummary,
        bowling: bowlingSummary,
        fielding: {
          catches: sum(fieldingByMatch, (entry) => entry.catches),
          runOuts: sum(fieldingByMatch, (entry) => entry.runOuts),
          stumpings: sum(fieldingByMatch, (entry) => entry.stumpings),
        },
        innings,
        spells,
        fieldingByMatch,
        battingTrend: innings.length > RECENT_COUNT ? trend(summariseBatting(recentInnings).runsPerInnings, battingSummary.runsPerInnings, true) : null,
        bowlingTrend: spells.length > RECENT_COUNT ? trend(summariseBowling(recentSpells).economy, bowlingSummary.economy, false) : null,
      };
    });
}

export function summarisePositions(scoped: PlayerAnalyticsData): PositionSummary[] {
  const names = new Map(scoped.players.map((player) => [player.key, player.name]));
  const positions: PositionSummary[] = [];
  for (let position = 1; position <= 11; position++) {
    const innings = scoped.batting.filter((entry) => entry.position === position);
    if (innings.length === 0) continue;
    const runs = sum(innings, (entry) => entry.runs);
    const balls = sum(innings, (entry) => entry.balls);
    const counts = new Map<string, number>();
    for (const entry of innings) counts.set(entry.player, (counts.get(entry.player) ?? 0) + 1);
    const regulars = [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || (names.get(a[0]) ?? a[0]).localeCompare(names.get(b[0]) ?? b[0]))
      .slice(0, 2)
      .map(([key, count]) => ({ name: names.get(key) ?? key, innings: count }));
    positions.push({
      position,
      innings: innings.length,
      runs,
      balls,
      outs: innings.filter((entry) => entry.out).length,
      runsPerInnings: runs / innings.length,
      strikeRate: balls > 0 ? (runs / balls) * 100 : null,
      regulars,
    });
  }
  return positions;
}

export function summarisePartnerships(scoped: PlayerAnalyticsData): PartnershipSummary[] {
  const result: PartnershipSummary[] = [];
  for (let wicket = 1; wicket <= 10; wicket++) {
    const stands = scoped.partnerships.filter((entry) => entry.wicket === wicket);
    if (stands.length === 0) continue;
    result.push({
      wicket,
      count: stands.length,
      average: sum(stands, (entry) => entry.runs) / stands.length,
      best: stands.reduce((top, entry) => (entry.runs > top.runs ? entry : top)),
    });
  }
  return result;
}

/** Grounds with at least one match in `matches`, most-played first (then by code). */
export function groundsPlayed(matches: PaMatch[]): string[] {
  const counts = new Map<string, number>();
  for (const match of matches) if (match.ground) counts.set(match.ground, (counts.get(match.ground) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([ground]) => ground);
}

/** Overs as cricket writes them: 20 balls -> "3.2". */
export function ballsToOvers(balls: number): string {
  return `${Math.floor(balls / 6)}${balls % 6 ? `.${balls % 6}` : ''}`;
}

export function dismissalLabel(type: string): string {
  const labels: Record<string, string> = {
    CAUGHT: 'Caught',
    BOWLED: 'Bowled',
    LBW: 'LBW',
    RUN_OUT: 'Run out',
    STUMPED: 'Stumped',
    RETIRED_OUT: 'Retired out',
    HIT_WICKET: 'Hit wicket',
  };
  return labels[type] ?? type.charAt(0) + type.slice(1).toLowerCase().replace(/_/g, ' ');
}
