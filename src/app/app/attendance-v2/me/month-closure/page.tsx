import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { OwnMonthClosureView } from './OwnMonthClosureView';
import { ownMonthClosurePorts } from './ownMonthClosurePorts';
import { readOwnMonthClosure } from './readOwnMonthClosure';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: '自分の月締めの状態', robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default async function OwnMonthClosurePage(props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!isAttendanceV2RuntimePermitted()) notFound();
  const page = await readOwnMonthClosure(await props.searchParams, new Date(), ownMonthClosurePorts);
  if (!page || !isAttendanceV2RuntimePermitted()) notFound();
  return <OwnMonthClosureView month={page.month.month} label={page.month.label} state={page.state}
    progress={page.progress} readFailed={page.readFailed} canReturnToDashboard={page.canReturnToDashboard}
    adjacent={{ previousMonth: page.month.previousMonth, nextMonth: page.month.nextMonth }} />;
}
