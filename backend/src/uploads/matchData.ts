import { z } from 'zod';

// Admin "Uploads" tab: schedules, scorecards and team stats uploaded as JSON
// (e.g. exported by the CricClubs Results Reader extension) for one season,
// checked and then published as ONE commit. Files may be named anything:
// each is recognised from its contents and saved under the name the site's
// build expects (src/pages/index.astro), because a misnamed file is silently
// left off the site. Everything here is pure so it's easy to test; the
// handler (handlers/adminUploads.ts) loads the season's current files from
// GitHub and commits the result.

export const CLUB_NAME = 'Ceylon Sharks';
export const MAX_FILES = 20;
export const MAX_FILE_CHARS = 1_000_000;

const MONTHS = ['JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE', 'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'];
/** Any season folder name the site already uses, e.g. 2026_SEPTEMBER_SUPREME_DIVISION. */
export const SEASON_NAME = /^\d{4}_[A-Z0-9]+(?:_[A-Z0-9]+)*$/;
/** A new season must also carry its month, which the site sorts seasons by. */
export const NEW_SEASON_NAME = new RegExp(`^\\d{4}_(?:${MONTHS.join('|')})_[A-Z0-9]+(?:_[A-Z0-9]+)*$`);

export const STAT_TYPES = ['BATTING', 'BOWLING', 'FIELDING'] as const;
export type StatType = (typeof STAT_TYPES)[number];

export const seasonYear = (season: string) => Number(season.slice(0, 4));

export const paths = {
  schedule: (season: string) => `public/upcoming_schedules/${season}__SCHEDULE__${seasonYear(season)}.json`,
  results: (season: string) => `public/season_results/${season}/${season}__RESULTS__${seasonYear(season)}.json`,
  scorecard: (season: string, number: number, date: string) => `public/score_cards/${season}/${season}__MATCH-${number}__${date}.json`,
  stats: (season: string, type: StatType) => `public/season_statistics/${season}/${season}__${type}__${seasonYear(season)}.json`,
};

/* ------------------------------------------------------------------ */
/* File shapes                                                         */
/* ------------------------------------------------------------------ */

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be a YYYY-MM-DD date');
const Count = z.number().finite().min(0);

const ScheduleMatchSchema = z
  .object({ date: IsoDate, time: z.string(), teamOne: z.string().min(1), teamTwo: z.string().min(1), ground: z.string(), matchType: z.string().min(1), status: z.string() })
  .loose();
const ScheduleSchema = z.object({ season: z.object({ name: z.string() }).loose(), matches: z.array(ScheduleMatchSchema).min(1, 'has no matches') }).loose();

const Dismissal = z.object({ type: z.string(), fielder: z.string().nullable(), bowler: z.string().nullable() }).loose().nullable();
const InningsSchema = z
  .object({
    team: z.string().min(1),
    score: z.object({ runs: Count, wickets: Count, overs: z.union([z.string(), z.number()]) }).loose(),
    batting: z.array(z.object({ player: z.string().min(1), dismissal: Dismissal, runs: Count, balls: Count }).loose()),
    bowling: z.array(z.object({ player: z.string().min(1), overs: z.union([z.string(), z.number()]), runs: Count, wickets: Count }).loose()),
  })
  .loose();
const ScorecardSchema = z
  .object({
    match: z
      .object({
        competition: z.string().optional(),
        date: IsoDate,
        teams: z.object({ home: z.object({ name: z.string().min(1) }).loose(), away: z.object({ name: z.string().min(1) }).loose() }).loose(),
        result: z
          .object({
            winner: z.string().nullable().optional(),
            resultType: z.string(),
            margin: z.object({ type: z.enum(['RUNS', 'WICKETS']), value: Count }).nullable().optional(),
            summary: z.string(),
          })
          .loose(),
      })
      .loose(),
    innings: z.array(InningsSchema).min(1, 'has no innings').max(2),
    matchSummary: z.object({}).loose().optional(),
  })
  .loose();

