import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { isManualWorkDate } from '../me/manual/manualIntervalInput';
import { ManualReviewQueueView } from './ManualReviewQueueView';
import { manualInitialReviewPorts } from './manualInitialReviewPorts';
import { manualReviewTodayJst, readManualReviewQueue } from './manualInitialReviewWeb';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default async function ManualReviewQueuePage({ searchParams }: Readonly<{
  searchParams: Promise<{ workDate?: string | string[] }>;
}>) {
  if (!manualInitialReviewPorts.permitted()) notFound();
  const today = manualReviewTodayJst();
  const { workDate } = await searchParams;
  if (!manualInitialReviewPorts.permitted() || (workDate !== undefined && (!isManualWorkDate(workDate) || workDate > today))) notFound();
  const selectedDate = workDate ?? today;
  const queue = await readManualReviewQueue(selectedDate, manualInitialReviewPorts);
  if (!manualInitialReviewPorts.permitted() || queue.state === 'denied') notFound();

  return <ManualReviewQueueView selectedDate={selectedDate} today={today}
    view={workDate === undefined ? { state: 'choose' } : 'cases' in queue ? queue : { state: 'held' }} />;
}
