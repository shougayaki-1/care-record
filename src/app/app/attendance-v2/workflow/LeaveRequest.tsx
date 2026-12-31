import 'server-only';
import { AppButton } from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { createSessionClient } from '@/utils/supabase/auth';
import { readSelfAttendanceActiveWorkspace } from '../me/readSelfAttendanceWorkspace';
import { pinWorkspace } from '../admin/identity/additional/additionalIdentityWeb';
import { LeaveBalance } from '../me/leave/LeaveBalance';
import { asDays, asDuration, asTime, review, unitLabels } from '../me/leave/contract';

export async function renderLeaveRequest(ticket: string, task: { pin: string; phase: string; own: boolean; day: string }) {
  if (!isAttendanceV2RuntimePermitted()) return null;
  const actor = await readSelfAttendanceActiveWorkspace();
  if (!actor || pinWorkspace(actor) !== task.pin) return null;
  const db = await createSessionClient();
  const { data, error } = await db.rpc('read_attendance_v2_leave_application', { p_org: actor.organizationId, p_ticket: ticket });
  const result = review.safeParse(data);
  if (error || !result.success || task.phase !== result.data.phase) return null;
  const after = await readSelfAttendanceActiveWorkspace();
  if (!after || pinWorkspace(after) !== task.pin || !isAttendanceV2RuntimePermitted()) return null;
  const item = result.data;
  const applied = item.phase === 'approve' && item.current;
  return { canApprove: item.current, reserved: item.reserved === true, content: <Stack spacing={1.5}>
    {!task.own && <Typography>申請者　{item.worker}</Typography>}
    <LeaveBalance value={item} />
    {item.reserved && <Alert severity="info">以前の承認分は残数から差し引いたままです。再承認すると同じ取得量を一度だけ反映します。取り消すと元の付与枠に戻ります。</Alert>}
    <Typography>申請内容　{unitLabels[item.unit]}　{item.start !== null && item.end !== null ?
      asTime(item.start) + '〜' + asTime(item.end) : asDays(item.charge, item.dayMinutes)}</Typography>
    {!item.current && <Alert severity="warning">勤務予定、休日暦、実働または休暇の残数を再確認してください。</Alert>}
    {item.phase !== 'reject' && item.phase !== 'cancel' && <Typography>
      {applied ? '反映済み' : '申請時の予定'}　休暇 {asDuration(item.scheduled)}　給与対象 {asDuration(item.paid)}　実働への加算 0分
    </Typography>}
    {item.phase === 'cancel' && <Typography>休暇の消化と予定・給与への反映を取り消しました。</Typography>}
    {task.own && <AppButton variant="outlined" href={'/app/attendance-v2/me/leave?day=' + task.day}>休暇台帳で確認</AppButton>}
  </Stack> };
}