const PLAYER_FIELDS: Record<StatType, readonly string[]> = {
  BATTING: ['matches', 'innings', 'runs', 'balls'],
  BOWLING: ['matches', 'overs', 'runsConceded', 'wickets'],
  FIELDING: ['catches', 'stumpings', 'totalDismissals'],
};
const StatsSchema = z
  .object({
    season: z
      .object({
        name: z.string(),
        team: z.string().optional(),
        statisticsType: z.enum(STAT_TYPES),
        players: z.array(z.object({ rank: Count, player: z.string().min(1) }).loose()),
      })
      .loose(),
  })
  .loose();

export type ScheduleMatch = z.infer<typeof ScheduleMatchSchema>;
export type ScheduleFile = z.infer<typeof ScheduleSchema>;
export type ScorecardFile = z.infer<typeof ScorecardSchema>;
export type StatsFile = z.infer<typeof StatsSchema>;

export interface ResultEntry {
  id: number;
  format: string;
  date: string;
  teamOne: string;
  teamTwo: string;
  result: string;
  scoreSummary: string;
  [field: string]: unknown;
}
export interface ResultsFile {
  season: { name: string; division?: string; year?: number; team?: string; matches: ResultEntry[]; [field: string]: unknown };
  [field: string]: unknown;
}

export type UploadKind = 'schedule' | 'scorecard' | 'stats';

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Recognises a file from its contents (never its name). */
export function detectKind(content: unknown): UploadKind | null {
  if (!isObject(content)) return null;
  if (isObject(content.match) && Array.isArray(content.innings)) return 'scorecard';
  if (isObject(content.season) && 'statisticsType' in content.season) return 'stats';
  if (Array.isArray(content.matches) && isObject(content.season)) return 'schedule';
  return null;
}

function issueText(error: z.ZodError): string {
  const issue = error.issues[0];
  if (!issue) return 'unknown problem';
  const where = issue.path.length ? issue.path.join('.') : 'file';
  return `${where} ${issue.message}`;
}

/* ------------------------------------------------------------------ */
/* Current state of the season (loaded by the handler)                 */
/* ------------------------------------------------------------------ */

export interface ExistingFile<T> {
  path: string;
  json: T;
}

export interface ScorecardOnSite {
  path: string;
  number: number;
  date: string;
}

export interface SeasonState {
  schedule: ExistingFile<ScheduleFile> | null;
  results: ExistingFile<ResultsFile> | null;
  scorecards: ScorecardOnSite[];
  stats: Partial<Record<StatType, ExistingFile<StatsFile>>>;
  /** Player names in the season's squad file; null when the season has none. */
  squad: string[] | null;
}

/** "2026_SEPTEMBER_SUPREME_DIVISION__MATCH-9__2026-11-28.json" (also the legacy two-part form) -> number and date. */
export function parseScorecardName(name: string): { number: number; date: string } | null {
  const match = name.match(/__MATCH-(\d+)__(\d{4}-\d{2}-\d{2})\.json$/);
  return match ? { number: Number(match[1]), date: match[2] } : null;
}

/* ------------------------------------------------------------------ */
/* Planning                                                            */
/* ------------------------------------------------------------------ */

export interface UploadInput {
  name: string;
  content: unknown;
}

export interface FixtureOption {
  key: string;
  date: string;
  time: string;
  opponent: string;
  format: string;
  teamOne: string;
  teamTwo: string;
}

/** What one uploaded file will do. */
export interface ItemPlan {
  index: number;
  fileName: string;
  kind: UploadKind | null;
  /** e.g. "Scorecard", "Bowling stats". */
  label: string;
  /** Where it will be saved, e.g. public/score_cards/.../..__MATCH-9__2026-11-28.json. */
  savedAs: string | null;
  description: string;
  /** Per-player or per-match details, e.g. "Nuwan Sanjeewa: wickets 17 → 19". */
  details: string[];
  warnings: string[];
  error: string | null;
  /** Scorecards: the fixture it was matched to (key), or null when it isn't in the schedule. */
  fixtureKey?: string | null;
  unchanged?: boolean;
}

