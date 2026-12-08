import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { DynamoDBDocumentClient, GetCommand } from '@aws-sdk/lib-dynamodb';
import { mockClient } from 'aws-sdk-client-mock';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hashToken } from '../src/token.js';

const github = { ensureBranch: vi.fn(), listDirectory: vi.fn(), readTextFile: vi.fn(), commitFiles: vi.fn() };
const getGithubToken = vi.fn();
const resetGithubTokenCache = vi.fn();
const startAsyncInvoke = vi.fn();

vi.mock('../src/github/githubClient.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('../src/github/githubClient.js')>();
  return { ...original, createGithubClient: vi.fn(() => github) };
});
vi.mock('../src/github/githubToken.js', () => ({ getGithubToken, resetGithubTokenCache }));
vi.mock('../src/handlers/notifyTrigger.js', () => ({ startAsyncInvoke }));

const { handler, seasonsNewestFirst } = await import('../src/handlers/adminUploads.js');
const { GithubApiError } = await import('../src/github/githubClient.js');

const ENV = {
  TEAM_MEMBERS_TABLE: 'TeamMembers',
  MATCH_AVAILABILITY_TABLE: 'MatchAvailability',
  SCHEDULED_ACTIONS_TABLE: 'ScheduledActions',
  ADMIN_ALLOWLIST_TABLE: 'AdminAllowlist',
  ADMIN_LOGIN_CODES_TABLE: 'AdminLoginCodes',
  ADMIN_SESSIONS_TABLE: 'AdminSessions',
  GITHUB_MATCH_DATA_BASE_URL: 'https://raw.githubusercontent.com/example/ceylon-sharks/main',
  AVAILABILITY_FRONTEND_URL: 'https://ceylonsharks.com',
  SES_FROM_EMAIL: 'noreply@ceylonsharks.com',
  CAPTAIN_EMAIL: 'captain@example.com',
  VICE_CAPTAIN_EMAIL: 'vice@example.com',
  POTW_OWNER_EMAIL: 'owner@example.com',
  TIME_ZONE: 'Asia/Singapore',
  INVITATION_DAYS_BEFORE: '5',
  REMINDER_DAYS_BEFORE: '3',
  CLOSURE_DAYS_BEFORE: '2',
  CLOSURE_LOCAL_TIME: '23:59',
  GITHUB_REPO: 'example/ceylon-sharks',
  POTW_PUBLISH_BRANCH: 'main',
  POTW_BASE_BRANCH: 'main',
  GITHUB_TOKEN_PARAMETER: '/ceylon-sharks/github-publish-token',
  NOTIFY_SITE_PHOTOS_FUNCTION: 'ceylon-sharks-availability-notify-site-photos',
};

const SEASON = '2026_SEPTEMBER_SUPREME_DIVISION';
const OLD = '2026_MAY_SUPREME_DIVISION';
const read = (path: string) => readFileSync(fileURLToPath(new URL(`../../public/${path}`, import.meta.url)), 'utf8');
const MATCH_9 = JSON.parse(read(`score_cards/${SEASON}/${SEASON}__MATCH-9__2026-11-28.json`));
const RESULTS_WITHOUT_9 = (() => {
  const results = JSON.parse(read(`season_results/${SEASON}/${SEASON}__RESULTS__2026.json`));
  // Only matches before 9: later ones, added to the real file over time, would shift the numbering.
  results.season.matches = results.season.matches.filter((entry: { id: number }) => entry.id < 9);
  return JSON.stringify(results);
})();
const SCHEDULE_PATH = `public/upcoming_schedules/${SEASON}__SCHEDULE__2026.json`;
const RESULTS_PATH = `public/season_results/${SEASON}/${SEASON}__RESULTS__2026.json`;

const SESSION_TOKEN = 'valid-session-token';
const ddbMock = mockClient(DynamoDBDocumentClient);
const dir = (name: string) => ({ name, path: name, type: 'dir', sha: name });
const file = (path: string) => ({ name: path.split('/').at(-1)!, path, type: 'file', sha: path });

