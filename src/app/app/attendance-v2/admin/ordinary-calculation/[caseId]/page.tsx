import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { ordinaryCalculationEnabled,readOrdinaryCalculationCase } from '@/features/attendance-v2/ordinary-calculation/ordinaryCalculationWeb';
import { OrdinaryCalculationScreen } from '../OrdinaryCalculationScreen';

export const dynamic='force-dynamic';
export const metadata:Metadata={robots:{index:false,follow:false},referrer:'no-referrer'};
const caseKey=z.uuid().regex(/^[0-9a-f-]+$/u);

export default async function OrdinaryCalculationCasePage({params}:Readonly<{params:Promise<{caseId:string}>}>){
  if(!ordinaryCalculationEnabled())notFound();
  const requested=caseKey.safeParse((await params).caseId);
  if(!requested.success||!ordinaryCalculationEnabled())notFound();
  const view=await readOrdinaryCalculationCase(requested.data);
  if(view===null||!ordinaryCalculationEnabled())notFound();
  return <OrdinaryCalculationScreen view={view}/>;
}
