import type { Metadata } from 'next';
import { randomUUID } from 'node:crypto';
import { notFound } from 'next/navigation';
import { visitDutyEnabled,visitDutyReader } from '@/features/attendance-v2/visit-duty/visitDutyPorts';
import { AttendanceMenuBoundary } from '@/features/attendance-v2/AttendanceMenuBoundary';
import { OwnVisitDutyPanel } from '@/features/attendance-v2/visit-duty/VisitDutyPanels';
import type { VisitDutySubmitCommand } from '@/features/attendance-v2/visit-duty/visitDutyContract';
export const dynamic='force-dynamic';
export const metadata:Metadata={robots:{index:false,follow:false},referrer:'no-referrer'};

export default async function OwnVisitDutyPage({searchParams}:Readonly<{searchParams:Promise<{date?:string|string[]}>}>){
 if(!visitDutyEnabled())notFound();
 const admitted=await visitDutyReader.readOwn((await searchParams).date);
 if(!admitted||!visitDutyEnabled())notFound();
 const pin=admitted.pin;
 async function submit(command:VisitDutySubmitCommand){
  'use server';
  if(!pin)return 'denied' as const;
  return visitDutyReader.submit(pin,command);
 }
 // Never reuse a locally edited old scope during a fresh authenticated read.
 return <AttendanceMenuBoundary key={randomUUID()} subject="訪問勤務">
  <OwnVisitDutyPanel view={admitted.view} submit={pin?submit:undefined}/>
 </AttendanceMenuBoundary>;
}