function signIn(email: string) {
  ddbMock.on(GetCommand).resolves({ Item: { sessionTokenHash: hashToken(SESSION_TOKEN), email, expiresAt: Math.floor(Date.now() / 1000) + 3600 } });
}

function fakeEvent(method: string, body?: unknown, authorization: string | undefined = `Bearer ${SESSION_TOKEN}`): APIGatewayProxyEventV2 {
  return {
    version: '2.0',
    rawPath: '/admin/uploads',
    headers: authorization ? { authorization } : {},
    body: body === undefined ? undefined : JSON.stringify(body),
    requestContext: { http: { method } },
    isBase64Encoded: false,
  } as unknown as APIGatewayProxyEventV2;
}

async function invoke(method: string, body?: unknown, authorization?: string) {
  const result = (await handler(fakeEvent(method, body, authorization), {} as never, () => undefined)) as { statusCode: number; body: string };
  return { status: result.statusCode, body: JSON.parse(result.body) as Record<string, unknown> };
}

beforeEach(() => {
  ddbMock.reset();
  Object.assign(process.env, ENV);
  for (const fn of Object.values(github)) fn.mockReset();
  getGithubToken.mockReset().mockResolvedValue('gh-test');
  resetGithubTokenCache.mockReset();
  startAsyncInvoke.mockReset().mockResolvedValue(undefined);
  github.ensureBranch.mockResolvedValue(undefined);
  github.listDirectory.mockImplementation(async (path: string) => {
    if (['public/players', 'public/season_results', 'public/score_cards', 'public/season_statistics'].includes(path)) return [dir(OLD), dir(SEASON)];
    if (path === 'public/upcoming_schedules') return [file(SCHEDULE_PATH)];
    if (path === `public/season_results/${SEASON}`) return [file(RESULTS_PATH)];
    if (path === `public/score_cards/${SEASON}`) return [file(`public/score_cards/${SEASON}/${SEASON}__MATCH-8__2026-11-22.json`)];
    return [];
  });
  github.readTextFile.mockImplementation(async (path: string) => (path === SCHEDULE_PATH ? read(`upcoming_schedules/${SEASON}__SCHEDULE__2026.json`) : path === RESULTS_PATH ? RESULTS_WITHOUT_9 : null));
  github.commitFiles.mockResolvedValue({ commitSha: 'abc123', commitUrl: 'https://github.com/example/ceylon-sharks/commit/abc123' });
  signIn('captain@example.com');
});

afterEach(() => ddbMock.reset());

const upload = (action: 'check' | 'publish', extra: Record<string, unknown> = {}) => ({ action, season: SEASON, files: [{ name: 'Ceylon_Sharks_vs_Cool_Stars_2026-11-28.json', content: MATCH_9 }], ...extra });

