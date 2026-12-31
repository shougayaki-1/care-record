import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AppButton, AppTextField, InnerPageHeader, PageBody, PageLayout } from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import { ScheduleAbsenceCard } from './ScheduleAbsenceCard';
import { ScheduleVersionCard } from './ScheduleVersionCard';
import { readScheduleWorkbench, SCHEDULE_WORKBENCH, sendScheduleAction, sendScheduleAbsenceAction, type ScheduleOutcome } from './scheduleWorkbench';
import { scheduleWorkbenchPorts } from './scheduleWorkbenchPorts';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default async function ScheduleWorkbenchPage({ searchParams }: Readonly<{
  searchParams?: Promise<{ day?: string | string[] }>;
}>) {
  if (!scheduleWorkbenchPorts.permitted()) notFound();
  const params = await searchParams;
  const result = await readScheduleWorkbench(scheduleWorkbenchPorts, params?.day);
  if (!result || !scheduleWorkbenchPorts.permitted()) notFound();
  const readback = SCHEDULE_WORKBENCH + '?day=' + result.day;
  return <PageLayout><InnerPageHeader title="勤務予定の提案・確定" titleComponent="h1" /><PageBody maxWidth="sm">
    <Stack spacing={2}>
      <Typography>専用権限の範囲で、現在のシフトから勤務予定を提案し、別の担当者が同じ内容を確認します。
        実働、勤怠の承認・締め、所定労働時間、給与は変更しません。</Typography>
      <Stack component="form" method="get" action={SCHEDULE_WORKBENCH} spacing={1} direction={{ xs: 'column', sm: 'row' }}>
        <AppTextField type="date" name="day" label="勤務日（日本時間）" required defaultValue={result.day}
          InputLabelProps={{ shrink: true }} />
        <AppButton type="submit">選んだ日を開く</AppButton>
      </Stack>
      {result.entries.length === 0 && !result.absenceEntries?.length && <Alert severity="info" role="status">
        提案・確認できる勤務予定はありません。割当・区間に矛盾がある予定や日をまたぐ担当区間は表示しません。
      </Alert>}
      {result.entries.map((entry, i) => {
        const { pin, card } = entry;
        async function send(previous: ScheduleOutcome, form: FormData) {
          'use server';
          return pin ? sendScheduleAction(scheduleWorkbenchPorts, pin, previous, form) : 'unavailable';
        }
        return <ScheduleVersionCard key={`${result.day}/${pin?.cardHash ?? i}`} view={card} day={result.day}
          action={pin && (card.action !== 'confirm' || card.canReauthenticateWithPassword) ? send : undefined} readback={readback} />;
      })}
      {result.absenceEntries?.map(({view,pin},i) => {
        async function send(prior: ScheduleOutcome, form: FormData) {
          'use server';
          return pin ? sendScheduleAbsenceAction(scheduleWorkbenchPorts,pin,prior,form) : 'unavailable';
        }
        return <ScheduleAbsenceCard key={pin?.cardHash ?? `absence-${i}`} view={view} readback={readback}
          action={pin && (view.action !== 'confirm-absence' || view.canReauthenticateWithPassword) ? send : undefined}/>;
      })}
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
        <AppButton href="/app/shifts/manage" variant="outlined">シフト管理を開く</AppButton>
        <AppButton href="/app/attendance-v2" variant="text">勤怠・給与に戻る</AppButton>
      </Stack>
    </Stack>
  </PageBody></PageLayout>;
}
