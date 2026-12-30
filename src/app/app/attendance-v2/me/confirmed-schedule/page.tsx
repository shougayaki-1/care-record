import type { Metadata } from 'next';
import { z } from 'zod';
import { notFound } from 'next/navigation';
import { AppButton, AppTextField, InnerPageHeader, PageBody, PageLayout, SectionCard } from '@/components/ui';
import { Alert, Box, Stack, Typography } from '@/components/ui/mui';
import { confirmedPlanChanges } from './confirmedPlanChanges';
import { labelTime, SchedulePlanSummary } from '@/features/attendance-v2/schedule/SchedulePlanSummary';
import { OWN_CONFIRMED_SCHEDULE_PATH, readOwnConfirmedSchedule } from './ownConfirmedSchedule';
import { ownConfirmedSchedulePorts } from './ownConfirmedSchedulePorts';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };
const dt = new Intl.DateTimeFormat('ja-JP', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Tokyo' });
const planLabel = { scheduled: '勤務予定あり', cancelled: '取消', 'no-schedule': '予定なし' };
const labelDay = (s: string) => `${s.slice(0, 4)}年${Number(s.slice(5, 7))}月${Number(s.slice(8, 10))}日`;

export default async function OwnConfirmedSchedulePage({ searchParams }: Readonly<{
  searchParams?: Promise<{ month?: string | string[]; date?: string | string[] }>;
}>) {
  if (!ownConfirmedSchedulePorts.enabled()) notFound();
  const { month, date: requested } = await searchParams ?? {};
  const selected = await readOwnConfirmedSchedule(ownConfirmedSchedulePorts, month);
  if (!selected || !ownConfirmedSchedulePorts.enabled()) notFound();
  // An optional anchor never expands the admitted month or supplies a data row.
  const date = typeof requested === 'string' && month === selected.month && requested.slice(0, 7) === selected.month
    && z.iso.date().safeParse(requested).success ? requested : null;
  const dates = selected.dates.map(d => ({
    ...d, changes: d.original ? confirmedPlanChanges(d.original.plan, d.latest.plan) : null,
  }));
  const changed = dates.flatMap(({ day, changes, original, latest }) => {
    if (!original || !changes?.changed) return [];
    const label = original.plan.kind !== latest.plan.kind
      ? planLabel[original.plan.kind] + ' → ' + planLabel[latest.plan.kind]
      : changes.added.length && changes.removed.length ? '時間帯を変更'
        : changes.added.length ? '時間帯を追加' : '時間帯を一部削除';
    return [{ day, label }];
  });
  // Version numbers are global, not a per-day sequence. Only compare the
  // endpoints the existing reader returned; no intervening history is implied.
  const reconfirmed = dates.flatMap(({ day, changes, original, latest }) =>
    original && changes && !changes.changed
      ? [{ day, firstVersion: original.version, latestVersion: latest.version }]
      : []);
  function adjacentChanges(day: string) {
    const index = changed.findIndex(item => item.day === day);
    if (index < 0 || changed.length < 2) return null;
    return <Stack component="nav" aria-label={labelDay(day) + 'の前後の変更日'}
      direction={{ xs: 'column', sm: 'row' }} spacing={1} useFlexGap flexWrap="wrap">
      {[-1, 1].map(offset => {
        const neighbor = changed[index + offset];
        if (!neighbor) return null;
        return <AppButton key={neighbor.day} variant="text" href={`#schedule-${neighbor.day}`} sx={{ minHeight: 44 }}>
          {offset < 0 ? '前' : '次'}の変更日（{labelDay(neighbor.day)}・{neighbor.label}）
        </AppButton>;
      })}
    </Stack>;
  }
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
      {date && !dates.some(d => d.day === date) && <Stack spacing={1}>
        <Typography component="h2" variant="subtitle1" id={`schedule-${date}`} tabIndex={-1} sx={{ scrollMarginTop: 10 }}>
          <time dateTime={date}>{labelDay(date)}</time>
        </Typography>
        <Alert severity="info" role="status">この日の確定版は未登録です。「予定なし」の確定や取消とは異なります。</Alert>
      </Stack>}
      {!date && selected.dates.length === 0 && <Alert severity="info" role="status">この月の勤務予定に確定版は未登録です。「予定なし」の確定とは異なります。</Alert>}
      {changed.length > 0 && <Stack spacing={1} component="nav" aria-label="最初の確定版から変更のある日"
        id="changed-days" tabIndex={-1} sx={{ scrollMarginTop: 10 }}>
        <Typography component="p" variant="subtitle1">最初の確定版から変更のある日（{changed.length}日）</Typography>
        <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
          {changed.map(({ day, label }) => <AppButton key={day} variant="outlined" intent="secondary"
            href={`#schedule-${day}`} aria-label={`${labelDay(day)}の変更を確認（${label}）`} sx={{ minHeight: 44 }}>
            {Number(day.slice(8))}日・{label}
          </AppButton>)}
        </Stack>
      </Stack>}
      {reconfirmed.length > 0 && <Box component="details">
        <Box component="summary" id="matching-days" sx={{ cursor: 'pointer', py: 1.5, minHeight: 44, scrollMarginTop: 10 }}>
          確定版が更新され、初版と最新の予定が同じ日（{reconfirmed.length}日）
        </Box>
        <Stack spacing={1} component="nav" aria-label="確定版が更新され、初版と最新の予定が同じ日">
          <Typography variant="body2" color="text.secondary">
            比べているのは最初と最新の2版です。途中の変更の有無や内容は分かりません。
          </Typography>
          <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
            {reconfirmed.map(({ day, firstVersion, latestVersion }) => <AppButton key={day} variant="text" intent="secondary"
              href={`#schedule-${day}`} aria-label={`${labelDay(day)}の確定版を比較（版${firstVersion}と版${latestVersion}）`} sx={{ minHeight: 44 }}>
              {Number(day.slice(8))}日・版{firstVersion}と版{latestVersion}
            </AppButton>)}
          </Stack>
        </Stack>
      </Box>}
      {dates.map(d => <SectionCard key={d.day}>
        <Stack spacing={1}>
          <Typography component="h2" variant="subtitle1" id={`schedule-${d.day}`} tabIndex={-1}
            sx={{ scrollMarginTop: 10 }}><time dateTime={d.day}>{labelDay(d.day)}</time></Typography>
          {d.changes && <Stack spacing={0.5}>
            <Typography component="h3" variant="subtitle2">最初の確定版からの変更（日本時間）</Typography>
            {!d.changes.changed && <Typography variant="body2">予定の状態と時間帯は同じです。</Typography>}
            {d.original && d.original.plan.kind !== d.latest.plan.kind && (
              <Typography variant="body2">
                {planLabel[d.original.plan.kind]} → {planLabel[d.latest.plan.kind]}
              </Typography>
            )}
            {([['追加された時間帯', d.changes.added], ['予定から外れた時間帯', d.changes.removed]] as const).map(([label, spans]) =>
              spans.length > 0 && <Typography key={label} variant="body2">
                {label}：{spans.map(span => labelTime(span.startSecond) + '〜' + labelTime(span.endSecond)).join('、')}
              </Typography>)}
          </Stack>}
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
          <AppButton variant="outlined" href={`/app/attendance-v2/current-schedule?month=${selected.month}&date=${d.day}`}
            aria-label={`この日の現在の勤務予定を確認（${labelDay(d.day)}）`}
            sx={{ alignSelf: { xs: 'stretch', sm: 'flex-start' }, minHeight: 44 }}>
            この日の現在の勤務予定を確認
          </AppButton>
          <AppButton variant="outlined" href={`/app/attendance-v2/me/actuals?month=${selected.month}&date=${d.day}`}
            aria-label={`この日の実働の内訳を確認（${labelDay(d.day)}）`}
            aria-describedby="confirmed-schedule-actuals-guidance"
            sx={{ alignSelf: { xs: 'stretch', sm: 'flex-start' }, minHeight: 44 }}>
            この日の実働の内訳を確認
          </AppButton>
          {adjacentChanges(d.day)}
          {d.changes && <AppButton variant="text" intent="secondary" sx={{ minHeight: 44, alignSelf: 'flex-start' }}
            href={d.changes.changed ? '#changed-days' : '#matching-days'}>
            {d.changes.changed ? '変更日の一覧に戻る' : '初版と最新が同じ日の一覧に戻る'}
          </AppButton>}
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
