import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { archiveConfig } from '@/utils/auditArchive/config';
import { ArchiveFailure, MAX_BYTES, encode, pageSchema, refSchema, requireCondition } from '@/utils/auditArchive/contracts';
import { approvedVercelOrigin, stagingAuditPageRequest, stagingAuditRequestLimit, stagingPageAudience } from '@/utils/auditArchive/stagingPageContract';
import { verificationControlDigest } from '@/utils/auditVerification/controlContext';
import { withinDeadline } from '@/utils/auditVerification/deadline';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const preferredRegion = 'hnd1';
export const maxDuration = 15;

const projectId = z.string().regex(/^prj_[A-Za-z0-9]+$/);
const supabaseOrigin = z.string().regex(/^https:\/\/[a-z0-9]+\.supabase\.co$/);
const gcpProject = z.string().regex(/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/);
const sha = z.string().regex(/^[0-9a-f]{40}$/);
const principal = z.string().regex(/^[1-9][0-9]{0,31}$/);
const headers = { 'Cache-Control':'private, no-store, max-age=0', 'Content-Type':'application/json' };

function json(value: unknown, status: number) {
  const bytes = encode(value);
  if (bytes.length > MAX_BYTES) throw new ArchiveFailure('mismatch');
  return new NextResponse(new Uint8Array(bytes), { status, headers });
}

async function readRequest(request: NextRequest, limitAt: number) {
  const size = request.headers.get('content-length');
  if (size !== null) requireCondition(/^\d{1,8}$/.test(size) && Number(size) <= stagingAuditRequestLimit);
  const reader = request.body?.getReader();
  requireCondition(reader);
  return withinDeadline(async signal => {
    const abort = () => { void reader.cancel().catch(() => {}); };
    signal.addEventListener('abort',abort,{once:true});
    const parts: Uint8Array[] = [];
    let length = 0;
    try {
      for (;;) {
        const item = await reader.read();
        if (signal.aborted) throw new ArchiveFailure('incomplete');
        if (item.done) break;
        length += item.value.byteLength;
        requireCondition(length <= stagingAuditRequestLimit);
        parts.push(item.value);
      }
      return stagingAuditPageRequest.parse(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(parts))));
    } finally {
      signal.removeEventListener('abort',abort);
      abort();
    }
  },limitAt);
}

