import { randomUUID } from 'node:crypto';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { DailyApproval } from '../../DailyApproval';
import { manualInitialReviewPorts } from '../../manualInitialReviewPorts';
import { confirmManualInitialReview } from '../../manualInitialReviewWeb';
import { pendingReviewPorts } from '../pendingReviewPorts';
import { reviewListHref, reviewReturnQuery } from '../reviewReturn';
import { readMonthlyApproval } from './readMonthlyApproval';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default async function MonthlyApprovalPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!manualInitialReviewPorts.permitted()) notFound();
  const params = await searchParams;
  const { kind } = params;
  if ((kind !== undefined && kind !== 'initial') ||
    Object.keys(params).some(key => !['month', 'after', 'kind'].includes(key))) notFound();
  const batch = await readMonthlyApproval(params, pendingReviewPorts, manualInitialReviewPorts);
  if (!batch || !manualInitialReviewPorts.permitted()) notFound();
  const rows = batch.items.map(({ caseId, view, confirm }) => {
    async function approve() {
      'use server';
      return confirmManualInitialReview(confirm, { action: 'approve' }, manualInitialReviewPorts);
    }
    return { caseId, view, approve };
  });
  const { query, next } = batch;
  return <DailyApproval key={randomUUID()} rows={rows} monthPage={{
    month: query.month, back: reviewListHref(query, kind), detailQuery: reviewReturnQuery(query, kind),
    next: next ? reviewListHref({ ...query, after: next }, kind) : undefined,
    corrections: batch.corrections,
  }} />;
}
