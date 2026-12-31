import { renderLimitFollowup } from '../LimitFollowup';
import { renderLeaveTerms } from '../LeaveTerms';
import { notFound, redirect } from 'next/navigation';
import { AppButton, InnerPageHeader, PageBody, PageLayout, SectionCard } from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import { withSafeError } from '@/utils/errors';
import { openTask, phases, purposes } from '../access';

export const dynamic = 'force-dynamic';
export const metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' } as const;

export default async function Page({ params }: { params: Promise<{ ticket: string }> }) {
  const { ticket } = await params;
  const row = await openTask(ticket).catch(() => null);
  if (!row) notFound();
  const { pin, purpose, phase, own } = row;
  const spec = purposes[purpose];
  const leaveTerms = row.leaveRequest
    ? await (await import('../LeaveRequest')).renderLeaveRequest(ticket, row).catch(() => null)
    : purpose === 'leave_effect' ? await renderLeaveTerms(ticket, pin) : null;
  const reserved = !!leaveTerms && 'reserved' in leaveTerms && leaveTerms.reserved;
  const limits = purpose === 'work_limit' && phase === 'approve' ? await renderLimitFollowup(ticket, pin) : null;
  async function decide(form: FormData) {
    'use server';
    const values = form.getAll('choice');
    const result = await withSafeError('attendanceReview', () =>
      openTask(ticket, { pin, action: values.length === 1 ? values[0] : null }));
    if (!result) notFound();
    redirect('/app/attendance-v2/workflow/' + ticket);
  }
  return <PageLayout>
    <InnerPageHeader title={row.leaveRequest ? '休暇申請' : spec.title} titleComponent="h1" />
    <PageBody maxWidth="sm"><SectionCard><Stack spacing={2}>
      <Typography>{row.day}　案件 {ticket.slice(0, 8)}</Typography>
      <Typography role="status">{phases[phase]}</Typography>
      {!row.leaveRequest && <>
      <Stack component="dl" spacing={1}>
        {spec.labels.map((label, i) => <Stack key={label} direction="row" justifyContent="space-between">
          <Typography component="dt">{label}</Typography>
          <Typography component="dd" sx={{ m: 0 }}>{row.figures[i].toLocaleString('ja-JP')}</Typography>
        </Stack>)}
      </Stack>
      <Typography>承認後、本人に比較結果を公開します。正式な給与や請求は変更しません。</Typography>
      {purpose === 'leave_effect' && <Typography>全日1日を申請します。残数は承認時に半日単位で2減り、取消時に戻ります。</Typography>}
      </>}
      {purpose === 'work_limit' && <Typography>通知基準に達した場合だけお知らせします。実績は引き続き入力できます。</Typography>}
      {leaveTerms?.content}
      {purpose === 'leave_effect' && !leaveTerms && (phase === 'draft' || phase === 'submit' || phase === 'prepared')
        && <Alert severity="warning">{row.leaveRequest ? '休暇' : '全日休暇'}の適用条件を確認できないため、承認は保留です。</Alert>}
      {limits}
      <form action={decide}><Stack spacing={1}>
        {own && phase === 'draft' && <AppButton type="submit" name="choice" value="submit">{spec.submit}</AppButton>}
        {!own && (phase === 'submit' || phase === 'prepared') && <>
          <AppButton type="submit" name="choice" value={reserved ? 'renew-approval' : 'approve'}
            disabled={purpose === 'leave_effect' && !leaveTerms?.canApprove}>
            {reserved ? '再承認して反映' : '承認して反映'}
          </AppButton>
          <AppButton type="submit" name="choice" value={reserved ? 'cancel-approval' : 'reject'} variant="outlined"
            disabled={row.leaveRequest && !leaveTerms}>
            {reserved ? '元の承認を取り消す' : '承認しない'}
          </AppButton>
        </>}
        {!own && phase === 'approve' && <AppButton type="submit" name="choice" value="cancel" variant="outlined">
          承認を取り消す
        </AppButton>}
      </Stack></form>
      <AppButton variant="outlined" href="/app/attendance-v2">勤怠の一覧に戻る</AppButton>
    </Stack></SectionCard></PageBody>
  </PageLayout>;
}
