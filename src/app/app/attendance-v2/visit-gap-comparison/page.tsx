import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AppButton, AppTextField, PageBody, PageHeader, PageLayout, SectionCard } from '@/components/ui';
import { Stack, Typography } from '@/components/ui/mui';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { formatVerifiedSeconds } from '@/features/attendance-v2/self-actuals/selfVerifiedActuals';
import { OwnVisitReferencePanel } from '@/features/attendance-v2/gap-review/OwnVisitReferencePanel';
import { ownVisitReferencePorts } from './ownVisitReferencePorts';
import { ownVisitReferencePath, readOwnVisitReferencePage } from './readOwnVisitReferencePage';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: '提供記録の時間帯を照合', robots: { index: false, follow: false }, referrer: 'no-referrer' };
type Params = Record<string, string | string[] | undefined>;

export default async function OwnVisitGapComparisonPage(props: { searchParams: Promise<Params> }) {
  if (!isAttendanceV2RuntimePermitted()) notFound();
  const page = await readOwnVisitReferencePage(await props.searchParams, new Date(), ownVisitReferencePorts);
  if (!page || !isAttendanceV2RuntimePermitted()) notFound();

  const selectedDate = page.view.state === 'choose' ? undefined : page.view.workDate;
  const actualsPath = '/app/attendance-v2/me/actuals';
  const back = `${actualsPath}?month=${page.month.month}${selectedDate ? '&date=' + selectedDate : ''}`;
  return (
    <PageLayout>
      <PageBody maxWidth={760}>
        <PageHeader title="提供記録の時間帯を照合" description="本人の提供記録を、勤務全体とは分けて確認します。" />
        <Stack spacing={3}>
          <Stack direction="row">
            <AppButton variant="text" intent="secondary" href={back}>自分の実働に戻る</AppButton>
          </Stack>
          <SectionCard component="section" aria-labelledby="own-visit-reference-date">
            <Stack spacing={1.5}>
              <Typography component="h2" variant="h6" id="own-visit-reference-date">{page.month.label}の勤務日</Typography>
              <Stack component="form" action={ownVisitReferencePath} method="get"
                direction={{ xs: 'column', sm: 'row' }} alignItems={{ xs: 'stretch', sm: 'center' }} spacing={1}>
                <input type="hidden" name="month" value={page.month.month} />
                <AppTextField type="date" label="勤務日（日本時間）" name="date" size="small" required
                  defaultValue={selectedDate ?? ''}
                  slotProps={{ inputLabel: { shrink: true }, htmlInput: {
                    min: page.month.period.startDate, max: page.month.period.endDate,
                  } }} />
                <AppButton type="submit">この日の記録を照合</AppButton>
              </Stack>
            </Stack>
          </SectionCard>
          <OwnVisitReferencePanel view={page.view} />
          {page.comparison && (
            <SectionCard component="section" aria-labelledby="visit-duty-comparison">
              <Stack spacing={1}>
                <Typography component="h2" variant="h6" id="visit-duty-comparison">同日の確認済み勤務との比較</Typography>
                <Typography>休憩を除いた勤務時間：{formatVerifiedSeconds(page.comparison.workSeconds)}</Typography>
                <Typography>提供記録の時間帯以外の勤務：{formatVerifiedSeconds(page.comparison.outsideVisitSeconds)}</Typography>
                <Typography color="text.secondary">
                  提供記録が重なる時間は一度だけ数えています。この差だけでは勤務の内容や請求の対象、事業所の負担は判断できません。
                </Typography>
              </Stack>
            </SectionCard>
          )}
        </Stack>
      </PageBody>
    </PageLayout>
  );
}
