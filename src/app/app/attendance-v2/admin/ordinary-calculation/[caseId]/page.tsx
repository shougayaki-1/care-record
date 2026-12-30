import type { Metadata } from 'next';
import { AppButton, PageBody, PageHeader, PageLayout } from '@/components/ui';
import { Stack, Typography } from '@/components/ui/mui';
import { AggregateFreshnessNotice } from '@/features/attendance-v2/aggregate-freshness/AggregateFreshnessNotice';
import { calculationFreshnessPresentation } from '@/features/attendance-v2/aggregate-freshness/aggregateFreshnessPresentation';
import { randomUUID } from 'node:crypto';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { ordinaryCalculationEnabled,readOrdinaryCalculationPage } from '@/features/attendance-v2/ordinary-calculation/ordinaryCalculationWeb';
import { candidateRecheckAction } from '../candidateRecheckServer';
import { ORDINARY_CALCULATION_PATH, OrdinaryCalculationScreen } from '../OrdinaryCalculationScreen';

export const dynamic='force-dynamic';
export const metadata:Metadata={robots:{index:false,follow:false},referrer:'no-referrer'};
const caseKey=z.uuid().regex(/^[0-9a-f-]+$/u);

export default async function OrdinaryCalculationCasePage({params}:Readonly<{params:Promise<{caseId:string}>}>){
  if(!ordinaryCalculationEnabled())notFound();
  const requested=caseKey.safeParse((await params).caseId);
  if(!requested.success||!ordinaryCalculationEnabled())notFound();
  const receipt=await readOrdinaryCalculationPage(requested.data);
  if(!receipt||!ordinaryCalculationEnabled())notFound();
  if ('issue' in receipt) {
    const message = calculationFreshnessPresentation({ state: 'held', reasons: [receipt.issue] });
    return <PageLayout><PageBody maxWidth={760}>
      <PageHeader title="勤務時間の算定候補" />
      <Stack spacing={2}>
        <Typography>対象は{receipt.periodStart}から{receipt.periodEndExclusive}の前日までです。</Typography>
        <AggregateFreshnessNotice view={message} />
        <AppButton href={ORDINARY_CALCULATION_PATH} variant="outlined">対象月の一覧に戻る</AppButton>
      </Stack>
    </PageBody></PageLayout>;
  }
  const {view,workspace,deadline}=receipt;
  const recheckAction=candidateRecheckAction({
    source:'time',caseId:requested.data,workspace,timeDeadline:deadline,
    periodStart:view.periodStart,periodEndExclusive:view.periodEndExclusive,
  });
  return <OrdinaryCalculationScreen key={randomUUID()} view={view} recheckAction={recheckAction}/>;
}
