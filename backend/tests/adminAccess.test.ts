import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { DeleteCommand, DynamoDBDocumentClient, GetCommand, PutCommand, ScanCommand } from '@aws-sdk/lib-dynamodb';
import { mockClient } from 'aws-sdk-client-mock';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hashToken } from '../src/token.js';

const sendEmailMock = vi.fn();
vi.mock('../src/email/sesClient.js', () => ({
  createSesClient: vi.fn(() => ({})),
  sendEmail: sendEmailMock,
}));

const { handler } = await import('../src/handlers/adminAccess.js');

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
  TEAM_SELECTION_CAPTAIN_EMAIL: 'captain@example.com',
  TEAM_SELECTION_TEST_RECIPIENT_EMAIL: '',
  TIME_ZONE: 'Asia/Singapore',
  INVITATION_DAYS_BEFORE: '5',
  REMINDER_DAYS_BEFORE: '3',
  CLOSURE_DAYS_BEFORE: '2',
  CLOSURE_LOCAL_TIME: '23:59',
};

const ddbMock = mockClient(DynamoDBDocumentClient);
const TOKEN = 'valid-session-token';

const MEMBERS = [
  { email: 'captain@example.com', name: 'Kasun Perera', role: 'CAPTAIN', isActive: true },
  { email: 'nuwan@example.com', name: 'Nuwan Silva', role: 'PLAYER', isActive: true },
  { email: 'asela@example.com', name: 'Asela Gunawardena', role: 'PLAYER', isActive: true },
];

let allowlist: Array<Record<string, string>>;

/** Signs `email` in, with `allowlist` as the allowlist table and MEMBERS as the active squad. */
function signIn(email: string) {
  ddbMock.on(GetCommand).callsFake((input: { TableName: string; Key: Record<string, string> }) => {
    if (input.TableName === 'AdminSessions') return { Item: { sessionTokenHash: hashToken(TOKEN), email, expiresAt: Math.floor(Date.now() / 1000) + 3600 } };
    if (input.TableName === 'AdminAllowlist') return { Item: allowlist.find((entry) => entry.email === input.Key.email) };
    return {};
  });
  ddbMock.on(ScanCommand).callsFake((input: { TableName: string }) => (input.TableName === 'AdminAllowlist' ? { Items: allowlist } : { Items: MEMBERS }));
}

function fakeEvent(method: string, body?: unknown): APIGatewayProxyEventV2 {
  return {
    headers: { authorization: `Bearer ${TOKEN}` },
    body: body === undefined ? undefined : JSON.stringify(body),
    rawPath: '/admin/access',
    requestContext: { http: { method } },
  } as unknown as APIGatewayProxyEventV2;
}

async function invoke(method: string, body?: unknown) {
  const result = (await handler(fakeEvent(method, body), {} as never, () => undefined)) as { statusCode: number; body: string };
  return { status: result.statusCode, body: JSON.parse(result.body) as Record<string, unknown> };
}

beforeEach(() => {
  ddbMock.reset();
  sendEmailMock.mockReset().mockResolvedValue(undefined);
  Object.assign(process.env, ENV);
  allowlist = [
    { email: 'captain@example.com' },
    { email: 'owner@example.com' },
    { email: 'nuwan@example.com', name: 'Nuwan Silva', addedBy: 'captain@example.com', addedAt: '2026-11-30T10:00:00.000Z', lastAccessedAt: '2026-12-01T09:41:00.000Z' },
  ];
  ddbMock.on(PutCommand).resolves({});
  ddbMock.on(DeleteCommand).resolves({});
});

afterEach(() => ddbMock.reset());

