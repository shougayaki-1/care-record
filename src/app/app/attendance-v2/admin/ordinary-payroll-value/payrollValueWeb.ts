import 'server-only';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { payrollAmountModes } from '@/features/attendance-v2/payroll-policy/amountRounding';
import { pinWorkspace,workspaceSchema } from '../identity/additional/additionalIdentityWeb';

export const PAYROLL_VALUE_PATH='/app/attendance-v2/admin/ordinary-payroll-value';
const id=z.uuid().regex(/^[0-9a-f-]+$/u);
const label=z.string().min(1).max(120).refine(s=>s===s.trim()&&!/[\p{Cc}\p{Cf}\p{Cs}]/u.test(s));
const stage=z.enum(['propose','confirm','selected']);
const source=z.enum(['internal','external-confirmed']);
const category=z.enum(['ordinary-overtime','over60','holiday','night']);
const minBps={'ordinary-overtime':2500,over60:5000,holiday:3500,night:2500} as const;
const bps=z.number().int().min(0).max(100_000);
const statutoryRate=z.strictObject({category,requiredBps:bps,proposedBps:bps.nullable()})
  .refine(v=>v.requiredBps===minBps[v.category]);
const item=z.strictObject({
  label,kind:z.enum(['base-pay','statutory-premium','allowance','expense']),
  method:z.enum(['contract-hourly','category-rate','monthly-fixed']),
  amountYen:z.number().int().min(0).max(100_000_000).nullable(),
  proposedBps:bps.nullable(),
  creditCategory:category.nullable(),
  premiumCategory:category.nullable(),
}).refine(v=>v.kind==='base-pay'
  ?v.method==='contract-hourly'&&v.amountYen===null&&v.proposedBps===null&&v.creditCategory===null&&v.premiumCategory===null
  :v.kind==='statutory-premium'
    ?v.method==='category-rate'&&v.amountYen===null&&v.proposedBps!==null&&v.creditCategory===null&&v.premiumCategory!==null
    :v.method==='monthly-fixed'&&v.amountYen!==null&&v.proposedBps===null&&v.premiumCategory===null&&(v.kind==='allowance'||v.creditCategory===null));
const base=z.strictObject({
  caseId:id,stage,workerLabel:label,from:z.iso.date(),until:z.iso.date(),sourceKind:source,
  sourceFamily:z.enum(['legacy-manual','visit-included']),
  replacesPrior:z.boolean(),expiresAt:z.iso.datetime({offset:true}).nullable(),
});
function validCard(v:z.infer<typeof base>){
  return v.from<v.until&&(v.stage==='selected')===(v.expiresAt===null);
}
const card=base.refine(validCard);
const list=z.strictObject({status:z.literal('ready'),tasks:z.array(card).min(1).max(20)})
  .refine(x=>new Set(x.tasks.map(t=>t.caseId)).size===x.tasks.length);
const detail=base.extend({
  status:z.literal('ready'),actionId:id.nullable(),canReauthenticateWithPassword:z.boolean(),
  items:z.array(item).min(1).max(100).refine(xs=>xs.filter(x=>x.kind==='base-pay').length===1),
  statutoryRates:z.array(statutoryRate).length(4),
  roundingMode:z.enum(payrollAmountModes),hourlyYen:z.number().int().min(1).max(1_000_000),
}).refine(v=>{
  if(!validCard(v)||(v.stage==='selected')!==(v.actionId===null)||
    (v.stage==='selected'&&v.canReauthenticateWithPassword)||
    new Set(v.statutoryRates.map(rate=>rate.category)).size!==4)return false;
  return v.statutoryRates.every(rate=>{
    const matches=v.items.filter(i=>i.premiumCategory===rate.category);
    return rate.proposedBps===null?matches.length===0:matches.length===1&&matches[0].proposedBps===rate.proposedBps;
  });
});
const token=z.string().regex(/^[A-Za-z0-9_-]{43}$/u);
const response=z.strictObject({status:z.enum(['proposed','selected','held'])});
const digest=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const isLive=(v:Readonly<{expiresAt:string|null}>)=>v.expiresAt===null||Date.parse(v.expiresAt)>Date.now();
type Workspace=z.infer<typeof workspaceSchema>;
type WriteStage='propose'|'confirm';
type ReadRef=Readonly<{organizationId:string;caseId:string}>;
type ActionPin=Readonly<{workspace:string;ref:ReadRef;stage:WriteStage;actionId:string;snapshot:string}>;
export type PayrollValueCard=z.infer<typeof card>;
export type PayrollValueView=Readonly<Omit<z.infer<typeof detail>,'actionId'|'canReauthenticateWithPassword'|'status'>&{canAct:boolean}>;
export type PayrollValueReply=Readonly<{status:'proposed'|'selected'|'held'|'unknown'}>;
export type PayrollValuePorts=Readonly<{
  permitted():boolean;
  workspace():Promise<unknown>;
  list(org:string):Promise<unknown>;
  read(ref:ReadRef):Promise<unknown>;
  proof(password:string,ref:Readonly<{organizationId:string;decisionId:string;reviewId:string}>):Promise<{token:string}>;
  submit(ref:ReadRef&Readonly<{stage:WriteStage;actionId:string;token:string}>):Promise<unknown>;
}>;

