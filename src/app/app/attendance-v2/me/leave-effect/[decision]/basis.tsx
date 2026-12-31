import { renderLeaveTerms } from '../../../workflow/LeaveTerms';
import { LeavePlan } from './LeavePlan';
import { z } from 'zod';
import { Stack, Typography } from '@/components/ui/mui';
import { readEvidence } from '../../evidence';

const lot = z.strictObject({
  kind: z.enum(['statutory','custom']), carried: z.number().int().nonnegative(), granted: z.number().int().nonnegative(),
  consumed: z.number().int().nonnegative(), validFrom: z.iso.date(), expires: z.iso.date(), due: z.iso.date().nullable(),
});
export async function leaveEvidence(decision: string) {
  const data = await readEvidence(decision, 'leave_effect', lot).catch(() => null);
  if (!data) return null;
  const r = data.evidence;
  if (r.carried + r.granted - r.consumed - 2 !== data.comparison.measures[0]) return null;
  return <Stack spacing={1}>
    <Typography component="h2" variant="h6">{r.kind === 'custom' ? '独自休暇' : '年次有給休暇'}の残数根拠</Typography>
    <Typography>繰越 {r.carried / 2}日 ＋ 付与 {r.granted / 2}日 − 取得済 {r.consumed / 2}日 − 今回 1日</Typography>
    <Typography>取得開始 {r.validFrom}　失効日 {r.expires}</Typography>
    {r.due && <Typography>取得義務の確認期限 {r.due}</Typography>}
    {(await renderLeaveTerms(decision))?.content}
    <LeavePlan key={decision} kind={r.kind} halfDays={data.comparison.measures[0]} asOf={data.comparison.day} expires={r.expires} />
  </Stack>;
}
