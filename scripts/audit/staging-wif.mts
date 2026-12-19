import { z } from 'zod';
import { requireCondition } from '../../src/utils/auditArchive/contracts';

export type StagingRole = 'writer' | 'control' | 'verifier';
type Env = Record<string, string | undefined>;

const issuer = 'https://token.actions.githubusercontent.com';
const repository = 'shougayaki-1/care-record';
const path = '.github/workflows/audit-archive-staging-once.yml';
const project = z.string().regex(/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/);
const provider = z.string().regex(/^projects\/[1-9][0-9]*\/locations\/global\/workloadIdentityPools\/[a-z0-9-]+\/providers\/[a-z0-9-]+$/);
export const stagingIdentitySchema = z.strictObject({
  projectId: project,
  oidcOrigin: z.string().regex(/^https:\/\/run-actions-[1-9][0-9]*-azure-[a-z0-9]+\.actions\.githubusercontent\.com$/),
  providers: z.strictObject({ writer: provider, control: provider, verifier: provider }),
  ref: z.string().regex(/^refs\/heads\/dots\/staging-audit-[a-z0-9-]{1,48}$/),
  commit: z.string().regex(/^[a-f0-9]{40}$/),
  runNumber: z.string().regex(/^[1-9][0-9]{0,19}$/),
  runId: z.string().regex(/^[1-9][0-9]{0,19}$/),
});
export type StagingIdentity = z.infer<typeof stagingIdentitySchema>;

const token = z.string().min(1).max(16 * 1024);
const claimSchema = z.object({
  iss: z.literal(issuer), aud: z.string(), sub: z.string(),
  repository: z.literal(repository), repository_id: z.literal('1124644137'),
  repository_owner_id: z.literal('110275428'), actor_id: z.literal('110275428'),
  event_name: z.literal('workflow_dispatch'), environment: z.string(),
  runner_environment: z.literal('self-hosted'),
  run_id: z.string(), run_number: z.string(), run_attempt: z.literal('1'),
  ref: z.string(), sha: z.string(), workflow_ref: z.string(), workflow_sha: z.string(),
  exp: z.number().int(), nbf: z.number().int(),
});

async function request(fetcher: typeof fetch, url: URL | string, init: RequestInit) {
  const response = await fetcher(url, { ...init, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10_000) });
  requireCondition(response.ok && response.body);
  const read = response.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const part = await read.read();
      if (part.done) break;
      size += part.value.length;
      requireCondition(size <= 32 * 1024);
      parts.push(part.value);
    }
    return JSON.parse(Buffer.concat(parts).toString()) as unknown;
  } finally { await read.cancel(); }
}

/** A claim parse can only reject. The same token must pass Google STS signature,
 * issuer, audience and provider policy AND impersonate the exact role account. */
export async function authenticateStagingRole(role: StagingRole, input: unknown, env: Env, fetcher = fetch) {
  const pin = stagingIdentitySchema.parse(input);
  requireCondition(new Set(Object.values(pin.providers)).size === 3
    && env.AUDIT_STAGING_MANUAL_ENABLED === 'true' && env.GITHUB_ACTIONS === 'true'
    && env.GITHUB_SERVER_URL === 'https://github.com' && env.APP_ENV === 'staging'
    && !env.GCP_SERVICE_ACCOUNT_KEY_JSON && !env.GCP_SERVICE_ACCOUNT_KEY_PATH && !env.GOOGLE_APPLICATION_CREDENTIALS
    && env.ACTIONS_ID_TOKEN_REQUEST_URL && env.ACTIONS_ID_TOKEN_REQUEST_TOKEN);
  // A GitHub-owned suffix alone does not identify the job's token service.
  // Pin the reviewed runner origin and accept the observed GitHub idtoken
  // path as-is, without URL path/query normalization or redirects.
  const base = env.ACTIONS_ID_TOKEN_REQUEST_URL;
  requireCondition(base.startsWith(`${pin.oidcOrigin}/`));
  const uuid = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
  const endpoint = new RegExp(`^/[0-9]{1,10}//idtoken/${uuid}/${uuid}\\?api-version=2\\.0$`);
  requireCondition(endpoint.test(base.slice(pin.oidcOrigin.length)));
  const url = new URL(base);
  requireCondition(url.origin === pin.oidcOrigin && url.href === base);
  const audience = `https://iam.googleapis.com/${pin.providers[role]}`;
  url.searchParams.set('audience', audience);
  const github = z.object({ value: token }).parse(await request(fetcher, url, {
    headers: { Authorization: `Bearer ${env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}` },
  }));
  const segments = github.value.split('.');
  requireCondition(segments.length === 3 && segments.every(segment => /^[a-zA-Z0-9_-]+$/.test(segment)));
  const claims = claimSchema.parse(JSON.parse(Buffer.from(segments[1], 'base64url').toString()));
  const protectedEnvironment = `staging-audit-${role}`;
  const now = Date.now() / 1000;
  requireCondition(claims.aud === audience && claims.environment === protectedEnvironment
    && claims.sub === `repo:${repository}:environment:${protectedEnvironment}`
    && claims.ref === pin.ref && claims.workflow_ref === `${repository}/${path}@${pin.ref}`
    && claims.sha === pin.commit && claims.workflow_sha === pin.commit
    && claims.run_id === pin.runId && claims.run_number === pin.runNumber
    && claims.nbf <= now && claims.exp > now && claims.exp <= now + 600);
  const sts = z.object({ access_token: token, token_type: z.literal('Bearer') }).parse(await request(
    fetcher, 'https://sts.googleapis.com/v1/token', {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
        audience: `//iam.googleapis.com/${pin.providers[role]}`,
        requested_token_type: 'urn:ietf:params:oauth:token-type:access_token',
        subject_token_type: 'urn:ietf:params:oauth:token-type:jwt',
        scope: 'https://www.googleapis.com/auth/cloud-platform',
        subject_token: github.value,
      }),
    },
  ));
  const account = `cr-audit-${role}-staging@${pin.projectId}.iam.gserviceaccount.com`;
  const result = z.object({ accessToken: token.regex(/^[\x21-\x7e]+$/), expireTime: z.iso.datetime() }).parse(await request(
    fetcher, `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${account}:generateAccessToken`, {
      method: 'POST', headers: { Authorization: `Bearer ${sts.access_token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ scope: [`https://www.googleapis.com/auth/devstorage.${role === 'verifier' ? 'read_only' : 'read_write'}`],
        lifetime: '600s' }),
    },
  ));
  const expires = Date.parse(result.expireTime);
  requireCondition(expires > Date.now() + 60_000 && expires <= Date.now() + 610_000);
  return {
    expires,
    async getRequestHeaders(address: string) {
      requireCondition(new URL(address).origin === 'https://storage.googleapis.com' && Date.now() < expires);
      return { Authorization: `Bearer ${result.accessToken}` };
    },
  };
}
