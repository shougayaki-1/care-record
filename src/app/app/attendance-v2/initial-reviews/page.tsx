import { randomUUID } from 'node:crypto';
import { pendingReviewPorts } from './workbench/pendingReviewPorts';
import { DailyApproval } from './DailyApproval';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { isManualWorkDate } from '../me/manual/manualIntervalInput';
import { ManualReviewQueueView } from './ManualReviewQueueView';
import { manualInitialReviewPorts } from './manualInitialReviewPorts';
import { confirmManualInitialReview, readDailyApprovalPreview, manualReviewTodayJst, readManualReviewQueue } from './manualInitialReviewWeb';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default async function ManualReviewQueuePage({ searchParams }: Readonly<{
  searchParams: Promise<{ workDate?: string | string[]; preview?: string | string[] }>;
}>) {
  if (!manualInitialReviewPorts.permitted()) notFound();
  const today = manualReviewTodayJst();
  const { workDate, preview } = await searchParams;
  if (!manualInitialReviewPorts.permitted() || (workDate !== undefined && (!isManualWorkDate(workDate) || workDate > today))) notFound();
  const selectedDate = workDate ?? today;
  if (preview === 'approve' && workDate) {
    const batch = await readDailyApprovalPreview(selectedDate, manualInitialReviewPorts, pendingReviewPorts);
    if (!manualInitialReviewPorts.permitted() || batch.state === 'denied') notFound();
    if (batch.state !== 'ready') return <ManualReviewQueueView selectedDate={selectedDate} today={today} view={{ state: 'held' }} />;
    const rows = batch.items.map(({ caseId, view, confirm }) => {
      async function approve() {
        'use server';
        return confirm ? confirmManualInitialReview(confirm, { action: 'approve' }, manualInitialReviewPorts) : 'denied' as const;
      }
      return { caseId, view, approve: confirm ? approve : undefined };
    });
    return <DailyApproval key={randomUUID()} workDate={selectedDate} rows={rows} />;
  }
  const queue = await readManualReviewQueue(selectedDate, manualInitialReviewPorts);
  if (!manualInitialReviewPorts.permitted() || queue.state === 'denied') notFound();

  return <ManualReviewQueueView selectedDate={selectedDate} today={today}
    view={workDate === undefined ? { state: 'choose' } : 'cases' in queue ? queue : { state: 'held' }} />;
}
