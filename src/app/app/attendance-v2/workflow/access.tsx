import 'server-only';
import { reviewRecovery } from './reissue';
import { z } from 'zod';
import { firstReviewPage, parseReviewPage, type ReviewPosition } from '../reviewPage';
import { ReviewPageNav } from '../ReviewPageNav';
import { AppButton } from '@/components/ui';
import { Stack } from '@/components/ui/mui';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { createSessionClient } from '@/utils/supabase/auth';
import { readSelfAttendanceActiveWorkspace } from '../me/readSelfAttendanceWorkspace';
import { pinWorkspace } from '../admin/identity/additional/additionalIdentityWeb';

export const purposes = {
  visit_comparison: { title: '訪問時間と請求の照合', submit: '提供と付随業務を確認して提出',
    labels: ['提供（秒）', '承認請求（秒）', '確認済み事業所負担（秒）', '記録作成（秒）'] },
  leave_effect: { title: '全日休暇', submit: 'この日の全日休暇を申請',
    labels: ['申請前残数（半日単位）', '実働（秒）', '予定（秒）', '給与対象（秒）'] },
  work_limit: { title: '勤務見込み', submit: '実績と予定を確認して提出',
    labels: ['実績（秒）', '未消化の予定（秒）', '目標（秒）', '通知の基準（%）'] },
  gross_lines: { title: '給与明細の本人公開', submit: '',
    labels: ['基本給（円）', '資格手当（円）', '訪問数', '訪問単価（円）', '時間外（秒）', '時間外時給（円）', '夜勤回数', '夜勤単価（円）', '交通費（円）'] },
};
export const phases = { draft: '申請前', prepared: '公開前', submit: '審査待ち', approve: '承認済み', reject: '不承認', cancel: '取消済み' };
const row = z.strictObject({
  day: z.iso.date(), purpose: z.enum(['leave_effect','work_limit','gross_lines','visit_comparison']),
  phase: z.enum(['draft','prepared','submit','approve','reject','cancel']), own: z.boolean(),
});
const details = row.extend({ figures: z.array(z.number().int().nonnegative()).max(16) });
const tasks = z.array(row.extend({ ticket: z.uuid() })).max(20);
const command = z.enum(['submit','approve','reject','cancel','renew-approval','cancel-approval']);

export async function openTask(ticket: string, change?: { pin: string; action: unknown }) {
  if (!isAttendanceV2RuntimePermitted()) return null;
  const actor = await readSelfAttendanceActiveWorkspace();
  if (!actor || (change && pinWorkspace(actor) !== change.pin) || !z.uuid().safeParse(ticket).success) return null;
  const parsed = command.safeParse(change?.action);
  if (change && !parsed.success) return null;
  const client = await createSessionClient();
  const { data, error } = await client.rpc('attendance_v2_workflow', {
    p_org: actor.organizationId, p_ticket: ticket, p_action: parsed.success ? parsed.data : 'read',
  });
  const result = details.safeParse(data);
  if (error || !result.success) return null;
  // The four stage-two figures remain the comparison-only contract.
  const leaveRequest = result.data.purpose === 'leave_effect' && result.data.figures.length === 5 && result.data.figures[4] === 1;
  if (!leaveRequest && result.data.figures.length !== purposes[result.data.purpose].labels.length) return null;
  const after = await readSelfAttendanceActiveWorkspace();
  if (!after || pinWorkspace(actor) !== pinWorkspace(after) || !isAttendanceV2RuntimePermitted()) return null;
  return { ...result.data, leaveRequest, pin: pinWorkspace(actor) };
}

export const reviewInboxPath = '/app/attendance-v2/workflow';

export async function workflowLinks(position: ReviewPosition = firstReviewPage) {
  const afterId = position.id;
  if (afterId !== null && !z.uuid().safeParse(afterId).success) return null;
  if (!isAttendanceV2RuntimePermitted()) return null;
  const w = await readSelfAttendanceActiveWorkspace();
  if (!w) return null;
  const client = await createSessionClient();
  const { data, error } = await client.rpc('list_attendance_v2_workflow_page', {
    p_org: w.organizationId, p_reverse: position.reverse, ...(afterId ? { p_after: afterId } : {}),
  });
  const page = parseReviewPage(data, 20, position, raw => {
    const parsed = tasks.safeParse(raw);
    return parsed.success ? parsed.data : null;
  }, row => row.ticket);
  if (error || !page) return null;
  const recovery = afterId === null ? await reviewRecovery(pinWorkspace(w)).catch(() => null) : null;
  if (!position.id && !page.rows.length && !recovery) return null;
  const after = await readSelfAttendanceActiveWorkspace();
  if (!after || pinWorkspace(w) !== pinWorkspace(after) || !isAttendanceV2RuntimePermitted()) return null;
  if (!page.rows.length) return recovery ?? false;
  return <Stack spacing={1}>
    {recovery}
    {page.rows.map(({ day, purpose, ticket, phase, own }) =>
      <AppButton key={ticket} variant="outlined" href={'/app/attendance-v2/workflow/' + ticket}>
        {own ? '本人' : '担当'}　{day}　{purpose === 'leave_effect' ? '休暇申請' : purposes[purpose].title}　{phases[phase]}　{ticket.slice(0, 8)}
      </AppButton>)}
    <ReviewPageNav path={reviewInboxPath} position={position} previous={page.previous} next={page.next} />
  </Stack>;
}
