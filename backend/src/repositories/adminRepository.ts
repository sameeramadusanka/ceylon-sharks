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
}

export async function listAllowlist(docClient: DynamoDBDocumentClient, tableName: string): Promise<AllowlistEntry[]> {
  const entries: AllowlistEntry[] = [];
  let startKey: Record<string, unknown> | undefined;
  do {
    const page = await docClient.send(new ScanCommand({ TableName: tableName, ExclusiveStartKey: startKey }));
    for (const item of page.Items ?? []) {
      entries.push({ email: item.email as string, name: item.name as string | undefined, addedBy: item.addedBy as string | undefined, addedAt: item.addedAt as string | undefined });
    }
    startKey = page.LastEvaluatedKey;
  } while (startKey);
  return entries;
}

/** Adds someone to the allowlist. False (and nothing written) if they're already on it. */
export async function addAllowlistEntry(docClient: DynamoDBDocumentClient, tableName: string, entry: Required<AllowlistEntry>): Promise<boolean> {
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
