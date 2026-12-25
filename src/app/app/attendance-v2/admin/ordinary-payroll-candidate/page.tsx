import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { listOrdinaryPayrollCandidateCases, ordinaryPayrollCandidateEnabled } from '@/features/attendance-v2/ordinary-payroll-candidate/ordinaryPayrollCandidateWeb';
import { OrdinaryPayrollCandidateList } from './OrdinaryPayrollCandidateScreen';

export const dynamic='force-dynamic';
export const metadata:Metadata={robots:{index:false,follow:false},referrer:'no-referrer'};

export default async function OrdinaryPayrollCandidatePage(){
  if(!ordinaryPayrollCandidateEnabled())notFound();
  const cases=await listOrdinaryPayrollCandidateCases();
  if(cases===null||!ordinaryPayrollCandidateEnabled())notFound();
  return <OrdinaryPayrollCandidateList cases={cases}/>;
}
