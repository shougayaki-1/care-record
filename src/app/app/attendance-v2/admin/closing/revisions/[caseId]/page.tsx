import { randomUUID } from 'node:crypto';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AppButton, InnerPageHeader, PageBody, PageLayout, SectionCard } from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import { reviewWorkedDuration } from '../../../../initial-reviews/reviewPresentation';
import { prepareMonthReopen, reopenAttendanceMonth, type ReopenOutcome } from '../../../../manualRevisionServer';
import { ReopenAttendanceForm } from '../MonthRevisionForms';
import { recloseMonth, ref } from '../../../../manualRevisionContract';
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };
const root = '/app/attendance-v2/admin/closing/revisions';
const confirmedDuration = (seconds: number) => seconds === 0 ? '確認済みの非勤務（0時間0分）' : reviewWorkedDuration(seconds);
export default async function AttendanceReopen({ params, searchParams }: Readonly<{
  params: Promise<{ caseId: string }>; searchParams?: Promise<{ month?: string | string[]; after?: string | string[] }>;
}>) {
  const { caseId } = await params;
  const page = await prepareMonthReopen(caseId);
  if (!page) notFound();
  const ticket = page.status === 'ready' ? page : null;
  // Navigation context is not an authorization pin. The list RPC will
  // independently recheck the cursor, month and current exact role.
  const search = await searchParams ?? {};
  const requested = recloseMonth.safeParse(search.month);
  const expectedMonth = ticket?.view.periodStart.slice(0, 7);
  const selected = requested.success && (!expectedMonth || requested.data.slice(0, 7) === expectedMonth)
    ? requested.data.slice(0, 7) : expectedMonth;
  const cursor = ref.safeParse(search.after);
  const query = selected ? '?month=' + selected + (cursor.success && requested.success && requested.data.slice(0, 7) === selected
    ? '&after=' + encodeURIComponent(cursor.data) : '') : '';
  const listHref = root + query;
  const href = `${root}/${caseId}` + query;
  const pin = ticket?.pin;
  async function confirm(previous: ReopenOutcome, form: FormData) {
    'use server';
    return pin ? reopenAttendanceMonth(pin, previous, form) : 'held' as const;
  }
  const delta = ticket ? ticket.view.newSeconds - ticket.view.oldSeconds : 0;
  const summary = ticket && <>
    <Typography>対象事業所：{ticket.view.officeLabel}</Typography>
    <Typography>対象職員：{ticket.view.workerLabel}</Typography>
    <Typography>対象月（日本時間）：{ticket.view.periodStart.slice(0, 7)}</Typography>
    <Typography>承認済みの訂正：<time dateTime={ticket.view.workDate}>{ticket.view.workDate}</time></Typography>
    <Typography>旧確定：{confirmedDuration(ticket.view.oldSeconds)} → 訂正承認後：{confirmedDuration(ticket.view.newSeconds)}</Typography>
    <Typography variant="body1" fontWeight="bold">{delta === 0 ? '訂正日の実働に増減はありません。'
      : `訂正日の実働の差：${reviewWorkedDuration(Math.abs(delta))}${delta > 0 ? '増加' : '減少'}`}</Typography>
    <Alert severity="info">勤怠の締めだけを解除します。旧確定版、既に発行した給与の出力、請求の状態は変更しません。</Alert>
  </>;
  return <PageLayout><InnerPageHeader title="勤怠の締めを解除" titleComponent="h1" /><PageBody maxWidth="sm">
    <Stack spacing={2}>
      {ticket ? <SectionCard><Stack spacing={1.5}>
        {ticket.view.canReauthenticateWithPassword
          ? <ReopenAttendanceForm key={randomUUID()} confirm={confirm} href={href}>{summary}</ReopenAttendanceForm>
          : <>{summary}<Alert severity="warning">このアカウントでは、解除に必要な本人確認を利用できません。</Alert></>}
      </Stack></SectionCard> : <Alert severity="info" role="status">{page.status === 'reopened'
        ? 'この月の勤怠は解除済みです。以前の締めの記録は保全されています。'
        : 'この締めは現在解除できません。最新の状態を一覧で確認してください。'}</Alert>}
      <AppButton href={listHref} variant="outlined">締め直し一覧へ</AppButton>
    </Stack>
  </PageBody></PageLayout>;
}
