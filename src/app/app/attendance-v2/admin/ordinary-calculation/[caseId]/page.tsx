import type { Metadata } from 'next';
import { randomUUID } from 'node:crypto';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { ordinaryCalculationEnabled,readOrdinaryCalculationReceipt } from '@/features/attendance-v2/ordinary-calculation/ordinaryCalculationWeb';
import { candidateRecheckAction } from '../candidateRecheckServer';
import { OrdinaryCalculationScreen } from '../OrdinaryCalculationScreen';

export const dynamic='force-dynamic';
export const metadata:Metadata={robots:{index:false,follow:false},referrer:'no-referrer'};
const caseKey=z.uuid().regex(/^[0-9a-f-]+$/u);

export default async function OrdinaryCalculationCasePage({params}:Readonly<{params:Promise<{caseId:string}>}>){
  if(!ordinaryCalculationEnabled())notFound();
  const requested=caseKey.safeParse((await params).caseId);
  if(!requested.success||!ordinaryCalculationEnabled())notFound();
  const receipt=await readOrdinaryCalculationReceipt(requested.data);
  if(!receipt||!ordinaryCalculationEnabled())notFound();
  const {view,workspace,deadline}=receipt;
  const recheckAction=candidateRecheckAction({
    source:'time',caseId:requested.data,workspace,timeDeadline:deadline,
    periodStart:view.periodStart,periodEndExclusive:view.periodEndExclusive,
  });
  return <OrdinaryCalculationScreen key={randomUUID()} view={view} recheckAction={recheckAction}/>;
}
