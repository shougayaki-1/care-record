import { readVisitCorrections } from '@/features/attendance-v2/visit-duty/visitReconciliation';
import { VisitCorrectionPanel } from '@/features/attendance-v2/visit-duty/VisitReconciliationPanels';
import { readGateForWorker, readVisitRevision } from '@/features/attendance-v2/visit-duty/visitGate';
import { PermittedVisit } from '@/features/attendance-v2/visit-duty/VisitGateControls';
import type { Metadata } from 'next';
import { randomUUID } from 'node:crypto';
import { notFound,redirect } from 'next/navigation';
import { visitDutyEnabled,visitDutyReader } from '@/features/attendance-v2/visit-duty/visitDutyPorts';
import { AttendanceMenuBoundary } from '@/features/attendance-v2/AttendanceMenuBoundary';
import { OwnVisitDutyPanel } from '@/features/attendance-v2/visit-duty/VisitDutyPanels';
import type { VisitDutySubmitCommand } from '@/features/attendance-v2/visit-duty/visitDutyContract';
import { readLinkedPunch, linkVisitPunch } from './linkedPunch';
import { AppButton, SectionCard } from '@/components/ui';
import { Stack, Typography } from '@/components/ui/mui';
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
 const corrections=pin&&admitted.view.current&&['pending','stale'].includes(admitted.view.current.status)?await readVisitCorrections(pin).catch(()=>[]):[];
 const gate=pin?await readGateForWorker(pin).catch(()=>null):null;
 const link=pin&&admitted.view.source.status==='observed'&&admitted.view.source.intervals.length?await readLinkedPunch(pin).catch(()=>null):null;
 async function connect(){
  'use server';
  if(!link||link.state!=='ready'||!await linkVisitPunch(link.selection).catch(()=>false))notFound();
  redirect('/app/attendance-v2/me/visit-duty?date='+link.selection.pin.workDate);
 }
 async function submit(command:VisitDutySubmitCommand){
  'use server';
  if(!pin)return 'denied' as const;
  return visitDutyReader.submit(pin,command);
 }
 // Never reuse a locally edited old scope during a fresh authenticated read.
 const panel=<OwnVisitDutyPanel corrections={corrections.map(item=><VisitCorrectionPanel key={randomUUID()} {...item}/>)} revision={revision} view={admitted.view} appeal={gate?.request} permit={gate?.permit?<PermittedVisit {...gate.permit}/>:undefined} submit={pin?submit:undefined}/>;
 return <AttendanceMenuBoundary key={randomUUID()} subject="訪問勤務">
  {link?<><SectionCard><Stack spacing={1}>
    <Typography component="h2" variant="h6">訪問と出勤打刻</Typography>
    <Typography>提供開始 {link.hour}（日本時間）。準備・業務移動は提供前に、記録作成は提供後に「内勤」として申告できます。打刻は勤務時間に加算しません。</Typography>
    {link.state==='linked'?<Typography>提供開始時刻で打刻済み</Typography>
      :<form action={connect}><AppButton type="submit">提供開始時刻で出勤を打刻</AppButton></form>}
  </Stack></SectionCard>{panel}</>:panel}
 </AttendanceMenuBoundary>;
}
