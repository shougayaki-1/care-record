import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { OwnApprovedIntervalsView } from './OwnApprovedIntervalsView';
import { ownApprovedIntervalsPorts } from './ownApprovedIntervalsPorts';
import { readOwnApprovedIntervalsPage } from './readOwnApprovedIntervalsPage';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: '承認済みの勤務・休憩を確認', robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default async function OwnApprovedIntervalsPage(props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!isAttendanceV2RuntimePermitted()) notFound();
  const page = await readOwnApprovedIntervalsPage(await props.searchParams, new Date(), ownApprovedIntervalsPorts);
  if (!page || !isAttendanceV2RuntimePermitted()) notFound();
  return <OwnApprovedIntervalsView {...page} />;
}
