import { notFound } from 'next/navigation';
import { z } from 'zod';
import { PageHeader } from '@/components/ui/Layout';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { OwnCurrentScheduleCard } from '@/features/attendance-v2/schedule/OwnCurrentScheduleCard';
import { OwnScheduleMonthNavigation } from '@/features/attendance-v2/schedule/OwnScheduleMonthNavigation';
import { readOwnAttendanceV2CurrentSchedule } from '@/features/attendance-v2/schedule/readOwnCurrentSchedule';
import { readSelfAttendanceWorkspace } from '../me/readSelfAttendanceWorkspace';
import { resolveSelfAttendanceMonth } from '../me/selfAttendanceMonth';

// Never pre-render or share a selected session's schedule across users.
export const dynamic = 'force-dynamic';
const routeSelection = z.strictObject({
  month: z.string().optional(),
});

type Params = Record<string, string | string[] | undefined>;

export default async function OwnCurrentSchedulePage({ searchParams }: { searchParams: Promise<Params> }) {
  // No navigation or RLS reads while the existing feature killswitch is OFF.
  if (!isAttendanceV2RuntimePermitted()) notFound();
  const scope = routeSelection.safeParse(await searchParams);
  if (!scope.success) notFound();
  const month = resolveSelfAttendanceMonth(scope.data.month, new Date());
  if (!month) notFound();
  // The shared helper returns civil dates with an inclusive end. The schedule
  // RLS read uses a half-open window, so advance that civil day exactly once.
  const end = new Date(month.period.endDate + 'T00:00:00.000Z');
  end.setUTCDate(end.getUTCDate() + 1);
  if (end.getUTCFullYear() > 9999) notFound();
  const nextMonth = month.nextMonth === '9999-12' ? null : month.nextMonth;
  const workspace = await readSelfAttendanceWorkspace();
  if (!workspace) notFound();
  // Saved workspace is a selector only. The schedule read independently checks
  // current/formal self authorization, session identity and RLS before/after.
  const view = await readOwnAttendanceV2CurrentSchedule({
    organizationId: workspace.organizationId, fromDateJst: month.period.startDate, untilDateJstExclusive: end.toISOString().slice(0, 10),
  }, { ...workspace, readCurrent: readSelfAttendanceWorkspace });
  return (
    <>
      <PageHeader title="本人の勤務予定" description={`${month.label}（日本時間）`} />
      <OwnScheduleMonthNavigation month={month.month} previousMonth={month.previousMonth} nextMonth={nextMonth} />
      <OwnCurrentScheduleCard view={view} />
    </>
  );
}
