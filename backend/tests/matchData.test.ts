import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { detectKind, NEW_SEASON_NAME, parseScorecardName, planUploads, resultText, type ResultsFile, type ScheduleFile, type SeasonState, type StatsFile } from '../src/uploads/matchData.js';

// Real files from the site as sample uploads (scorecards and stats look the same coming from the extension).
const SEASON = '2026_SEPTEMBER_SUPREME_DIVISION';
const site = (path: string) => JSON.parse(readFileSync(fileURLToPath(new URL(`../../public/${path}`, import.meta.url)), 'utf8'));
const MATCH_9 = site(`score_cards/${SEASON}/${SEASON}__MATCH-9__2026-11-28.json`);
const BOWLING = site(`season_statistics/${SEASON}/${SEASON}__BOWLING__2026.json`) as StatsFile;
const RESULTS = site(`season_results/${SEASON}/${SEASON}__RESULTS__2026.json`) as ResultsFile;
const SCHEDULE = site(`upcoming_schedules/${SEASON}__SCHEDULE__2026.json`) as ScheduleFile;
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));

/** A scorecard for another date, as the extension exports it (match.id is CricClubs' number). */
function scorecard(date: string, opponent = 'Lightning Hawks') {
  const card = clone(MATCH_9);
  card.match.id = '4123456';
  card.match.date = date;
  card.match.teams.home.name = opponent;
  card.innings[0].team = opponent;
  card.innings[1].opponent = opponent;
  card.match.result = { winner: 'Ceylon Sharks', resultType: 'WON', margin: { type: 'WICKETS', value: 6 }, summary: 'Ceylon Sharks won by 6 wickets' };
  delete card.matchSummary;
  return card;
}

function state(overrides: Partial<SeasonState> = {}): SeasonState {
  // The season as it stood before Match 9: results stop at 8. (Only earlier matches are kept, so
  // matches played after it, which the real results file gains over time, can't shift the numbering.)
  const results = clone(RESULTS);
  results.season.matches = results.season.matches.filter((entry) => entry.id < 9);
  return {
    schedule: { path: `public/upcoming_schedules/${SEASON}__SCHEDULE__2026.json`, json: clone(SCHEDULE) },
    results: { path: `public/season_results/${SEASON}/${SEASON}__RESULTS__2026.json`, json: results },
    scorecards: [1, 2, 3, 5, 6, 7, 8].map((number) => ({ path: `public/score_cards/${SEASON}/x__MATCH-${number}__d.json`, number, date: results.season.matches.find((entry) => entry.id === number)!.date })),
    stats: { BOWLING: { path: `public/season_statistics/${SEASON}/${SEASON}__BOWLING__2026.json`, json: clone(BOWLING) } },
    squad: ['Nuwan Sanjeewa', 'Hasitha De Silva', 'Sampath Basnagoda', 'Thameera Muthukumarana'],
    ...overrides,
  };
}

const plan = (files: { name: string; content: unknown }[], seasonState = state(), fixtureChoices?: Record<string, string>) =>
  planUploads({ season: SEASON, files, fixtureChoices, today: '2026-11-29' }, seasonState);

describe('recognising files', () => {
  it('tells schedules, scorecards and stats apart by their contents', () => {
    expect(detectKind(MATCH_9)).toBe('scorecard');
    expect(detectKind(BOWLING)).toBe('stats');
    expect(detectKind(SCHEDULE)).toBe('schedule');
    expect(detectKind({ hello: 'world' })).toBeNull();
    expect(detectKind([1, 2])).toBeNull();
  });

  it('reads match numbers from scorecard names and checks new season names', () => {
    expect(parseScorecardName(`${SEASON}__MATCH-12__2026-08-08.json`)).toEqual({ number: 12, date: '2026-08-08' });
    expect(parseScorecardName('notes.json')).toBeNull();
    expect(NEW_SEASON_NAME.test('2027_JANUARY_SUPREME_DIVISION')).toBe(true);
    expect(NEW_SEASON_NAME.test('2027_T1_SUPREME')).toBe(false);
    expect(NEW_SEASON_NAME.test('2027_january_supreme')).toBe(false);
  });
});

