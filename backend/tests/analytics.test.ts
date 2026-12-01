import { createVerify, generateKeyPairSync } from 'node:crypto';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { mockClient } from 'aws-sdk-client-mock';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dateRanges, fetchVisitorReport, isPeriod, parseReports, reportRequest } from '../src/analytics/ga4.js';
import { getAccessToken, getServiceAccountKey, GoogleAccessError, resetGoogleAuthCache, signedAssertion } from '../src/analytics/googleAuth.js';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const KEY = { client_email: 'ga4-reader@example.iam.gserviceaccount.com', private_key: privateKey, token_uri: 'https://oauth2.googleapis.com/token' };

const jsonResponse = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

beforeEach(() => resetGoogleAuthCache());

describe('Google sign-in', () => {
  const ssmMock = mockClient(SSMClient);
  afterEach(() => ssmMock.reset());

  it("signs a JWT for the read-only Analytics scope that the key's public half verifies", () => {
    const [header, claims, signature] = signedAssertion(KEY, 1_700_000_000).split('.');
    expect(JSON.parse(Buffer.from(header, 'base64url').toString())).toEqual({ alg: 'RS256', typ: 'JWT' });
    expect(JSON.parse(Buffer.from(claims, 'base64url').toString())).toEqual({
      iss: KEY.client_email,
      scope: 'https://www.googleapis.com/auth/analytics.readonly',
      aud: 'https://oauth2.googleapis.com/token',
      iat: 1_700_000_000,
      exp: 1_700_003_600,
    });
    expect(createVerify('RSA-SHA256').update(`${header}.${claims}`).verify(publicKey, Buffer.from(signature, 'base64url'))).toBe(true);
  });

  it('swaps the JWT for an access token and reuses it until it nearly expires', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ access_token: 'ya29.token', expires_in: 3599 }));
    expect(await getAccessToken(KEY, fetchMock)).toBe('ya29.token');
    expect(await getAccessToken(KEY, fetchMock)).toBe('ya29.token');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://oauth2.googleapis.com/token');
    const form = new URLSearchParams(init.body);
    expect(form.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer');
    expect(form.get('assertion')?.split('.')).toHaveLength(3);
  });

  it('reports a refused sign-in as a Google access problem', async () => {
    await expect(getAccessToken(KEY, vi.fn().mockResolvedValue(jsonResponse({ error: 'invalid_grant' }, 400)))).rejects.toBeInstanceOf(GoogleAccessError);
  });

  it('reads the key from SSM once, and rejects something that is not a key', async () => {
    ssmMock.on(GetParameterCommand).resolves({ Parameter: { Value: JSON.stringify(KEY) } });
    const ssm = new SSMClient({});
    expect((await getServiceAccountKey('/ceylon-sharks/ga4-service-account-key', ssm)).client_email).toBe(KEY.client_email);
    await getServiceAccountKey('/ceylon-sharks/ga4-service-account-key', ssm);
    expect(ssmMock.commandCalls(GetParameterCommand)).toHaveLength(1);
    expect(ssmMock.commandCalls(GetParameterCommand)[0].args[0].input).toEqual({ Name: '/ceylon-sharks/ga4-service-account-key', WithDecryption: true });

    resetGoogleAuthCache();
    ssmMock.on(GetParameterCommand).resolves({ Parameter: { Value: 'not json' } });
    await expect(getServiceAccountKey('/x', ssm)).rejects.toThrow("isn't a service account JSON key");
  });
});

describe('GA4 visitor report', () => {
  it('knows the four periods', () => {
    expect(['1d', '7d', '30d', '365d'].every(isPeriod)).toBe(true);
    expect(isPeriod('28d')).toBe(false);
    expect(isPeriod('constructor')).toBe(false);
  });

  it('uses whole days ending yesterday, compared with the same length just before', () => {
    expect(dateRanges('1d')).toEqual({ current: { startDate: '1daysAgo', endDate: 'yesterday', name: 'current' }, previous: { startDate: '2daysAgo', endDate: '2daysAgo', name: 'previous' } });
    expect(dateRanges('7d')).toEqual({ current: { startDate: '7daysAgo', endDate: 'yesterday', name: 'current' }, previous: { startDate: '14daysAgo', endDate: '8daysAgo', name: 'previous' } });
  });

  it('asks for the total in its own report and visitors by country in another', () => {
    const { requests } = reportRequest('30d');
    expect(requests).toHaveLength(2);
    expect(requests[0]).toEqual({ dateRanges: [dateRanges('30d').current, dateRanges('30d').previous], metrics: [{ name: 'activeUsers' }] });
    expect(requests[1]).toMatchObject({ dateRanges: [dateRanges('30d').current], dimensions: [{ name: 'countryId' }, { name: 'country' }], metrics: [{ name: 'activeUsers' }] });
  });

  it('turns GA4 rows into totals and countries, with unknown countries kept but uncoded', () => {
    const report = parseReports(
      '7d',
      [
        {
          rows: [
            { dimensionValues: [{ value: 'previous' }], metricValues: [{ value: '90' }] },
            { dimensionValues: [{ value: 'current' }], metricValues: [{ value: '120' }] },
          ],
          metadata: { timeZone: 'Asia/Singapore' },
        },
        {
          rows: [
            { dimensionValues: [{ value: 'LK' }, { value: 'Sri Lanka' }], metricValues: [{ value: '80' }] },
            { dimensionValues: [{ value: 'SG' }, { value: 'Singapore' }], metricValues: [{ value: '35' }] },
            { dimensionValues: [{ value: '(not set)' }, { value: '(not set)' }], metricValues: [{ value: '6' }] },
          ],
        },
      ],
      new Date('2026-12-01T02:00:00Z'), // 10 AM in Singapore
    );
    expect(report).toEqual({
      period: '7d',
      visitors: 120,
      previousVisitors: 90,
      countries: [
        { code: 'LK', name: 'Sri Lanka', visitors: 80 },
        { code: 'SG', name: 'Singapore', visitors: 35 },
        { name: 'Unknown', visitors: 6 },
      ],
      from: '2026-11-24',
      to: '2026-11-30',
    });
  });

  it('treats a period with no visits as zero', () => {
    expect(parseReports('1d', [{}, {}], new Date('2026-12-01T02:00:00Z'))).toMatchObject({ visitors: 0, previousVisitors: 0, countries: [], from: '2026-11-30', to: '2026-11-30' });
  });

  it("calls the property's batchRunReports and reports a refusal as a Google access problem", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ reports: [{}, {}] }));
    await fetchVisitorReport('556072099', 'ya29.token', '30d', fetchMock);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://analyticsdata.googleapis.com/v1beta/properties/556072099:batchRunReports');
    expect(init.headers.authorization).toBe('Bearer ya29.token');
    expect(JSON.parse(init.body)).toEqual(reportRequest('30d'));

    await expect(fetchVisitorReport('556072099', 'ya29.token', '30d', vi.fn().mockResolvedValue(jsonResponse({}, 403)))).rejects.toBeInstanceOf(GoogleAccessError);
  });
});
