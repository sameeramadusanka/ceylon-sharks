import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { logger } from './logger.js';
import { getAllowlistEntry, getSession, LAST_ACCESS_INTERVAL_MS, recordLastAccess } from './repositories/adminRepository.js';
import { hashToken } from './token.js';

export const LOGIN_CODE_TTL_SECONDS = 10 * 60;
export const LOGIN_CODE_RESEND_COOLDOWN_SECONDS = 60;
export const MAX_LOGIN_CODE_ATTEMPTS = 5;
// Admins stay signed in for 2 weeks before needing a new email code.
export const SESSION_TTL_SECONDS = 14 * 24 * 60 * 60;

export function extractBearerToken(authHeader: string | undefined): string | null {
  if (!authHeader?.startsWith('Bearer ')) return null;
  const token = authHeader.slice('Bearer '.length).trim();
  return token.length > 0 ? token : null;
}

/**
 * Resolves the Authorization header to the signed-in admin's email, or null if missing/invalid/expired.
 * The email must still be on the allowlist, so someone removed in the admin panel's Access tab is
 * signed out on their next request instead of when their session runs out. Also keeps their
 * "last active" time (at most every 15 minutes) for the Access tab.
 */
export async function resolveAdminSession(
  docClient: DynamoDBDocumentClient,
  tables: { adminSessionsTable: string; adminAllowlistTable: string },
  authHeader: string | undefined,
): Promise<{ email: string } | null> {
  const token = extractBearerToken(authHeader);
  if (!token) return null;

  const session = await getSession(docClient, tables.adminSessionsTable, hashToken(token));
  if (!session) return null;

  const nowSeconds = Math.floor(Date.now() / 1000);
  if (nowSeconds > session.expiresAt) return null;

  const entry = await getAllowlistEntry(docClient, tables.adminAllowlistTable, session.email);
  if (!entry) return null;

  // "Last active" for the Access tab. Best effort: it must never stop the request it rides on.
  const lastAccess = entry.lastAccessedAt ? Date.parse(entry.lastAccessedAt) : Number.NaN;
  if (Number.isNaN(lastAccess) || Date.now() - lastAccess >= LAST_ACCESS_INTERVAL_MS) {
    try {
      await recordLastAccess(docClient, tables.adminAllowlistTable, session.email);
    } catch (error) {
      logger.warn('could not record last admin access', { recipient: session.email, errorCategory: error instanceof Error ? error.message : 'unknown error' });
    }
  }

  return { email: session.email };
}
