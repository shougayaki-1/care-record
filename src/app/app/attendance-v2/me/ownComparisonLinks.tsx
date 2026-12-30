import 'server-only';
import { z } from 'zod';
import { AppButton } from '@/components/ui';
import { Stack, Typography } from '@/components/ui/mui';
import { readAttendanceV2SelfContext } from '@/features/attendance-v2/access/selfReadContext';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { createSessionClient } from '@/utils/supabase/auth';
import { readSelfAttendanceActiveWorkspace } from './readSelfAttendanceWorkspace';

const labels = new Map([
  ['leave_effect', '全日休暇の反映候補'],
  ['work_limit', '勤務目標のお知らせ'],
  ['gross_lines', '自分の支給明細（比較用）'],
  ['visit_comparison', '自分の訪問時間の照合'],
  ['visit_extension', '勤務延長の確認'],
]);
const inbox = z.array(z.strictObject({ decision: z.uuid(), day: z.iso.date(), purpose: z.string() })).max(10);

export async function ownComparisonLinks() {
  if (!isAttendanceV2RuntimePermitted()) return null;
  const actor = await readSelfAttendanceActiveWorkspace();
  if (!actor) return null;
  const own = await readAttendanceV2SelfContext({ organizationId: actor.organizationId, projection: 'current' });
  if (own.status !== 'available-context' || own.mode !== 'formal' || own.actorId !== actor.actorId) return null;
  const db = await createSessionClient();
  if (!isAttendanceV2RuntimePermitted()) return null;
  const { data, error } = await db.rpc('list_attendance_v2_own_comparisons', {
    p_org: actor.organizationId, p_mode: own.modeVersion, p_grant: own.grantVersion,
  });
  const result = inbox.safeParse(data);
  if (error || !result.success) return null;
  const links = result.data.filter(item => labels.has(item.purpose));
  if (!links.length) return null;
  const after = await readSelfAttendanceActiveWorkspace();
  if (!after || after.sessionId !== actor.sessionId || after.actorId !== actor.actorId
    || after.organizationId !== actor.organizationId || !isAttendanceV2RuntimePermitted()) return null;
  return <Stack spacing={1}>
    <Typography component="h3" variant="subtitle1">自分宛ての確認事項（最新10件）</Typography>
    {links.map(({ decision, day, purpose }) => <AppButton key={decision} variant="outlined"
      href={'/app/attendance-v2/me/' + purpose.replaceAll('_', '-') + '/' + decision}>
      {day}　{labels.get(purpose)}
    </AppButton>)}
  </Stack>;
}
