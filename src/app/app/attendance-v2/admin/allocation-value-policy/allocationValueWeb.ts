import 'server-only';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { pinWorkspace,workspaceSchema } from '../identity/additional/additionalIdentityWeb';
import { exactAllocationOperand } from '../../allocation-claims/allocationClaimWeb';

export const ALLOCATION_VALUE_POLICY_PATH='/app/attendance-v2/admin/allocation-value-policy';
export const ALLOCATION_VALUE_CLAIMS_PATH='/app/attendance-v2/admin/ordinary-payroll-candidate';
const id=z.uuid().regex(/^[0-9a-f-]+$/u);
const label=z.string().min(1).max(120).refine(x=>x===x.trim()&&!/[\p{Cc}\p{Cf}\p{Cs}]/u.test(x));
const expiry=z.iso.datetime({offset:true});
const date=z.iso.date();
const kind=z.enum(['allowance','expense']);
const unit=z.enum(['visit','distance','actual-cost']);
const method=z.enum(['per-unit','actual-cost-in-full']);
const basisTreatment=z.enum(['include','not-applicable']);
const stage=z.enum(['propose','pending','confirm','confirmed']);
const policyFields={kind,unit,method,basisTreatment};
type PolicyShape=z.infer<z.ZodObject<typeof policyFields>>;
function compatible(v:PolicyShape){
 return ((v.kind==='allowance'&&v.basisTreatment==='include'&&v.unit!=='actual-cost')
    ||(v.kind==='expense'&&v.basisTreatment==='not-applicable'&&v.unit!=='visit'))
  && (v.method==='actual-cost-in-full')===(v.unit==='actual-cost');
}
function rateValid(value:unknown):value is string{
 if(typeof value!=='string'||/[\s\p{Cc}\p{Cf}\p{Cs}]/u.test(value)
  ||!/^(?:0|[1-9][0-9]{0,5}|1000000)(?:\.[0-9]{1,6})?$/u.test(value))return false;
 const [n,part='']=value.split('.');
 return n!=='1000000'||/^0*$/u.test(part);
}
function validPolicyRate(v:PolicyShape&{unitYen:string|null}){
 return compatible(v)&&(v.method==='actual-cost-in-full'?v.unitYen===null:rateValid(v.unitYen));
}
const policyBase=z.strictObject({caseId:id,stage,workerLabel:label,periodFrom:date,periodUntil:date,itemLabel:label,
 ...policyFields,replacesPrior:z.boolean(),expiresAt:expiry});
const policyCard=policyBase.refine(v=>v.periodFrom<v.periodUntil&&compatible(v));
const policyDetail=policyBase.extend({status:z.literal('ready'),unitYen:z.string().nullable(),actionId:id.nullable(),canReauthenticateWithPassword:z.boolean()})
 .refine(v=>v.periodFrom<v.periodUntil&&validPolicyRate(v)&&((v.stage==='propose'||v.stage==='confirm')===(v.actionId!==null))
  &&(!v.canReauthenticateWithPassword||v.actionId!==null));
const policyInbox=z.strictObject({status:z.literal('ready'),tasks:z.array(policyCard).min(1).max(20),nextCursor:id.nullable()})
 .refine(v=>uniqueCursor(v.tasks.map(t=>t.caseId),v.nextCursor));
const claimCard=z.strictObject({claimId:id,workDate:date,itemLabel:label,kind,unit,expiresAt:expiry})
 .refine(v=>(v.kind==='allowance'&&v.unit!=='actual-cost')||(v.kind==='expense'&&v.unit!=='visit'));
const claimInbox=z.strictObject({status:z.literal('ready'),closeCaseId:id,periodFrom:date,periodUntil:date,expiresAt:expiry,
 tasks:z.array(claimCard).min(1).max(20),nextCursor:id.nullable()})
 .refine(v=>v.periodFrom<v.periodUntil&&v.tasks.every(t=>t.workDate>=v.periodFrom&&t.workDate<v.periodUntil)
   && uniqueCursor(v.tasks.map(t=>t.claimId),v.nextCursor));
