import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AppButton, InnerPageHeader, PageBody, PageLayout, SectionCard } from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import { formatVisitDutyClock } from '@/features/attendance-v2/visit-duty/visitDutyContract';
import { VISIT_DUTY_OWN_PATH } from '@/features/attendance-v2/visit-duty/visitDutyWeb';
import { formatVerifiedSeconds } from '@/features/attendance-v2/self-actuals/selfVerifiedActuals';
import { readDutyEstimate, saveDutyEstimate, type EstimateOutcome } from './dutyEstimate';
import { EstimateForm } from './EstimateForm';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default async function DutyEstimatePage({ searchParams }: Readonly<{
  searchParams: Promise<{ date?: string | string[] }>;
}>) {
  const item = await readDutyEstimate((await searchParams).date);
  if (!item) notFound();
  const { view, selection } = item;
  async function save(previous: EstimateOutcome, form: FormData) {
    'use server';
    if (previous !== 'idle' && previous !== 'invalid') return 'changed' as const;
    return saveDutyEstimate(selection, form);
  }
  return <PageLayout>
    <InnerPageHeader title="実働と推定時間" titleComponent="h1" />
    <PageBody maxWidth="sm">
      <Stack spacing={2}>
        <Typography component="h2" variant="h6">{view.day} の訪問勤務</Typography>
        <Alert severity="warning">申告が未完了のため、確定を保留しています。推定時間は勤務の確定や給与計算には使いません。</Alert>
        <SectionCard><Stack spacing={1}>
          <Typography>提供記録で確認できた実働 {formatVerifiedSeconds(view.confirmedSeconds)}</Typography>
          {selection.periods.map(p => <Typography key={p.startSecond} variant="body2">
            {formatVisitDutyClock(p.startSecond)} 〜 {formatVisitDutyClock(p.endSecond)}（日本時間）
          </Typography>)}
          {view.estimatedSeconds !== null && view.predictedSeconds !== null ? <>
            <Typography>推定 {formatVerifiedSeconds(view.estimatedSeconds)}</Typography>
            <Typography variant="h6" component="p">実働の見込み {formatVerifiedSeconds(view.predictedSeconds)}</Typography>
          </> : <Typography>推定区間がないため、1日の見込みは表示していません。</Typography>}
        </Stack></SectionCard>
        {view.canSubmit && <EstimateForm save={save} startSecond={view.startSecond} endSecond={view.endSecond}
          reload={VISIT_DUTY_OWN_PATH + '/estimate?date=' + view.day} />}
        <AppButton variant="text" href={VISIT_DUTY_OWN_PATH + '?date=' + view.day}>勤務全体の申告に戻る</AppButton>
      </Stack>
    </PageBody>
  </PageLayout>;
}
