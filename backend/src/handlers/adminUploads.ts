import type { APIGatewayProxyEventV2, APIGatewayProxyHandlerV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { z } from 'zod';
import { resolveAdminSession } from '../adminAuth.js';
import { canPublishPlayerOfTheWeek, loadConfig, loadPublishConfig } from '../config.js';
import { createGithubClient, GithubApiError, type DirectoryEntry, type GithubClient } from '../github/githubClient.js';
import { getGithubToken, resetGithubTokenCache } from '../github/githubToken.js';
import { logger } from '../logger.js';
import { createDocumentClient } from '../repositories/scheduledActionsRepository.js';
import {
  MAX_FILES,
  NEW_SEASON_NAME,
  parseScorecardName,
  planUploads,
  SEASON_NAME,
  STAT_TYPES,
  type ItemPlan,
  type ResultsFile,
  type ScheduleFile,
  type SeasonState,
  type StatsFile,
  type UploadPlan,
} from '../uploads/matchData.js';
import { startAsyncInvoke } from './notifyTrigger.js';

// Admin "Uploads" tab: schedules, scorecards and team stats as JSON files.
//   GET  /admin/uploads   the seasons files can be uploaded to
//   POST /admin/uploads   { action: "check" | "publish", season, newSeason, files, fixtures }
// "check" only reports what each file would do; "publish" re-checks and commits
// every file as ONE commit (one site deploy), then emails the captain,
// vice-captain and site owner once the site is live (notify-site-photos Lambda).
// See uploads/matchData.ts for how files are recognised, named and numbered.

const FileSchema = z.object({ name: z.string().trim().min(1).max(200), content: z.unknown() });
const RequestSchema = z.object({
  action: z.enum(['check', 'publish']),
  season: z.string().regex(SEASON_NAME, 'must look like 2027_JANUARY_SUPREME_DIVISION'),
  newSeason: z.boolean().default(false),
  files: z.array(FileSchema).min(1, 'add at least one file').max(MAX_FILES, `at most ${MAX_FILES} files per upload`),
  fixtures: z.record(z.string(), z.string().max(200)).optional(),
});

function jsonResponse(statusCode: number, body: unknown): APIGatewayProxyStructuredResultV2 {
  return { statusCode, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
}

function parseBody(event: APIGatewayProxyEventV2): { ok: true; value: unknown } | { ok: false } {
  try {
    const raw = event.isBase64Encoded && event.body ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
    return { ok: true, value: raw ? JSON.parse(raw) : undefined };
  } catch {
    return { ok: false };
  }
}

const seasonDirs = (entries: DirectoryEntry[]) => entries.filter((entry) => entry.type === 'dir' && SEASON_NAME.test(entry.name)).map((entry) => entry.name);
const SEASON_MONTHS = ['JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE', 'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'];

export function seasonsNewestFirst(seasons: string[]): string[] {
  const order = (season: string) => Number(season.slice(0, 4)) * 100 + Math.max(0, SEASON_MONTHS.indexOf(season.split('_')[1] ?? ''));
  return [...new Set(seasons)].sort((a, b) => order(b) - order(a) || a.localeCompare(b));
}

/** Every season with any data folder or a schedule file. */
async function listSeasons(github: GithubClient, branch: string): Promise<string[]> {
  const [players, results, scorecards, stats, schedules] = await Promise.all([
    github.listDirectory('public/players', branch),
    github.listDirectory('public/season_results', branch),
    github.listDirectory('public/score_cards', branch),
    github.listDirectory('public/season_statistics', branch),
    github.listDirectory('public/upcoming_schedules', branch),
  ]);
  const scheduleSeasons = schedules.map((entry) => entry.name.match(/^(.+?)__SCHEDULE__\d{4}\.json$/)?.[1]).filter((name): name is string => Boolean(name && SEASON_NAME.test(name)));
  return seasonsNewestFirst([...seasonDirs(players), ...seasonDirs(results), ...seasonDirs(scorecards), ...seasonDirs(stats), ...scheduleSeasons]);
}

async function readJson<T>(github: GithubClient, path: string, branch: string): Promise<T | null> {
  const text = await github.readTextFile(path, branch);
  if (!text) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

/** The season's current schedule, results, scorecards, stats and squad on the publish branch. */
async function loadSeason(github: GithubClient, branch: string, season: string): Promise<SeasonState> {
  const [schedules, results, scorecards, stats, squad] = await Promise.all([
    github.listDirectory('public/upcoming_schedules', branch),
    github.listDirectory(`public/season_results/${season}`, branch),
    github.listDirectory(`public/score_cards/${season}`, branch),
    github.listDirectory(`public/season_statistics/${season}`, branch),
    github.listDirectory(`public/players/${season}`, branch),
  ]);
  const json = (entry: DirectoryEntry | undefined) => (entry ? { path: entry.path, name: entry.name } : null);

  // The schedule file is the one whose season.name is this season (its file name usually says so too).
  let schedule: SeasonState['schedule'] = null;
  const scheduleFiles = schedules.filter((entry) => entry.type === 'file' && entry.name.endsWith('.json'));
  const ordered = [...scheduleFiles.filter((entry) => entry.name.startsWith(`${season}__`)), ...scheduleFiles.filter((entry) => !entry.name.startsWith(`${season}__`))];
  for (const entry of ordered) {
    const file = await readJson<ScheduleFile>(github, entry.path, branch);
    if (file?.season?.name === season && Array.isArray(file.matches)) {
      schedule = { path: entry.path, json: file };
      break;
    }
  }

  const resultsEntry = json(results.find((entry) => /__RESULTS__\d{4}\.json$/.test(entry.name)));
  const resultsFile = resultsEntry ? await readJson<ResultsFile>(github, resultsEntry.path, branch) : null;

  const statsState: SeasonState['stats'] = {};
  for (const type of STAT_TYPES) {
    const entry = stats.find((item) => new RegExp(`__${type}__\\d{4}\\.json$`).test(item.name));
    if (!entry) continue;
    const file = await readJson<StatsFile>(github, entry.path, branch);
    if (file?.season?.players) statsState[type] = { path: entry.path, json: file };
  }

  const squadEntry = squad.find((entry) => /__PLAYERS__\d{4}\.json$/.test(entry.name));
  const squadFile = squadEntry ? await readJson<{ season?: { players?: { name: string }[] } }>(github, squadEntry.path, branch) : null;

  return {
    schedule,
    results: resultsEntry && resultsFile?.season?.matches ? { path: resultsEntry.path, json: resultsFile } : null,
    scorecards: scorecards.flatMap((entry) => {
      const parsed = parseScorecardName(entry.name);
      return parsed ? [{ path: entry.path, ...parsed }] : [];
    }),
    stats: statsState,
    squad: squadFile?.season?.players?.map((player) => player.name) ?? null,
  };
}

/** Today's date in Singapore, to tell upcoming fixtures from played ones. */
function todayInClubTime(timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

function planResponse(plan: UploadPlan) {
  const items: ItemPlan[] = plan.items;
  return { items, fixtures: plan.fixtures, ready: plan.ok, summary: plan.summary };
}

export const handler: APIGatewayProxyHandlerV2 = async (event) => {
  try {
    const config = loadConfig();
    const docClient = createDocumentClient();
    const session = await resolveAdminSession(docClient, config.adminSessionsTable, event.headers.authorization ?? event.headers.Authorization);
    if (!session) return jsonResponse(401, { success: false, message: 'Sign in required' });
    if (!canPublishPlayerOfTheWeek(config, session.email)) {
      return jsonResponse(403, { success: false, message: 'Only the captain, vice-captain or site owner can upload match data' });
    }

    const publishConfig = loadPublishConfig();
    const token = await getGithubToken(publishConfig.githubTokenParameter);
    const github = createGithubClient({ token, repo: publishConfig.githubRepo });
    const branch = publishConfig.publishBranch;
    const method = event.requestContext?.http?.method ?? 'GET';

    const seasons = await listSeasons(github, branch);
    if (method === 'GET') return jsonResponse(200, { success: true, seasons });

    const body = parseBody(event);
    if (!body.ok) return jsonResponse(400, { success: false, message: 'Invalid JSON body' });
    const parsed = RequestSchema.safeParse(body.value);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return jsonResponse(400, { success: false, message: `Invalid request: ${issue ? `${issue.path.join('.')} ${issue.message}` : 'unknown field'}` });
    }
    const request = parsed.data;

    if (request.newSeason) {
      if (!NEW_SEASON_NAME.test(request.season)) {
        return jsonResponse(400, { success: false, message: 'A new season name must be year, month, then division, e.g. 2027_JANUARY_SUPREME_DIVISION' });
      }
      if (seasons.includes(request.season)) return jsonResponse(400, { success: false, message: `${request.season} already exists. Choose it from the list instead.` });
    } else if (!seasons.includes(request.season)) {
      return jsonResponse(400, { success: false, message: `Unknown season ${request.season}` });
    }

    const state = await loadSeason(github, branch, request.season);
    const plan = planUploads({ season: request.season, files: request.files, fixtureChoices: request.fixtures, today: todayInClubTime(config.timeZone) }, state);

    if (request.action === 'check') return jsonResponse(200, { success: true, ...planResponse(plan) });
    if (!plan.ok) return jsonResponse(409, { success: false, message: 'Some files have problems. Check them again and fix the ones marked.', ...planResponse(plan) });

    await github.ensureBranch(branch, publishConfig.baseBranch);
    const commit = await github.commitFiles({
      branch,
      message: `Upload match data for ${request.season}\n\n${plan.summary.join('\n')}\n\nUploaded from the admin panel.`,
      files: plan.files.map((file) => ({ path: file.path, contentBase64: Buffer.from(`${JSON.stringify(file.json, null, 2)}\n`, 'utf8').toString('base64') })),
      deletePaths: plan.deletePaths,
    });

    // The "it's live" email comes from a separate Lambda; a failure here must never fail a publish that already landed.
    let notifications: 'scheduled' | 'not-scheduled' = 'not-scheduled';
    const notifyFunction = process.env.NOTIFY_SITE_PHOTOS_FUNCTION;
    if (notifyFunction) {
      try {
        await startAsyncInvoke(notifyFunction, { commitSha: commit.commitSha, commitUrl: commit.commitUrl, publishedBy: session.email, summary: [`Season ${request.season}`, ...plan.summary], topic: 'match-data' });
        notifications = 'scheduled';
      } catch (error) {
        logger.error('uploads: could not start notifications', { errorCategory: error instanceof Error ? error.message : 'unknown error' });
      }
    }

    logger.info('match data uploaded', { branch, recipient: session.email, commitSha: commit.commitSha, result: plan.summary.join('; ') });
    return jsonResponse(200, { success: true, commitUrl: commit.commitUrl, notifications, ...planResponse(plan) });
  } catch (error) {
    if (error instanceof GithubApiError) {
      if (error.status === 401) resetGithubTokenCache();
      logger.error('uploads: GitHub error', { route: event.rawPath, errorCategory: error.message });
      const hint = error.status === 401 ? ' The GitHub token may have expired.' : '';
      return jsonResponse(502, { success: false, message: `Couldn't save to GitHub.${hint} Please try again or contact the site owner.` });
    }
    logger.error('uploads failed', { route: event.rawPath, errorCategory: error instanceof Error ? error.message : 'unknown error' });
    return jsonResponse(500, { success: false, message: 'Unexpected server error' });
  }
};
