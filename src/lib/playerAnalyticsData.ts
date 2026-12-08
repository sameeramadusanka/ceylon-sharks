// Build-time data for the admin panel's "Player stats" tab. Only import this
// from .astro frontmatter (it reads the repo with node:fs). It flattens every
// season's scorecards into per-match batting, bowling, fielding and partnership
// records for our players; playerAnalytics.ts aggregates them in the browser.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import team from '../data/team.json';
import type { PaBatting, PaBowling, PaFielding, PaMatch, PaPartnership, PaPlayer, PlayerAnalyticsData } from './playerAnalytics';

type Dismissal = { type?: string | null; fielder?: string | null; bowler?: string | null } | null;
type Batter = { player: string; dismissal?: Dismissal; runs?: number; balls?: number; fours?: number; sixes?: number };
type Bowler = { player: string; overs?: string | number; maidens?: number; runs?: number; wickets?: number; wides?: number; noBalls?: number; dotBalls?: number };
type FallOfWicket = { wicketNumber?: number; score?: number; over?: string | number };
type Innings = { team: string; score?: { runs?: number; wickets?: number; overs?: string | number }; batting?: Batter[]; bowling?: Bowler[]; fallOfWickets?: FallOfWicket[] };
type ScoreCard = { match?: { date?: string; teams?: { home?: { name?: string }; away?: { name?: string } } }; innings?: Innings[] };
type SquadFile = { season?: { players?: { id: number; name: string }[] } };
type ScheduleFile = { season?: { name?: string }; matches?: { series?: string; division?: string; date?: string; ground?: string }[] };

const scoreCardPattern = /__MATCH-\d+__(\d{4}-\d{2}-\d{2})\.json$/;
const squadPattern = /__PLAYERS__\d{4}\.json$/;
const MONTHS = ['JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE', 'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'];

const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;
const keyOf = (name?: string | null) => (name ?? '').trim().toLowerCase();
const num = (value: unknown) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};
const oversToBalls = (overs: unknown) => {
  const [whole, part] = String(overs ?? '0').split('.');
  return num(whole) * 6 + num(part);
};
// Not counted as a dismissal for averages, same as on a printed scorecard.
const NOT_OUT_TYPES = new Set(['NOT_OUT', 'RETIRED_HURT']);

export function seasonOrder(season: string): number {
  const [year, ...rest] = season.split('_');
  return Number(year) * 100 + MONTHS.findIndex((name) => rest.includes(name)) + 1;
}

/** True when the innings' last wicket fell on its final ball, so the next batter never walked out. */
function lastWicketOnLastBall(innings: Innings): boolean {
  const fall = innings.fallOfWickets ?? [];
  if (fall.length === 0) return false;
  return Math.max(...fall.map((wicket) => oversToBalls(wicket.over))) >= oversToBalls(innings.score?.overs);
}

/**
 * How many of the listed batters actually batted - the same rule as the public scorecard's
 * battersWhoBatted() in ScorecardModal.tsx: one per wicket, plus any retired hurt, plus the two
 * at the crease (one if the last wicket fell on the final ball); anyone dismissed or who faced
 * a ball always counts.
 */
function battedCount(innings: Innings): number {
  const batting = innings.batting ?? [];
  const retiredHurt = batting.filter((batter) => batter.dismissal?.type === 'RETIRED_HURT').length;
  const atCrease = num(innings.score?.wickets) + retiredHurt + (lastWicketOnLastBall(innings) ? 1 : 2);
  const lastWithEvidence = batting.reduce((last, batter, index) => ((batter.dismissal?.type && batter.dismissal.type !== 'NOT_OUT') || num(batter.balls) > 0 ? index + 1 : last), 0);
  return Math.min(batting.length, Math.max(atCrease, lastWithEvidence));
}

/**
 * The XI member a scorecard's fielder name means. Some scorecards shorten it to first name plus
 * surname initial ("Hasanka C"), so that form matches when exactly one player in the XI fits.
 * Anyone else (e.g. a substitute fielder) gets no credit.
 */
function resolveFielder(name: string | null | undefined, xi: Set<string>): string | null {
  const key = keyOf(name);
  if (!key) return null;
  if (xi.has(key)) return key;
  const [first, ...rest] = key.split(/\s+/);
  const initial = rest.join(' ');
  if (!/^[a-z]\.?$/.test(initial)) return null;
  const matches = [...xi].filter((member) => {
    const [memberFirst, ...memberRest] = member.split(/\s+/);
    return memberFirst === first && memberRest.join(' ').startsWith(initial[0]);
  });
  return matches.length === 1 ? matches[0] : null;
}

/**
 * `${season}/${date}` -> ground code, from public/upcoming_schedules. Scorecards don't record
 * the ground, but each season has at most one match a day, so season and date find it.
 */
function scheduledGrounds(root: string): Map<string, string> {
  const folder = join(root, 'public/upcoming_schedules');
  const grounds = new Map<string, string>();
  if (!existsSync(folder)) return grounds;
  for (const file of readdirSync(folder).filter((name) => name.endsWith('.json'))) {
    const schedule = readJson<ScheduleFile>(join(folder, file));
    for (const match of schedule.matches ?? []) {
      const season = match.series || match.division || schedule.season?.name;
      const ground = match.ground?.trim().toUpperCase();
      if (season && match.date && ground) grounds.set(`${season}/${match.date}`, ground);
    }
  }
  return grounds;
}