export interface UploadPlan {
  items: ItemPlan[];
  /** Fixtures a scorecard can be matched to (the uploaded schedule if there is one, else the season's). */
  fixtures: FixtureOption[];
  files: { path: string; json: unknown }[];
  deletePaths: string[];
  /** One line per change, for the commit message and the email. */
  summary: string[];
  ok: boolean;
}

export interface PlanRequest {
  season: string;
  files: UploadInput[];
  /** File index -> fixture key a scorecard belongs to, or "none" when it isn't in the schedule. */
  fixtureChoices?: Record<string, string>;
  /** YYYY-MM-DD, to tell upcoming fixtures from played ones. */
  today: string;
}

const lower = (value: string) => value.trim().toLowerCase();
const sameName = (a: string, b: string) => lower(a) === lower(b);
const opponentOf = (teamOne: string, teamTwo: string) => (sameName(teamOne, CLUB_NAME) ? teamTwo : teamOne);
export const fixtureKey = (match: { date: string; teamOne: string; teamTwo: string }) => `${match.date}|${match.teamOne}|${match.teamTwo}`;

function toFixture(match: ScheduleMatch): FixtureOption {
  return { key: fixtureKey(match), date: match.date, time: match.time, opponent: opponentOf(match.teamOne, match.teamTwo), format: match.matchType, teamOne: match.teamOne, teamTwo: match.teamTwo };
}

/** "28 Nov 2026" */
export function shortDate(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  if (!year || !month || !day) return date;
  return `${day} ${MONTHS[month - 1].slice(0, 1)}${MONTHS[month - 1].slice(1, 3).toLowerCase()} ${year}`;
}

/** Same data, ignoring key order and formatting. */
function sameJson(a: unknown, b: unknown): boolean {
  const canonical = (value: unknown): unknown =>
    Array.isArray(value) ? value.map(canonical) : isObject(value) ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])])) : value;
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}

function emptyItem(index: number, file: UploadInput, kind: UploadKind | null, label: string): ItemPlan {
  return { index, fileName: file.name, kind, label, savedAs: null, description: '', details: [], warnings: [], error: null };
}

const minutesOf = (time: string) => {
  const parsed = time.trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
  if (!parsed) return 24 * 60;
  return ((Number(parsed[1]) % 12) + (parsed[3]?.toUpperCase() === 'PM' ? 12 : 0)) * 60 + Number(parsed[2]);
};

/* ---- schedule ---- */

