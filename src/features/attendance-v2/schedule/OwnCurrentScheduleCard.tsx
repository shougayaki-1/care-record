import { AppButton } from '@/components/ui/AppButton';
import { EmptyState, SectionCard } from '@/components/ui/Layout';
import { Box, Stack, Typography } from '@/components/ui/mui';
import { projectOwnVisibleScheduleDays, type OwnScheduleDay } from './projectOwnVisibleScheduleDays';
import { formatPlanGap, gapsBeforePlansOnDay } from './visiblePlanGaps';
import type { OwnCurrentScheduleWindow } from './ownCurrentSchedule';

const time = new Intl.DateTimeFormat('ja-JP', {
  timeZone: 'Asia/Tokyo', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
// UTC and JST share the seconds field. Keep the exact RPC fraction because
// Date alone would make a shift ending just after midnight look like it ended at midnight.
function labelTimestamp(utc: string) {
  const minute = time.format(new Date(utc));
  const seconds = utc.slice(17, 19);
  const fraction = utc.slice(20, 26).replace(/0+$/, '');
  if (fraction) return `${minute}:${seconds}.${fraction}`;
  return seconds === '00' ? minute : `${minute}:${seconds}`;
}

const calendarDay = new Intl.DateTimeFormat('ja-JP', {
  timeZone: 'Asia/Tokyo', month: 'long', day: 'numeric', weekday: 'short',
});

function ShiftGroup({ title, cancelled, days, hideLinks }: Readonly<{
  title: string;
  cancelled?: boolean;
  hideLinks?: boolean;
  days: readonly OwnScheduleDay[];
}>) {
  if (days.length === 0) return null;
  return (
    <Box component="section" aria-label={title} sx={{ mt: 2, minWidth: 0 }}>
      <Typography component="h3" variant="subtitle2">{title}</Typography>
      {cancelled && <Typography variant="body2" color="text.secondary">現在の予定には含みません。</Typography>}
      <Stack spacing={1} sx={{ mt: 1, minWidth: 0 }}>
        {days.map(day => (
          <Box key={day.dateJst} sx={{ minWidth: 0 }}>
            <Typography component="h4" variant="subtitle2">{calendarDay.format(new Date(day.dateJst + 'T00:00:00+09:00'))}</Typography>
            <Stack component="ul" spacing={0.5} sx={{ my: 0, pl: 2.5, minWidth: 0 }}>
              {day.segments.map((segment, index) => (
                <Typography component="li" key={index} variant="body2" sx={{ overflowWrap: 'anywhere' }}>
                  <time dateTime={segment.startAt}>{labelTimestamp(segment.startAt)}</time>
                  〜<time dateTime={segment.endAt}>{labelTimestamp(segment.endAt)}</time>（日本時間）
                </Typography>
              ))}
            </Stack>
            {!hideLinks && <Stack direction="row" useFlexGap flexWrap="wrap" spacing={1}>
              <AppButton variant="text" sx={{ minHeight: 44 }}
                href={`/app/attendance-v2/me/confirmed-schedule?month=${day.dateJst.slice(0, 7)}&date=${day.dateJst}#schedule-${day.dateJst}`}
                aria-label={`この日の確定予定（${day.dateJst}・${title}）`}>この日の確定予定</AppButton>
              <AppButton variant="text" sx={{ minHeight: 44 }}
                href={`/app/attendance-v2/me/actuals?month=${day.dateJst.slice(0, 7)}&date=${day.dateJst}`}
                aria-label={`この日の実働（${day.dateJst}・${title}）`}>この日の実働</AppButton>
            </Stack>}
          </Box>
        ))}
      </Stack>
    </Box>
  );
}

type MonthDays = NonNullable<ReturnType<typeof projectOwnVisibleScheduleDays>>;

function visibleDays(month: MonthDays | null, date?: string) {
  if (!date || !month) return month;
  // Compare the unrounded wire times, including visible overnight segments.
  const midnight = Date.parse(date + 'T00:00:00+09:00');
  const boundary = (ms: number) => new Date(ms).toISOString().replace('.000Z', '.000000Z');
  const start = boundary(midnight);
  const end = boundary(midnight + 86_400_000);
  const intersecting = (days: readonly OwnScheduleDay[]) => days.flatMap(day => {
    const segments = day.segments.filter(segment => segment.startAt < end && segment.endAt > start);
    return segments.length ? [{ ...day, segments }] : [];
  });
  return { current: intersecting(month.current), cancelled: intersecting(month.cancelled) };
}

function VisiblePlanGapDetails({ month, date }: Readonly<{ month: MonthDays; date: string }>) {
  // Use all visible month segments for the previous endpoint, never a neighboring
  // month read or only the plans which overlap this day.
  const gaps = gapsBeforePlansOnDay(month.current, date);
  return <Box component="details" sx={{ mt: 1 }}>
    <Box component="summary" sx={{ cursor: 'pointer', minHeight: 44, py: 1 }}>この日に始まる予定の直前の空き時間</Box>
    {gaps.length ? <Stack component="ul" spacing={1} sx={{ my: 0, pl: 2.5 }}>
      {gaps.map(gap => <Typography component="li" variant="body2" key={gap.nextStart}>
        <time dateTime={gap.previousEnd}>{labelTimestamp(gap.previousEnd)}</time>
        {' 〜 '}<time dateTime={gap.nextStart}>{labelTimestamp(gap.nextStart)}</time>
        {'：'}{formatPlanGap(gap.microseconds)}
      </Typography>)}
    </Stack> : <Typography variant="body2">この月の表示範囲では、空き時間の両端を確認できる組み合わせがありません。</Typography>}
    <Typography variant="body2" color="text.secondary">
      表示中の現行予定だけを比べています。取消済みの予定は含みません。実際の休息時間や勤務間隔の基準を満たすかは判定していません。
    </Typography>
  </Box>;
}

export function OwnCurrentScheduleCard({ view, date }: Readonly<{ view: OwnCurrentScheduleWindow; date?: string }>) {
  const month = view.status === 'visible-current-plan' ? projectOwnVisibleScheduleDays(view) : null;
  const days = visibleDays(month, date);
  return (
    <SectionCard role="region" aria-label="現時点の勤務予定">
      <Typography component="h2" variant="h6">現時点の勤務予定</Typography>
      <Typography variant="body2" color="text.secondary">
        現在確認できる本人分の予定です。実績・当初確定版・正式所定ではありません。
      </Typography>
      <Typography variant="body2" color="text.secondary">
        月をまたぐ予定は選んだ月内の区間だけ表示します。予定から実働や所定時間を計算しません。
      </Typography>
      {date && <Typography component="p" variant="subtitle1">
        <time dateTime={date}>{date}</time> に重なる予定・取消のみを開始日別に表示しています。
      </Typography>}
      {!days ? (
        <EmptyState title="予定を表示できません" description="表示に必要な情報を確認できませんでした。" />
      ) : days.current.length === 0 && days.cancelled.length === 0 ? (
        <EmptyState title="表示できる予定はありません" description="勤務や予定が存在しないことを示すものではありません。" />
      ) : (
        <>
          <ShiftGroup title="現行の予定" days={days.current} hideLinks={!!date} />
          <ShiftGroup title="取消済み" cancelled days={days.cancelled} hideLinks={!!date} />
          {date && days.current.length > 0 && month && <VisiblePlanGapDetails month={month} date={date} />}
        </>
      )}
    </SectionCard>
  );
}
