import { Stack, Typography } from '@/components/ui/mui';
import { asDays, asDuration, type LeaveSummary } from './contract';

export function LeaveBalance({ value }: { value: LeaveSummary }) {
  return <Stack spacing={0.5}>
    <Typography variant="subtitle1">{value.label}（{value.kind === 'custom' ? '独自' : '法定'}）</Typography>
    <Typography>残り {asDays(value.remaining, value.dayMinutes)}</Typography>
    <Typography variant="body2" color="text.secondary">
      付与 {asDays(value.granted, value.dayMinutes)}　繰越 {asDays(value.carried, value.dayMinutes)}　失効日 {value.expires}
    </Typography>
    {value.hourly !== null && <Typography variant="body2">時間単位で取得できる残り {asDuration(Math.min(value.remaining, value.hourly) * 60)}</Typography>}
    {value.required !== null && value.due && <Typography variant="body2">{value.due} までに必要な取得日数　あと {value.required / 2}日</Typography>}
  </Stack>;
}