describe('scorecards', () => {
  it('saves under the site name, numbers it after the last match and adds the results line', () => {
    const result = plan([{ name: 'Ceylon_Sharks_vs_Cool_Stars_2026-11-28.json', content: MATCH_9 }]);
    expect(result.ok).toBe(true);
    const [item] = result.items;
    expect(item).toMatchObject({ kind: 'scorecard', savedAs: `public/score_cards/${SEASON}/${SEASON}__MATCH-9__2026-11-28.json`, fixtureKey: '2026-11-28|Ceylon Sharks|Cool Stars', error: null });
    expect(item.description).toBe('Match 9 · 28 Nov 2026 vs Cool Stars · Cool Stars won by 49 Runs');

    const results = result.files.find((file) => file.path.endsWith('__RESULTS__2026.json'))!.json as ResultsFile;
    expect(results.season.matches.at(-1)).toEqual({ id: 9, format: 'League', date: '2026-11-28', teamOne: 'Ceylon Sharks', teamTwo: 'Cool Stars', result: 'Cool Stars won by 49 Runs', scoreSummary: 'Ceylon Sharks: 81/9(15)Cool Stars: 130/7(15)' });
    // Same line as the one written by hand for Match 9.
    expect(results.season.matches.at(-1)).toEqual(RESULTS.season.matches.find((entry) => entry.id === 9));
    expect(result.summary).toEqual(['Scorecard: Match 9 vs Cool Stars on 28 Nov 2026 (Cool Stars won by 49 Runs)']);
  });

  it("sets match.id the way the site's files have it and fills a missing winner line", () => {
    const result = plan([{ name: 'card.json', content: scorecard('2026-11-21') }]);
    const card = result.files[0].json as { match: { id: string }; matchSummary: { winner: string; margin: string } };
    expect(card.match.id).toBe('2026 SEPTEMBER SUPREME DIVISION');
    expect(card.matchSummary).toEqual({ winner: 'Ceylon Sharks', margin: '6 wickets' });
  });

  it('keeps the number a played date already has, replacing its file', () => {
    const result = plan([{ name: 'redo.json', content: scorecard('2026-11-21') }]);
    expect(result.items[0].savedAs).toBe(`public/score_cards/${SEASON}/${SEASON}__MATCH-7__2026-11-21.json`);
    expect(result.items[0].description).toContain('(replaces the current scorecard)');
    expect(result.deletePaths).toEqual([`public/score_cards/${SEASON}/x__MATCH-7__d.json`]);
  });

  it('uses the results line number for an abandoned match that gets a scorecard', () => {
    const result = plan([{ name: 'late.json', content: scorecard('2026-10-17', 'Gillies') }]);
    expect(result.items[0].savedAs).toContain('__MATCH-4__2026-10-17.json');
  });

  it('numbers several scorecards in date order, and refuses two for one date', () => {
    const result = plan([
      { name: 'b.json', content: scorecard('2026-12-12', 'Royal Strikers') },
      { name: 'a.json', content: MATCH_9 },
      { name: 'c.json', content: scorecard('2026-12-12', 'Royal Strikers') },
    ]);
    expect(result.items[1].savedAs).toContain('__MATCH-9__');
    expect(result.items[0].savedAs).toContain('__MATCH-10__');
    expect(result.items[2].error).toContain('already a scorecard for 12 Dec 2026');
    expect(result.ok).toBe(false);
  });

  it("asks which match when the scorecard isn't in the schedule, and accepts the captain's choice", () => {
    const unmatched = plan([{ name: 'friendly.json', content: scorecard('2026-12-01', 'Somebody Else') }]);
    expect(unmatched.items[0].fixtureKey).toBeNull();
    expect(unmatched.items[0].warnings[0]).toContain('Pick the match');
    expect(unmatched.fixtures.map((fixture) => fixture.date)).toContain('2026-12-05');

    const chosen = plan([{ name: 'friendly.json', content: scorecard('2026-12-01', 'Somebody Else') }], state(), { 0: '2026-12-05|Sengkang Tigers|Ceylon Sharks' });
    expect(chosen.items[0].fixtureKey).toBe('2026-12-05|Sengkang Tigers|Ceylon Sharks');
    expect(chosen.items[0].warnings.join(' ')).toContain('dated 1 Dec 2026 but that fixture is on 5 Dec 2026');

    expect(plan([{ name: 'x.json', content: scorecard('2026-12-01') }], state(), { 0: 'gone|a|b' }).items[0].error).toContain('no longer in the schedule');
  });

  it("refuses a match Ceylon Sharks didn't play", () => {
    const other = scorecard('2026-12-01');
    other.match.teams.away.name = 'Cool Blue';
    expect(plan([{ name: 'x.json', content: other }]).items[0].error).toContain("didn't play");
  });

  it('starts a results file for a new season', () => {
    const empty: SeasonState = { schedule: null, results: null, scorecards: [], stats: {}, squad: null };
    const result = planUploads({ season: '2027_JANUARY_SUPREME_DIVISION', files: [{ name: 'c.json', content: MATCH_9 }], today: '2026-11-29' }, empty);
    expect(result.items[0].savedAs).toBe('public/score_cards/2027_JANUARY_SUPREME_DIVISION/2027_JANUARY_SUPREME_DIVISION__MATCH-1__2026-11-28.json');
    const results = result.files.find((file) => file.path === 'public/season_results/2027_JANUARY_SUPREME_DIVISION/2027_JANUARY_SUPREME_DIVISION__RESULTS__2027.json')!.json as ResultsFile;
    expect(results.season).toMatchObject({ name: '2027_JANUARY_SUPREME_DIVISION', year: 2027, team: 'Ceylon Sharks' });
    expect(results.season.matches[0]).toMatchObject({ id: 1, teamOne: 'Cool Stars', teamTwo: 'Ceylon Sharks' });
    expect(result.items[0].warnings[0]).toContain('This season has no schedule yet');
  });

  it('words results like the existing files', () => {
    expect(resultText({ resultType: 'WON', winner: 'X', margin: { type: 'WICKETS', value: 1 }, summary: '' })).toBe('X won by 1 Wicket');
    expect(resultText({ resultType: 'TIE', winner: null, margin: null, summary: 'Match tied' })).toBe('Match tied');
  });
});