export function payrollValueWeb(p:PayrollValuePorts){
  async function workspace(){
    if(!p.permitted())return null;
    const w=workspaceSchema.safeParse(await p.workspace());
    return w.success&&p.permitted()?w.data:null;
  }
  async function current(w:Workspace){
    const fresh=await workspace();
    return fresh!==null&&pinWorkspace(fresh)===pinWorkspace(w);
  }
  async function readInbox(beforeFinal?:()=>Promise<unknown>){
    try{
      const w=await workspace();
      if(!w)return null;
      const first=list.safeParse(await p.list(w.organizationId));
      if(!first.success||!first.data.tasks.every(isLive)||!await current(w))return null;
      if(beforeFinal){await beforeFinal();if(!await current(w))return null;}
      const last=list.safeParse(await p.list(w.organizationId));
      if(!last.success||digest(last.data)!==digest(first.data)||
        !await current(w)||!p.permitted()||!last.data.tasks.every(isLive))return null;
      return {workspace:pinWorkspace(w),tasks:last.data.tasks};
    }catch{return null;}
  }
  async function readCase(w:Workspace,caseId:string){
    if(!p.permitted())return null;
    const r=detail.safeParse(await p.read({organizationId:w.organizationId,caseId}));
    return r.success&&r.data.caseId===caseId&&isLive(r.data)&&await current(w)&&p.permitted()&&isLive(r.data)?r.data:null;
  }
  async function load(caseId:string){
    if(!id.safeParse(caseId).success)return null;
    try{
      const w=await workspace();
      if(!w)return null;
      const first=await readCase(w,caseId);
      if(!first)return null;
      const last=await readCase(w,caseId);
      if(!last||digest(last)!==digest(first))return null;
      const {actionId,canReauthenticateWithPassword,status:_status,...safe}=last;void _status;
      const pin:ActionPin|null=last.stage!=='selected'&&actionId!==null&&canReauthenticateWithPassword
        ?{workspace:pinWorkspace(w),ref:{organizationId:w.organizationId,caseId},stage:last.stage,actionId,snapshot:digest(last)}:null;
      return {view:{...safe,canAct:pin!==null} satisfies PayrollValueView,pin};
    }catch{return null;}
  }
  async function submit(pin:ActionPin,form:FormData):Promise<PayrollValueReply>{
    if(!p.permitted()||form.getAll('password').length!==1)return {status:'held'};
    const password=form.get('password');
    if(typeof password!=='string'||password.length===0||password.length>1024)return {status:'held'};
    let dispatched=false;
    try{
      const w=await workspace();
      if(!w||pin.workspace!==pinWorkspace(w)||pin.ref.organizationId!==w.organizationId)return {status:'held'};
      const first=await readCase(w,pin.ref.caseId);
      if(!first||first.stage!==pin.stage||first.actionId!==pin.actionId||
        !first.canReauthenticateWithPassword||digest(first)!==pin.snapshot)return {status:'held'};
      const proof=token.safeParse((await p.proof(password,{
        organizationId:w.organizationId,decisionId:pin.ref.caseId,reviewId:pin.actionId,
      })).token);
      if(!proof.success||!p.permitted())return {status:'held'};
      const last=await readCase(w,pin.ref.caseId);
      if(!last||digest(last)!==pin.snapshot||!p.permitted())return {status:'held'};
      dispatched=true;
      const reply=response.safeParse(await p.submit({...pin.ref,stage:pin.stage,actionId:pin.actionId,token:proof.data}));
      if(!reply.success||!await current(w)||!p.permitted())return {status:'unknown'};
      if(reply.data.status==='held'||reply.data.status===(pin.stage==='propose'?'proposed':'selected'))return reply.data;
      return {status:'unknown'};
    }catch{return {status:dispatched?'unknown':'held'};}
  }
  return {readInbox,load,submit};
}