function planSchedule(item: ItemPlan, content: unknown, season: string, state: SeasonState, today: string): ScheduleFile | null {
  const parsed = ScheduleSchema.safeParse(content);
  if (!parsed.success) {
    item.error = `Not a valid schedule: ${issueText(parsed.error)}`;
    return null;
  }
  const uploaded = parsed.data;
  if (!uploaded.matches.some((match) => sameName(match.teamOne, CLUB_NAME) || sameName(match.teamTwo, CLUB_NAME))) {
    item.error = `None of its matches involve ${CLUB_NAME}. Is it the right team's schedule?`;
    return null;
  }
  if (uploaded.season.name && uploaded.season.name !== season) item.warnings.push(`The file says season "${uploaded.season.name}"; it will be saved as ${season}.`);

  // The availability emails build each match's ID from season.name, so it must be the season folder's name.
  const matches = [...uploaded.matches]
    .map((match) => ({ ...match, series: season, division: season }))
    .sort((a, b) => a.date.localeCompare(b.date) || minutesOf(a.time) - minutesOf(b.time));
  const file: ScheduleFile = { ...uploaded, season: { ...uploaded.season, name: season, division: season, year: seasonYear(season) }, matches };

  item.savedAs = paths.schedule(season);
  const current = state.schedule?.json.matches ?? [];
  if (!state.schedule) {
    item.description = `New schedule: ${matches.length} matches`;
    return file;
  }

  // Compare fixture by fixture: same date and opponent is the same fixture.
  const byKey = (list: ScheduleMatch[]) => new Map(list.map((match) => [`${match.date}|${lower(opponentOf(match.teamOne, match.teamTwo))}`, match]));
  const before = byKey(current);
  const after = byKey(matches);
  const added = [...after.keys()].filter((key) => !before.has(key));
  const removed = [...before.keys()].filter((key) => !after.has(key));
  const changed = [...after.keys()].filter((key) => {
    const old = before.get(key);
    const now = after.get(key)!;
    return old && (old.time !== now.time || old.ground !== now.ground || old.matchType !== now.matchType);
  });
  const describe = (match: ScheduleMatch) => `${match.matchType} vs ${opponentOf(match.teamOne, match.teamTwo)} on ${shortDate(match.date)}`;
  for (const key of added) item.details.push(`Added: ${describe(after.get(key)!)}`);
  for (const key of changed) {
    const old = before.get(key)!;
    const now = after.get(key)!;
    const parts = [old.time !== now.time && `time ${old.time} → ${now.time}`, old.ground !== now.ground && `ground ${old.ground} → ${now.ground}`, old.matchType !== now.matchType && `format ${old.matchType} → ${now.matchType}`].filter(Boolean);
    item.details.push(`Changed: ${describe(now)} (${parts.join(', ')})`);
  }
  for (const key of removed) item.details.push(`Removed: ${describe(before.get(key)!)}`);

  const upcomingRemoved = removed.map((key) => before.get(key)!).filter((match) => match.date >= today);
  if (upcomingRemoved.length) {
    item.warnings.push(`${upcomingRemoved.length} upcoming match${upcomingRemoved.length === 1 ? ' is' : 'es are'} removed or moved to another date. If availability invitations already went out for ${upcomingRemoved.length === 1 ? 'it' : 'them'}, a moved match gets fresh invitations.`);
  }
  const knockoutsRemoved = removed.map((key) => before.get(key)!).filter((match) => !/^league$/i.test(match.matchType));
  if (knockoutsRemoved.length) item.warnings.push(`It drops ${knockoutsRemoved.map(describe).join(', ')}, which ${knockoutsRemoved.length === 1 ? 'was' : 'were'} probably added in the Schedule tab.`);

  if (sameJson(file, state.schedule.json)) {
    item.unchanged = true;
    item.description = `No changes (${matches.length} matches)`;
  } else {
    const counts = [added.length && `${added.length} added`, changed.length && `${changed.length} changed`, removed.length && `${removed.length} removed`].filter(Boolean);
    item.description = `${matches.length} matches${counts.length ? `: ${counts.join(', ')}` : ': details updated'}`;
  }
  return file;
}

/* ---- scorecards ---- */

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

/** The results-file line for a match, worded like the existing ones ("Cool Stars won by 49 Runs"). */
export function resultText(result: ScorecardFile['match']['result']): string {
  if (result.resultType === 'WON' && result.winner && result.margin) {
    const unit = result.margin.type === 'RUNS' ? 'Run' : 'Wicket';
    return `${result.winner} won by ${result.margin.value} ${unit}${result.margin.value === 1 ? '' : 's'}`;
  }
  return result.summary;
}

/** "Ceylon Sharks: 81/9(15)Cool Stars: 130/7(15)", in the fixture's team order. */
export function scoreSummary(card: ScorecardFile, teamOne: string, teamTwo: string): string {
  return [teamOne, teamTwo]
    .map((team) => {
      const innings = card.innings.find((entry) => sameName(entry.team, team));
      return innings ? `${team}: ${innings.score.runs}/${innings.score.wickets}(${innings.score.overs})` : '';
    })
    .join('');
}

