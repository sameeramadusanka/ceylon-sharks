import type { APIGatewayProxyHandlerV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { resolveAdminSession } from '../adminAuth.js';
import { fetchVisitorReport, isPeriod, type Period, type VisitorReport } from '../analytics/ga4.js';
import { getAccessToken, getServiceAccountKey, GoogleAccessError } from '../analytics/googleAuth.js';
import { canPublishPlayerOfTheWeek, loadAnalyticsConfig, loadConfig } from '../config.js';
import { logger } from '../logger.js';
import { createDocumentClient } from '../repositories/scheduledActionsRepository.js';

// Admin "Analytics" tab (captain, vice-captain and site owner only):
//   GET /admin/analytics?period=1d|7d|30d|365d
// Unique visitors to the public site from Google Analytics 4, in total and by country.
// Results are kept for an hour per period in the warm Lambda: GA4 lags by hours anyway,
// and it keeps us well inside the Data API's free quota.

export const CACHE_MS = 60 * 60 * 1000;
const cache = new Map<Period, { report: VisitorReport; fetchedAt: number }>();

/** Test helper. */
export function resetAnalyticsCache(): void {
  cache.clear();
}

function jsonResponse(statusCode: number, body: unknown): APIGatewayProxyStructuredResultV2 {
  return { statusCode, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
}

export const handler: APIGatewayProxyHandlerV2 = async (event) => {
  try {
    const config = loadConfig();
    const docClient = createDocumentClient();
    const session = await resolveAdminSession(docClient, config, event.headers.authorization ?? event.headers.Authorization);
    if (!session) return jsonResponse(401, { success: false, message: 'Sign in required' });
    if (!canPublishPlayerOfTheWeek(config, session.email)) {
      return jsonResponse(403, { success: false, message: 'Only the captain, vice-captain or site owner can see analytics' });
    }

    const period = event.queryStringParameters?.period ?? '30d';
    if (!isPeriod(period)) return jsonResponse(400, { success: false, message: 'Unknown period' });

    const cached = cache.get(period);
    if (cached && Date.now() - cached.fetchedAt < CACHE_MS) {
      return jsonResponse(200, { success: true, ...cached.report, fetchedAt: new Date(cached.fetchedAt).toISOString() });
    }

    const analytics = loadAnalyticsConfig();
    const key = await getServiceAccountKey(analytics.ga4KeyParameter);
    const report = await fetchVisitorReport(analytics.ga4PropertyId, await getAccessToken(key), period);
    const fetchedAt = Date.now();
    cache.set(period, { report, fetchedAt });
    return jsonResponse(200, { success: true, ...report, fetchedAt: new Date(fetchedAt).toISOString() });
  } catch (error) {
    if (error instanceof GoogleAccessError) {
      logger.error('google analytics refused', { route: event.rawPath, errorCategory: error.message });
      return jsonResponse(502, { success: false, message: "Couldn't read Google Analytics. Its access may not be set up correctly - see the runbook." });
    }
    logger.error('admin analytics failed', { route: event.rawPath, errorCategory: error instanceof Error ? error.message : 'unknown error' });
    return jsonResponse(500, { success: false, message: 'Unexpected server error' });
  }
};
