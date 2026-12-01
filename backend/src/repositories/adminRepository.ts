import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { DeleteCommand, DynamoDBDocumentClient, GetCommand, PutCommand, ScanCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';

export interface AdminLoginCode {
  email: string;
  codeHash: string;
  /** Unix seconds - also the DynamoDB TTL attribute, so an expired code self-deletes. */
  expiresAt: number;
  attempts: number;
}

export interface AdminSession {
  sessionTokenHash: string;
  email: string;
  /** Unix seconds - also the DynamoDB TTL attribute. */
  expiresAt: number;
}

/** One row of the admin allowlist: who may sign in to the admin panel. */
export interface AllowlistEntry {
  /** Lower-case; the table's key. */
  email: string;
  /** From the squad list when added in the Access tab; absent on rows added by hand. */
  name?: string;
  /** Who added them in the Access tab, and when (ISO). Absent on rows added by hand. */
  addedBy?: string;
  addedAt?: string;
  /** Last time they used the admin panel (ISO), kept to within LAST_ACCESS_INTERVAL_MS; absent until they next do. */
  lastAccessedAt?: string;
}

/** "Last active" is written at most this often per person, so an admin clicking around costs a few writes an hour. */
export const LAST_ACCESS_INTERVAL_MS = 15 * 60 * 1000;

function toEntry(item: Record<string, unknown>): AllowlistEntry {
  return {
    email: item.email as string,
    name: item.name as string | undefined,
    addedBy: item.addedBy as string | undefined,
    addedAt: item.addedAt as string | undefined,
    lastAccessedAt: item.lastAccessedAt as string | undefined,
  };
}

export async function listAllowlist(docClient: DynamoDBDocumentClient, tableName: string): Promise<AllowlistEntry[]> {
  const entries: AllowlistEntry[] = [];
  let startKey: Record<string, unknown> | undefined;
  do {
    const page = await docClient.send(new ScanCommand({ TableName: tableName, ExclusiveStartKey: startKey }));
    for (const item of page.Items ?? []) entries.push(toEntry(item));
    startKey = page.LastEvaluatedKey;
  } while (startKey);
  return entries;
}

/** Adds someone to the allowlist. False (and nothing written) if they're already on it. */
export async function addAllowlistEntry(docClient: DynamoDBDocumentClient, tableName: string, entry: Required<Omit<AllowlistEntry, 'lastAccessedAt'>>): Promise<boolean> {
  try {
    await docClient.send(new PutCommand({ TableName: tableName, Item: entry, ConditionExpression: 'attribute_not_exists(email)' }));
    return true;
  } catch (error) {
    if (error instanceof ConditionalCheckFailedException) return false;
    throw error;
  }
}

/** Removes someone from the allowlist. False if they weren't on it. */
export async function removeAllowlistEntry(docClient: DynamoDBDocumentClient, tableName: string, email: string): Promise<boolean> {
  try {
    await docClient.send(new DeleteCommand({ TableName: tableName, Key: { email }, ConditionExpression: 'attribute_exists(email)' }));
    return true;
  } catch (error) {
    if (error instanceof ConditionalCheckFailedException) return false;
    throw error;
  }
}

export async function getAllowlistEntry(docClient: DynamoDBDocumentClient, tableName: string, email: string): Promise<AllowlistEntry | null> {
  const result = await docClient.send(new GetCommand({ TableName: tableName, Key: { email } }));
  return result.Item ? toEntry(result.Item) : null;
}

/**
 * Records that someone used the admin panel, unless that was already recorded within
 * LAST_ACCESS_INTERVAL_MS. Only updates a row that still exists, so it can never re-add
 * someone removed a moment ago (a plain UpdateItem would quietly create the row).
 */
export async function recordLastAccess(docClient: DynamoDBDocumentClient, tableName: string, email: string, now: Date = new Date()): Promise<void> {
  try {
    await docClient.send(
      new UpdateCommand({
        TableName: tableName,
        Key: { email },
        UpdateExpression: 'SET lastAccessedAt = :now',
        ConditionExpression: 'attribute_exists(email) AND (attribute_not_exists(lastAccessedAt) OR lastAccessedAt < :cutoff)',
        ExpressionAttributeValues: { ':now': now.toISOString(), ':cutoff': new Date(now.getTime() - LAST_ACCESS_INTERVAL_MS).toISOString() },
      }),
    );
  } catch (error) {
    if (error instanceof ConditionalCheckFailedException) return;
    throw error;
  }
}

export async function isAllowlisted(docClient: DynamoDBDocumentClient, tableName: string, email: string): Promise<boolean> {
  const result = await docClient.send(new GetCommand({ TableName: tableName, Key: { email } }));
  return result.Item !== undefined;
}

/** Overwrites any existing code for this email, resetting attempts to 0. */
export async function putLoginCode(docClient: DynamoDBDocumentClient, tableName: string, email: string, codeHash: string, expiresAt: number): Promise<void> {
  await docClient.send(new PutCommand({ TableName: tableName, Item: { email, codeHash, expiresAt, attempts: 0 } }));
}

export async function getLoginCode(docClient: DynamoDBDocumentClient, tableName: string, email: string): Promise<AdminLoginCode | null> {
  const result = await docClient.send(new GetCommand({ TableName: tableName, Key: { email } }));
  return (result.Item as AdminLoginCode | undefined) ?? null;
}

export async function incrementLoginCodeAttempts(docClient: DynamoDBDocumentClient, tableName: string, email: string): Promise<void> {
  await docClient.send(
    new UpdateCommand({
      TableName: tableName,
      Key: { email },
      UpdateExpression: 'ADD attempts :one',
      ExpressionAttributeValues: { ':one': 1 },
    }),
  );
}

/** Deleted once consumed by a successful verify, so a code can never be replayed. */
export async function deleteLoginCode(docClient: DynamoDBDocumentClient, tableName: string, email: string): Promise<void> {
  await docClient.send(new DeleteCommand({ TableName: tableName, Key: { email } }));
}

export async function createSession(docClient: DynamoDBDocumentClient, tableName: string, sessionTokenHash: string, email: string, expiresAt: number): Promise<void> {
  await docClient.send(new PutCommand({ TableName: tableName, Item: { sessionTokenHash, email, expiresAt } }));
}

export async function getSession(docClient: DynamoDBDocumentClient, tableName: string, sessionTokenHash: string): Promise<AdminSession | null> {
  const result = await docClient.send(new GetCommand({ TableName: tableName, Key: { sessionTokenHash } }));
  return (result.Item as AdminSession | undefined) ?? null;
}
