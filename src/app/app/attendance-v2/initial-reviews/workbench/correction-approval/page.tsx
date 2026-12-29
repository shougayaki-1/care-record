import { randomUUID } from 'node:crypto';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { AttendanceMenuBoundary } from '@/features/attendance-v2/AttendanceMenuBoundary';
import { withActionResult } from '@/utils/errors';
import { approveSelectedCorrection, prepareCorrectionApproval } from '../../../manualRevisionServer';
import { parsePendingSearch } from '../pendingReviewWeb';
import { reviewContext } from '../reviewContext';
import { reviewListHref, reviewReturnQuery } from '../reviewReturn';
import { CorrectionApproval } from './CorrectionApproval';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default async function CorrectionApprovalPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!isAttendanceV2RuntimePermitted()) notFound();
  const params = await searchParams;
  const { kind } = params;
  const query = parsePendingSearch(params);
  if (!query || (kind !== undefined && kind !== 'correction') ||
      Object.keys(params).some(key => !['month', 'workDate', 'after', 'kind', 'closing', 'closingAfter'].includes(key))) notFound();
  const { ports, closing } = await reviewContext(params);
  if ((params.closing !== undefined || params.closingAfter !== undefined) && !closing) notFound();
  const batch = await prepareCorrectionApproval(query, ports);
  if (!batch || !isAttendanceV2RuntimePermitted()) notFound();
  const rows = batch.rows.map(({ pin, ...view }) => {
    const requestId = randomUUID();
    async function approve() {
      'use server';
      return withActionResult('approveSelectedCorrection', async () => approveSelectedCorrection(pin, requestId));
    }
    return { ...view, approve };
  });
  return <AttendanceMenuBoundary key={randomUUID()} subject="勤務審査">
    <CorrectionApproval rows={rows} month={query.month} workDate={query.workDate}
      initialCount={batch.initialCount} detailQuery={reviewReturnQuery(query, kind)} closingHref={closing?.href}
      back={reviewListHref(query, kind, 'list', closing)}
      next={batch.next ? reviewListHref({ ...query, after: batch.next }, kind) : undefined} />
  </AttendanceMenuBoundary>;
}