const lineBase=z.strictObject({closeCaseId:id,claimId:id,workDate:date,periodFrom:date,periodUntil:date,itemLabel:label,kind,unit,expiresAt:expiry,
 formalPayroll:z.literal(false),wholeMonthTotalReady:z.literal(false)});
const lineHeld=lineBase.extend({status:z.literal('held'),reason:z.enum(['source-version','source-selection','policy'])});
const lineReady=lineBase.extend({status:z.literal('ready'),operand:z.string(),method,unitYen:z.string().nullable(),basisTreatment,
 linePin:z.string().regex(/^[a-f0-9]{64}$/u)});
const line=z.discriminatedUnion('status',[lineHeld,lineReady]).refine(v=>v.periodFrom<=v.workDate&&v.workDate<v.periodUntil
 &&(v.status==='held'||(validPolicyRate(v)&&exactAllocationOperand(v.unit,v.operand))));
function uniqueCursor(keys:string[],cursor:string|null){return new Set(keys).size===keys.length&&(cursor===null||(keys.length===20&&cursor===keys.at(-1)));}
export function allocationValueDeadlineLive(deadline:number){return Number.isFinite(deadline)&&deadline>Date.now();}
const live=(v:{expiresAt:string})=>allocationValueDeadlineLive(Date.parse(v.expiresAt));
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const proofToken=z.string().regex(/^[A-Za-z0-9_-]{43}$/u);
const result=z.strictObject({status:z.enum(['held','proposed','confirmed'])});
type Workspace=z.infer<typeof workspaceSchema>;
type Stage='propose'|'confirm';
type Ref={organizationId:string;caseId:string};
type PolicyPin={workspace:string;ref:Ref;stage:Stage;actionId:string;snapshot:string};
type PolicyCommand=Ref&{stage:Stage;actionId:string;token:string};
export type PolicyCard=Omit<z.infer<typeof policyCard>,'expiresAt'>;
export type PolicyView=Omit<z.infer<typeof policyDetail>,'expiresAt'|'status'|'actionId'|'canReauthenticateWithPassword'>&{canAct:boolean};
export type PolicyReply={status:'held'|'proposed'|'confirmed'|'unknown'};
export type ClaimCard=Omit<z.infer<typeof claimCard>,'expiresAt'>;
export type ClaimPage=Readonly<{
 closeCaseId:string;periodFrom:string;periodUntil:string;tasks:readonly ClaimCard[];
}>;
export type ClaimScopeGuard={
 expectedWorkspace:string;
 primaryEnabled?:()=>boolean;
 lost:'scope'|'allocation-disabled'|null;
};
export type AllocationValueLineView=Omit<z.infer<typeof lineHeld>,'expiresAt'>|
  (Omit<z.infer<typeof lineReady>,'expiresAt'|'linePin'>&{amount:{numeratorYen:string;denominator:string}});
