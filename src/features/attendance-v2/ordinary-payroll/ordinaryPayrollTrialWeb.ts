import 'server-only';
import { z } from 'zod';
import { isPrivilegeJstDate } from '../privileged-delegation/privilegeScope';
import { computeOrdinaryHourlyLine } from './ordinaryPayroll';

const id=z.uuid();
const version=z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const rate=z.number().int().min(1).max(1000000);
const secs=z.number().int().min(1).max(2678400);
const yen=z.number().int().min(1).max(744000000);
const current=z.strictObject({confirmedWorkedSeconds:secs,hourlyYen:rate,grossYen:yen});
const base={caseId:id,periodStart:z.string().refine(s=>s.endsWith('-01')&&isPrivilegeJstDate(s)),
 attendanceCloseVersion:version,rateRevision:version,current,verificationOnly:z.literal(true)};
const contextReply=z.discriminatedUnion('status',[z.strictObject({status:z.literal('denied')}),
 z.strictObject({status:z.literal('ready'),...base})]);
const compareReply=z.discriminatedUnion('status',[z.strictObject({status:z.literal('denied')}),z.strictObject({status:z.literal('held')}),
 z.strictObject({status:z.literal('compared'),...base,candidateHourlyYen:rate,candidateGrossYen:yen,grossDifferenceYen:z.number().int().min(-744000000).max(744000000)})]);
const workspace=z.strictObject({organizationId:id,actorId:id,sessionId:z.string().min(1).max(512)});
type Workspace=z.infer<typeof workspace>;
type Context=Extract<z.infer<typeof contextReply>,{status:'ready'}>;
export type TrialPin=Readonly<{workspace:Workspace;context:Context}>;
export type OrdinaryTrialComparison=Readonly<{status:'idle'|'held'}>|Readonly<{status:'compared';candidateHourlyYen:number;candidateGrossYen:number;grossDifferenceYen:number}>;
function same(a:Workspace,b:Workspace){return a.actorId===b.actorId&&a.organizationId===b.organizationId&&a.sessionId===b.sessionId;}
function exactAmount(v:z.infer<typeof current>){
 const t=computeOrdinaryHourlyLine(v.confirmedWorkedSeconds,v.hourlyYen);
 return t.state==='calculated'&&t.grossYen===v.grossYen;
}
export function ordinaryPayrollTrialWeb(ports:Readonly<{
 enabled:()=>boolean;workspace:()=>Promise<unknown>;read:(organizationId:string,caseId:string)=>Promise<unknown>;
 compare:(p:{organizationId:string;caseId:string;closeVersion:number;rateVersion:number;candidateHourlyYen:number})=>Promise<unknown>;
}>){
 async function read(caseId:unknown,expected?:Workspace):Promise<TrialPin|null>{
  const c=id.safeParse(caseId);if(!c.success||!ports.enabled())return null;
  try {
   const w=workspace.safeParse(await ports.workspace());
   if(!w.success||(expected&&!same(w.data,expected))||!ports.enabled())return null;
   const one=contextReply.safeParse(await ports.read(w.data.organizationId,c.data));
   if(!one.success||one.data.status!=='ready'||one.data.caseId!==c.data||!exactAmount(one.data.current)||!ports.enabled())return null;
   const mid=workspace.safeParse(await ports.workspace());if(!mid.success||!same(mid.data,w.data)||!ports.enabled())return null;
   const two=contextReply.safeParse(await ports.read(mid.data.organizationId,c.data));
   if(!two.success||two.data.status!=='ready'||JSON.stringify(two.data)!==JSON.stringify(one.data)||!ports.enabled())return null;
   const after=workspace.safeParse(await ports.workspace());
   if(!after.success||!same(after.data,w.data)||!ports.enabled())return null;
   return {workspace:after.data,context:two.data};
  }catch{return null;}
 }
 async function compare(pin:TrialPin,form:FormData):Promise<OrdinaryTrialComparison>{
  const raw=form.get('candidateHourlyYen');
  if(!ports.enabled()||form.getAll('candidateHourlyYen').length!==1||typeof raw!=='string'||!/^\d{1,7}$/u.test(raw))return {status:'held'};
  const candidate=rate.safeParse(Number(raw));if(!candidate.success)return {status:'held'};
  try{
   const before=await read(pin.context.caseId,pin.workspace);
   if(!before||!ports.enabled()||JSON.stringify(before.context)!==JSON.stringify(pin.context))return {status:'held'};
   const answer=compareReply.safeParse(await ports.compare({organizationId:pin.workspace.organizationId,caseId:pin.context.caseId,
      closeVersion:pin.context.attendanceCloseVersion,rateVersion:pin.context.rateRevision,candidateHourlyYen:candidate.data}));
   if(!answer.success||answer.data.status!=='compared'||!ports.enabled())return {status:'held'};
   const a=answer.data;
   const after=await read(pin.context.caseId,pin.workspace);
   if(!after||!ports.enabled()||JSON.stringify(after.context)!==JSON.stringify(pin.context)
     ||a.caseId!==pin.context.caseId||a.periodStart!==pin.context.periodStart
     ||a.attendanceCloseVersion!==pin.context.attendanceCloseVersion||a.rateRevision!==pin.context.rateRevision
     ||JSON.stringify(a.current)!==JSON.stringify(pin.context.current)||a.candidateHourlyYen!==candidate.data)return {status:'held'};
   const check=computeOrdinaryHourlyLine(pin.context.current.confirmedWorkedSeconds,candidate.data);
   if(check.state!=='calculated'||check.grossYen!==a.candidateGrossYen
     ||a.candidateGrossYen-pin.context.current.grossYen!==a.grossDifferenceYen)return {status:'held'};
   return {status:'compared',candidateHourlyYen:a.candidateHourlyYen,candidateGrossYen:a.candidateGrossYen,grossDifferenceYen:a.grossDifferenceYen};
  }catch{return {status:'held'};}
 }
 return {read,compare};
}
