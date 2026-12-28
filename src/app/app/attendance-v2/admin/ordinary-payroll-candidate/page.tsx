import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { z } from 'zod';
import { readOrdinaryPayrollCandidatePage, ordinaryPayrollCandidateEnabled } from '@/features/attendance-v2/ordinary-payroll-candidate/ordinaryPayrollCandidateWeb';
import { OrdinaryPayrollCandidateList, ORDINARY_PAYROLL_CANDIDATE_PATH } from './OrdinaryPayrollCandidateScreen';

export const dynamic='force-dynamic';
export const metadata:Metadata={robots:{index:false,follow:false},referrer:'no-referrer'};

const anchor=z.uuid().regex(/^[0-9a-f-]+$/u);
const paging=z.strictObject({after:anchor.optional(),before:anchor.optional()}).refine(q=>!q.before||!q.after);

export default async function OrdinaryPayrollCandidatePage({searchParams}:Readonly<{
  searchParams:Promise<{after?:string|string[];before?:string|string[]}>;
}>){
  if(!ordinaryPayrollCandidateEnabled())notFound();
  const query=paging.safeParse(await searchParams);
  if(!query.success||!ordinaryPayrollCandidateEnabled())notFound();
  const {after,before}=query.data;
  const page=await readOrdinaryPayrollCandidatePage(after?{direction:'after',anchorCaseId:after}
    :before?{direction:'before',anchorCaseId:before}:{direction:'first'});
  if(!ordinaryPayrollCandidateEnabled())notFound();
  if(!page){
    // Consumed, expired and inaccessible anchors all follow the same path.
    // The first page must be authorized independently on a fresh request.
    if(after||before)redirect(ORDINARY_PAYROLL_CANDIDATE_PATH);
    notFound();
  }
  return <OrdinaryPayrollCandidateList {...page}/>;
}