/** The scorecard as the site's popup expects it (match.id as the existing files have it; no null winner/margin to upper-case). */
function normaliseScorecard(card: ScorecardFile, season: string): ScorecardFile {
  const competition = card.match.competition || season.replace(/_/g, ' ');
  const summary = isObject(card.matchSummary) ? card.matchSummary : {};
  const margin = card.match.result.margin;
  return {
    ...card,
    match: { ...card.match, id: competition, competition },
    matchSummary: {
      ...summary,
      winner: typeof summary.winner === 'string' ? summary.winner : (card.match.result.winner ?? ''),
      margin: typeof summary.margin === 'string' ? summary.margin : margin ? `${margin.value} ${margin.type === 'RUNS' ? 'run' : 'wicket'}${margin.value === 1 ? '' : 's'}` : '',
    },
  };
}

interface ScorecardWork {
  item: ItemPlan;
  card: ScorecardFile;
}

/* ---- stats ---- */

const STAT_LABEL: Record<StatType, string> = { BATTING: 'Batting stats', BOWLING: 'Bowling stats', FIELDING: 'Fielding stats' };
const STAT_COMPARE: Record<StatType, string[]> = {
  BATTING: ['matches', 'innings', 'runs', 'average', 'highestScore'],
  BOWLING: ['matches', 'overs', 'wickets', 'runsConceded', 'economy'],
  FIELDING: ['catches', 'wicketKeeperCatches', 'stumpings', 'directRunOuts', 'indirectRunOuts', 'totalDismissals'],
};
const FIELD_LABEL: Record<string, string> = { runsConceded: 'runs conceded', highestScore: 'highest score', wicketKeeperCatches: 'WK catches', directRunOuts: 'direct run outs', indirectRunOuts: 'indirect run outs', totalDismissals: 'total' };

function planStats(item: ItemPlan, content: unknown, season: string, state: SeasonState): { type: StatType; json: StatsFile } | null {
  const parsed = StatsSchema.safeParse(content);
  if (!parsed.success) {
    item.error = `Not valid stats: ${issueText(parsed.error)}`;
    return null;
  }
  const stats = parsed.data;
  const type = stats.season.statisticsType;
  item.label = STAT_LABEL[type];
  if (stats.season.team && !sameName(stats.season.team, CLUB_NAME)) {
    item.error = `These are ${stats.season.team}'s stats, not ${CLUB_NAME}'s.`;
    return null;
  }
  const missing = PLAYER_FIELDS[type].filter((field) => stats.season.players.some((player) => typeof (player as Record<string, unknown>)[field] !== 'number'));
  if (missing.length) {
    item.error = `Not valid ${type.toLowerCase()} stats: players are missing ${missing.join(', ')}`;
    return null;
  }
  const players = [...stats.season.players].sort((a, b) => (a.rank || 1e9) - (b.rank || 1e9));
  const json: StatsFile = { ...stats, season: { ...stats.season, team: stats.season.team ?? CLUB_NAME, players } };
  item.savedAs = paths.stats(season, type);

  if (state.squad) {
    const unknown = players.map((player) => player.player).filter((name) => !state.squad!.some((squadName) => sameName(squadName, name)));
    if (unknown.length) item.warnings.push(`Not in this season's squad, so the site can't show them on a player card: ${unknown.join(', ')}.`);
  } else {
    item.warnings.push("This season has no squad file yet, so the site can't show these stats on player cards until one is added.");
  }

  const current = state.stats[type];
  if (!current) {
    item.description = `${plural(players.length, 'player')} (new)`;
    return { type, json };
  }
  const before = new Map(current.json.season.players.map((player) => [lower(player.player), player as Record<string, unknown>]));
  let changedPlayers = 0;
  for (const player of players as Record<string, unknown>[]) {
    const name = player.player as string;
    const old = before.get(lower(name));
    before.delete(lower(name));
    if (!old) {
      item.details.push(`New: ${name}`);
      changedPlayers++;
      continue;
    }
    const changes = STAT_COMPARE[type].filter((field) => field in player && old[field] !== player[field]).map((field) => `${FIELD_LABEL[field] ?? field} ${old[field] ?? '–'} → ${player[field] ?? '–'}`);
    if (changes.length) {
      item.details.push(`${name}: ${changes.join(', ')}`);
      changedPlayers++;
    }
  }
  for (const old of before.values()) {
    item.details.push(`No longer listed: ${old.player as string}`);
    changedPlayers++;
  }
  item.unchanged = sameJson(json, current.json);
  item.description = item.unchanged ? `No changes (${plural(players.length, 'player')})` : `${plural(players.length, 'player')}, ${changedPlayers} changed`;
  return { type, json };
}

