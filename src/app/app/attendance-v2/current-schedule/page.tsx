import { z } from 'zod';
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
  const { date, ...search } = await searchParams;
  if (date !== undefined && (typeof date !== 'string' || !z.iso.date().safeParse(date).success ||
      date.slice(0, 7) !== search.month)) notFound();
  const result = await readOwnCurrentSchedulePage(search, new Date(), ownCurrentSchedulePorts);
  if (!result || !isAttendanceV2RuntimePermitted()) notFound();
  const { month, previousMonth, nextMonth, label } = result.month;
  const confirmed = `${OWN_CONFIRMED_SCHEDULE_PATH}?month=${month}`;
  const actuals = `/app/attendance-v2/me/actuals?month=${month}`;
  return (
    <PageLayout>
      <PageBody>
        <PageHeader title="自分の勤務予定" description={`${label}（日本時間）`} />
        <Stack spacing={2}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
            <AppButton variant="text" href={date ? `${actuals}&date=${date}` : actuals} sx={{ alignSelf: 'flex-start', minHeight: 44 }}>
              {date ? 'この日の実働を開く' : '同じ月の実働に戻る'}
            </AppButton>
            <AppButton variant="outlined" href={date ? `${confirmed}&date=${date}#schedule-${date}` : confirmed} sx={{ alignSelf: 'flex-start', minHeight: 44 }}>
              {date ? 'この日の確定済み予定を開く' : '同じ月の確定済み予定を開く'}
            </AppButton>
            {date && <AppButton variant="text" href={`/app/attendance-v2/current-schedule?month=${month}`} sx={{ minHeight: 44 }}>
              この月の予定をすべて表示
            </AppButton>}
          </Stack>
          <OwnScheduleMonthNavigation month={month} previousMonth={previousMonth} nextMonth={nextMonth} />
          <OwnCurrentScheduleCard view={result.view} date={date} />
        </Stack>
      </PageBody>
    </PageLayout>
  );
}
