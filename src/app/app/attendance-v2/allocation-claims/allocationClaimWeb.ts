import 'server-only';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { pinWorkspace,workspaceSchema } from '../admin/identity/additional/additionalIdentityWeb';

import { exactAllocationOperand } from './exactAllocationOperand';
export { exactAllocationOperand };

export const ALLOCATION_CLAIM_PATH='/app/attendance-v2/allocation-claims';
const id=z.uuid().regex(/^[0-9a-f-]+$/u);
const label=z.string().min(1).max(120).refine(s=>s===s.trim()&&!/[\p{Cc}\p{Cf}\p{Cs}]/u.test(s));
const stage=z.enum(['submit','pending','confirm','confirmed','returned']);
const unit=z.enum(['visit','distance','actual-cost']);
const kind=z.enum(['allowance','expense']);
const date=z.iso.date();
const expiry=z.iso.datetime({offset:true});
const base=z.strictObject({caseId:id,stage,workerLabel:label,workDate:date,periodFrom:date,periodUntil:date,
  itemLabel:label,kind,unit,replacesPrior:z.boolean(),expiresAt:expiry});
function validCard(v:z.infer<typeof base>){
  return v.periodFrom<=v.workDate&&v.workDate<v.periodUntil
    && ((v.unit==='visit'&&v.kind==='allowance')||v.unit==='distance'||(v.unit==='actual-cost'&&v.kind==='expense'));
}
const card=base.refine(validCard);
const list=z.strictObject({status:z.literal('ready'),tasks:z.array(card).min(1).max(20),nextCursor:id.nullable()})
  .refine(v=>new Set(v.tasks.map(c=>c.caseId)).size===v.tasks.length
    && (v.nextCursor===null||(v.tasks.length===20&&v.nextCursor===v.tasks.at(-1)?.caseId)));
const detail=base.extend({status:z.literal('ready'),operand:z.string().nullable(),actionId:id.nullable(),canReauthenticateWithPassword:z.boolean()})
  .refine(v=>validCard(v)&&(v.stage==='submit'?v.operand===null:exactAllocationOperand(v.unit,v.operand))
    && ((v.stage==='submit'||v.stage==='confirm')===(v.actionId!==null))
    && (v.actionId!==null||v.canReauthenticateWithPassword===false));
const token=z.string().regex(/^[A-Za-z0-9_-]{43}$/u);
const reply=z.strictObject({status:z.enum(['submitted','confirmed','returned','held'])});
const decision=z.enum(['confirmed','returned']);
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const live=(v:Readonly<{expiresAt:string}>)=>Date.parse(v.expiresAt)>Date.now();
type Workspace=z.infer<typeof workspaceSchema>;
type WriteStage='submit'|'confirm';
type Ref=Readonly<{organizationId:string;caseId:string}>;
type Pin=Readonly<{workspace:string;ref:Ref;stage:WriteStage;actionId:string;snapshot:string;unit:z.infer<typeof unit>}>;
type Command=Ref&Readonly<{actionId:string;stage:WriteStage;operand:string|null;decision:z.infer<typeof decision>|null;token:string}>;
export type AllocationClaimCard=Omit<z.infer<typeof card>,'expiresAt'>;
export function allocationClaimCardForDisplay({expiresAt,...visible}:z.infer<typeof card>):AllocationClaimCard{
  void expiresAt;return visible;
}
export type AllocationClaimView=Readonly<Omit<z.infer<typeof detail>,'actionId'|'canReauthenticateWithPassword'|'status'|'expiresAt'>&{canAct:boolean}>;
export type AllocationClaimReply=Readonly<{status:'submitted'|'confirmed'|'returned'|'held'|'unknown'}>;
export type AllocationClaimPorts=Readonly<{
 permitted():boolean;
 workspace():Promise<unknown>;
 list(organizationId:string,after:string|null):Promise<unknown>;
 read(ref:Ref):Promise<unknown>;
 proof(password:string,ref:Readonly<{organizationId:string;decisionId:string;reviewId:string}>):Promise<{token:string}>;
 act(command:Command):Promise<unknown>;
}>;

