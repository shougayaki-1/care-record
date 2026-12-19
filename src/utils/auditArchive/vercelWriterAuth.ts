import 'server-only';
import { ArchiveFailure, requireActive } from './contracts';

type Env = Record<string, string | undefined>;
type Claims = Record<string, unknown>;
type Tokens = { value: string; expiresAt: number };
type WriterScope = { environment: string; bucket: string };
const MAX_TOKEN_BYTES = 12_288;
const MAX_REPLY_BYTES = 32_768;
const TIMEOUT_MS = 5000;
const LIFETIME = 600;
const TOKEN_TYPE = 'urn:ietf:params:oauth:token-type:access_token';
const CLOUD_SCOPE = 'https://www.googleapis.com/auth/cloud-platform';
const WRITE_SCOPE = 'https://www.googleapis.com/auth/devstorage.read_write';
const builtinId = /^(team|prj)_[A-Za-z0-9]{6,80}$/;
const slug = /^[a-z0-9][a-z0-9_-]{0,99}$/;
const safeToken = /^[\x21-\x7e]{1,12288}$/;

function refuse(): never { throw new ArchiveFailure('not_configured'); }
function unavailable(): never { throw new ArchiveFailure('unavailable'); }
function fixedQuery(url: URL, allowed: readonly string[]) {
  const entries = [...url.searchParams.keys()];
  return new Set(entries).size === entries.length && entries.every(key => allowed.includes(key));
}
function exact(env: Env, key: string, rule: RegExp) {
  const value = env[key];
  if (!value || !rule.test(value)) return refuse();
  return value;
}

function decode(segment: string): Claims {
  try {
    if (!/^[A-Za-z0-9_-]+$/.test(segment)) return refuse();
    const bytes = Buffer.from(segment, 'base64url');
    if (bytes.toString('base64url') !== segment) return refuse();
    const value: unknown = JSON.parse(bytes.toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) return refuse();
    return value as Claims;
  } catch { return refuse(); }
}

function settings(scope: WriterScope, env: Env) {
  const team = exact(env, 'AUDIT_ARCHIVE_VERCEL_TEAM', slug);
  const teamId = exact(env, 'AUDIT_ARCHIVE_VERCEL_TEAM_ID', builtinId);
  const project = exact(env, 'AUDIT_ARCHIVE_VERCEL_PROJECT', slug);
  const projectId = exact(env, 'AUDIT_ARCHIVE_VERCEL_PROJECT_ID', builtinId);
  const commit = exact(env, 'AUDIT_ARCHIVE_VERCEL_GIT_SHA', /^[0-9a-f]{40}$/);
  const gcpProject = exact(env, 'GCP_PROJECT_ID', /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/);
  const gcpNumber = exact(env, 'AUDIT_ARCHIVE_WIF_PROJECT_NUMBER', /^[1-9][0-9]{5,20}$/);
  const pool = exact(env, 'AUDIT_ARCHIVE_WIF_POOL', /^[a-z0-9-]{4,32}$/);
  const provider = exact(env, 'AUDIT_ARCHIVE_WIF_PROVIDER', /^[a-z0-9-]{4,32}$/);
  const account = `cr-audit-writer-production@${gcpProject}.iam.gserviceaccount.com`;
  if (!teamId.startsWith('team_') || !projectId.startsWith('prj_')
    || scope.environment !== 'production' || env.APP_ENV !== 'production' || env.VERCEL !== '1'
    || env.VERCEL_ENV !== 'production' || env.VERCEL_TARGET_ENV !== 'production'
    || env.VERCEL_GIT_COMMIT_REF !== 'main' || env.VERCEL_GIT_COMMIT_SHA !== commit
    || env.EXTERNAL_INTEGRATIONS_ENABLED === 'false'
    || gcpProject !== env.EXPECTED_GCP_PROJECT_ID || account !== env.AUDIT_ARCHIVE_WRITER_SERVICE_ACCOUNT
    || !/^care-record-production-[a-f0-9]{8}-audit-archive-10y$/.test(scope.bucket)
    || scope.bucket !== env.AUDIT_ARCHIVE_WRITER_BUCKET || scope.bucket !== env.GCS_AUDIT_BUCKET
    || scope.bucket === env.GCS_AUDIT_LEGACY_BUCKET) return refuse();
  return {
    team, teamId, project, projectId, account,
    audience: `//iam.googleapis.com/projects/${gcpNumber}/locations/global/workloadIdentityPools/${pool}/providers/${provider}`,
  };
}

// Local claim checks reject mismatch before any I/O. They are not signature
// verification: the configured GCP WIF provider must verify signature, issuer,
// audience and its separate allow-condition before the token is accepted.
function claimExpiry(token: string | null, config: ReturnType<typeof settings>, now: number) {
  if (!token || token.length > MAX_TOKEN_BYTES) return refuse();
  const parts = token.split('.');
  if (parts.length !== 3 || !/^[A-Za-z0-9_-]+$/.test(parts[2])) return refuse();
  const header = decode(parts[0]), claims = decode(parts[1]);
  const { iat, nbf, exp } = claims;
  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !/^[A-Za-z0-9_-]{1,200}$/.test(header.kid)
    || claims.iss !== `https://oidc.vercel.com/${config.team}` || claims.aud !== `https://vercel.com/${config.team}`
    || claims.sub !== `owner:${config.team}:project:${config.project}:environment:production`
    || claims.owner !== config.team || claims.owner_id !== config.teamId || claims.project !== config.project
    || claims.project_id !== config.projectId || claims.environment !== 'production'
    || typeof iat !== 'number' || !Number.isSafeInteger(iat) || typeof nbf !== 'number' || !Number.isSafeInteger(nbf)
    || typeof exp !== 'number' || !Number.isSafeInteger(exp) || nbf > now || iat > now
    || exp <= now + 30 || exp <= nbf || exp <= iat || exp - iat > 3600) return refuse();
  return exp * 1000;
}