export function loadPlayerAnalyticsData(root = process.cwd()): PlayerAnalyticsData {
  const scoreCardRoot = join(root, 'public/score_cards');
  const playersRoot = join(root, 'public/players');
  const club = keyOf(team.name);
  const grounds = scheduledGrounds(root);

  const listDirs = (dir: string) => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name) : []);

  // Names from the squad files, the newest season's spelling winning.
  const players = new Map<string, PaPlayer>();
  for (const season of listDirs(playersRoot).sort((a, b) => seasonOrder(b) - seasonOrder(a))) {
    const file = readdirSync(join(playersRoot, season)).find((name) => squadPattern.test(name));
    if (!file) continue;
    for (const player of readJson<SquadFile>(join(playersRoot, season, file)).season?.players ?? []) {
      if (!players.has(keyOf(player.name))) players.set(keyOf(player.name), { key: keyOf(player.name), name: player.name.trim() });
    }
  }
  const ensurePlayer = (name: string) => {
    const key = keyOf(name);
    if (!players.has(key)) players.set(key, { key, name: name.trim() });
    return key;
  };

  const matches: PaMatch[] = [];
  const appearances: PlayerAnalyticsData['appearances'] = [];
  const batting: PaBatting[] = [];
  const bowling: PaBowling[] = [];
  const fielding: PaFielding[] = [];
  const partnerships: PaPartnership[] = [];

  for (const season of listDirs(scoreCardRoot)) {
    for (const file of readdirSync(join(scoreCardRoot, season))) {
      const dateMatch = scoreCardPattern.exec(file);
      if (!dateMatch) continue;
      const card = readJson<ScoreCard>(join(scoreCardRoot, season, file));
      const innings = card.innings ?? [];
      const ours = innings.filter((inn) => keyOf(inn.team) === club);
      const theirs = innings.filter((inn) => keyOf(inn.team) !== club);
      // Abandoned matches have empty innings: nothing to analyse.
      if (!ours.some((inn) => (inn.batting ?? []).length > 0)) continue;

      const date = card.match?.date ?? dateMatch[1];
      const match = `${season}/${date}`;
      const teams = [card.match?.teams?.home?.name, card.match?.teams?.away?.name];
      const opponent = teams.find((name) => name && keyOf(name) !== club) ?? theirs[0]?.team ?? 'Unknown';
      matches.push({ key: match, season, date, opponent, ground: grounds.get(match) ?? null });

      const xi = new Set<string>();
      for (const inn of ours) {
        const list = inn.batting ?? [];
        list.forEach((batter) => xi.add(ensurePlayer(batter.player)));
        list.slice(0, battedCount(inn)).forEach((batter, index) => {
          const type = batter.dismissal?.type || 'NOT_OUT';
          batting.push({
            match,
            player: keyOf(batter.player),
            position: index + 1,
            runs: num(batter.runs),
            balls: num(batter.balls),
            fours: num(batter.fours),
            sixes: num(batter.sixes),
            out: !NOT_OUT_TYPES.has(type),
            dismissal: type,
          });
        });

        const fall = [...(inn.fallOfWickets ?? [])].sort((a, b) => num(a.wicketNumber) - num(b.wicketNumber));
        let previous = 0;
        fall.forEach((wicket, index) => {
          partnerships.push({ match, wicket: index + 1, runs: num(wicket.score) - previous, unbroken: false });
          previous = num(wicket.score);
        });
        if (fall.length < 10 && !lastWicketOnLastBall(inn)) partnerships.push({ match, wicket: fall.length + 1, runs: num(inn.score?.runs) - previous, unbroken: true });
      }

      for (const inn of theirs) {
        for (const bowler of inn.bowling ?? []) {
          const balls = oversToBalls(bowler.overs);
          if (balls === 0) continue;
          const key = ensurePlayer(bowler.player);
          xi.add(key);
          bowling.push({
            match,
            player: key,
            balls,
            maidens: num(bowler.maidens),
            runs: num(bowler.runs),
            wickets: num(bowler.wickets),
            wides: num(bowler.wides),
            noBalls: num(bowler.noBalls),
            dotBalls: num(bowler.dotBalls),
          });
        }
      }

      // Fielding: only our own XI gets credit (the XI is complete now that batters and bowlers are in).
      const field = new Map<string, PaFielding>();
      const credit = (name: string | null | undefined, kind: 'catches' | 'runOuts' | 'stumpings') => {
        const key = resolveFielder(name, xi);
        if (!key) return;
        const entry = field.get(key) ?? { match, player: key, catches: 0, runOuts: 0, stumpings: 0 };
        entry[kind]++;
        field.set(key, entry);
      };
      for (const inn of theirs) {
        for (const batter of inn.batting ?? []) {
          const dismissal = batter.dismissal;
          if (dismissal?.type === 'CAUGHT') credit(dismissal.fielder, 'catches');
          else if (dismissal?.type === 'STUMPED') credit(dismissal.fielder, 'stumpings');
          // Run-outs sometimes record the fielder in the "bowler" slot (as in playerOfTheWeekAdminData.ts).
          else if (dismissal?.type === 'RUN_OUT') credit(dismissal.fielder || dismissal.bowler, 'runOuts');
        }
      }
      fielding.push(...field.values());
      for (const player of xi) appearances.push({ match, player });
    }
  }

  matches.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const seasons = [...new Set(matches.map((match) => match.season))].sort((a, b) => seasonOrder(b) - seasonOrder(a));
  const appeared = new Set(appearances.map((entry) => entry.player));

  return {
    seasons,
    matches,
    players: [...players.values()].filter((player) => appeared.has(player.key)).sort((a, b) => a.name.localeCompare(b.name)),
    appearances,
    batting,
    bowling,
    fielding,
    partnerships,
  };
}
