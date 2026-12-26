import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AppButton, AppTextField, InnerPageHeader, PageBody, PageLayout, SectionCard } from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import { SchedulePlanSummary } from '@/features/attendance-v2/schedule/SchedulePlanSummary';
import { OWN_CONFIRMED_SCHEDULE_PATH, readOwnConfirmedSchedule } from './ownConfirmedSchedule';
import { ownConfirmedSchedulePorts } from './ownConfirmedSchedulePorts';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };
const dt = new Intl.DateTimeFormat('ja-JP', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Tokyo' });
const labelDay = (s: string) => `${s.slice(0, 4)}年${Number(s.slice(5, 7))}月${Number(s.slice(8, 10))}日`;

export default async function OwnConfirmedSchedulePage({ searchParams }: Readonly<{
  searchParams?: Promise<{ month?: string | string[] }>;
}>) {
  if (!ownConfirmedSchedulePorts.enabled()) notFound();
  const month = (await searchParams)?.month;
  const selected = await readOwnConfirmedSchedule(ownConfirmedSchedulePorts, month);
  if (!selected || !ownConfirmedSchedulePorts.enabled()) notFound();
  return <PageLayout><InnerPageHeader title="自分の確定済み勤務予定" titleComponent="h1" /><PageBody maxWidth="sm">
    <Stack spacing={2}>
      <Typography>独立確認を経て確定した勤務予定だけを表示します。現在のシフトと異なる場合があります。実働・勤怠承認・給与の記録ではありません。</Typography>
      <Typography id="confirmed-schedule-actuals-guidance" variant="body2" color="text.secondary">
        実働の内訳を開けないときは、ブラウザーの「戻る」でこの月の確定予定に戻り、担当者に確認してください。表示できない実働は0時間という意味ではありません。
      </Typography>
      <Stack component="form" method="get" action={OWN_CONFIRMED_SCHEDULE_PATH} spacing={1} direction={{ xs: 'column', sm: 'row' }}>
        <AppTextField type="month" name="month" label="対象月" defaultValue={selected.month} InputLabelProps={{ shrink: true }} required />
        <AppButton type="submit">対象月を開く</AppButton>
      </Stack>
      {selected.dates.length === 0 && <Alert severity="info" role="status">この月の勤務予定に確定版は未登録です。「予定なし」の確定とは異なります。</Alert>}
      {selected.dates.map(d => <SectionCard key={d.day}>
        <Stack spacing={1}>
          <Typography component="h2" variant="subtitle1"><time dateTime={d.day}>{labelDay(d.day)}</time></Typography>
          <SchedulePlanSummary title={`最新の確定版（版 ${d.latest.version}・日本時間）`} plan={d.latest.plan} />
          <Typography variant="body2" color="text.secondary">
            提案 <time dateTime={d.latest.proposedAt}>{dt.format(new Date(d.latest.proposedAt))}</time> /
            確定 <time dateTime={d.latest.confirmedAt}>{dt.format(new Date(d.latest.confirmedAt))}</time>
          </Typography>
          {d.original && <>
            <SchedulePlanSummary title={`最初の確定版（版 ${d.original.version}・日本時間）`} plan={d.original.plan} />
            <Typography variant="body2" color="text.secondary">
              提案 <time dateTime={d.original.proposedAt}>{dt.format(new Date(d.original.proposedAt))}</time> /
              確定 <time dateTime={d.original.confirmedAt}>{dt.format(new Date(d.original.confirmedAt))}</time>
            </Typography>
          </>}
          <AppButton variant="outlined" href={`/app/attendance-v2/me/actuals?month=${selected.month}&date=${d.day}`}
            aria-label={`この日の実働の内訳を確認（${labelDay(d.day)}）`}
            aria-describedby="confirmed-schedule-actuals-guidance"
            sx={{ alignSelf: { xs: 'stretch', sm: 'flex-start' }, minHeight: 44 }}>
            この日の実働の内訳を確認
          </AppButton>
        </Stack>
      </SectionCard>)}
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
        <AppButton href={`/app/attendance-v2/current-schedule?month=${selected.month}`} variant="outlined" sx={{ minHeight: 44 }}>
          同じ月の現在の勤務予定を開く
        </AppButton>
        <AppButton href={`/app/attendance-v2/me/actuals?month=${selected.month}`} aria-describedby="confirmed-schedule-actuals-guidance" variant="text" sx={{ minHeight: 44 }}>
          確認済み実働へ戻る
        </AppButton>
      </Stack>
    </Stack>
  </PageBody></PageLayout>;
}