/* ---- the whole batch ---- */

export function planUploads(request: PlanRequest, state: SeasonState): UploadPlan {
  const { season, today } = request;
  const items: ItemPlan[] = [];
  const files: UploadPlan['files'] = [];
  const deletePaths = new Set<string>();
  const summary: string[] = [];

  let newSchedule: ScheduleFile | null = null;
  const scorecards: ScorecardWork[] = [];
  const statsSeen = new Set<StatType>();

  request.files.forEach((file, index) => {
    const kind = detectKind(file.content);
    const item = emptyItem(index, file, kind, kind === 'schedule' ? 'Schedule' : kind === 'scorecard' ? 'Scorecard' : kind === 'stats' ? 'Stats' : 'Unknown file');
    items.push(item);
    if (JSON.stringify(file.content ?? null).length > MAX_FILE_CHARS) {
      item.error = 'The file is too large (max 1 MB).';
      return;
    }
    if (!kind) {
      item.error = "Couldn't tell what this is. Upload a schedule, scorecard, or batting/bowling/fielding stats file from the extension.";
      return;
    }

    if (kind === 'schedule') {
      if (newSchedule || items.some((other) => other !== item && other.kind === 'schedule' && !other.error)) {
        item.error = 'Only one schedule per upload.';
        return;
      }
      newSchedule = planSchedule(item, file.content, season, state, today);
      if (newSchedule && !item.unchanged) {
        files.push({ path: paths.schedule(season), json: newSchedule });
        if (state.schedule && state.schedule.path !== paths.schedule(season)) deletePaths.add(state.schedule.path);
        summary.push(`Schedule: ${item.description}`);
      }
      return;
    }

    if (kind === 'stats') {
      const result = planStats(item, file.content, season, state);
      if (!result) return;
      if (statsSeen.has(result.type)) {
        item.error = `There's already a ${result.type.toLowerCase()} stats file in this upload.`;
        return;
      }
      statsSeen.add(result.type);
      if (!item.unchanged) {
        files.push({ path: paths.stats(season, result.type), json: result.json });
        const existing = state.stats[result.type];
        if (existing && existing.path !== paths.stats(season, result.type)) deletePaths.add(existing.path);
        summary.push(`${STAT_LABEL[result.type]}: ${item.description}`);
      }
      return;
    }

    const parsed = ScorecardSchema.safeParse(file.content);
    if (!parsed.success) {
      item.error = `Not a valid scorecard: ${issueText(parsed.error)}`;
      return;
    }
    const teams = [parsed.data.match.teams.home.name, parsed.data.match.teams.away.name];
    if (!teams.some((team) => sameName(team, CLUB_NAME))) {
      item.error = `${CLUB_NAME} didn't play in this match (${teams.join(' v ')}).`;
      return;
    }
    scorecards.push({ item, card: parsed.data });
  });

  // Fixtures come from the schedule in this upload if there is one, else the season's.
  const scheduleMatches = (newSchedule as ScheduleFile | null)?.matches ?? state.schedule?.json.matches ?? [];
  const fixtures = scheduleMatches.map(toFixture);

  if (scorecards.length) {
    const results: ResultsFile = state.results
      ? (JSON.parse(JSON.stringify(state.results.json)) as ResultsFile)
      : { season: { name: season, division: season, year: seasonYear(season), team: CLUB_NAME, matches: [] } };
    const descending = results.season.matches.length > 1 && results.season.matches[0].id > results.season.matches[results.season.matches.length - 1].id;
    const used = new Set<number>([...results.season.matches.map((entry) => entry.id), ...state.scorecards.map((card) => card.number)]);
    const dates = new Set<string>();
    let resultsChanged = false;

    for (const work of [...scorecards].sort((a, b) => a.card.match.date.localeCompare(b.card.match.date))) {
      const { item, card } = work;
      const date = card.match.date;
      const opponent = opponentOf(card.match.teams.home.name, card.match.teams.away.name);
      if (dates.has(date)) {
        item.error = `There's already a scorecard for ${shortDate(date)} in this upload.`;
        continue;
      }
      dates.add(date);

      // Which fixture it is: the captain's choice, else the same date and opponent, else the only match that day.
      const choice = request.fixtureChoices?.[String(item.index)];
      let fixture: FixtureOption | null = null;
      if (choice && choice !== 'none') {
        fixture = fixtures.find((option) => option.key === choice) ?? null;
        if (!fixture) {
          item.error = 'The chosen match is no longer in the schedule. Pick it again.';
          continue;
        }
      } else if (!choice) {
        const sameDay = fixtures.filter((option) => option.date === date);
        fixture = sameDay.find((option) => sameName(option.opponent, opponent)) ?? (sameDay.length === 1 ? sameDay[0] : null);
      }
      item.fixtureKey = fixture?.key ?? null;
      if (!fixture && fixtures.length === 0) item.warnings.push("This season has no schedule yet, so it's saved as a match that isn't in a schedule. Add the schedule in the same upload to link them.");
      else if (!fixture) item.warnings.push(choice === 'none' ? 'Saved as a match that is not in the schedule.' : `No match against ${opponent} on ${shortDate(date)} in the schedule. Pick the match it belongs to, or keep it as not in the schedule.`);
      else if (fixture.date !== date) item.warnings.push(`The scorecard is dated ${shortDate(date)} but that fixture is on ${shortDate(fixture.date)}. It's saved under the scorecard's date.`);
      else if (!sameName(fixture.opponent, opponent)) item.warnings.push(`The scorecard is against ${opponent} but that fixture is against ${fixture.opponent}.`);

      // Match number: the one this date already has (scorecard file, then results line), else the next free one.
      const onSite = state.scorecards.find((existing) => existing.date === date);
      const resultLine = results.season.matches.find((entry) => entry.date === date);
      const number = onSite?.number ?? resultLine?.id ?? Math.max(0, ...used) + 1;
      used.add(number);

      const path = paths.scorecard(season, number, date);
      const json = normaliseScorecard(card, season);
      item.savedAs = path;
      if (onSite && onSite.path !== path) deletePaths.add(onSite.path);

      const teamOne = fixture?.teamOne ?? card.match.teams.home.name;
      const teamTwo = fixture?.teamTwo ?? card.match.teams.away.name;
      const line: ResultEntry = { ...(resultLine ?? {}), id: number, format: fixture?.format ?? resultLine?.format ?? 'League', date, teamOne, teamTwo, result: resultText(card.match.result), scoreSummary: scoreSummary(card, teamOne, teamTwo) };
      if (resultLine) {
        if (!sameJson(resultLine, line)) {
          results.season.matches[results.season.matches.indexOf(resultLine)] = line;
          resultsChanged = true;
        }
      } else {
        results.season.matches.push(line);
        resultsChanged = true;
      }

      item.description = `Match ${number} · ${shortDate(date)} vs ${opponent} · ${line.result}${onSite ? ' (replaces the current scorecard)' : ''}`;
      files.push({ path, json });
      summary.push(`Scorecard: Match ${number} vs ${opponent} on ${shortDate(date)} (${line.result})`);
    }

    if (resultsChanged) {
      results.season.matches.sort((a, b) => (descending ? b.id - a.id : a.id - b.id));
      files.push({ path: paths.results(season), json: results });
      if (state.results && state.results.path !== paths.results(season)) deletePaths.add(state.results.path);
    }
  }

  const ok = items.length > 0 && items.every((item) => !item.error);
  if (ok && files.length === 0) {
    for (const item of items) item.warnings.push('Nothing to publish: these files match what is already on the site.');
  }
  return { items, fixtures, files, deletePaths: [...deletePaths], summary, ok: ok && files.length > 0 };
}