export function allocationClaimWeb(p:AllocationClaimPorts){
  async function workspace(){
    if(!p.permitted())return null;
    const checked=workspaceSchema.safeParse(await p.workspace());
    return checked.success&&p.permitted()?checked.data:null;
  }
  async function current(w:Workspace){
    const fresh=await workspace();
    return fresh!==null&&pinWorkspace(fresh)===pinWorkspace(w);
  }
  async function readInbox(after:string|null=null,beforeFinal?:()=>Promise<unknown>,expectedWorkspace?:string){
    if(after!==null&&!id.safeParse(after).success)return null;
    try{
      const w=await workspace();
      if(!w||(expectedWorkspace!==undefined&&pinWorkspace(w)!==expectedWorkspace))return null;
      const first=list.safeParse(await p.list(w.organizationId,after));
      if(!first.success||!first.data.tasks.every(live)||!await current(w))return null;
      if(beforeFinal){await beforeFinal();if(!await current(w))return null;}
      const last=list.safeParse(await p.list(w.organizationId,after));
      if(!last.success||digest(first.data)!==digest(last.data)||!await current(w)||!p.permitted()
        ||!last.data.tasks.every(live))return null;
      return {workspace:pinWorkspace(w),tasks:last.data.tasks,nextCursor:last.data.nextCursor};
    }catch{return null;}
  }
  async function readCase(w:Workspace,caseId:string){
    if(!p.permitted())return null;
    const r=detail.safeParse(await p.read({organizationId:w.organizationId,caseId}));
    return r.success&&r.data.caseId===caseId&&live(r.data)&&await current(w)&&p.permitted()&&live(r.data)?r.data:null;
  }
  // The optional cursor is not authority. Probe only with the principal that
  // opened the detail, including on denied replies, before re-reading the case.
  async function checkReturnPage(w:Workspace,after:string,expected:z.infer<typeof card>){
    let previous:string|undefined;
    for(let i=0;i<2;i++){
      if(!p.permitted()||!await current(w))return 'scope-changed';
      const page=list.safeParse(await p.list(w.organizationId,after).catch(()=>null));
      if(!await current(w)||!p.permitted())return 'scope-changed';
      if(!page.success||!page.data.tasks.every(live))return 'unavailable';
      const match=page.data.tasks.find(task=>task.caseId===expected.caseId);
      if(!match||!Object.keys(base.shape).every(key=>match[key as keyof typeof match]===expected[key as keyof typeof expected]))return 'unavailable';
      const snapshot=digest(page.data);
      if(previous&&previous!==snapshot)return 'unavailable';
      previous=snapshot;
    }
    return 'available';
  }
  async function load(caseId:string,after?:unknown){
    if(!id.safeParse(caseId).success)return null;
    try{
      const w=await workspace();if(!w)return null;
      const first=await readCase(w,caseId);if(!first)return null;
      let returnAfter:string|undefined;
      const cursor=id.safeParse(after);
      if(cursor.success&&cursor.data<caseId){
        const status=await checkReturnPage(w,cursor.data,first);
        if(status==='scope-changed')return null;
        if(status==='available')returnAfter=cursor.data;
      }
      const last=await readCase(w,caseId);if(!last||digest(first)!==digest(last))return null;
      const {actionId,canReauthenticateWithPassword,status:_status,expiresAt,...safe}=last;void _status;void expiresAt;
      const pin:Pin|null=(last.stage==='submit'||last.stage==='confirm')&&actionId!==null&&canReauthenticateWithPassword
        ?{workspace:pinWorkspace(w),ref:{organizationId:w.organizationId,caseId},stage:last.stage,actionId,snapshot:digest(last),unit:last.unit}:null;
      return {view:{...safe,canAct:pin!==null} satisfies AllocationClaimView,pin,returnAfter};
    }catch{return null;}
  }
  async function submit(pin:Pin,form:FormData):Promise<AllocationClaimReply>{
    if(!p.permitted()||form.getAll('password').length!==1)return {status:'held'};
    const password=form.get('password');
    if(typeof password!=='string'||password.length===0||password.length>1024)return {status:'held'};
    let operand:string|null=null;let answer:z.infer<typeof decision>|null=null;
    if(pin.stage==='submit'){
      if(form.getAll('operand').length!==1||form.getAll('decision').length!==0)return {status:'held'};
      const value=form.get('operand');if(!exactAllocationOperand(pin.unit,value))return {status:'held'};
      operand=value;
    }else{
      if(form.getAll('decision').length!==1||form.getAll('operand').length!==0)return {status:'held'};
      const parsed=decision.safeParse(form.get('decision'));if(!parsed.success)return {status:'held'};
      answer=parsed.data;
    }
    const receipts=form.getAll('sourceReceipt');
    // The protected custodian hands off this exact opaque allocation case
    // number with the original. It is not a report/client/evidence ID.
    // A human can return an unverified claim rather than assert a false match.
    if(receipts.length!==1||typeof receipts[0]!=='string')return {status:'held'};
    if((pin.stage==='submit'||answer==='confirmed')&&receipts[0]!==pin.ref.caseId)return {status:'held'};
    let dispatched=false;
    try{
      const w=await workspace();
      if(!w||pin.workspace!==pinWorkspace(w)||pin.ref.organizationId!==w.organizationId)return {status:'held'};
      const first=await readCase(w,pin.ref.caseId);
      if(!first||first.stage!==pin.stage||first.unit!==pin.unit||first.actionId!==pin.actionId
        ||!first.canReauthenticateWithPassword||digest(first)!==pin.snapshot)return {status:'held'};
      const proof=token.safeParse((await p.proof(password,{organizationId:w.organizationId,decisionId:pin.ref.caseId,reviewId:pin.actionId})).token);
      if(!proof.success||!p.permitted())return {status:'held'};
      const last=await readCase(w,pin.ref.caseId);
      if(!last||digest(last)!==pin.snapshot||!p.permitted())return {status:'held'};
      dispatched=true;
      const result=reply.safeParse(await p.act({...pin.ref,stage:pin.stage,actionId:pin.actionId,operand,decision:answer,token:proof.data}));
      if(!result.success||!await current(w)||!p.permitted())return {status:'unknown'};
      const expected=pin.stage==='submit'?'submitted':answer;
      return result.data.status==='held'||result.data.status===expected?result.data:{status:'unknown'};
    }catch{return {status:dispatched?'unknown':'held'};}
  }
  return {readInbox,load,submit};
}
