import type { Metadata } from 'next';
import { z } from 'zod';
import { notFound } from 'next/navigation';
import { OwnConfirmedScheduleView } from './OwnConfirmedScheduleView';
import { OWN_CONFIRMED_SCHEDULE_PATH, readOwnConfirmedSchedule } from './ownConfirmedSchedule';
import { ownConfirmedSchedulePorts } from './ownConfirmedSchedulePorts';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };
export default async function OwnConfirmedSchedulePage({ searchParams }: Readonly<{
  searchParams?: Promise<{ month?: string | string[]; date?: string | string[] }>;
}>) {
  if (!ownConfirmedSchedulePorts.enabled()) notFound();
  const { month, date: requested } = await searchParams ?? {};
  const selected = await readOwnConfirmedSchedule(ownConfirmedSchedulePorts, month);
  if (!selected || !ownConfirmedSchedulePorts.enabled()) notFound();
  // An optional anchor never expands the admitted month or supplies a data row.
  const date = typeof requested === 'string' && month === selected.month && requested.slice(0, 7) === selected.month
    && z.iso.date().safeParse(requested).success ? requested : null;
  return <OwnConfirmedScheduleView selected={selected} date={date} path={OWN_CONFIRMED_SCHEDULE_PATH} />;
}
