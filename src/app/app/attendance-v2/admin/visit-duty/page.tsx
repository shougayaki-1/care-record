import { readGatesForReview } from '@/features/attendance-v2/visit-duty/visitGate';
import { VisitGateReview } from '@/features/attendance-v2/visit-duty/VisitGateControls';
import type { Metadata } from 'next';
import { randomUUID } from 'node:crypto';
import { notFound } from 'next/navigation';
import { visitDutyEnabled,visitDutyReader } from '@/features/attendance-v2/visit-duty/visitDutyPorts';
import { AdminVisitDutyPanel } from '@/features/attendance-v2/visit-duty/VisitDutyPanels';
import { visitReviewCursor,type VisitDutyReviewCommand } from '@/features/attendance-v2/visit-duty/visitDutyContract';
export const dynamic='force-dynamic';
export const metadata:Metadata={robots:{index:false,follow:false},referrer:'no-referrer'};

export default async function AdminVisitDutyPage({searchParams}:Readonly<{searchParams:Promise<{date?:string|string[];after?:string|string[]}>}>){
 if(!visitDutyEnabled())notFound();
 const {date,after}=await searchParams;
 if(after!==undefined&&(!date||!visitReviewCursor.safeParse(after).success))notFound();
 const admitted=await visitDutyReader.readAdmin(date,after);
 if(!admitted&&after&&visitDutyEnabled()){
  // Only a fresh admission for this same day can offer a restart. Do not
  // render the new first page under an expired cursor or carry a review.
  const first=await visitDutyReader.readAdmin(date);
  if(!first||!visitDutyEnabled())notFound();
  return <AdminVisitDutyPanel workDate={first.workDate} tasks={[]} restartOnly/>;
 }
 if(!admitted||!visitDutyEnabled())notFound();
 const gates=after?[]:await readGatesForReview(admitted.workDate).catch(()=>[]);
 const tasks=admitted.tasks.map(({view,pin})=>{
  async function review(command:VisitDutyReviewCommand){
   'use server';
   if(!pin)return 'denied' as const;
   return visitDutyReader.review(pin,command);
  }
  return {key:randomUUID(),view,review:pin?review:undefined};
 });
 return <AdminVisitDutyPanel workDate={admitted.workDate} tasks={tasks} gates={gates.map(g=><VisitGateReview key={randomUUID()} {...g}/>)} continued={!!after} next={admitted.next}/>;
}
