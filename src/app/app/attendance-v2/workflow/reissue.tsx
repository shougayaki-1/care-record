import 'server-only';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { AppButton } from '@/components/ui';
import { Stack, Typography } from '@/components/ui/mui';
import { isAttendanceV2RuntimePermitted as enabled } from '@/features/attendance-v2/access/runtimeSwitch';
import { withSafeError } from '@/utils/errors';
import { createSessionClient } from '@/utils/supabase/auth';
import { pinWorkspace } from '../admin/identity/additional/additionalIdentityWeb';
import { readSelfAttendanceActiveWorkspace as current } from '../me/readSelfAttendanceWorkspace';

const queue = '/app/attendance-v2/workflow';
const label = { leave_effect: '休暇', visit_comparison: '訪問時間と請求の照合', work_limit: '勤務見込み' };
const candidate = z.strictObject({
  ticket: z.uuid(), day: z.iso.date(),
  purpose: z.enum(['leave_effect', 'visit_comparison', 'work_limit']),
  reason: z.enum(['expired', 'reviewer']),
});
const candidates = z.array(candidate).max(20).refine(rows => new Set(rows.map(row => row.ticket)).size === rows.length);
const result = z.strictObject({ ticket: z.uuid() });

export async function resubmitReview(ticket: string, pin: string) {
  if (!enabled()) return null;
  const before = await current();
  if (!before || pinWorkspace(before) !== pin || !z.uuid().safeParse(ticket).success) return null;
  const client = await createSessionClient();
  if (!enabled()) return null;
  const { data, error } = await client.rpc('reissue_attendance_v2_workflow', {
    p_org: before.organizationId, p_ticket: ticket,
  });
  const parsed = result.safeParse(data);
  if (error || !parsed.success || parsed.data.ticket === ticket) return null;
  const after = await current();
  return enabled() && after && pinWorkspace(after) === pin ? parsed.data.ticket : null;
}

export async function reviewRecovery(pin: string) {
  if (!enabled()) return null;
  const before = await current();
  if (!before || pinWorkspace(before) !== pin) return null;
  const client = await createSessionClient();
  const { data, error } = await client.rpc('list_attendance_v2_workflow_reissues', { p_org: before.organizationId });
  const parsed = candidates.safeParse(data);
  if (error || !parsed.success || parsed.data.length === 0) return null;
  const after = await current();
  if (!enabled() || !after || pinWorkspace(after) !== pin) return null;
  return <Stack spacing={1}>
    <Typography>申請内容をそのまま現在の担当者に送れます。承認は担当者が行います。</Typography>
    {parsed.data.map(({ ticket, day, purpose, reason }) => {
      async function send() {
        'use server';
        const next = await withSafeError('attendanceReviewReissue', () => resubmitReview(ticket, pin)).catch(() => null);
        redirect(next ? queue + '/' + next : queue + '?recheck=1');
      }
      return <form key={ticket} action={send}>
        <AppButton type="submit" variant="outlined">
          {day}　{label[purpose]}　{reason === 'expired' ? '期限切れ' : '担当変更'}　再申請する
        </AppButton>
      </form>;
    })}
  </Stack>;
}
