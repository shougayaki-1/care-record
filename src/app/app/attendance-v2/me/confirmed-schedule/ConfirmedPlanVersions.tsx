import { Stack, Typography } from '@/components/ui/mui';
import { labelTime, SchedulePlanSummary } from '@/features/attendance-v2/schedule/SchedulePlanSummary';
import type { ConfirmedScheduleMonth } from './ownConfirmedSchedule';
import { confirmedPlanChanges } from './confirmedPlanChanges';

const dt = new Intl.DateTimeFormat('ja-JP', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Tokyo' });
export const planLabel = { scheduled: '勤務予定あり', cancelled: '取消', 'no-schedule': '予定なし' };

type ConfirmedPlanDay = ConfirmedScheduleMonth['dates'][number];

/** Existing approved endpoint versions only. The intervening history is not part of this read. */
export function ConfirmedPlanVersions({ original, latest, showTimeZoneInTitle = true }: Readonly<{
  original: ConfirmedPlanDay['original']; latest: ConfirmedPlanDay['latest']; showTimeZoneInTitle?: boolean;
}>) {
  const changes = original ? confirmedPlanChanges(original.plan, latest.plan) : null;
  const timezone = showTimeZoneInTitle ? '・日本時間' : '';
  return <Stack spacing={1}>
    {original && changes && <Stack spacing={0.5}>
      <Typography component="h3" variant="subtitle2">最初の確定版からの変更（日本時間）</Typography>
      {!changes.changed && <Typography variant="body2">予定の状態と時間帯は同じです。</Typography>}
      {original.plan.kind !== latest.plan.kind && <Typography variant="body2">
        {planLabel[original.plan.kind]} → {planLabel[latest.plan.kind]}
      </Typography>}
      {([['追加された時間帯', changes.added], ['予定から外れた時間帯', changes.removed]] as const).map(([label, spans]) =>
        spans.length > 0 && <Typography key={label} variant="body2" sx={{ overflowWrap: 'anywhere' }}>
          {label}：{spans.map(span => labelTime(span.startSecond) + '〜' + labelTime(span.endSecond)).join('、')}
        </Typography>)}
    </Stack>}
    {([
      ['最新の確定版', latest], ['最初の確定版', original],
    ] as const).map(([title, version]) => version && <Stack key={title} spacing={0.5}>
      <SchedulePlanSummary title={`${title}（版 ${version.version}${timezone}）`} plan={version.plan} />
      <Typography variant="body2" color="text.secondary">
        提案 <time dateTime={version.proposedAt}>{dt.format(new Date(version.proposedAt))}</time> /
        確定 <time dateTime={version.confirmedAt}>{dt.format(new Date(version.confirmedAt))}</time>
      </Typography>
    </Stack>)}
  </Stack>;
}
