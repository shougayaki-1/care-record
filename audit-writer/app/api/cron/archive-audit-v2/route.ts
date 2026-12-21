import { NextResponse, type NextRequest } from 'next/server';
import { GET as archive } from '@/app/api/cron/archive-audit-v2/route';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

export function GET(request: NextRequest) {
  // The dedicated project must never select the legacy credential path.
  if (process.env.APP_ENV !== 'production' ||
      process.env.EXTERNAL_INTEGRATIONS_ENABLED !== 'true' ||
      process.env.AUDIT_ARCHIVE_STORAGE_AUTH !== 'vercel-wif' ||
      (process.env.AUDIT_WRITER_PUBLISH_ENABLED !== 'true' &&
        request.nextUrl.searchParams.get('mode') !== 'health')) {
    return NextResponse.json({ ok: false, status: 'not_configured' }, {
      status: 503, headers: { 'Cache-Control': 'private, no-store' },
    });
  }
  return archive(request);
}