describe('stats', () => {
  it('saves under the site name and lists what changed per player', () => {
    const upload = clone(BOWLING);
    const nuwan = upload.season.players.find((player) => player.player === 'Nuwan Sanjeewa') as Record<string, unknown>;
    nuwan.wickets = 19;
    upload.season.name = '2026_T4_SAT_SUPREME';
    const result = plan([{ name: 'Ceylon_Sharks_bowling.json', content: upload }]);
    expect(result.items[0]).toMatchObject({ label: 'Bowling stats', savedAs: `public/season_statistics/${SEASON}/${SEASON}__BOWLING__2026.json`, error: null });
    expect(result.items[0].details).toContain('Nuwan Sanjeewa: wickets 17 → 19');
    expect(result.items[0].description).toBe('9 players, 1 changed');
    expect(result.items[0].warnings.join(' ')).toContain("Not in this season's squad");
  });

  it('reports an unchanged file and has nothing to publish', () => {
    const result = plan([{ name: 'same.json', content: clone(BOWLING) }]);
    expect(result.items[0].unchanged).toBe(true);
    expect(result.ok).toBe(false);
    expect(result.items[0].warnings.join(' ')).toContain('Nothing to publish');
  });

  it("refuses another team's stats, a second file of one type, and missing columns", () => {
    const other = clone(BOWLING);
    other.season.team = 'Cool Stars';
    expect(plan([{ name: 'x.json', content: other }]).items[0].error).toContain("Cool Stars's stats");

    const changed = clone(BOWLING);
    (changed.season.players[0] as Record<string, unknown>).wickets = 99;
    expect(plan([{ name: 'a.json', content: changed }, { name: 'b.json', content: changed }]).items[1].error).toContain('already a bowling stats file');

    const broken = clone(BOWLING);
    delete (broken.season.players[0] as Record<string, unknown>).wickets;
    expect(plan([{ name: 'x.json', content: broken }]).items[0].error).toContain('missing wickets');
  });
});

