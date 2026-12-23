import { NextRequest, NextResponse } from 'next/server';
import { archiveDeadline, ArchiveFailure, requireCondition } from '@/utils/auditArchive/contracts';
import { archiveConfig, archiveWriterOptions } from '@/utils/auditArchive/config';
import { archiveWriterAuthMode, createVercelArchiveWriterAuth, writerAuthStage } from '@/utils/auditArchive/vercelWriterAuth';
import { archiveHealth, archivePrefix, loadControl, runArchive } from '@/utils/auditArchive/publisher';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;
const headers = { 'Cache-Control': 'private, no-store, max-age=0' };
const json = (body: unknown, status: number) => NextResponse.json(body, { status, headers });

export async function GET(request: NextRequest) {
  const healthCheck = request.nextUrl.searchParams.get('mode') === 'health';
  const auth = request.headers.get('authorization');
  const monitor = process.env.AUDIT_MONITOR_SECRET;
  const cron = process.env.CRON_SECRET;
  const monitorRead = healthCheck && process.env.APP_ENV === 'production'
    && process.env.AUDIT_ARCHIVE_STORAGE_AUTH === 'vercel-wif'
    && monitor && auth === `Bearer ${monitor}`;
  if (!cron || cron === monitor || (auth !== `Bearer ${cron}` && !monitorRead)) {
    return json({ error: 'unauthorized' }, 401);
  }
  let stage: 'archive_config' | 'writer_setup' | 'control_read' | 'health' | 'publish' = 'archive_config';
  try {
    const deadline = archiveWriterAuthMode() === 'vercel-wif'
      ? archiveDeadline(request.signal, healthCheck ? 24_000 : 50_000) : undefined;
    const config = archiveConfig();
    const requestedEnvironment = request.headers.get('x-carerecord-environment');
    if (requestedEnvironment && requestedEnvironment !== config.environment) return json({ error: 'environment_mismatch' }, 403);
    // Lazy imports keep missing DB/GCS configuration inside the safe response path.
    stage = 'writer_setup';
    const { createArchiveStore } = await import('@/utils/auditArchive/gcs');
    const prefix = `archive/${config.environment}/`;
    const store = deadline
      ? createArchiveStore(config.bucket, prefix, createVercelArchiveWriterAuth(config, request.headers.get('x-vercel-oidc-token')), deadline)
      : createArchiveStore(config.bucket, prefix);
    stage = 'control_read';
    const control = await loadControl(store, config.pinned, config.environment);
    requireCondition((config.mode === 'v2') === control.baselineFinalized);
    deadline?.();
    if (healthCheck) {
      stage = 'health';
      const health = await archiveHealth(store, control);
      deadline?.();
      return json({ ok: !health.critical, ...health }, health.critical ? 503 : 200);
    }
    stage = 'publish';
    const options = archiveWriterOptions(config, control);
    const { createArchiveSource } = await import('@/utils/auditArchive/source');
    const result = await runArchive(store, createArchiveSource(archivePrefix(control), undefined, deadline), control, undefined, options);
    deadline?.();
    return json({ ok: result.status === 'complete', ...result }, result.status === 'complete' ? 200 : 202);
  } catch (error) {
    const category = error instanceof ArchiveFailure ? error.category : 'unavailable';
    // Never log raw exceptions, IDs, object names, credentials or canonical data.
    if (process.env.AUDIT_ARCHIVE_STORAGE_AUTH === 'vercel-wif') {
      console.warn('[audit-writer] failure', writerAuthStage(error) ?? stage);
    }
    return json({ ok: false, status: category }, category === 'incomplete' && !healthCheck ? 202 : 503);
  }
}
