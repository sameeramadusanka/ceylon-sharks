import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { mockClient } from 'aws-sdk-client-mock';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { extractBearerToken, resolveAdminSession } from '../src/adminAuth.js';
import { hashToken } from '../src/token.js';

const SESSIONS_TABLE = 'AdminSessions';
const TABLES = { adminSessionsTable: SESSIONS_TABLE, adminAllowlistTable: 'AdminAllowlist' };
const ddbMock = mockClient(DynamoDBDocumentClient);

beforeEach(() => ddbMock.reset());
afterEach(() => ddbMock.reset());

describe('extractBearerToken', () => {
  it('extracts the token from a well-formed header', () => {
    expect(extractBearerToken('Bearer abc123')).toBe('abc123');
  });

  it('returns null when the header is missing', () => {
    expect(extractBearerToken(undefined)).toBeNull();
  });

  it('returns null when the header lacks the Bearer prefix', () => {
    expect(extractBearerToken('abc123')).toBeNull();
  });

  it('returns null when only "Bearer " is present with no token', () => {
    expect(extractBearerToken('Bearer ')).toBeNull();
  });
});

describe('resolveAdminSession', () => {
  it('returns null when there is no Authorization header', async () => {
    const result = await resolveAdminSession(ddbMock as unknown as DynamoDBDocumentClient, TABLES, undefined);
    expect(result).toBeNull();
  });

  it('returns null when the session does not exist', async () => {
    ddbMock.on(GetCommand).resolves({});
    const result = await resolveAdminSession(ddbMock as unknown as DynamoDBDocumentClient, TABLES, 'Bearer sometoken');
    expect(result).toBeNull();
  });

  it('returns null when the session has expired', async () => {
    ddbMock.on(GetCommand).resolves({
      Item: { sessionTokenHash: hashToken('sometoken'), email: 'captain@example.com', expiresAt: Math.floor(Date.now() / 1000) - 10 },
    });
    const result = await resolveAdminSession(ddbMock as unknown as DynamoDBDocumentClient, TABLES, 'Bearer sometoken');
    expect(result).toBeNull();
  });

  it('returns the email for a valid, unexpired session', async () => {
    ddbMock.on(GetCommand).resolves({
      Item: { sessionTokenHash: hashToken('sometoken'), email: 'captain@example.com', expiresAt: Math.floor(Date.now() / 1000) + 3600 },
    });
    const result = await resolveAdminSession(ddbMock as unknown as DynamoDBDocumentClient, TABLES, 'Bearer sometoken');
    expect(result).toEqual({ email: 'captain@example.com' });
  });

  it('returns null for a valid session whose email has been removed from the allowlist', async () => {
    ddbMock.on(GetCommand, { TableName: SESSIONS_TABLE }).resolves({
      Item: { sessionTokenHash: hashToken('sometoken'), email: 'removed@example.com', expiresAt: Math.floor(Date.now() / 1000) + 3600 },
    });
    ddbMock.on(GetCommand, { TableName: 'AdminAllowlist' }).resolves({});
    const result = await resolveAdminSession(ddbMock as unknown as DynamoDBDocumentClient, TABLES, 'Bearer sometoken');
    expect(result).toBeNull();
  });

  it('checks the allowlist for the session email', async () => {
    ddbMock.on(GetCommand, { TableName: SESSIONS_TABLE }).resolves({
      Item: { sessionTokenHash: hashToken('sometoken'), email: 'admin@example.com', expiresAt: Math.floor(Date.now() / 1000) + 3600 },
    });
    ddbMock.on(GetCommand, { TableName: 'AdminAllowlist' }).resolves({ Item: { email: 'admin@example.com' } });
    expect(await resolveAdminSession(ddbMock as unknown as DynamoDBDocumentClient, TABLES, 'Bearer sometoken')).toEqual({ email: 'admin@example.com' });
    expect(ddbMock.commandCalls(GetCommand, { TableName: 'AdminAllowlist', Key: { email: 'admin@example.com' } })).toHaveLength(1);
  });

  describe('last active time', () => {
    const signedIn = (allowlistItem: Record<string, unknown>) => {
      ddbMock.on(GetCommand, { TableName: SESSIONS_TABLE }).resolves({
        Item: { sessionTokenHash: hashToken('sometoken'), email: 'admin@example.com', expiresAt: Math.floor(Date.now() / 1000) + 3600 },
      });
      ddbMock.on(GetCommand, { TableName: 'AdminAllowlist' }).resolves({ Item: allowlistItem });
    };
    const resolve = () => resolveAdminSession(ddbMock as unknown as DynamoDBDocumentClient, TABLES, 'Bearer sometoken');

    it('records it when there is none yet, only on a row that still exists', async () => {
      signedIn({ email: 'admin@example.com' });
      ddbMock.on(UpdateCommand).resolves({});
      await resolve();
      const update = ddbMock.commandCalls(UpdateCommand)[0].args[0].input;
      expect(update).toMatchObject({ TableName: 'AdminAllowlist', Key: { email: 'admin@example.com' }, UpdateExpression: 'SET lastAccessedAt = :now' });
      expect(update.ConditionExpression).toContain('attribute_exists(email)');
      expect(Date.parse(update.ExpressionAttributeValues?.[':now'])).toBeGreaterThan(Date.now() - 5000);
    });

    it('records it again once it is 15 minutes old, but not before', async () => {
      signedIn({ email: 'admin@example.com', lastAccessedAt: new Date(Date.now() - 5 * 60 * 1000).toISOString() });
      await resolve();
      expect(ddbMock.commandCalls(UpdateCommand)).toHaveLength(0);

      signedIn({ email: 'admin@example.com', lastAccessedAt: new Date(Date.now() - 16 * 60 * 1000).toISOString() });
      ddbMock.on(UpdateCommand).resolves({});
      await resolve();
      expect(ddbMock.commandCalls(UpdateCommand)).toHaveLength(1);
    });

    it('never stops the request when recording fails or the row has just gone', async () => {
      signedIn({ email: 'admin@example.com' });
      ddbMock.on(UpdateCommand).rejects(new Error('throttled'));
      expect(await resolve()).toEqual({ email: 'admin@example.com' });
      ddbMock.on(UpdateCommand).rejects(new ConditionalCheckFailedException({ message: 'gone', $metadata: {} }));
      expect(await resolve()).toEqual({ email: 'admin@example.com' });
    });
  });
});
