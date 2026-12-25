import type { Metadata } from 'next';
import { randomUUID } from 'node:crypto';
import { notFound } from 'next/navigation';
import { visitDutyEnabled,visitDutyReader } from '@/features/attendance-v2/visit-duty/visitDutyPorts';
import { AdminVisitDutyPanel } from '@/features/attendance-v2/visit-duty/VisitDutyPanels';
import type { VisitDutyReviewCommand } from '@/features/attendance-v2/visit-duty/visitDutyContract';
export const dynamic='force-dynamic';
export const metadata:Metadata={robots:{index:false,follow:false},referrer:'no-referrer'};

export default async function AdminVisitDutyPage({searchParams}:Readonly<{searchParams:Promise<{date?:string|string[]}>}>){
 if(!visitDutyEnabled())notFound();
 const admitted=await visitDutyReader.readAdmin((await searchParams).date);
 if(!admitted||!visitDutyEnabled())notFound();
 const tasks=admitted.tasks.map(({view,pin})=>{
  async function review(command:VisitDutyReviewCommand){
   'use server';
   if(!pin)return 'denied' as const;
   return visitDutyReader.review(pin,command);
  }
  return {key:randomUUID(),view,review:pin?review:undefined};
 });
 return <AdminVisitDutyPanel workDate={admitted.workDate} tasks={tasks}/>;
}