async function reply(response: Response): Promise<Claims> {
  const reader = response.body?.getReader();
  if (!reader) return unavailable();
  try {
    const parts: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > MAX_REPLY_BYTES) return unavailable();
      parts.push(part.value);
    }
    const parsed: unknown = JSON.parse(Buffer.concat(parts).toString('utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return unavailable();
    return parsed as Claims;
  } catch { return unavailable(); }
  finally { await reader.cancel().catch(() => {}); }
}

export function archiveWriterAuthMode(env: Env = process.env) {
  if (env.AUDIT_ARCHIVE_STORAGE_AUTH === undefined || env.AUDIT_ARCHIVE_STORAGE_AUTH === 'legacy') return 'legacy';
  if (env.AUDIT_ARCHIVE_STORAGE_AUTH === 'vercel-wif') return 'vercel-wif';
  return refuse();
}

export function createVercelArchiveWriterAuth(
  scope: WriterScope, token: string | null, env: Env = process.env, send: typeof fetch = fetch, clock = Date.now,
) {
  if (archiveWriterAuthMode(env) !== 'vercel-wif') return refuse();
  const config = settings(scope, env);
  const assertionExpiresAt = claimExpiry(token, config, Math.floor(clock() / 1000));
  let pending: Promise<Tokens> | undefined;
  async function post(url: string, init: RequestInit, parent?: AbortSignal) {
    requireActive(parent);
    try {
      const timeout = AbortSignal.timeout(TIMEOUT_MS);
      const signal = parent ? AbortSignal.any([parent, timeout]) : timeout;
      const response = await send(url, { ...init, method: 'POST', cache: 'no-store', redirect: 'error', signal });
      if (!response.ok) return unavailable();
      const data = await reply(response);
      requireActive(signal);
      return data;
    } catch { requireActive(parent); return unavailable(); }
  }
  async function exchange(signal?: AbortSignal) {
    if (clock() + 30_000 >= assertionExpiresAt) return unavailable();
    const sts = await post('https://sts.googleapis.com/v1/token', {
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange', audience: config.audience,
        scope: CLOUD_SCOPE, requested_token_type: TOKEN_TYPE, subject_token_type: 'urn:ietf:params:oauth:token-type:jwt',
        subject_token: token!,
      }),
    }, signal);
    if (typeof sts.access_token !== 'string' || !safeToken.test(sts.access_token)
      || sts.token_type !== 'Bearer' || sts.issued_token_type !== TOKEN_TYPE
      || typeof sts.expires_in !== 'number' || !Number.isSafeInteger(sts.expires_in)
      || sts.expires_in <= 0 || sts.expires_in > 3600) return unavailable();
    const started = clock();
    const iam = await post(`https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${config.account}:generateAccessToken`, {
      headers: { authorization: `Bearer ${sts.access_token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ scope: [WRITE_SCOPE], lifetime: `${LIFETIME}s` }),
    }, signal);
    const expires = typeof iam.expireTime === 'string' ? Date.parse(iam.expireTime) : NaN;
    if (typeof iam.accessToken !== 'string' || !safeToken.test(iam.accessToken) || !Number.isFinite(expires)
      || expires <= clock() + 15_000 || expires > started + (LIFETIME + 5) * 1000) return unavailable();
    return { value: iam.accessToken, expiresAt: Math.min(expires, assertionExpiresAt) };
  }

  return async (url: URL, signal?: AbortSignal): Promise<HeadersInit> => {
    const bucket = encodeURIComponent(scope.bucket);
    const roots = [`/storage/v1/b/${bucket}/o`, `/upload/storage/v1/b/${bucket}/o`];
    const readable = ['archive/production/', 'control/production/'];
    if (url.origin !== 'https://storage.googleapis.com' || url.username || url.password || url.hash) return refuse();
    if (url.pathname === roots[1]) {
      if (!fixedQuery(url, ['uploadType', 'ifGenerationMatch', 'name']) || url.searchParams.get('uploadType') !== 'media' || url.searchParams.get('ifGenerationMatch') !== '0'
        || !url.searchParams.get('name')?.startsWith('archive/production/')) return refuse();
    } else if (url.pathname === roots[0]) {
      if (!fixedQuery(url, ['prefix', 'maxResults', 'fields', 'pageToken']) || !url.searchParams.get('prefix')?.startsWith('archive/production/')) return refuse();
    } else {
      if (!fixedQuery(url, ['generation', 'alt']) || !url.pathname.startsWith(`${roots[0]}/`)) return refuse();
      try {
        const object = decodeURIComponent(url.pathname.slice(roots[0].length + 1));
        if (!readable.some(prefix => object.startsWith(prefix))) return refuse();
      } catch { return refuse(); }
    }
    requireActive(signal);
    // Per handler invocation, never persisted. An auth rejection remains
    // rejected rather than retrying a different identity or legacy auth.
    pending ??= exchange(signal);
    const current = await pending;
    requireActive(signal);
    if (current.expiresAt <= clock() + 15_000) return unavailable();
    return { authorization: `Bearer ${current.value}` };
  };
}