describe('adminAccess handler', () => {
  it('lets only the captain, vice-captain and site owner in', async () => {
    signIn('nuwan@example.com');
    expect((await invoke('GET')).status).toBe(403);
    allowlist = [];
    expect((await invoke('GET')).status).toBe(401);
  });

  it('lists admins (roles first) and the active players who could be added', async () => {
    signIn('owner@example.com');
    const { status, body } = await invoke('GET');
    expect(status).toBe(200);
    expect(body.you).toBe('owner@example.com');
    expect(body.admins).toEqual([
      { email: 'captain@example.com', name: 'Kasun Perera', roles: ['CAPTAIN', 'TEAM_SELECTION'], activePlayer: true },
      { email: 'owner@example.com', roles: ['SITE_OWNER'], activePlayer: false },
      { email: 'nuwan@example.com', name: 'Nuwan Silva', roles: [], addedBy: 'captain@example.com', addedAt: '2026-11-30T10:00:00.000Z', lastAccessedAt: '2026-12-01T09:41:00.000Z', activePlayer: true },
    ]);
    expect(body.players).toEqual([{ email: 'asela@example.com', name: 'Asela Gunawardena' }]);
  });

  it('adds an active player with their squad name and emails them the admin link', async () => {
    signIn('captain@example.com');
    const { status, body } = await invoke('POST', { action: 'add', email: ' Asela@Example.com ' });
    expect(status).toBe(200);
    expect(body).toMatchObject({ success: true, emailSent: true });

    const put = ddbMock.commandCalls(PutCommand)[0].args[0].input;
    expect(put.TableName).toBe('AdminAllowlist');
    expect(put.Item).toMatchObject({ email: 'asela@example.com', name: 'Asela Gunawardena', addedBy: 'captain@example.com' });
    expect(put.ConditionExpression).toBe('attribute_not_exists(email)');

    const email = sendEmailMock.mock.calls[0][1];
    expect(email.to).toEqual(['asela@example.com']);
    expect(email.text).toContain('Kasun Perera has given you access');
    expect(email.text).toContain('https://ceylonsharks.com/admin/');
  });

  it('refuses anyone who is not an active player, and anyone already on the list', async () => {
    signIn('vice@example.com');
    allowlist.push({ email: 'vice@example.com' });
    const outsider = await invoke('POST', { action: 'add', email: 'stranger@example.com' });
    expect(outsider.status).toBe(400);
    expect(outsider.body.message).toBe('Only active players in the squad can be given access.');

    ddbMock.on(PutCommand).rejects(new ConditionalCheckFailedException({ message: 'exists', $metadata: {} }));
    expect((await invoke('POST', { action: 'add', email: 'nuwan@example.com' })).status).toBe(409);
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it('still adds the player when the welcome email fails, and says so', async () => {
    signIn('captain@example.com');
    sendEmailMock.mockRejectedValue(new Error('SES down'));
    const { status, body } = await invoke('POST', { action: 'add', email: 'asela@example.com' });
    expect(status).toBe(200);
    expect(body.emailSent).toBe(false);
    expect(ddbMock.commandCalls(PutCommand)).toHaveLength(1);
  });

  it('removes an added admin', async () => {
    signIn('owner@example.com');
    const { status, body } = await invoke('POST', { action: 'remove', email: 'nuwan@example.com' });
    expect(status).toBe(200);
    expect(body.summary).toBe('Nuwan Silva no longer has access.');
    expect(ddbMock.commandCalls(DeleteCommand)[0].args[0].input).toMatchObject({ TableName: 'AdminAllowlist', Key: { email: 'nuwan@example.com' } });
  });

  it("won't remove yourself, anyone set in the deploy settings, or someone not on the list", async () => {
    signIn('owner@example.com');
    expect((await invoke('POST', { action: 'remove', email: 'owner@example.com' })).body.message).toBe("You can't remove your own access.");
    expect((await invoke('POST', { action: 'remove', email: 'captain@example.com' })).status).toBe(400);
    expect((await invoke('POST', { action: 'remove', email: 'asela@example.com' })).status).toBe(404);
    expect(ddbMock.commandCalls(DeleteCommand)).toHaveLength(0);
  });

  it('rejects a malformed request', async () => {
    signIn('owner@example.com');
    expect((await invoke('POST', { action: 'promote', email: 'nuwan@example.com' })).status).toBe(400);
    expect((await invoke('POST', { action: 'add', email: 'not-an-email' })).status).toBe(400);
  });
});
