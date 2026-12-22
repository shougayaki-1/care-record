import { EmptyState, SectionCard } from '@/components/ui/Layout';
import { Box, Stack, Typography } from '@/components/ui/mui';
import { projectOwnVisibleScheduleDays, type OwnScheduleDay } from './projectOwnVisibleScheduleDays';
import type { OwnCurrentScheduleWindow } from './readOwnCurrentSchedule';

const time = new Intl.DateTimeFormat('ja-JP', {
  timeZone: 'Asia/Tokyo', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const calendarDay = new Intl.DateTimeFormat('ja-JP', {
  timeZone: 'Asia/Tokyo', month: 'long', day: 'numeric', weekday: 'short',
});

function ShiftGroup({ title, cancelled, days }: Readonly<{
  title: string;
  cancelled?: boolean;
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
                  <time dateTime={segment.startAt}>{time.format(new Date(segment.startAt))}</time>
                  〜<time dateTime={segment.endAt}>{time.format(new Date(segment.endAt))}</time>（日本時間）
                  {(segment.continuesFromEarlierMonth || segment.continuesIntoNextMonth) && (
                    <Box component="span" sx={{ display: 'block', color: 'text.secondary' }}>
                      {[segment.continuesFromEarlierMonth && '前の月から継続', segment.continuesIntoNextMonth && '翌月に継続'].filter(Boolean).join('・')}
                    </Box>
                  )}
                </Typography>
              ))}
            </Stack>
          </Box>
        ))}
      </Stack>
    </Box>
  );
}

export function OwnCurrentScheduleCard({ view }: Readonly<{ view: OwnCurrentScheduleWindow }>) {
  const days = view.status === 'unavailable' ? null : projectOwnVisibleScheduleDays(view);
  return (
    <SectionCard role="region" aria-label="現時点の勤務予定">
      <Typography component="h2" variant="h6">現時点の勤務予定</Typography>
      <Typography variant="body2" color="text.secondary">
        現在確認できる本人分の予定です。実績・当初確定版・正式所定ではありません。
      </Typography>
      <Typography variant="body2" color="text.secondary">
        表示時刻は予定区間です。適用日・登録日時・当初の版は確認できません。
      </Typography>
      {!days ? (
        <EmptyState title="予定を表示できません" description="表示に必要な情報を確認できませんでした。" />
      ) : days.current.length === 0 && days.cancelled.length === 0 ? (
        <EmptyState title="表示できる予定はありません" description="勤務や予定が存在しないことを示すものではありません。" />
      ) : (
        <>
          <ShiftGroup title="現行の予定" days={days.current} />
          <ShiftGroup title="取消済み" cancelled days={days.cancelled} />
        </>
      )}
    </SectionCard>
  );
}
