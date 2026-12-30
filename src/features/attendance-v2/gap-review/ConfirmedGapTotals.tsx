import { Typography } from '@/components/ui/mui';
import { formatVerifiedSeconds } from '@/features/attendance-v2/self-actuals/selfVerifiedActuals';

/** Subtotals of the already compared gaps only; not all breaks or all work in the day. */
export function ConfirmedGapTotals({ gaps }: { gaps: readonly { worked: number; rest: number }[] }) {
  if (gaps.length < 2) return null;
  const worked = gaps.reduce((sum, gap) => sum + gap.worked, 0);
  const rest = gaps.reduce((sum, gap) => sum + gap.rest, 0);
  return <Typography>
    訪問間の{gaps.length}区間の合計：勤務 {formatVerifiedSeconds(worked)} ／ 休憩 {formatVerifiedSeconds(rest)}
  </Typography>;
}
