import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AppButton, AppTextField, InnerPageHeader, PageBody, PageLayout } from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import { HolidayCalendarCard } from './HolidayCalendarCard';
import { holidayCalendarPorts } from './holidayCalendarWorkbenchPorts';
import { HOLIDAY_CALENDAR_WORKBENCH, readHolidayCalendarWorkbench, sendHolidayCalendarAction,
  type HolidayCalendarOutcome } from './holidayCalendarWorkbench';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };
export default async function HolidayCalendarPage({ searchParams }: Readonly<{
  searchParams?: Promise<{ from?: string | string[]; until?: string | string[] }>;
}>) {
  if (!holidayCalendarPorts.permitted()) notFound();
  const p = await searchParams;
  const range = p?.from === undefined && p?.until === undefined ? undefined : { from: p?.from, until: p?.until };
  const data = await readHolidayCalendarWorkbench(holidayCalendarPorts, range);
  if (!data || !holidayCalendarPorts.permitted()) notFound();
  const readback = HOLIDAY_CALENDAR_WORKBENCH+'?from='+data.range.from+'&until='+data.range.until;
  return <PageLayout><InnerPageHeader title="個人別休日暦の提案・確定" titleComponent="h1"/><PageBody maxWidth="lg"><Stack spacing={2}>
    <Typography>使用者・職員・適用規則ごとの日別休日暦です。勤務予定とは独立し、別の担当者が根拠を確認して確定します。</Typography>
    <Stack component="form" action={HOLIDAY_CALENDAR_WORKBENCH} method="get" direction={{ xs: 'column', sm: 'row' }} spacing={1}>
      <AppTextField type="date" label="開始日（含む）" name="from" required defaultValue={data.range.from} slotProps={{ inputLabel: { shrink: true } }} />
      <AppTextField type="date" label="終了日（含まない）" name="until" required defaultValue={data.range.until} slotProps={{ inputLabel: { shrink: true } }} />
      <AppButton type="submit">対象期間を開く</AppButton>
    </Stack>
    {data.entries.length === 0 && <Alert severity="info">この対象期間に表示可能な担当候補はありません。</Alert>}
    {data.entries.map(({view,pin},i) => {
      async function send(prior: HolidayCalendarOutcome, form: FormData) {
        'use server';
        return pin ? sendHolidayCalendarAction(holidayCalendarPorts, pin, prior, form) : 'held';
      }
      return <HolidayCalendarCard key={pin?.cardPin ?? i} view={view} range={data.range} readback={readback}
        action={pin && (view.action !== 'confirm' || view.canReauthenticateWithPassword) ? send : undefined} />;
    })}
    <AppButton href="/app/attendance-v2" variant="text">勤怠V2に戻る</AppButton>
  </Stack></PageBody></PageLayout>;
}
