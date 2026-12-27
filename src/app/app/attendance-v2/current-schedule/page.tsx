import { SchedulePlanSummary } from '@/features/attendance-v2/schedule/SchedulePlanSummary';
import { ownConfirmedSchedulePorts } from '../me/confirmed-schedule/ownConfirmedSchedulePorts';
import { z } from 'zod';
import { notFound } from 'next/navigation';
import { AppButton, PageBody, PageHeader, PageLayout, SectionCard } from '@/components/ui';
import { Stack, Typography } from '@/components/ui/mui';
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
  const result = await readOwnCurrentSchedulePage(search, new Date(), ownCurrentSchedulePorts,
    date ? { day: date, ports: ownConfirmedSchedulePorts } : undefined);
  if (!result || !isAttendanceV2RuntimePermitted()) notFound();
  const { publication } = result;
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
          {date && result.view.status === 'visible-current-plan' && <SectionCard component="section" aria-labelledby="published-day">
            <Stack spacing={1.5}>
              <Typography component="h2" id="published-day" variant="h6">{date} の確定済み勤務予定（日本時間）</Typography>
              {publication ? <>
                <Typography variant="body2" color="text.secondary">
                  勤務日ごとの確定版です。現在のシフトには前日から続く予定も含まれるため、時刻の違いだけで変更や実働を判断できません。
                </Typography>
                <SchedulePlanSummary title={`最新の確定版（版 ${publication.latest.version}）`} plan={publication.latest.plan} />
                {publication.original && <SchedulePlanSummary title={`最初の確定版（版 ${publication.original.version}）`} plan={publication.original.plan} />}
              </> : <Typography role="status">{publication === null
                ? 'この日の確定版は未登録です。「予定なし」の確定や取消とは異なります。'
                : 'この日の確定版を確認できません。予定の有無は判断できません。'}</Typography>}
            </Stack>
          </SectionCard>}
        </Stack>
      </PageBody>
    </PageLayout>
  );
}
