import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { readOwnVisitMonth } from './readOwnVisitMonth';
import { OwnVisitMonthView } from './OwnVisitMonthView';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default async function OwnVisitMonthPage({ searchParams }: Readonly<{
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}>) {
  if (!isAttendanceV2RuntimePermitted()) notFound();
  const view = await readOwnVisitMonth(await searchParams, new Date());
  if (!view || !isAttendanceV2RuntimePermitted()) notFound();
  return <OwnVisitMonthView {...view} />;
}
