import 'server-only';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { pinWorkspace,workspaceSchema } from '@/app/app/attendance-v2/admin/identity/additional/additionalIdentityWeb';
import { adminVisitDutyPage,visitReviewCursor,ownVisitDutyReply,visitDutyNavigation,visitDutyDate,visitDutyId,visitDutySubmitCommand,visitDutyReviewCommand,
 visitDutySourceCovered,type VisitDutyRecord,type VisitDutySource,type VisitDutySubmitCommand,type VisitDutyReviewCommand } from './visitDutyContract';

type Workspace=z.infer<typeof workspaceSchema>;
type Admin=z.infer<typeof adminVisitDutyPage>;
type Task=Admin['tasks'][number];
export type VisitDutyOutcome='submitted'|'confirmed'|'returned'|'held'|'denied'|'changed'|'unknown';
type ReadScope=Readonly<{organizationId:string;workDate:string}>;
type OwnWrite=ReadScope&Readonly<{modeVersion:number;viewGrant:number;submitGrant:number;expectedHead:string|null;expectedSourcePin:string;
 command:VisitDutySubmitCommand;reason:'initial'|'correction'}>;
type ReviewWrite=ReadScope&Readonly<{grantVersion:number;modeVersion:number;declarationId:string;expectedSourcePin:string;command:VisitDutyReviewCommand}>;
export type VisitDutyPorts=Readonly<{
 permitted:()=>boolean;workspace:()=>Promise<unknown>;
 navigation:(organizationId:string)=>Promise<unknown>;
 readOwn:(scope:ReadScope)=>Promise<unknown>;
 readAdmin:(scope:ReadScope&Readonly<{after?:string}>)=>Promise<unknown>;
 submit:(input:OwnWrite)=>Promise<unknown>;
 review:(input:ReviewWrite)=>Promise<unknown>;
}>;
export const VISIT_DUTY_OWN_PATH='/app/attendance-v2/me/visit-duty';
export const VISIT_DUTY_ADMIN_PATH='/app/attendance-v2/admin/visit-duty';
const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Tokyo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
export const parseVisitDutyDate=(input:unknown)=>input===undefined?null:visitDutyDate.safeParse(input).data;
const digest=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const equal=(a:unknown,b:unknown)=>digest(a)===digest(b);
const success=z.strictObject({status:z.enum(['submitted','confirmed','returned']),workDate:visitDutyDate,id:visitDutyId});
const denied=z.strictObject({status:z.enum(['held','denied','changed'])});
const response=z.union([success,denied]);
type ReadPin=Readonly<{workspace:string;workDate:string;recordHash:string}>;
export type VisitDutyOwnPin=ReadPin;
export type VisitDutyReviewPin=ReadPin&Readonly<{declarationId:string;after:string|null}>;
export type VisitDutyVisibleSource=Pick<VisitDutySource,'status'|'intervals'|'internal'>;
export type VisitDutyVisibleRecord=Omit<VisitDutyRecord,'id'|'sourcePin'>;
function visibleSource(s:VisitDutySource):VisitDutyVisibleSource{return {status:s.status,intervals:s.intervals,...(s.internal?{internal:s.internal}:{})};}
function visibleRecord(r:VisitDutyRecord):VisitDutyVisibleRecord{
 const {id,sourcePin,...v}=r;void id;void sourcePin;return v;
}
function canConfirm(t:Task){
 return t.current.status==='pending'&&t.current.eligibleForConfirmation&&t.current.sourcePin===t.source.revisionPin&&
 visitDutySourceCovered(t.source,t.current);
}
function canReturn(t:Task){return t.current.status==='pending'||t.current.status==='stale';}
export function visitDutyWeb(p:VisitDutyPorts){
 const workspace=async()=>{
  if(!p.permitted())return null;
  const w=workspaceSchema.safeParse(await p.workspace());
  return w.success&&p.permitted()?w.data:null;
 };
 const same=async(w:Workspace)=>{const v=await workspace();return !!v&&pinWorkspace(v)===pinWorkspace(w);};
 async function navigation(w:Workspace,beforeFinal?:()=>Promise<unknown>){
  const a=visitDutyNavigation.safeParse(await p.navigation(w.organizationId));
  if(!a.success||!await same(w))return null;
  if(beforeFinal){await beforeFinal();if(!await same(w))return null;}
  const b=visitDutyNavigation.safeParse(await p.navigation(w.organizationId));
  if(!b.success||!equal(a.data,b.data)||!await same(w))return null;
  const now=today();
  if([b.data.ownDate,b.data.adminDate].some(d=>d!==null&&d>=now))return null;
  return {workspace:w,ownDate:b.data.ownDate,adminDate:b.data.adminDate};
 }
 async function readNavigation(beforeFinal?:()=>Promise<unknown>){
  if(!p.permitted())return null;
  try {const w=await workspace();if(!w)return null;
   const value=await navigation(w,beforeFinal);
   return value&&(value.ownDate||value.adminDate)?value:null;
  }catch{return null;}
 }
 async function dateFor(w:Workspace,raw:unknown,domain:'ownDate'|'adminDate'){
  const d=parseVisitDutyDate(raw);
  if(d===undefined)return null;
  const selected=d??(await navigation(w))?.[domain];
  return selected&&selected<today()&&await same(w)?selected:null;
 }
 async function own(w:Workspace,workDate:string){
  if(!p.permitted())return null;
  const scope={organizationId:w.organizationId,workDate};
  const a=ownVisitDutyReply.safeParse(await p.readOwn(scope));
  if(!a.success||a.data.workDate!==workDate||!await same(w))return null;
  const b=ownVisitDutyReply.safeParse(await p.readOwn(scope));
  if(!b.success||!equal(a.data,b.data)||!await same(w)||!p.permitted())return null;
  return b.data;
 }
 async function admin(w:Workspace,workDate:string,after:string|null){
  if(!p.permitted())return null;
  const scope={organizationId:w.organizationId,workDate,...(after?{after}:{})};
  const a=adminVisitDutyPage.safeParse(await p.readAdmin(scope));
  if(!a.success||a.data.workDate!==workDate||(after&&a.data.next===after)||!await same(w))return null;
  const b=adminVisitDutyPage.safeParse(await p.readAdmin(scope));
  if(!b.success||!equal(a.data,b.data)||!await same(w)||!p.permitted())return null;
  return b.data;
 }
 async function readOwn(raw?:unknown){
  if(!p.permitted())return null;
  try {
   const w=await workspace();if(!w)return null;
   const selected=await dateFor(w,raw,'ownDate');if(!selected)return null;
   const r=await own(w,selected);if(!r||!p.permitted())return null;
   return {view:{workDate:r.workDate,source:visibleSource(r.source),current:r.current?visibleRecord(r.current):null,
     previousConfirmed:r.previousConfirmed?visibleRecord(r.previousConfirmed):null,canSubmit:r.submitGrant!==null,
     ...(r.heldForReseal?{heldForReseal:true}:{})},
    pin:r.submitGrant===null?null:{workspace:pinWorkspace(w),workDate:r.workDate,recordHash:digest(r)}};
  }catch{return null;}
 }
 async function readAdmin(raw?:unknown,rawAfter?:unknown){
  if(!p.permitted())return null;
  try{
   const after=rawAfter===undefined?null:visitReviewCursor.safeParse(rawAfter).data;
   if(after===undefined||(after&&raw===undefined))return null;
   const w=await workspace();if(!w)return null;
   const selected=await dateFor(w,raw,'adminDate');if(!selected)return null;
   const r=await admin(w,selected,after);if(!r||!p.permitted())return null;
   return {workDate:r.workDate,next:r.next,tasks:r.tasks.map(t=>({
    view:{workerLabel:t.workerLabel,source:visibleSource(t.source),current:visibleRecord(t.current),canConfirm:canConfirm(t),canReturn:canReturn(t)},
    pin:canConfirm(t)||canReturn(t)?{workspace:pinWorkspace(w),workDate:r.workDate,recordHash:digest(t),declarationId:t.current.id,after}:null,
   }))};
  }catch{return null;}
 }
 async function submit(pin:VisitDutyOwnPin,input:unknown):Promise<VisitDutyOutcome>{
  if(!p.permitted())return 'denied';
  const command=visitDutySubmitCommand.safeParse(input);if(!command.success)return 'held';
  let dispatched=false;
  try{
   const w=await workspace();if(!w||pinWorkspace(w)!==pin.workspace)return 'changed';
   const value=await own(w,pin.workDate);
   if(!value||digest(value)!==pin.recordHash||value.submitGrant===null)return 'changed';
   const {current}=value;
   // An explicit contradiction can be submitted as pending evidence. Never
   // calculate a zero or promote partial source here; native approval is separate.
   if(current&&current.status!=='returned'&&current.sourcePin===value.source.revisionPin&&
      equal({kind:current.kind,intervals:current.intervals,complete:current.complete},
       {kind:command.data.kind,intervals:command.data.intervals,complete:command.data.complete}))return 'held';
   if(!p.permitted())return 'denied';
   dispatched=true;
   const out=response.safeParse(await p.submit({organizationId:w.organizationId,workDate:pin.workDate,
    modeVersion:value.modeVersion,viewGrant:value.viewGrant,submitGrant:value.submitGrant,expectedHead:current?.id??null,
    expectedSourcePin:value.source.revisionPin,command:command.data,reason:current?'correction':'initial'}));
   if(!out.success||!await same(w)||!p.permitted())return 'unknown';
   if(!('workDate' in out.data))return out.data.status;
   return out.data.status==='submitted'&&out.data.workDate===pin.workDate&&out.data.id!==current?.id?'submitted':'unknown';
  }catch{return dispatched?'unknown':'held';}
 }
 async function review(pin:VisitDutyReviewPin,input:unknown):Promise<VisitDutyOutcome>{
  if(!p.permitted())return 'denied';
  const command=visitDutyReviewCommand.safeParse(input);if(!command.success)return 'held';
  let dispatched=false;
  try{
   const w=await workspace();if(!w||pinWorkspace(w)!==pin.workspace)return 'denied';
   const value=await admin(w,pin.workDate,pin.after);
   if(!value||!p.permitted())return 'denied';
   const task=value.tasks.find(t=>t.current.id===pin.declarationId&&digest(t)===pin.recordHash);
   if(!task)return 'changed';
   if(command.data.outcome==='confirmed'?!canConfirm(task):!canReturn(task))return 'held';
   if(command.data.outcome==='returned'&&(task.current.status==='stale')!==(command.data.reason==='source-changed'))return 'held';
   dispatched=true;
   const out=response.safeParse(await p.review({organizationId:w.organizationId,workDate:pin.workDate,
    grantVersion:task.grantVersion,modeVersion:task.modeVersion,declarationId:task.current.id,
    expectedSourcePin:task.source.revisionPin,command:command.data}));
   if(!out.success||!await same(w)||!p.permitted())return 'unknown';
   if(!('workDate' in out.data))return out.data.status;
   return out.data.status===command.data.outcome&&out.data.workDate===pin.workDate&&out.data.id===task.current.id?out.data.status:'unknown';
  }catch{return dispatched?'unknown':'denied';}
 }
 return {readNavigation,readOwn,readAdmin,submit,review};
}
