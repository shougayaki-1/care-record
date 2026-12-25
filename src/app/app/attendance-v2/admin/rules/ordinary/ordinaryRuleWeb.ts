import 'server-only';
import { z } from 'zod';
import { pinWorkspace, workspaceSchema } from '../../identity/additional/additionalIdentityWeb';

const uuid = z.uuid();
const label = z.string().min(1).max(120).refine(s => s === s.trim() && !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(s));
const summary = z.strictObject({
  regime: z.literal('ordinary'),
  weekStartsOn: z.number().int().min(0).max(6),
  dailyLimitSeconds: z.literal(28800),
  weeklyLimitSeconds: z.union([z.literal(144000),z.literal(158400)]),
  nightWindow: z.strictObject({startSecond:z.literal(79200),endSecond:z.literal(18000)}),
  monthlyOvertimePeriod: z.strictObject({startDay:z.number().int().min(1).max(28)}),
  crossWeekAllocation: z.literal('unresolved'),
  payrollBoundaryAllocation: z.literal('unresolved'),
});
const base=z.strictObject({
  id:uuid,stage:z.enum(['propose','confirm']),workerLabel:label,officeLabel:label,
  from:z.iso.date(),until:z.iso.date(),expiresAt:z.iso.datetime({offset:true}),
  canReauthenticateWithPassword:z.boolean(),summary,
});
const currentRange=(v:z.infer<typeof base>)=>v.from<v.until;
const task=base.refine(currentRange);
const detail=base.extend({reviewId:uuid}).refine(currentRange);
const page=z.strictObject({status:z.literal('ready'),tasks:z.array(task).max(20),next:uuid.nullable()})
  .refine(v=>new Set(v.tasks.map(t=>t.id)).size===v.tasks.length&&
    (v.next===null||v.tasks.length===20&&v.next===v.tasks.at(-1)?.id));
const response=z.strictObject({status:z.enum(['proposed','confirmed','held'])});
const token=z.string().regex(/^[A-Za-z0-9_-]{43}$/u);
type Workspace=z.infer<typeof workspaceSchema>;
type Detail=z.infer<typeof detail>;
export type OrdinaryRuleTask=z.infer<typeof task>;
export type OrdinaryRuleResult={status:'proposed'|'confirmed'|'held'|'unknown'};
type Ref=Readonly<{organizationId:string;caseId:string}>;
export type OrdinaryRulePorts=Readonly<{
  permitted:()=>boolean;workspace:()=>Promise<unknown>;
  list:(organizationId:string,after:string|null)=>Promise<unknown>;
  read:(ref:Ref)=>Promise<unknown>;
  proof:(password:string,binding:{organizationId:string;decisionId:string;reviewId:string})=>Promise<{token:string}>;
  submit:(ref:Ref&{stage:'propose'|'confirm';reviewId:string;token:string})=>Promise<unknown>;
}>;
export const ORDINARY_RULE_PATH='/app/attendance-v2/admin/rules/ordinary';
export const parseOrdinaryRuleCursor=(after:unknown)=>after===undefined?null:uuid.safeParse(after).data;
const live=(t:OrdinaryRuleTask)=>Date.parse(t.expiresAt)>Date.now();
const equals=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);

export function ordinaryRuleWeb(p:OrdinaryRulePorts){
  const workspace=async()=>{if(!p.permitted())return null;const w=workspaceSchema.safeParse(await p.workspace());return w.success&&p.permitted()?w.data:null;};
  const same=async(w:Workspace)=>{const fresh=await workspace();return !!fresh&&pinWorkspace(fresh)===pinWorkspace(w);};
  async function list(after:string|null=null,beforeFinal?:()=>Promise<unknown>){
    if(!p.permitted()||(after!==null&&!uuid.safeParse(after).success))return null;
    try{
      const w=await workspace();if(!w)return null;
      const first=page.safeParse(await p.list(w.organizationId,after));
      if(!first.success||!first.data.tasks.every(live)||!await same(w))return null;
      if(beforeFinal){await beforeFinal();if(!await same(w))return null;}
      const second=page.safeParse(await p.list(w.organizationId,after));
      if(!second.success||!equals(first.data,second.data)||!await same(w)||
        !second.data.tasks.every(t=>live(t)&&t.id!==after)||(second.data.next===after&&after!==null))return null;
      return {workspace:pinWorkspace(w),tasks:second.data.tasks,next:second.data.next};
    }catch{return null;}
  }
  async function current(w:Workspace,caseId:string){
    if(!p.permitted()||!uuid.safeParse(caseId).success)return null;
    const ref={organizationId:w.organizationId,caseId};
    const a=detail.safeParse(await p.read(ref));
    if(!a.success||a.data.id!==caseId||!live(a.data)||!await same(w))return null;
    const b=detail.safeParse(await p.read(ref));
    if(!b.success||!equals(a.data,b.data)||!await same(w)||!live(b.data))return null;
    return b.data;
  }
  async function load(caseId:string){
    if(!p.permitted())return null;
    try {
      const w=await workspace();if(!w)return null;
      const state=await current(w,caseId);if(!state)return null;
      const {reviewId,...visible}=state;
      void reviewId;
      return {workspace:pinWorkspace(w),view:visible,pin:{w,state}};
    }catch{return null;}
  }
  async function submit(pin:Readonly<{w:Workspace;state:Detail}>,form:FormData):Promise<OrdinaryRuleResult>{
    if(!p.permitted()||!pin.state.canReauthenticateWithPassword||!live(pin.state)||form.getAll('password').length!==1)return {status:'held'};
    const password=form.get('password');
    if(typeof password!=='string'||password.length===0||password.length>1024)return {status:'held'};
    let dispatched=false;
    try{
      if(!await same(pin.w))return {status:'held'};
      const currentState=await current(pin.w,pin.state.id);
      if(!currentState||!equals(currentState,pin.state))return {status:'held'};
      const proof=token.safeParse((await p.proof(password,{organizationId:pin.w.organizationId,decisionId:pin.state.id,reviewId:pin.state.reviewId})).token);
      if(!proof.success||!p.permitted())return {status:'held'};
      const afterProof=await current(pin.w,pin.state.id);
      if(!afterProof||!equals(afterProof,pin.state)||!p.permitted()||!live(afterProof))return {status:'held'};
      dispatched=true;
      const result=response.safeParse(await p.submit({organizationId:pin.w.organizationId,caseId:pin.state.id,reviewId:pin.state.reviewId,stage:pin.state.stage,token:proof.data}));
      if(!result.success||!await same(pin.w)||!p.permitted())return {status:'unknown'};
      const expected=pin.state.stage==='propose'?'proposed':'confirmed';
      return result.data.status===expected||result.data.status==='held'?result.data:{status:'unknown'};
    }catch{return {status:dispatched?'unknown':'held'};}
  }
  return {list,load,submit};
}

/** Root receives only current role timing, never worker/office/rule/source data. */
export async function readOrdinaryRuleEntry(ports:OrdinaryRulePorts,beforeFinal?:()=>Promise<unknown>){
  const r=await ordinaryRuleWeb(ports).list(null,beforeFinal);
  if(!r||!ports.permitted()||!r.tasks.length)return null;
  const deadline=(stage:'propose'|'confirm')=>{
    const times=r.tasks.filter(t=>t.stage===stage&&live(t)).map(t=>Date.parse(t.expiresAt));
    return times.length?Math.max(...times):null;
  };
  return {workspace:r.workspace,proposalUntil:deadline('propose'),confirmationUntil:deadline('confirm')};
}
