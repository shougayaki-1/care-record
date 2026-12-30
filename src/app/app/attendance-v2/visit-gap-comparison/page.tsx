import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AppButton, PageBody, PageHeader, PageLayout, SectionCard } from '@/components/ui';
import { Stack, Typography } from '@/components/ui/mui';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { formatVerifiedSeconds } from '@/features/attendance-v2/self-actuals/selfVerifiedActuals';
import { visitDutyCategoryLabels, type VisitDutyInterval } from '@/features/attendance-v2/visit-duty/visitDutyContract';
import { formatVisitSpan, OwnVisitReferencePanel } from '@/features/attendance-v2/gap-review/OwnVisitReferencePanel';
import { ConfirmedGapTotals } from '@/features/attendance-v2/gap-review/ConfirmedGapTotals';
import { VisitComparisonDate } from './VisitComparisonDate';
import { visitMonthPath } from './month/visitMonth';
import { ownVisitReferencePorts } from './ownVisitReferencePorts';
import { ownVisitReferencePath, readOwnVisitReferencePage } from './readOwnVisitReferencePage';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: '提供記録の時間帯を照合', robots: { index: false, follow: false }, referrer: 'no-referrer' };
type Params = Record<string, string | string[] | undefined>;

function ConfirmedIntervals({ rows }: { rows: readonly VisitDutyInterval[] }) {
  return (
    <Stack component="ul" spacing={0.5} sx={{ m: 0, pl: 3 }}>
      {rows.map(({ startSecond, endSecond, category }) => (
        <Typography component="li" key={startSecond}>
          {formatVisitSpan(startSecond, endSecond)} {visitDutyCategoryLabels[category]}
        </Typography>
      ))}
    </Stack>
  );
}

function OutsideTotals({ rows }: { rows: readonly VisitDutyInterval[] }) {
  const totals = new Map<VisitDutyInterval['category'], number>();
  for (const row of rows) {
    if (row.kind === 'work') totals.set(row.category, (totals.get(row.category) ?? 0) + row.endSecond - row.startSecond);
  }
  if (!totals.size) return null;
  return <Stack spacing={0.5}>
    <Typography component="h3" variant="subtitle1">提供時間帯以外の勤務区分別合計</Typography>
    {Array.from(totals, ([category, seconds]) => (
      <Typography key={category}>{visitDutyCategoryLabels[category]}：{formatVerifiedSeconds(seconds)}</Typography>
    ))}
  </Stack>;
}