export async function POST(request: NextRequest) {
  const env = process.env;
  const origin = env.VERCEL_URL ? `https://${env.VERCEL_URL}` : undefined;
  const expectedProject = projectId.safeParse(env.AUDIT_STAGING_PAGE_VERCEL_PROJECT_ID);
  const expectedSupabase = supabaseOrigin.safeParse(env.AUDIT_STAGING_PAGE_SUPABASE_ORIGIN);
  const expectedGcp = gcpProject.safeParse(env.EXPECTED_GCP_PROJECT_ID);
  const commit = sha.safeParse(env.AUDIT_STAGING_PAGE_COMMIT);
  const subject = principal.safeParse(env.AUDIT_STAGING_PAGE_WRITER_SUBJECT);
  const run = z.uuid().safeParse(env.AUDIT_STAGING_PAGE_RUN);
  const opens = Date.parse(env.AUDIT_STAGING_PAGE_OPENS_AT ?? '');
  const closes = Date.parse(env.AUDIT_STAGING_PAGE_CLOSES_AT ?? '');
  const now = Date.now();
  if (env.AUDIT_STAGING_PAGE_ENABLED !== 'true') return json({status:'unavailable'},503);
  // Only fixed gate labels are emitted for a requested trial in a preview.
  // Never expose values or the rejection reason to the caller.
  const stop = (label: 'target'|'region'|'project'|'database'|'storage'|'origin'|'revision'|'window'|'archive_policy'|'archive_mode'|'archive_bucket'|'archive_reference'|'archive_config') => {
    if (env.VERCEL_ENV === 'preview') console.warn('audit_staging_page_closed:'+label);
    return json({status:'unavailable'},503);
  };
  if (env.VERCEL_ENV !== 'preview' || env.APP_ENV !== 'staging') return stop('target');
  if (env.VERCEL_REGION !== preferredRegion) return stop('region');
  if (!expectedProject.success || env.VERCEL_PROJECT_ID !== expectedProject.data) return stop('project');
  if (!expectedSupabase.success || env.NEXT_PUBLIC_SUPABASE_URL !== expectedSupabase.data) return stop('database');
  if (!expectedGcp.success || env.GCP_PROJECT_ID !== expectedGcp.data) return stop('storage');
  if (!origin || !approvedVercelOrigin(origin) || request.nextUrl.origin !== origin) return stop('origin');
  if (!commit.success || commit.data !== env.VERCEL_GIT_COMMIT_SHA) return stop('revision');
  if (!subject.success || !run.success || !(opens <= now && now < closes && closes - opens <= 900_000)) return stop('window');
  // A distinct exception can only be opted into for this already-pinned
  // staging Preview inventory endpoint; it does not enable any integration.
  const separatelyAllowedInventory = env.AUDIT_STAGING_PAGE_ALLOW_ISOLATED_ARCHIVE === 'true' && env.AUDIT_ARCHIVE_MODE === 'inventory';
  const separatelyAllowedV2 = env.AUDIT_STAGING_PAGE_ALLOW_ISOLATED_V2 === 'true' && env.AUDIT_ARCHIVE_MODE === 'v2'
    && /^control\/staging\/[0-9a-f-]{36}\/control\.json$/.test(env.AUDIT_CONTROL_OBJECT ?? '');
  const auditOnly = env.EXTERNAL_INTEGRATIONS_ENABLED === 'false' && (separatelyAllowedInventory || separatelyAllowedV2);
  if (env.EXTERNAL_INTEGRATIONS_ENABLED === 'false' && !auditOnly) return stop('archive_policy');
  if (!['inventory','v2'].includes(env.AUDIT_ARCHIVE_MODE ?? '')) return stop('archive_mode');
  const candidateBucket = env.GCS_AUDIT_BUCKET;
  if (!candidateBucket || !candidateBucket.includes('-staging-') || candidateBucket === env.GCS_AUDIT_LEGACY_BUCKET
    || candidateBucket === 'care-record-archive-7y') return stop('archive_bucket');
  if (!refSchema.safeParse({name:env.AUDIT_CONTROL_OBJECT,generation:env.AUDIT_CONTROL_GENERATION,
    size:env.AUDIT_CONTROL_SIZE,digest:env.AUDIT_CONTROL_SHA256}).success) return stop('archive_reference');
  let config:ReturnType<typeof archiveConfig>;
  try {
    const archiveEnv = auditOnly ? { ...env, EXTERNAL_INTEGRATIONS_ENABLED: 'true' } : env;
    config=archiveConfig(archiveEnv);
  }
  catch { return stop('archive_config'); }
  let deadline = Math.min(closes,now+12_000);
  try {
    const context = verificationControlDigest(config.environment,config.pinned);
    const cutover = config.pinned.name.match(/^control\/staging\/([0-9a-f-]{36})\/control\.json$/)?.[1];
    const inventory = config.mode === 'inventory';
    requireCondition(inventory ? config.pinned.name === 'control/staging/preparation.json' : z.uuid().safeParse(cutover).success);
    const auth = request.headers.get('authorization') ?? '';
    if (auth.length > 16 * 1024 || !/^Bearer [a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+$/.test(auth)) {
      return json({status:'unauthorized'},401);
    }

    try {
      const { google } = await import('googleapis');
      const verifier = new google.auth.OAuth2();
      const ticket = await withinDeadline(() => verifier.verifyIdToken({
        idToken:auth.slice(7),audience:stagingPageAudience(origin,run.data,context),
      }),deadline);
      const payload = ticket.getPayload();
      const checkedAt = Date.now();
      if (!payload || payload.iss !== 'https://accounts.google.com' || payload.sub !== subject.data
        || payload.email !== `cr-audit-writer-staging@${expectedGcp.data}.iam.gserviceaccount.com` || payload.email_verified !== true
        || !(opens <= payload.iat*1000 && payload.iat*1000 <= checkedAt && checkedAt < payload.exp*1000
          && checkedAt < deadline)) return json({status:'unauthorized'},401);
      deadline = Math.min(deadline,payload.exp*1000);
    } catch { return json({status:'unauthorized'},401); }

    let body: z.infer<typeof stagingAuditPageRequest>;
    try { body = await readRequest(request,deadline); }
    catch { return json({status:'invalid_request'},400); }
    if (body.run !== run.data || body.controlContext !== context) return json({status:'mismatch'},409);

    const { readStagingArchivePage } = await import('@/utils/auditArchive/source');
    const page = await withinDeadline(signal => readStagingArchivePage(run.data,body.cursor,signal),deadline);
    return json(pageSchema.parse(page),200);
  } catch { return json({status:'unavailable'},503); }
}
