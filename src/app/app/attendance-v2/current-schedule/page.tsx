import { formatVerifiedSeconds } from '@/features/attendance-v2/self-actuals/selfVerifiedActuals';
import { ConfirmedPlanVersions } from '../me/confirmed-schedule/ConfirmedPlanVersions';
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
  const { date, compare, ...search } = await searchParams;
  if (compare !== undefined && (compare !== 'actuals' || !date)) notFound();
  if (date !== undefined && (typeof date !== 'string' || !z.iso.date().safeParse(date).success ||
      date.slice(0, 7) !== search.month)) notFound();
  const result = await readOwnCurrentSchedulePage(search, new Date(), ownCurrentSchedulePorts,
    date ? { day: date, ports: ownConfirmedSchedulePorts, showActuals: compare === 'actuals' } : undefined);
  if (!result || !isAttendanceV2RuntimePermitted()) notFound();
  const { publication, actual } = result;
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
          {date && result.view.status === 'visible-current-plan' && <Stack component="form" method="get"
            action={compare ? '/app/attendance-v2/current-schedule' : '/app/attendance-v2/current-schedule#schedule-actuals'} alignItems="flex-start">
            <input type="hidden" name="month" value={month} />
            <input type="hidden" name="date" value={date} />
            {!compare && <input type="hidden" name="compare" value="actuals" />}
            <AppButton type="submit" variant="outlined" sx={{ minHeight: 44 }}>
              {compare ? '予定のみ表示' : 'この日の実働も表示'}
            </AppButton>
          </Stack>}
          {compare && date && result.view.status === 'visible-current-plan' &&
            <SectionCard component="section" aria-labelledby="schedule-actuals">
              <Typography component="h2" id="schedule-actuals" tabIndex={-1} variant="h6" sx={{ scrollMarginTop: 12 }}>
                {date} の実働（日本時間）
              </Typography>
              <Typography role="status">{actual?.state === 'verified-work'
                ? '承認済み実働：' + formatVerifiedSeconds(actual.seconds)
                : actual?.state === 'confirmed-nonwork' ? '非勤務確認済み：0時間'
                : actual?.state === 'pending' ? '承認待ちです。'
                : actual?.state === 'remanded' ? '差戻しです。実働の内訳を確認してください。'
                : actual?.state === 'future' ? 'これからの日付です。'
                : 'この日の実働を確認できません。0時間とは限りません。'}</Typography>
              <Typography variant="body2" color="text.secondary">勤務日単位の確認状況です。個々の予定との対応や残業時間は判定していません。</Typography>
            </SectionCard>}
          <OwnCurrentScheduleCard view={result.view} date={date} />
          {date && result.view.status === 'visible-current-plan' && <SectionCard component="section" aria-labelledby="published-day">
            <Stack spacing={1.5}>
              <Typography component="h2" id="published-day" variant="h6">{date} の確定済み勤務予定（日本時間）</Typography>
              {publication ? <>
                <Typography variant="body2" color="text.secondary">
                  勤務日ごとの確定版です。現在のシフトには前日から続く予定も含まれるため、時刻の違いだけで変更や実働を判断できません。
                </Typography>
                <ConfirmedPlanVersions original={publication.original} latest={publication.latest} showTimeZoneInTitle={false} />
                {publication.original && <Typography variant="body2" color="text.secondary">
                  初版と最新の2版のみを比較しています。途中の変更や理由はこの画面では分かりません。
                </Typography>}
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