export default async function OwnVisitGapComparisonPage(props: { searchParams: Promise<Params> }) {
  if (!isAttendanceV2RuntimePermitted()) notFound();
  const now = new Date();
  const page = await readOwnVisitReferencePage(await props.searchParams, now, ownVisitReferencePorts);
  if (!page || !isAttendanceV2RuntimePermitted()) notFound();

  const selectedDate = page.view.state === 'choose' ? undefined : page.view.workDate;
  const pending = page.declarationAction === 'pending-readonly' || page.declarationAction === 'inspect-pending';
  const actualsPath = '/app/attendance-v2/me/actuals';
  const back = `${actualsPath}?month=${page.month.month}${selectedDate ? '&date=' + selectedDate : ''}`;
  return (
    <PageLayout>
      <PageBody maxWidth={760}>
        <PageHeader title="提供記録の時間帯を照合" description="本人の提供記録を、勤務全体とは分けて確認します。" />
        <Stack spacing={3}>
          <Stack direction="row" useFlexGap flexWrap="wrap">
            <AppButton variant="text" intent="secondary" href={back}>自分の実働に戻る</AppButton>
            <AppButton variant="text" intent="secondary" href={visitMonthPath + '?month=' + page.month.month}>同じ月の訪問勤務を照合</AppButton>
          </Stack>
          <VisitComparisonDate key={selectedDate ?? page.month.month} month={page.month} selectedDate={selectedDate}
            action={ownVisitReferencePath} today={new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' }).format(now)}>
          <OwnVisitReferencePanel view={page.view} />
          {page.view.state === 'observed' && !page.view.incomplete && page.view.visits.length > 0 && !page.comparison && (
            pending && selectedDate ? (
              <Stack spacing={1.5}>
                <Typography role="status">
                  この日の訪問勤務は申告済みで、独立確認待ちです。確認済み勤務との比較はできていません。
                  確認後に「この日の記録を照合」で再確認できます。
                </Typography>
                {page.declarationAction === 'inspect-pending' && (
                  <AppButton variant="outlined" href={'/app/attendance-v2/me/visit-duty?date=' + selectedDate}
                    sx={{ alignSelf: { xs: 'stretch', sm: 'flex-start' }, minHeight: 44 }}>
                    {selectedDate} の申告内容を確認する
                  </AppButton>
                )}
              </Stack>
            ) : page.declarationAction && selectedDate ? (
              <Stack spacing={1.5}>
                <Typography role="status">
                  {page.declarationAction === 'can-revise'
                    ? 'この日の訪問勤務の申告は差し戻されています。'
                    : 'この日の訪問勤務はまだ申告されていません。'}
                  確認済み勤務との比較はできていません。勤務なしや差分ゼロを意味しません。
                </Typography>
                <AppButton variant="outlined" href={'/app/attendance-v2/me/visit-duty?date=' + selectedDate}
                  sx={{ alignSelf: { xs: 'stretch', sm: 'flex-start' }, minHeight: 44 }}>
                  {selectedDate} {page.declarationAction === 'can-revise' ? 'の差し戻し理由を確認して訂正する' : 'の訪問勤務を申告する'}
                </AppButton>
              </Stack>
            ) : (
              <Typography role="status" color="text.secondary">
                確認済み勤務との比較はできていません。差がないという意味ではありません。対象日が終わってから、勤務の確認状況を「自分の実働」でご確認ください。
              </Typography>
            )
          )}
          {page.comparison && (
            <SectionCard component="section" aria-labelledby="visit-duty-comparison">
              <Stack spacing={1}>
                <Typography component="h2" variant="h6" id="visit-duty-comparison">同日の確認済み勤務との比較</Typography>
                <Typography>休憩を除いた勤務時間：{formatVerifiedSeconds(page.comparison.workSeconds)}</Typography>
                <Typography>提供記録の時間帯以外の勤務：{formatVerifiedSeconds(page.comparison.outsideVisitSeconds)}</Typography>
                <Typography color="text.secondary">
                  提供記録が重なる時間は一度だけ数えています。この差だけでは勤務の内容や請求の対象、事業所の負担は判断できません。
                </Typography>
                <OutsideTotals rows={[...page.comparison.edges, ...page.comparison.gaps.flatMap(gap => gap.rows)]} />
                {page.comparison.gaps.length > 0 && (
                  <Stack spacing={1.5}>
                    <Typography component="h3" variant="subtitle1">訪問間の確認済み勤務・休憩（日本時間）</Typography>
                    <Typography variant="body2" color="text.secondary">
                      独立確認済みの勤務申告を、上の提供記録の間隔に合わせて表示しています。休憩は勤務時間に含めません。
                    </Typography>
                    <ConfirmedGapTotals gaps={page.comparison.gaps} />
                    {page.comparison.gaps.map(gap => (
                      <Stack key={gap.start} spacing={0.5}>
                        <Typography component="h4" variant="subtitle2">{formatVisitSpan(gap.start, gap.end)}</Typography>
                        <Typography variant="body2">
                          勤務 {formatVerifiedSeconds(gap.worked)} ／ 休憩 {formatVerifiedSeconds(gap.rest)}
                        </Typography>
                        <ConfirmedIntervals rows={gap.rows} />
                      </Stack>
                    ))}
                  </Stack>
                )}
                {page.comparison.edges.length > 0 && (
                  <Stack spacing={1}>
                    <Typography component="h3" variant="subtitle1">最初の訪問前・最後の訪問後の確認済み勤務（日本時間）</Typography>
                    <ConfirmedIntervals rows={page.comparison.edges} />
                  </Stack>
                )}
                {page.comparison.outsideVisitSeconds > 0 && (
                  <Stack spacing={1}>
                    <Typography component="h3" variant="subtitle1">差の理由を確認</Typography>
                    <Typography variant="body2">
                      記録作成・移動・内勤などの勤務は、実際の区分と区間を確認してください。サービス延長や記録誤りは、元の提供記録の訂正が必要か確認してください。その他の理由は確認が終わるまで判断を保留してください。
                    </Typography>
                    {page.comparison.canSubmit && selectedDate && (
                      <Stack direction={{ xs: 'column', sm: 'row' }}>
                        <AppButton variant="outlined" href={'/app/attendance-v2/me/visit-duty?date=' + selectedDate}>
                          この日の勤務申告を開く
                        </AppButton>
                      </Stack>
                    )}
                    <Typography variant="body2" color="text.secondary">
                      この画面からは訂正申請を作成しません。提供記録の訂正や請求の判断は別の確認が必要です。元の承認済み記録は変更されません。
                    </Typography>
                  </Stack>
                )}
              </Stack>
            </SectionCard>
          )}
          </VisitComparisonDate>
        </Stack>
      </PageBody>
    </PageLayout>
  );
}
