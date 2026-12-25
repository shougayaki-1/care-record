import { notFound } from 'next/navigation';
import { AppButton, PageBody, PageHeader, PageLayout } from '@/components/ui';
import { Stack } from '@/components/ui/mui';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { OwnCurrentScheduleCard } from '@/features/attendance-v2/schedule/OwnCurrentScheduleCard';
import { OwnScheduleMonthNavigation } from '@/features/attendance-v2/schedule/OwnScheduleMonthNavigation';
import { OWN_CONFIRMED_SCHEDULE_PATH } from '../me/confirmed-schedule/ownConfirmedSchedule';
import { ownCurrentSchedulePorts } from './ownCurrentSchedulePorts';
import { readOwnCurrentSchedulePage } from './ownCurrentScheduleWeb';

export const dynamic = 'force-dynamic';
type Params = Record<string, string | string[] | undefined>;

export default async function OwnCurrentSchedulePage({ searchParams }: { searchParams: Promise<Params> }) {
  if (!isAttendanceV2RuntimePermitted()) notFound();
  const result = await readOwnCurrentSchedulePage(await searchParams, new Date(), ownCurrentSchedulePorts);
  if (!result || !isAttendanceV2RuntimePermitted()) notFound();
  const { month, previousMonth, nextMonth, label } = result.month;
  return (
    <PageLayout>
      <PageBody>
        <PageHeader title="自分の勤務予定" description={`${label}（日本時間）`} />
        <Stack spacing={2}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
            <AppButton variant="text" href={`/app/attendance-v2/me/actuals?month=${month}`} sx={{ alignSelf: 'flex-start', minHeight: 44 }}>
              同じ月の実働に戻る
            </AppButton>
            <AppButton variant="outlined" href={`${OWN_CONFIRMED_SCHEDULE_PATH}?month=${month}`} sx={{ alignSelf: 'flex-start', minHeight: 44 }}>
              同じ月の確定済み予定を開く
            </AppButton>
          </Stack>
          <OwnScheduleMonthNavigation month={month} previousMonth={previousMonth} nextMonth={nextMonth} />
          <OwnCurrentScheduleCard view={result.view} />
        </Stack>
      </PageBody>
    </PageLayout>
  );
}