describe('adminUploads handler', () => {
  it('requires a session and the captain, vice-captain or owner', async () => {
    expect((await invoke('GET', undefined, '')).status).toBe(401);
    signIn('player@example.com');
    expect((await invoke('GET')).status).toBe(403);
    expect(getGithubToken).not.toHaveBeenCalled();
  });

  it('lists the seasons newest first', async () => {
    const { status, body } = await invoke('GET');
    expect(status).toBe(200);
    expect(body.seasons).toEqual([SEASON, OLD]);
    expect(seasonsNewestFirst(['2026_MAY_X', '2027_JANUARY_X', '2026_SEPTEMBER_X'])).toEqual(['2027_JANUARY_X', '2026_SEPTEMBER_X', '2026_MAY_X']);
  });

  it('checks without committing', async () => {
    const { status, body } = await invoke('POST', upload('check'));
    expect(status).toBe(200);
    expect(body.ready).toBe(true);
    const [item] = body.items as { savedAs: string; description: string }[];
    expect(item.savedAs).toBe(`public/score_cards/${SEASON}/${SEASON}__MATCH-9__2026-11-28.json`);
    expect((body.fixtures as unknown[]).length).toBe(11);
    expect(github.commitFiles).not.toHaveBeenCalled();
    expect(startAsyncInvoke).not.toHaveBeenCalled();
  });

  it('publishes every file as one commit under the site names, then starts the email', async () => {
    const { status, body } = await invoke('POST', upload('publish'));
    expect(status).toBe(200);
    expect(body).toMatchObject({ commitUrl: 'https://github.com/example/ceylon-sharks/commit/abc123', notifications: 'scheduled' });
    expect(github.commitFiles).toHaveBeenCalledTimes(1);
    const commit = github.commitFiles.mock.calls[0][0] as { message: string; files: { path: string; contentBase64: string }[] };
    expect(commit.files.map((entry) => entry.path)).toEqual([`public/score_cards/${SEASON}/${SEASON}__MATCH-9__2026-11-28.json`, RESULTS_PATH]);
    expect(commit.message).toContain('Scorecard: Match 9 vs Cool Stars on 28 Nov 2026');
    const results = JSON.parse(Buffer.from(commit.files[1].contentBase64, 'base64').toString('utf8'));
    expect(results.season.matches.at(-1)).toMatchObject({ id: 9, result: 'Cool Stars won by 49 Runs' });
    expect(startAsyncInvoke).toHaveBeenCalledWith('ceylon-sharks-availability-notify-site-photos', {
      commitSha: 'abc123',
      commitUrl: 'https://github.com/example/ceylon-sharks/commit/abc123',
      publishedBy: 'captain@example.com',
      summary: [`Season ${SEASON}`, 'Scorecard: Match 9 vs Cool Stars on 28 Nov 2026 (Cool Stars won by 49 Runs)'],
      topic: 'match-data',
    });
  });

  it('still reports success when the email cannot be started', async () => {
    startAsyncInvoke.mockRejectedValue(new Error('throttled'));
    const { status, body } = await invoke('POST', upload('publish'));
    expect(status).toBe(200);
    expect(body.notifications).toBe('not-scheduled');
  });

  it('refuses to publish a batch with a problem file, and commits nothing', async () => {
    const { status, body } = await invoke('POST', upload('publish', { files: [{ name: 'card.json', content: MATCH_9 }, { name: 'junk.json', content: { hello: 1 } }] }));
    expect(status).toBe(409);
    expect((body.items as { error: string | null }[])[1].error).toContain("Couldn't tell what this is");
    expect(github.commitFiles).not.toHaveBeenCalled();
  });

  it('checks new season names', async () => {
    expect((await invoke('POST', upload('check', { season: '2027_T1_SUPREME', newSeason: true }))).body.message).toContain('year, month, then division');
    expect((await invoke('POST', upload('check', { season: SEASON, newSeason: true }))).body.message).toContain('already exists');
    expect((await invoke('POST', upload('check', { season: '2030_JANUARY_SUPREME_DIVISION' }))).status).toBe(400);
    const fresh = await invoke('POST', upload('check', { season: '2027_JANUARY_SUPREME_DIVISION', newSeason: true }));
    expect(fresh.status).toBe(200);
    expect((fresh.body.items as { savedAs: string }[])[0].savedAs).toContain('2027_JANUARY_SUPREME_DIVISION__MATCH-1__2026-11-28.json');
  });

  it('rejects bad requests and too many files', async () => {
    expect((await invoke('POST', { action: 'publish', season: SEASON, files: [] })).status).toBe(400);
    const many = Array.from({ length: 21 }, (_, index) => ({ name: `${index}.json`, content: MATCH_9 }));
    expect((await invoke('POST', { action: 'check', season: SEASON, files: many })).body.message).toContain('at most 20 files');
  });

  it('reports GitHub failures and drops a rejected token', async () => {
    github.commitFiles.mockRejectedValue(new GithubApiError('bad credentials', 401));
    const { status, body } = await invoke('POST', upload('publish'));
    expect(status).toBe(502);
    expect(body.message).toContain('token may have expired');
    expect(resetGithubTokenCache).toHaveBeenCalled();
  });
});
