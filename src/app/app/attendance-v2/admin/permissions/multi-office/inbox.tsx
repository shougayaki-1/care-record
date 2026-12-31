import 'server-only';
import { z } from 'zod';
import { firstReviewPage, parseReviewPage, type ReviewPosition } from '../../../reviewPage';
import { ReviewPageNav } from '../../../ReviewPageNav';
import { AppButton } from '@/components/ui';
import { Stack } from '@/components/ui/mui';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { createSessionClient } from '@/utils/supabase/auth';
import { readSelfAttendanceActiveWorkspace } from '../../../me/readSelfAttendanceWorkspace';
import { pinWorkspace } from '../../identity/additional/additionalIdentityWeb';

const entries = z.array(z.strictObject({
  task: z.uuid(), day: z.iso.date(), state: z.enum(['pending', 'allowed', 'revoked']),
})).max(10);

export const reviewInboxPath = '/app/attendance-v2/admin/permissions/multi-office';

export async function multiOfficeInbox(position: ReviewPosition = firstReviewPage) {
  const afterId = position.id;
  if (afterId !== null && !z.uuid().safeParse(afterId).success) return null;
  if (!isAttendanceV2RuntimePermitted()) return null;
  const actor = await readSelfAttendanceActiveWorkspace();
  if (!actor) return null;
  const client = await createSessionClient();
  const { data, error } = await client.rpc('list_attendance_v2_multi_office_tasks_page', {
    p_org: actor.organizationId, p_reverse: position.reverse, ...(afterId ? { p_after: afterId } : {}),
  });
  const page = parseReviewPage(data, 10, position, raw => {
    const parsed = entries.safeParse(raw);
    return parsed.success ? parsed.data : null;
  }, row => row.task);
  if (error || !page || (!position.id && !page.rows.length)) return null;
  const after = await readSelfAttendanceActiveWorkspace();
  if (!after || pinWorkspace(actor) !== pinWorkspace(after) || !isAttendanceV2RuntimePermitted()) return null;
  if (!page.rows.length) return false;
  return <Stack spacing={1}>
    {page.rows.map(({ task, day, state }) => <AppButton key={task} variant="outlined"
      href={'/app/attendance-v2/admin/permissions/multi-office/' + task}>
      通算実働の閲覧決裁　{day}　{task.slice(0, 8)}　{{ pending: '決裁待ち', allowed: '許可中', revoked: '取消済み' }[state]}
    </AppButton>)}
    <ReviewPageNav path={reviewInboxPath} position={position} previous={page.previous} next={page.next} />
  </Stack>;
}
