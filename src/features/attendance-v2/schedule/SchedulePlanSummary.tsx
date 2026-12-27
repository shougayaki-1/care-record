import { Stack, Typography } from '@/components/ui/mui';
import type { SchedulePlan } from './versionedScheduleContract';

export const labelTime = (s: number) => [
  Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60,
].map(n => String(n).padStart(2, '0')).slice(0, s % 60 === 0 ? 2 : 3).join(':');

export function SchedulePlanSummary({ title, plan }: Readonly<{ title: string; plan: SchedulePlan }>) {
  return <Stack spacing={0.5}>
    <Typography component="h3" variant="subtitle2">{title}</Typography>
    {plan.kind === 'cancelled' ? <Typography>取消</Typography> : plan.kind === 'no-schedule' ? <Typography>予定なし（人間確認済みの版）</Typography> : (
      <Stack component="ul" spacing={0.25} sx={{ my: 0, pl: 2.5 }}>
        {plan.intervals.map(i => <Typography component="li" key={i.startSecond} variant="body2">
          {labelTime(i.startSecond)} 〜 {labelTime(i.endSecond)}
        </Typography>)}
      </Stack>
    )}
  </Stack>;
}
