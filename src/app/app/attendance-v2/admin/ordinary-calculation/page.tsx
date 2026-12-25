import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ordinaryCalculationEnabled,listOrdinaryCalculationCases } from '@/features/attendance-v2/ordinary-calculation/ordinaryCalculationWeb';
import { OrdinaryCalculationList } from './OrdinaryCalculationScreen';

export const dynamic='force-dynamic';
export const metadata:Metadata={robots:{index:false,follow:false},referrer:'no-referrer'};

export default async function OrdinaryCalculationPage(){
  if(!ordinaryCalculationEnabled())notFound();
  const cases=await listOrdinaryCalculationCases();
  if(cases===null||!ordinaryCalculationEnabled())notFound();
  return <OrdinaryCalculationList cases={cases}/>;
}
