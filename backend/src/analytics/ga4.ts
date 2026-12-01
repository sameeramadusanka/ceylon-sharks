import { DateTime } from 'luxon';
import { GoogleAccessError } from './googleAuth.js';

// Unique visitors (GA4 "active users") to the public site, for the admin panel's
// Analytics tab: a total for the period with the period before it, and a count per
// country for the map. Periods are whole days ending yesterday, like GA's own
// "Last 7 days", so today's half-finished day doesn't make every comparison a drop.

export const PERIODS = { '1d': 1, '7d': 7, '30d': 30, '365d': 365 } as const;
export type Period = keyof typeof PERIODS;

export function isPeriod(value: unknown): value is Period {
  return typeof value === 'string' && Object.hasOwn(PERIODS, value);
}

export interface CountryVisitors {
  /** ISO 3166-1 alpha-2, upper-case as GA4 gives it (e.g. "LK"); absent when GA couldn't tell. */
  code?: string;
  name: string;
  visitors: number;
}

export interface VisitorReport {
  period: Period;
  /** Unique visitors in the period, and in the same length of time just before it. */
  visitors: number;
  previousVisitors: number;
  /** Most visitors first. A visitor seen in two countries counts in both, so these can add up to more than `visitors`. */
  countries: CountryVisitors[];
  /** First and last day counted (YYYY-MM-DD, the GA4 property's time zone). */
  from: string;
  to: string;
}

/** GA4 date ranges for a period: the last N whole days, and the N before those. */
export function dateRanges(period: Period) {
  const days = PERIODS[period];
  return {
    current: { startDate: `${days}daysAgo`, endDate: 'yesterday', name: 'current' },
    previous: { startDate: `${days * 2}daysAgo`, endDate: `${days + 1}daysAgo`, name: 'previous' },
  };
}

/** One batchRunReports call: the total (both periods) and visitors by country (this period). */
export function reportRequest(period: Period) {
  const { current, previous } = dateRanges(period);
  const metrics = [{ name: 'activeUsers' }];
  return {
    requests: [
      // Its own report: adding up countries would count someone seen in two countries twice.
      { dateRanges: [current, previous], metrics },
      { dateRanges: [current], dimensions: [{ name: 'countryId' }, { name: 'country' }], metrics, orderBys: [{ metric: { metricName: 'activeUsers' }, desc: true }], limit: 300 },
    ],
  };
}

interface Ga4Row {
  dimensionValues?: { value?: string }[];
  metricValues?: { value?: string }[];
}
interface Ga4Report {
  rows?: Ga4Row[];
  metadata?: { timeZone?: string };
}

const count = (row: Ga4Row | undefined) => Number(row?.metricValues?.[0]?.value ?? 0) || 0;

export function parseReports(period: Period, reports: Ga4Report[], now: Date = new Date()): VisitorReport {
  const [totals, byCountry] = reports;
  // With two date ranges and no dimensions, GA4 labels each row with the range's name.
  const total = (name: string) => count(totals?.rows?.find((row) => row.dimensionValues?.[0]?.value === name));

  const countries = (byCountry?.rows ?? []).map((row) => {
    const [code, name] = (row.dimensionValues ?? []).map((value) => value.value ?? '');
    const known = /^[A-Z]{2}$/.test(code);
    return { ...(known ? { code } : {}), name: known && name && name !== '(not set)' ? name : 'Unknown', visitors: count(row) };
  });

  const zone = totals?.metadata?.timeZone ?? byCountry?.metadata?.timeZone ?? 'UTC';
  const yesterday = DateTime.fromJSDate(now, { zone }).minus({ days: 1 });
  return {
    period,
    visitors: total('current'),
    previousVisitors: total('previous'),
    countries,
    from: yesterday.minus({ days: PERIODS[period] - 1 }).toISODate() ?? '',
    to: yesterday.toISODate() ?? '',
  };
}

export async function fetchVisitorReport(propertyId: string, accessToken: string, period: Period, fetchImpl: typeof fetch = fetch): Promise<VisitorReport> {
  const response = await fetchImpl(`https://analyticsdata.googleapis.com/v1beta/properties/${encodeURIComponent(propertyId)}:batchRunReports`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${accessToken}` },
    body: JSON.stringify(reportRequest(period)),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new GoogleAccessError(`GA4 Data API returned ${response.status}`, response.status);
  const body = (await response.json()) as { reports?: Ga4Report[] };
  return parseReports(period, body.reports ?? []);
}
