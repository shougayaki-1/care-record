import { EmptyState, SectionCard } from '@/components/ui/Layout';
import { Box, Stack, Typography } from '@/components/ui/mui';
import type { OwnCurrentScheduleWindow } from './readOwnCurrentSchedule';

const time = new Intl.DateTimeFormat('ja-JP', {
  timeZone: 'Asia/Tokyo', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

type Visible = Extract<OwnCurrentScheduleWindow, { status: 'visible-current-plan' }>;
function ShiftGroup({ title, cancelled, shifts }: Readonly<{
  title: string;
  cancelled?: boolean;
  shifts: Visible['shifts'];
}>) {
  if (shifts.length === 0) return null;
  return (
    <Box component="section" aria-label={title} sx={{ mt: 2, minWidth: 0 }}>
      <Typography component="h3" variant="subtitle2">{title}</Typography>
      {cancelled && <Typography variant="body2" color="text.secondary">現在の予定には含みません。</Typography>}
      <Stack component="ul" spacing={1} sx={{ mt: 1, mb: 0, pl: 2.5, minWidth: 0 }}>
        {shifts.map(shift => (
          <Box component="li" sx={{ minWidth: 0, overflowWrap: 'anywhere' }} key={shift.key}>
            {shift.segments.map(segment => (
              <Typography key={segment.startAt} variant="body2">
                <time dateTime={segment.startAt}>{time.format(new Date(segment.startAt))}</time>
                〜<time dateTime={segment.endAt}>{time.format(new Date(segment.endAt))}</time>（日本時間）
              </Typography>
            ))}
          </Box>
        ))}
      </Stack>
    </Box>
  );
}

export function OwnCurrentScheduleCard({ view }: Readonly<{ view: OwnCurrentScheduleWindow }>) {
  return (
    <SectionCard role="region" aria-label="現時点の勤務予定">
      <Typography component="h2" variant="h6">現時点の勤務予定</Typography>
      <Typography variant="body2" color="text.secondary">
        現在確認できる本人分の予定です。実績・当初確定版・正式所定ではありません。
      </Typography>
      <Typography variant="body2" color="text.secondary">
        表示時刻は予定区間です。適用日・登録日時・当初の版は確認できません。
      </Typography>
      {view.status === 'unavailable' ? (
        <EmptyState title="予定を表示できません" description="表示に必要な情報を確認できませんでした。" />
      ) : view.shifts.length === 0 ? (
        <EmptyState title="表示できる予定はありません" description="勤務や予定が存在しないことを示すものではありません。" />
      ) : (
        <>
          <ShiftGroup title="現行の予定" shifts={view.shifts.filter(shift => shift.status === 'current-plan')} />
          <ShiftGroup title="取消済み" cancelled shifts={view.shifts.filter(shift => shift.status === 'cancelled')} />
        </>
      )}
    </SectionCard>
  );
}
