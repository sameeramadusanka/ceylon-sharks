import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { DynamoDBDocumentClient, GetCommand } from '@aws-sdk/lib-dynamodb';
import { mockClient } from 'aws-sdk-client-mock';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hashToken } from '../src/token.js';

const getServiceAccountKeyMock = vi.fn();
const getAccessTokenMock = vi.fn();
const fetchVisitorReportMock = vi.fn();
vi.mock('../src/analytics/googleAuth.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/analytics/googleAuth.js')>()),
  getServiceAccountKey: getServiceAccountKeyMock,
  getAccessToken: getAccessTokenMock,
}));
vi.mock('../src/analytics/ga4.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/analytics/ga4.js')>()),
  fetchVisitorReport: fetchVisitorReportMock,
}));

const { handler, resetAnalyticsCache } = await import('../src/handlers/adminAnalytics.js');
const { GoogleAccessError } = await import('../src/analytics/googleAuth.js');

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
  GA4_PROPERTY_ID: '556072099',
  GA4_KEY_PARAMETER: '/ceylon-sharks/ga4-service-account-key',
};

const ddbMock = mockClient(DynamoDBDocumentClient);
const TOKEN = 'valid-session-token';
const REPORT = { period: '7d', visitors: 120, previousVisitors: 90, countries: [{ code: 'LK', name: 'Sri Lanka', visitors: 80 }], from: '2026-11-24', to: '2026-11-30' };

function signIn(email: string) {
  // One row serves as both session and allowlist entry; a recent lastAccessedAt skips the "last active" write.
  ddbMock.on(GetCommand).resolves({ Item: { sessionTokenHash: hashToken(TOKEN), email, expiresAt: Math.floor(Date.now() / 1000) + 3600, lastAccessedAt: new Date().toISOString() } });
}

async function invoke(period?: string) {
  const event = { headers: { authorization: `Bearer ${TOKEN}` }, rawPath: '/admin/analytics', queryStringParameters: period ? { period } : undefined } as unknown as APIGatewayProxyEventV2;
  const result = (await handler(event, {} as never, () => undefined)) as { statusCode: number; body: string };
  return { status: result.statusCode, body: JSON.parse(result.body) as Record<string, unknown> };
}

beforeEach(() => {
  ddbMock.reset();
  Object.assign(process.env, ENV);
  resetAnalyticsCache();
  getServiceAccountKeyMock.mockReset().mockResolvedValue({ client_email: 'ga4-reader@example.iam.gserviceaccount.com', private_key: 'pem' });
  getAccessTokenMock.mockReset().mockResolvedValue('ya29.token');
  fetchVisitorReportMock.mockReset().mockResolvedValue(REPORT);
});

afterEach(() => ddbMock.reset());

describe('adminAnalytics handler', () => {
  it('is for the captain, vice-captain and site owner only', async () => {
    ddbMock.on(GetCommand).resolves({});
    expect((await invoke('7d')).status).toBe(401);
    signIn('player@example.com');
    expect((await invoke('7d')).status).toBe(403);
    expect(fetchVisitorReportMock).not.toHaveBeenCalled();
  });

  it("returns the period's visitors from the configured property and key", async () => {
    signIn('owner@example.com');
    const { status, body } = await invoke('7d');
    expect(status).toBe(200);
    expect(body).toMatchObject({ success: true, ...REPORT });
    expect(typeof body.fetchedAt).toBe('string');
    expect(getServiceAccountKeyMock).toHaveBeenCalledWith('/ceylon-sharks/ga4-service-account-key');
    expect(fetchVisitorReportMock).toHaveBeenCalledWith('556072099', 'ya29.token', '7d');
  });

  it('defaults to a month and refuses an unknown period', async () => {
    signIn('captain@example.com');
    await invoke();
    expect(fetchVisitorReportMock).toHaveBeenCalledWith('556072099', 'ya29.token', '30d');
    expect((await invoke('28d')).status).toBe(400);
  });

  it('keeps each period for an hour', async () => {
    signIn('vice@example.com');
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      await invoke('7d');
      await invoke('7d');
      await invoke('1d');
      expect(fetchVisitorReportMock).toHaveBeenCalledTimes(2);
      vi.setSystemTime(Date.now() + 61 * 60 * 1000);
      signIn('vice@example.com');
      await invoke('7d');
      expect(fetchVisitorReportMock).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('explains when Google refuses, without leaking details', async () => {
    signIn('owner@example.com');
    fetchVisitorReportMock.mockRejectedValue(new GoogleAccessError('GA4 Data API returned 403', 403));
    const { status, body } = await invoke('7d');
    expect(status).toBe(502);
    expect(body.message).toContain("Couldn't read Google Analytics");
  });
});
