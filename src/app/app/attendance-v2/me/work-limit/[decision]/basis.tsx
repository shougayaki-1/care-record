import { z } from 'zod';
import { Stack, Typography } from '@/components/ui/mui';
import { checkMonthlyLimits } from '@/features/attendance-v2/work-gap/workLimits';
import { renderLimitFollowup } from '../../../workflow/LimitFollowup';
import { readEvidence } from '../../evidence';

const term = z.strictObject({
  policy: z.number().int().positive(),
  months: z.array(z.strictObject({
    month: z.string().regex(/^\d{4}-\d{2}$/), overtimeSeconds: z.number().int().nonnegative(), holidaySeconds: z.number().int().nonnegative(),
  })).max(6),
});
function verdict(exceeded: boolean | null) {
  return exceeded === null ? '期間不足・判定保留' : exceeded ? '基準超過' : '基準内';
}
export async function monthlyEvidence(decision: string) {
  const data = await readEvidence(decision, 'work_limit', term).catch(() => null);
  if (!data) return null;
  const limits = checkMonthlyLimits(data.comparison.day.slice(0, 7), data.evidence.months);
  if (!limits) return null;
  return <Stack spacing={1}>
    <Typography component="h2" variant="h6">月別の確認（協定第{data.evidence.policy}版）</Typography>
    <Typography>単月　{verdict(limits.singleExceeded)}</Typography>
    {limits.rolling.map(x => <Typography key={x.months}>{x.months}か月平均　{verdict(x.exceeded)}</Typography>)}
    <Typography>休日を含めた確認用の指標です。未取得の月はゼロに換算しません。</Typography>
    {await renderLimitFollowup(decision)}
  </Stack>;
}
