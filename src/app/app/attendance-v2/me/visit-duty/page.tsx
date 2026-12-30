import { readGateForWorker, readVisitRevision } from '@/features/attendance-v2/visit-duty/visitGate';
import { PermittedVisit } from '@/features/attendance-v2/visit-duty/VisitGateControls';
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
 let admitted=await visitDutyReader.readOwn((await searchParams).date);
 if(!admitted||!visitDutyEnabled())notFound();
 const revision=admitted.pin&&admitted.view.current&&['confirmed','stale'].includes(admitted.view.current.status)
  ? await readVisitRevision(admitted.pin).catch(()=>null):null;
 if(revision?.state==='equivalent'){
  const checked=await visitDutyReader.readOwn(admitted.view.workDate);
  if(!checked?.pin||checked.pin.workspace!==admitted.pin?.workspace||!visitDutyEnabled())notFound();
  admitted=checked;
 }
 const pin=admitted.pin;
 const gate=pin?await readGateForWorker(pin).catch(()=>null):null;
 async function submit(command:VisitDutySubmitCommand){
  'use server';
  if(!pin)return 'denied' as const;
  return visitDutyReader.submit(pin,command);
 }
 // Never reuse a locally edited old scope during a fresh authenticated read.
 return <AttendanceMenuBoundary key={randomUUID()} subject="訪問勤務">
  <OwnVisitDutyPanel revision={revision} view={admitted.view} appeal={gate?.request} permit={gate?.permit?<PermittedVisit {...gate.permit}/>:undefined} submit={pin?submit:undefined}/>
 </AttendanceMenuBoundary>;
}
