import { notFound, redirect } from 'next/navigation';
import { z } from 'zod';
import { AppButton, InnerPageHeader, PageBody, PageLayout, SectionCard } from '@/components/ui';
import { Stack, Typography } from '@/components/ui/mui';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { withSafeError } from '@/utils/errors';
import { createSessionClient } from '@/utils/supabase/auth';
import { readSelfAttendanceActiveWorkspace } from '../../../../me/readSelfAttendanceWorkspace';
import { pinWorkspace } from '../../../identity/additional/additionalIdentityWeb';

export const dynamic = 'force-dynamic';
export const metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' } as const;
const review = z.strictObject({
  day: z.iso.date(), office: z.string().min(1).max(240), state: z.enum(['pending', 'allowed', 'revoked']),
  version: z.string().regex(/^[1-9]\d*$/), expires: z.iso.datetime({ offset: true }),
});

async function access(task: string, change?: { pin: string; version: string; action: 'allow' | 'revoke' }) {
  if (!isAttendanceV2RuntimePermitted()) return null;
  const w = await readSelfAttendanceActiveWorkspace();
  if (!w || (change && pinWorkspace(w) !== change.pin) || !z.uuid().safeParse(task).success) return null;
  const client = await createSessionClient();
  const { data, error } = await client.rpc('review_attendance_v2_multi_office', {
    p_org: w.organizationId, p_task: task, p_action: change?.action ?? 'read', p_expected: change?.version ?? '',
  });
  const current = await readSelfAttendanceActiveWorkspace();
  const parsed = review.safeParse(data);
  if (error || !parsed.success || !current || !isAttendanceV2RuntimePermitted() ||
      pinWorkspace(current) !== pinWorkspace(w) || Date.parse(parsed.data.expires) <= Date.now()) return null;
  return { ...parsed.data, pin: pinWorkspace(w) };
}

export default async function Page({ params }: { params: Promise<{ task: string }> }) {
  const { task } = await params;
  const row = await access(task).catch(() => null);
  if (!row) notFound();
  const { pin, version, state } = row;
  async function decide() {
    'use server';
    if (state === 'revoked') notFound();
    const result = await withSafeError('multiOfficeReview', () =>
      access(task, { pin, version, action: state === 'pending' ? 'allow' : 'revoke' }));
    if (!result) notFound();
    redirect('/app/attendance-v2/admin/permissions/multi-office/' + task);
  }
  return <PageLayout>
    <InnerPageHeader title="通算実働の閲覧決裁" titleComponent="h1" />
    <PageBody maxWidth="sm"><SectionCard><Stack spacing={2}>
      <Typography>{row.office}　{row.day}　案件 {task.slice(0, 8)}</Typography>
      <Typography>この月締め案件の担当者に、対象日の合計時間だけを開示します。事業所別の明細は含みません。</Typography>
      <Typography>期限 {new Date(row.expires).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })}（日本時間）。訂正後は再決裁が必要です。</Typography>
      <Typography role="status">{{ pending: '決裁待ち', allowed: '閲覧を許可しました', revoked: '閲覧許可を取り消しました' }[state]}</Typography>
      {state !== 'revoked' && <form action={decide}>
        <AppButton type="submit">{state === 'pending' ? 'この日の閲覧を許可' : '閲覧許可を取り消す'}</AppButton>
      </form>}
    </Stack></SectionCard></PageBody>
  </PageLayout>;
}