export type AllocationValuePorts={
 policyPermitted:()=>boolean;candidatePermitted:()=>boolean;workspace:()=>Promise<unknown>;
 listPolicy:(org:string,after:string|null)=>Promise<unknown>;readPolicy:(ref:Ref)=>Promise<unknown>;
 reauth:(password:string,ref:{organizationId:string;decisionId:string;reviewId:string})=>Promise<{token:string}>;
 actPolicy:(command:PolicyCommand)=>Promise<unknown>;
 listClaims:(org:string,closeCaseId:string,after:string|null)=>Promise<unknown>;
 readLine:(org:string,closeCaseId:string,claimId:string)=>Promise<unknown>;
};
function displayCard<T extends {expiresAt:string}>(v:T):Omit<T,'expiresAt'>{const {expiresAt,...publicCard}=v;void expiresAt;return publicCard;}
export function exactAllocationValueAmount(v:PolicyShape&{unitYen:string|null;operand:string}){
 if(!validPolicyRate(v)||!exactAllocationOperand(v.unit,v.operand))return null;
 const parse=(txt:string):[bigint,bigint]=>{const [whole,part='']=txt.split('.');return [BigInt(whole+part),BigInt(10)**BigInt(part.length)];};
 const [q,qd]=parse(v.operand),[r,rd]=v.unitYen===null?[BigInt(1),BigInt(1)]:parse(v.unitYen);
 const n=q*r,d=qd*rd;let a=n,b=d;while(b)[a,b]=[b,a%b];
 return {numeratorYen:(n/a).toString(),denominator:(d/a).toString()};
}
export function allocationValueWeb(p:AllocationValuePorts){
 async function workspace(permitted:()=>boolean){
  if(!permitted())return null;const w=workspaceSchema.safeParse(await p.workspace());return w.success&&permitted()?w.data:null;
 }
 async function current(permitted:()=>boolean,w:Workspace){const v=await workspace(permitted);return v!==null&&pinWorkspace(v)===pinWorkspace(w);}
 async function readPolicyInbox(after:string|null=null,beforeFinal?:()=>Promise<unknown>){
  if(after!==null&&!id.safeParse(after).success)return null;
  try{
   const w=await workspace(p.policyPermitted);if(!w)return null;
   const first=policyInbox.safeParse(await p.listPolicy(w.organizationId,after));
   if(!first.success||!first.data.tasks.every(live)||!await current(p.policyPermitted,w))return null;
   if(beforeFinal){await beforeFinal();if(!await current(p.policyPermitted,w))return null;}
   const last=policyInbox.safeParse(await p.listPolicy(w.organizationId,after));
   if(!last.success||hash(first.data)!==hash(last.data)||!await current(p.policyPermitted,w)||!p.policyPermitted()||!last.data.tasks.every(live))return null;
   return {workspace:pinWorkspace(w),tasks:last.data.tasks.map(displayCard),deadline:Math.min(...last.data.tasks.map(t=>Date.parse(t.expiresAt))),nextCursor:last.data.nextCursor};
  }catch{return null;}
 }
 async function readPolicy(w:Workspace,caseId:string){
  if(!p.policyPermitted())return null;const v=policyDetail.safeParse(await p.readPolicy({organizationId:w.organizationId,caseId}));
  return v.success&&v.data.caseId===caseId&&live(v.data)&&await current(p.policyPermitted,w)&&p.policyPermitted()&&live(v.data)?v.data:null;
 }
 async function loadPolicy(caseId:string){
  if(!id.safeParse(caseId).success)return null;
  try{
   const w=await workspace(p.policyPermitted);if(!w)return null;
   const first=await readPolicy(w,caseId);if(!first)return null;
   const last=await readPolicy(w,caseId);if(!last||hash(first)!==hash(last))return null;
   const {status,expiresAt,actionId,canReauthenticateWithPassword,...safe}=last;void status;void expiresAt;
   const pin:PolicyPin|null=(last.stage==='propose'||last.stage==='confirm')&&actionId!==null&&canReauthenticateWithPassword
    ?{workspace:pinWorkspace(w),ref:{organizationId:w.organizationId,caseId},stage:last.stage,actionId,snapshot:hash(last)}:null;
   return {view:{...safe,canAct:pin!==null} satisfies PolicyView,pin};
  }catch{return null;}
 }
 async function submitPolicy(pin:PolicyPin,form:FormData):Promise<PolicyReply>{
  if(!p.policyPermitted()||form.getAll('password').length!==1||form.getAll('sourceReceipt').length!==1
    ||form.get('sourceReceipt')!==pin.ref.caseId)return {status:'held'};
  const pw=form.get('password');if(typeof pw!=='string'||!pw.length||pw.length>1024)return {status:'held'};
  let dispatched=false;
  try{
   const w=await workspace(p.policyPermitted);if(!w||pin.workspace!==pinWorkspace(w)||pin.ref.organizationId!==w.organizationId)return {status:'held'};
   const first=await readPolicy(w,pin.ref.caseId);if(!first||hash(first)!==pin.snapshot||first.stage!==pin.stage||first.actionId!==pin.actionId||!first.canReauthenticateWithPassword)return {status:'held'};
   const token=proofToken.safeParse((await p.reauth(pw,{organizationId:w.organizationId,decisionId:pin.ref.caseId,reviewId:pin.actionId})).token);
   if(!token.success||!p.policyPermitted())return {status:'held'};
   const last=await readPolicy(w,pin.ref.caseId);if(!last||hash(last)!==pin.snapshot||!p.policyPermitted())return {status:'held'};
   dispatched=true;
   const response=result.safeParse(await p.actPolicy({...pin.ref,stage:pin.stage,actionId:pin.actionId,token:token.data}));
   const expected=pin.stage==='propose'?'proposed':'confirmed';
   if(!response.success||!await current(p.policyPermitted,w)||!p.policyPermitted())return {status:'unknown'};
   return response.data.status==='held'||response.data.status===expected?response.data:{status:'unknown'};
  }catch{return {status:dispatched?'unknown':'held'};}
 }
 // Both return navigation and multi-rate review must keep the original
 // principal. Once an observed scope changes, A→B→A cannot restore it.
 function claimScope(guard?:ClaimScopeGuard){
  function claimPermitted(){
   const primary=guard?.primaryEnabled?.()??true;
   const ok=primary&&p.candidatePermitted();
   if(guard&&!guard.lost&&!ok)guard.lost=primary?'allocation-disabled':'scope';
   return ok&&!guard?.lost;
  }
  async function claimWorkspace(){
   try{
    const w=await workspace(claimPermitted);
    if(guard&&!guard.lost&&(!w||pinWorkspace(w)!==guard.expectedWorkspace))guard.lost='scope';
    return guard?.lost?null:w;
   }catch(e){if(guard)guard.lost='scope';throw e;}
  }
  async function claimCurrent(w:Workspace){
   const actual=await claimWorkspace();
   return actual!==null&&pinWorkspace(actual)===pinWorkspace(w);
  }
  return {claimPermitted,claimWorkspace,claimCurrent};
 }
 async function readClaimsInScope(closeCaseId:string,after:string|null,guard?:ClaimScopeGuard,
  beforeFinal?:(page:ClaimPage)=>Promise<void>){
  if(!id.safeParse(closeCaseId).success||(after!==null&&!id.safeParse(after).success))return null;
  const {claimPermitted,claimWorkspace,claimCurrent}=claimScope(guard);
  try{
   const w=await claimWorkspace();if(!w)return null;
   const first=claimInbox.safeParse(await p.listClaims(w.organizationId,closeCaseId,after));
   // Inspect the guarded principal even on a denied/invalid cursor reply.
   // A denial under the same scope can fall back; a lost scope cannot.
   const firstCurrent=guard?await claimCurrent(w):undefined;
   if(!first.success||first.data.closeCaseId!==closeCaseId||!live(first.data)||!first.data.tasks.every(live)
    ||!(firstCurrent??await claimCurrent(w)))return null;
   // Admit one requested detail between the two identical observations
   // of the page. Do not reuse the earlier list if access changed.
   if(beforeFinal){
    const {periodFrom,periodUntil,tasks}=first.data;
    await beforeFinal({closeCaseId,periodFrom,periodUntil,tasks:tasks.map(displayCard)});
    if(!await claimCurrent(w)||!live(first.data)||!first.data.tasks.every(live))return null;
   }
   const last=claimInbox.safeParse(await p.listClaims(w.organizationId,closeCaseId,after));
   const lastCurrent=guard?await claimCurrent(w):undefined;
   if(!last.success||hash(first.data)!==hash(last.data)||!(lastCurrent??await claimCurrent(w))||!claimPermitted()||!live(last.data)||!last.data.tasks.every(live))return null;
   return {closeCaseId,workspace:pinWorkspace(w),periodFrom:last.data.periodFrom,periodUntil:last.data.periodUntil,
    tasks:last.data.tasks.map(displayCard),nextCursor:last.data.nextCursor,deadline:Math.min(Date.parse(last.data.expiresAt),...last.data.tasks.map(t=>Date.parse(t.expiresAt)))};
  }catch{return null;}
 }
 async function readClaims(closeCaseId:string,after:string|null=null){
  return readClaimsInScope(closeCaseId,after);
 }
 async function lineReceipt(closeCaseId:string,claimId:string,returnAfter?:unknown,scope?:ClaimScopeGuard):Promise<{
  view:AllocationValueLineView;returnAfter:string|null;deadline:number;
 }|null>{
  if(!id.safeParse(closeCaseId).success||!id.safeParse(claimId).success)return null;
  const {claimPermitted,claimWorkspace,claimCurrent}=claimScope(scope);
  try{
   const w=await claimWorkspace();if(!w)return null;
   const first=line.safeParse(await p.readLine(w.organizationId,closeCaseId,claimId));
   const firstCurrent=scope?await claimCurrent(w):undefined;
   if(!first.success||first.data.closeCaseId!==closeCaseId||first.data.claimId!==claimId||!live(first.data)
    ||!(firstCurrent??await claimCurrent(w)))return null;
   // A return hint is navigation only. It must be admitted by the existing
   // same-case list reader and include this exact line in the returned page.
   const cursor=id.safeParse(returnAfter);
   const guard:ClaimScopeGuard=scope??{expectedWorkspace:pinWorkspace(w),lost:null};
   const page=cursor.success&&cursor.data<claimId?await readClaimsInScope(closeCaseId,cursor.data,guard):null;
   if(guard.lost||(cursor.success&&cursor.data<claimId&&!await claimCurrent(w)))return null;
   const last=line.safeParse(await p.readLine(w.organizationId,closeCaseId,claimId));
   const lastCurrent=scope?await claimCurrent(w):undefined;
   if(!last.success||hash(first.data)!==hash(last.data)||!(lastCurrent??await claimCurrent(w))
    ||!claimPermitted()||!live(last.data))return null;
   const v=last.data,deadline=Date.parse(v.expiresAt);
   const safeReturn=cursor.success&&page?.closeCaseId===v.closeCaseId&&page.workspace===pinWorkspace(w)
    &&page.periodFrom===v.periodFrom&&page.periodUntil===v.periodUntil&&allocationValueDeadlineLive(page.deadline)
    &&page.tasks.some(t=>t.claimId===v.claimId&&t.workDate===v.workDate&&t.itemLabel===v.itemLabel&&t.kind===v.kind&&t.unit===v.unit)
    ?cursor.data:null;
   if(v.status==='held')return {view:displayCard(v),returnAfter:safeReturn,deadline};
   const amount=exactAllocationValueAmount(v);if(!amount)return null;
   const {linePin,expiresAt,...safe}=v;void linePin;void expiresAt;
   return {view:{...safe,amount},returnAfter:safeReturn,deadline};
  }catch{return null;}
 }
 async function loadLineWithReturn(closeCaseId:string,claimId:string,returnAfter?:unknown){
  const receipt=await lineReceipt(closeCaseId,claimId,returnAfter);
  return receipt?{view:receipt.view,returnAfter:receipt.returnAfter}:null;
 }
 async function readLineInScope(closeCaseId:string,claimId:string,guard:ClaimScopeGuard){
  return lineReceipt(closeCaseId,claimId,undefined,guard);
 }
 async function loadLine(closeCaseId:string,claimId:string):Promise<AllocationValueLineView|null>{
  return (await loadLineWithReturn(closeCaseId,claimId))?.view??null;
 }
 return {readPolicyInbox,loadPolicy,submitPolicy,readClaims,loadLine,loadLineWithReturn,readClaimsInScope,readLineInScope};
}