describe('schedules', () => {
  it('saves under the season name, fixing the season inside the file, and lists the changes', () => {
    const upload = clone(SCHEDULE);
    upload.season.name = 'Something else';
    upload.matches.push({ ...upload.matches[0], date: '2026-12-19', matchType: 'Semi Final', teamOne: 'Ceylon Sharks', teamTwo: 'Cool Stars', time: '2:15 PM' });
    upload.matches[9].ground = 'KRJ';
    upload.matches.splice(10, 1);
    const result = plan([{ name: 'schedule (1).json', content: upload }]);
    const item = result.items[0];
    expect(item.savedAs).toBe(`public/upcoming_schedules/${SEASON}__SCHEDULE__2026.json`);
    expect(item.description).toBe('11 matches: 1 added, 1 changed, 1 removed');
    expect(item.details).toEqual(expect.arrayContaining(['Added: Semi Final vs Cool Stars on 19 Dec 2026', 'Removed: League vs Royal Strikers on 12 Dec 2026']));
    expect(item.warnings.join(' ')).toContain('The file says season "Something else"');
    expect(item.warnings.join(' ')).toContain('upcoming match is removed');
    const saved = result.files[0].json as ScheduleFile;
    expect(saved.season).toMatchObject({ name: SEASON, division: SEASON, year: 2026 });
    expect(saved.matches.at(-1)).toMatchObject({ date: '2026-12-19', series: SEASON });
  });

  it('warns when a knockout added in the Schedule tab would be dropped', () => {
    const current = clone(SCHEDULE);
    current.matches.push({ ...current.matches[0], date: '2026-12-19', matchType: 'Final', teamOne: 'Ceylon Sharks', teamTwo: 'Cool Stars' });
    const result = plan([{ name: 's.json', content: clone(SCHEDULE) }], state({ schedule: { path: `public/upcoming_schedules/${SEASON}__SCHEDULE__2026.json`, json: current } }));
    expect(result.items[0].warnings.join(' ')).toContain('drops Final vs Cool Stars on 19 Dec 2026');
  });

  it('matches scorecards against the schedule uploaded with them', () => {
    const empty: SeasonState = { schedule: null, results: null, scorecards: [], stats: {}, squad: null };
    const schedule = clone(SCHEDULE);
    const result = planUploads({ season: '2027_JANUARY_SUPREME_DIVISION', files: [{ name: 'card.json', content: MATCH_9 }, { name: 'sched.json', content: schedule }], today: '2026-11-29' }, empty);
    expect(result.ok).toBe(true);
    expect(result.items[0].fixtureKey).toBe('2026-11-28|Ceylon Sharks|Cool Stars');
    expect(result.items[1].description).toBe('New schedule: 11 matches');
    expect(result.files.map((file) => file.path)).toEqual([
      'public/upcoming_schedules/2027_JANUARY_SUPREME_DIVISION__SCHEDULE__2027.json',
      'public/score_cards/2027_JANUARY_SUPREME_DIVISION/2027_JANUARY_SUPREME_DIVISION__MATCH-1__2026-11-28.json',
      'public/season_results/2027_JANUARY_SUPREME_DIVISION/2027_JANUARY_SUPREME_DIVISION__RESULTS__2027.json',
    ]);
  });

  it("refuses a schedule without Ceylon Sharks, a second schedule, and files it can't recognise", () => {
    const other = clone(SCHEDULE);
    other.matches = other.matches.map((match) => ({ ...match, teamOne: 'A', teamTwo: 'B' }));
    expect(plan([{ name: 'x.json', content: other }]).items[0].error).toContain('None of its matches involve');
    const changed = clone(SCHEDULE);
    changed.matches[10].time = '9:45 AM';
    expect(plan([{ name: 'a.json', content: changed }, { name: 'b.json', content: changed }]).items[1].error).toBe('Only one schedule per upload.');
    expect(plan([{ name: 'photo.json', content: { foo: 1 } }]).items[0].error).toContain("Couldn't tell what this is");
  });
});
