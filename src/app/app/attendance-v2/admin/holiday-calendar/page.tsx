import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AppButton, AppTextField, InnerPageHeader, PageBody, PageLayout } from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import { HolidayCalendarCard } from './HolidayCalendarCard';
import { parseHolidayCalendarRangeQuery } from './holidayCalendarRangeQuery';
import { holidayCalendarPorts } from './holidayCalendarWorkbenchPorts';
import { HOLIDAY_CALENDAR_WORKBENCH, readHolidayCalendarWorkbench, sendHolidayCalendarAction,
  type HolidayCalendarOutcome } from './holidayCalendarWorkbench';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };
export default async function HolidayCalendarPage({ searchParams }: Readonly<{
  searchParams?: Promise<{ month?: string | string[]; from?: string | string[]; until?: string | string[] }>;
}>) {
  if (!holidayCalendarPorts.permitted()) notFound();
  const range = parseHolidayCalendarRangeQuery(await searchParams);
  if (range === null) notFound();
  const data = await readHolidayCalendarWorkbench(holidayCalendarPorts, range);
  if (!data || !holidayCalendarPorts.permitted()) notFound();
  const readback = HOLIDAY_CALENDAR_WORKBENCH+'?from='+data.range.from+'&until='+data.range.until;
  return <PageLayout><InnerPageHeader title="個人別休日暦の提案・確定" titleComponent="h1"/><PageBody maxWidth="lg"><Stack spacing={2}>
    <Typography>使用者・職員・適用規則ごとの日別休日暦です。勤務予定とは独立し、別の担当者が根拠を確認して確定します。</Typography>
    <Typography component="h2" variant="subtitle1">月次一括で休日暦を作成・確認</Typography>
    <Stack component="form" aria-label="月次の休日暦" action={HOLIDAY_CALENDAR_WORKBENCH} method="get" direction={{ xs: 'column', sm: 'row' }} spacing={1}>
      <AppTextField type="month" label="対象月（日本時間）" name="month" required defaultValue={data.range.from.slice(0, 7)}
        slotProps={{ inputLabel: { shrink: true }, htmlInput: { min: '1000-01', max: '9999-11' } }} />
      <AppButton type="submit">対象月を開く</AppButton>
    </Stack>
    <Typography component="h2" variant="subtitle1">任意期間で確認・訂正</Typography>
    <Typography variant="body2">月をまたぐ振替・代休などでは、両日を含む権限内の期間を指定します。</Typography>
    <Stack component="form" aria-label="任意期間の休日暦" action={HOLIDAY_CALENDAR_WORKBENCH} method="get" direction={{ xs: 'column', sm: 'row' }} spacing={1}>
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
    <AppButton href="/app/attendance-v2" variant="text">勤怠・給与に戻る</AppButton>
  </Stack></PageBody></PageLayout>;
}
