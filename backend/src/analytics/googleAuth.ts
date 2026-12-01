import { createSign } from 'node:crypto';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';

// Google sign-in for the GA4 "service account" (a read-only robot account with
// Viewer access to the GA4 property). Its JSON key lives in SSM Parameter Store as a
// SecureString, created by hand - never in this repo or the template. The key signs a
// short JWT, which Google swaps for an access token (OAuth 2.0 JWT bearer flow); done
// with node:crypto so the Lambda needs no Google client library.

const SCOPE = 'https://www.googleapis.com/auth/analytics.readonly';
const DEFAULT_TOKEN_URI = 'https://oauth2.googleapis.com/token';

export interface ServiceAccountKey {
  client_email: string;
  private_key: string;
  token_uri?: string;
}

/** Google's sign-in or API refused us: missing access, a revoked key, a wrong property ID. */
export class GoogleAccessError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'GoogleAccessError';
  }
}

let cachedKey: { parameterName: string; key: ServiceAccountKey } | null = null;
let cachedToken: { clientEmail: string; accessToken: string; expiresAt: number } | null = null;

/** Reads and checks the key, cached per warm Lambda like the GitHub token. */
export async function getServiceAccountKey(parameterName: string, client: Pick<SSMClient, 'send'> = new SSMClient({})): Promise<ServiceAccountKey> {
  if (cachedKey?.parameterName === parameterName) return cachedKey.key;
  const result = await client.send(new GetParameterCommand({ Name: parameterName, WithDecryption: true }));
  let key: ServiceAccountKey;
  try {
    key = JSON.parse(result.Parameter?.Value ?? '') as ServiceAccountKey;
  } catch {
    throw new Error(`SSM parameter ${parameterName} isn't a service account JSON key`);
  }
  if (!key.client_email || !key.private_key) throw new Error(`SSM parameter ${parameterName} is missing client_email or private_key`);
  cachedKey = { parameterName, key };
  return key;
}

const base64url = (value: string | Buffer) => Buffer.from(value).toString('base64url');

/** The signed JWT Google's token endpoint expects (RS256, valid for an hour). */
export function signedAssertion(key: ServiceAccountKey, nowSeconds: number): string {
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = base64url(JSON.stringify({ iss: key.client_email, scope: SCOPE, aud: key.token_uri ?? DEFAULT_TOKEN_URI, iat: nowSeconds, exp: nowSeconds + 3600 }));
  const signature = createSign('RSA-SHA256').update(`${header}.${claims}`).sign(key.private_key);
  return `${header}.${claims}.${base64url(signature)}`;
}

/** A Google access token for the key, reused until a minute before it expires. */
export async function getAccessToken(key: ServiceAccountKey, fetchImpl: typeof fetch = fetch): Promise<string> {
  const now = Date.now();
  if (cachedToken?.clientEmail === key.client_email && now < cachedToken.expiresAt) return cachedToken.accessToken;

  const response = await fetchImpl(key.token_uri ?? DEFAULT_TOKEN_URI, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: signedAssertion(key, Math.floor(now / 1000)) }).toString(),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new GoogleAccessError(`Google sign-in failed (${response.status})`, response.status);
  const body = (await response.json()) as { access_token?: string; expires_in?: number };
  if (!body.access_token) throw new GoogleAccessError('Google sign-in returned no access token', 502);
  cachedToken = { clientEmail: key.client_email, accessToken: body.access_token, expiresAt: now + ((body.expires_in ?? 3600) - 60) * 1000 };
  return body.access_token;
}

/** Test helper: forget the cached key and token. */
export function resetGoogleAuthCache(): void {
  cachedKey = null;
  cachedToken = null;
}
