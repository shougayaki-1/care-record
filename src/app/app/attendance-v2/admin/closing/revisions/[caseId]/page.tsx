import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AppButton, InnerPageHeader, PageBody, PageLayout, SectionCard } from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import { reviewWorkedDuration } from '../../../../initial-reviews/reviewPresentation';
import { prepareMonthReopen, reopenAttendanceMonth, type ReopenOutcome } from '../../../../manualRevisionServer';
import { ReopenAttendanceForm } from '../MonthRevisionForms';
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };
const root = '/app/attendance-v2/admin/closing/revisions';
export default async function AttendanceReopen({ params }: Readonly<{ params: Promise<{ caseId: string }> }>) {
  const { caseId } = await params;
  const page = await prepareMonthReopen(caseId);
  if (!page) notFound();
  const ticket = page.status === 'ready' ? page : null;
  const listHref = ticket ? `${root}?month=${ticket.view.periodStart.slice(0, 7)}` : root;
  const href = `${root}/${caseId}`;
  const pin = ticket?.pin;
  async function confirm(previous: ReopenOutcome, form: FormData) {
    'use server';
    return pin ? reopenAttendanceMonth(pin, previous, form) : 'held' as const;
  }
  return <PageLayout><InnerPageHeader title="勤怠の締めを解除" titleComponent="h1" /><PageBody maxWidth="sm">
    <Stack spacing={2}>
      {ticket ? <SectionCard><Stack spacing={1.5}>
        <Typography>対象事業所：{ticket.view.officeLabel}</Typography>
        <Typography>対象職員：{ticket.view.workerLabel}</Typography>
        <Typography>対象月（日本時間）：{ticket.view.periodStart.slice(0, 7)}</Typography>
        <Typography>承認済みの訂正：<time dateTime={ticket.view.workDate}>{ticket.view.workDate}</time></Typography>
        <Typography>旧確定：{reviewWorkedDuration(ticket.view.oldSeconds)} → 訂正承認後：{reviewWorkedDuration(ticket.view.newSeconds)}</Typography>
        <Alert severity="info">勤怠の締めだけを解除します。旧確定版、既に発行した給与の出力、請求の状態は変更しません。</Alert>
        {ticket.view.canReauthenticateWithPassword ? <ReopenAttendanceForm confirm={confirm} href={href} listHref={listHref} />
          : <Alert severity="warning">このアカウントでは、解除に必要な本人確認を利用できません。</Alert>}
      </Stack></SectionCard> : <Alert severity="info" role="status">{page.status === 'reopened'
        ? 'この月の勤怠は解除済みです。以前の締めの記録は保全されています。'
        : 'この締めは現在解除できません。最新の状態を一覧で確認してください。'}</Alert>}
      <AppButton href={listHref} variant="outlined">締め直し一覧へ</AppButton>
    </Stack>
  </PageBody></PageLayout>;
}
