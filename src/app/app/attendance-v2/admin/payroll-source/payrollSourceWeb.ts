import 'server-only';
import {z} from 'zod';
import {pinWorkspace,workspaceSchema} from '../identity/additional/additionalIdentityWeb';

const id=z.uuid();
const stage=z.enum(['propose','confirm','selected']);
const base=z.strictObject({
  caseId:id,stage,workerLabel:z.string().min(1).max(120).refine(s=>s===s.trim()&&!/[\p{Cc}\p{Cf}\p{Cs}]/u.test(s)),
  from:z.iso.date(),until:z.iso.date(),sourceKind:z.enum(['internal','external-confirmed']),
  replacesPrior:z.boolean(),previousSourceKind:z.enum(['internal','external-confirmed']).nullable(),expiresAt:z.iso.datetime({offset:true}).nullable(),
});
const valid=(v:z.infer<typeof base>)=>v.from<v.until&&v.replacesPrior===(v.previousSourceKind!==null)&&(v.stage==='selected')===(v.expiresAt===null);
const card=base.refine(valid);
const caseReply=base.extend({status:z.literal('ready'),actionId:id.nullable(),canReauthenticateWithPassword:z.boolean()})
  .refine(v=>valid(v)&&(v.stage==='selected')===(v.actionId===null)&&!(v.stage==='selected'&&v.canReauthenticateWithPassword));
const reply=z.strictObject({status:z.literal('ready'),tasks:z.array(card).min(1).max(20)})
  .refine(v=>new Set(v.tasks.map(x=>x.caseId)).size===v.tasks.length);
const response=z.strictObject({status:z.enum(['proposed','selected','held'])});
const token=z.string().regex(/^[A-Za-z0-9_-]{43}$/u);
type Case=z.infer<typeof caseReply>;
type Workspace=z.infer<typeof workspaceSchema>;
export type PayrollSourceCard=z.infer<typeof card>;
export type PayrollSourceView=PayrollSourceCard & {canConfirm:boolean};
export type PayrollSourceReply={status:'proposed'|'selected'|'held'|'unknown'};
type Ref=Readonly<{organizationId:string;caseId:string}>;
export type PayrollSourcePorts=Readonly<{
  permitted:()=>boolean;readWorkspace:()=>Promise<unknown>;list:(org:string)=>Promise<unknown>;
  read:(ref:Ref)=>Promise<unknown>;
  proof:(password:string,binding:{organizationId:string;decisionId:string;reviewId:string})=>Promise<{token:string}>;
  submit:(ref:Ref&{stage:'propose'|'confirm';actionId:string;token:string})=>Promise<unknown>;
}>;
export const PAYROLL_SOURCE_PATH='/app/attendance-v2/admin/payroll-source';
const pinned=(v:Workspace)=>pinWorkspace(v);
const live=(v:PayrollSourceCard)=>v.expiresAt===null||Date.parse(v.expiresAt)>Date.now();

export function payrollSourceWeb(p:PayrollSourcePorts){
  const workspace=async()=>{const w=workspaceSchema.safeParse(await p.readWorkspace());return w.success&&p.permitted()?w.data:null;};
  const same=async(w:Workspace)=>{const fresh=await workspace();return !!fresh&&pinned(fresh)===pinned(w);};
  async function list(){
    if(!p.permitted())return null;
    try{
      const w=await workspace();if(!w)return null;
      const first=reply.safeParse(await p.list(w.organizationId));
      if(!first.success||!await same(w)||!p.permitted())return null;
      const second=reply.safeParse(await p.list(w.organizationId));
      if(!second.success||JSON.stringify(second.data)!==JSON.stringify(first.data)||
        !second.data.tasks.every(live)||!await same(w)||!p.permitted()||!second.data.tasks.every(live))return null;
      return {workspace:pinned(w),tasks:second.data.tasks};
    }catch{return null;}
  }
  async function current(w:Workspace,caseId:string){
    if(!p.permitted()||!id.safeParse(caseId).success)return null;
    const ref={organizationId:w.organizationId,caseId};
    const a=caseReply.safeParse(await p.read(ref));
    if(!a.success||a.data.caseId!==caseId||!live(a.data)||!await same(w)||!p.permitted())return null;
    const b=caseReply.safeParse(await p.read(ref));
    if(!b.success||JSON.stringify(a.data)!==JSON.stringify(b.data)||!live(b.data)||
      !await same(w)||!p.permitted()||!live(b.data))return null;
    return b.data;
  }
  async function load(caseId:string){
    if(!p.permitted())return null;
    try{
      const w=await workspace();if(!w)return null;
      const state=await current(w,caseId);if(!state)return null;
      const {actionId,canReauthenticateWithPassword,status,...visible}=state;
      if(status!=='ready')return null;
      const view:PayrollSourceView={...visible,canConfirm:actionId!==null&&canReauthenticateWithPassword};
      return {workspace:pinned(w),view,pin:{w,state}};
    }catch{return null;}
  }
  async function submit(pin:Readonly<{w:Workspace;state:Case}>,form:FormData):Promise<PayrollSourceReply>{
    if(!p.permitted()||pin.state.stage==='selected'||!pin.state.actionId||!pin.state.canReauthenticateWithPassword||
      form.getAll('password').length!==1)return {status:'held'};
    const password=form.get('password');
    if(typeof password!=='string'||!password||password.length>1024)return {status:'held'};
    let dispatched=false;
    try{
      if(!await same(pin.w))return {status:'held'};
      const latest=await current(pin.w,pin.state.caseId);
      if(!latest||JSON.stringify(latest)!==JSON.stringify(pin.state)||!p.permitted())return {status:'held'};
      const proof=token.safeParse((await p.proof(password,{organizationId:pin.w.organizationId,decisionId:pin.state.caseId,reviewId:pin.state.actionId})).token);
      if(!proof.success||!p.permitted())return {status:'held'};
      const afterProof=await current(pin.w,pin.state.caseId);
      if(!afterProof||JSON.stringify(afterProof)!==JSON.stringify(pin.state)||!p.permitted())return {status:'held'};
      dispatched=true;
      const v=response.safeParse(await p.submit({organizationId:pin.w.organizationId,caseId:pin.state.caseId,
        stage:pin.state.stage,actionId:pin.state.actionId,token:proof.data}));
      if(!v.success||!await same(pin.w)||!p.permitted())return {status:'unknown'};
      if(v.data.status!=='held'&&v.data.status!==(pin.state.stage==='propose'?'proposed':'selected'))return {status:'unknown'};
      return v.data;
    }catch{return {status:dispatched?'unknown':'held'};}
  }
  return {list,load,submit};
}
