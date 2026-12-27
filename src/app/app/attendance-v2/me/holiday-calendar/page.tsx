import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AppButton, AppTextField, InnerPageHeader, PageBody, PageLayout, SectionCard } from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import { confirmedStatutory } from '@/features/attendance-v2/holidays/holidayCalendarContract';
import { OWN_HOLIDAY_CALENDAR, readOwnHolidayCalendar } from './ownHolidayCalendar';
import { ownHolidayCalendarPorts } from './ownHolidayCalendarPorts';
import { OwnHolidayDays } from './OwnHolidayDays';

const jst = new Intl.DateTimeFormat('ja-JP', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Tokyo' });

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default async function OwnHolidayCalendarPage({ searchParams }: Readonly<{
  searchParams?: Promise<{ month?: string | string[]; filter?: string | string[] }>;
}>) {
  if (!ownHolidayCalendarPorts.permitted()) notFound();
  const p = await searchParams;
  const result = await readOwnHolidayCalendar(ownHolidayCalendarPorts, p?.month);
  if (!result || !ownHolidayCalendarPorts.permitted()) notFound();
  const filter = p?.filter === 'adjusted' || p?.filter === 'statutory' || p?.filter === 'missing' ? p.filter : 'all';
  // The self projection masks counterpart dates. Count only admitted roles, never pair by time.
  const originals = result.days.filter(h => h.adjustment?.role === 'original').length;
  const replacements = result.days.filter(h => h.adjustment?.role === 'replacement').length;
  return <PageLayout><InnerPageHeader title="自分の休日暦" titleComponent="h1"/><PageBody maxWidth="sm"><Stack spacing={2}>
    <Typography>独立確定された休日暦です。勤務予定や実働時間とは別です。未確定日は非法定休日とはみなしません。</Typography>
    <Stack component="form" id="own-holiday-month" action={OWN_HOLIDAY_CALENDAR} method="get" direction={{ xs: 'column', sm: 'row' }} spacing={1}>
      <AppTextField key={result.selected.month} type="month" label="対象月（日本時間）" name="month" required defaultValue={result.selected.month}
        slotProps={{ inputLabel: { shrink: true } }} />
      <AppButton type="submit">対象月を開く</AppButton>
    </Stack>
    {result.calendarStatus === 'held'
      ? <Alert severity="info">最新の人間確定履歴を表示しています。全日・規則・調整の現行版が揃わないため、現在の法定判定や給与は確定できません。</Alert>
      : <Typography variant="body2">対象月の休日暦と適用規則の現行版照合済み。勤怠・給与の確定とは別です。</Typography>}
    <SectionCard><Stack spacing={1}>
      <Typography component="h2" variant="h6">{result.selected.month} の休日区分（日本時間）</Typography>
      <Typography variant="body2" color="text.secondary">
        表示中の月の振替・代休は原日{originals}日、変更先{replacements}日です。原日と変更先の組み合わせはこの画面では確認できません。
      </Typography>
      <OwnHolidayDays key={result.selected.month + filter} initialFilter={filter} days={result.days.map(h => {
        const statutory = h.row !== null && confirmedStatutory(h.row, h.adjustment);
        return {
          day: h.day, statutory,
          classification: h.row ? [
            statutory && '法定休日', h.row.scheduledHoliday && '所定休日',
            h.row.publicHoliday && '祝日', h.row.officeHoliday && '事業所休日', h.row.specialPremiumDay && '特別割増日',
          ].filter(Boolean).join(' / ') || 'すべて非該当' : '未確定',
          adjustment: h.adjustment
            ? (h.adjustment.kind === 'predesignated_substitute' ? '事前振替' : '事後代休')
              + (h.adjustment.role === 'original' ? '（原日）' : '（変更先）')
            : null,
          confirmation: h.confirmedAt ? `版 ${h.version} ／ 確定 ${jst.format(new Date(h.confirmedAt))}` : null,
        };
      })} />
    </Stack></SectionCard>
    <AppButton href={'/app/attendance-v2/me/actuals?month='+result.selected.month} variant="text">本人勤怠へ戻る</AppButton>
  </Stack></PageBody></PageLayout>;
}
