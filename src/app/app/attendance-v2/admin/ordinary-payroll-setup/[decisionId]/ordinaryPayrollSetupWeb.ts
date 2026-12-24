import 'server-only';
import { z } from 'zod';
import { isPrivilegeJstDate } from '@/features/attendance-v2/privileged-delegation/privilegeScope';

const id=z.uuid();
const rev=z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const date=z.string().refine(isPrivilegeJstDate);
const label=z.string().min(1).max(120).refine(s=>s.trim()===s && !/[\p{Cc}\p{Cf}]/u.test(s));
export const payrollSetupOperations=['payroll-simulate','payroll-view-simulation','payroll-finalize','payroll-export-formal','payroll-retrieve-output'] as const;
const ready=z.strictObject({
  decisionId:id,reviewId:id,modeVersion:rev,expiresAt:z.iso.datetime({offset:true}),
  organizationLabel:label,officeLabel:label,workerLabel:label,scopeFrom:date,scopeUntil:date,
  contractValidUntil:date,grantValidUntil:date,hourlyYen:z.number().int().min(1).max(1000000),
  grants:z.array(z.strictObject({operation:z.enum(payrollSetupOperations),recipientLabel:label})).min(1).max(16),
  canReauthenticateWithPassword:z.boolean(),
}).refine(v=>v.scopeFrom<v.scopeUntil && v.scopeUntil<v.grantValidUntil && v.grantValidUntil<=v.contractValidUntil &&
  new Set(v.grants.map(x=>x.operation+':'+x.recipientLabel.normalize('NFKC').replace(/\s+/gu,' '))).size===v.grants.length);
const reply=z.discriminatedUnion('status',[
  z.strictObject({status:z.enum(['denied','held'])}),
  z.strictObject({status:z.enum(['confirmed','applied']),reviewId:id}),
  z.strictObject({status:z.literal('ready'),review:ready}),
]);
const workspace=z.strictObject({organizationId:id,actorId:id,sessionId:z.string().min(1).max(512)});
type Active=z.infer<typeof workspace>;
type Review=z.infer<typeof ready>;
type Lane='review'|'register';
type Ref=Readonly<{organizationId:string;decisionId:string}>;
type Pin=Readonly<{ref:Ref;active:Active;lane:Lane;review:Review}>;
type Visible=Omit<Review,'decisionId'|'reviewId'|'modeVersion'>;
export type PayrollSetupOutcome=Readonly<{status:'denied'|'held'|'confirmed'|'applied'|'unknown'}>;
export type PayrollSetupView=PayrollSetupOutcome|Readonly<{status:'ready';lane:Lane;review:Visible}>;
type Ports=Readonly<{
  permitted:()=>boolean; workspace:()=>Promise<unknown>;
  read:(ref:Ref,lane:Lane)=>Promise<unknown>;
  proof:(password:string,scope:{organizationId:string;decisionId:string;modeVersion:number;reviewId:string})=>Promise<{token:string}>;
  submit:(ref:Ref&{reviewId:string;token:string},lane:Lane)=>Promise<unknown>;
}>;
const allowed=(lane:Lane)=>lane==='review'?'confirmed':'applied';
function same(a:Active,b:Active) { return a.organizationId===b.organizationId && a.actorId===b.actorId && a.sessionId===b.sessionId; }

export function ordinaryPayrollSetupWeb(ports:Ports) {
  async function load(decisionId:unknown,lane:Lane,expected?:Active):Promise<{view:PayrollSetupView;pin?:Pin}> {
    const denied={view:{status:'denied'}} as const;
    try {
      const request=id.safeParse(decisionId);
      if (!request.success || !ports.permitted()) return denied;
      const actor=workspace.safeParse(await ports.workspace());
      if (!actor.success || !ports.permitted() || (expected && !same(expected,actor.data))) return denied;
      const ref={organizationId:actor.data.organizationId,decisionId:request.data};
      const parsed=reply.safeParse(await ports.read(ref,lane));
      if (!parsed.success || !ports.permitted()) return denied;
      const after=workspace.safeParse(await ports.workspace());
      if (!after.success || !same(after.data,actor.data) || !ports.permitted()) return denied;
      const row=parsed.data;
      if (row.status==='denied' || row.status==='held' || row.status===allowed(lane)) return {view:{status:row.status}};
      if (row.status!=='ready' || row.review.decisionId!==request.data) return denied;
      if (Date.parse(row.review.expiresAt)<=Date.now()) return {view:{status:'held'}};
      const {organizationLabel,officeLabel,workerLabel,scopeFrom,scopeUntil,contractValidUntil,grantValidUntil,hourlyYen,expiresAt,
        grants,canReauthenticateWithPassword}=row.review;
      return {view:{status:'ready',lane,review:{organizationLabel,officeLabel,workerLabel,scopeFrom,scopeUntil,contractValidUntil,
        grantValidUntil,hourlyYen,expiresAt,grants,canReauthenticateWithPassword}},pin:{ref,active:actor.data,lane,review:row.review}};
    } catch { return denied; }
  }
  async function submit(pin:Pin,form:FormData):Promise<PayrollSetupOutcome> {
    const password=z.string().min(1).max(1024).safeParse(form.get('password'));
    if (form.getAll('password').length!==1 || !password.success || !ports.permitted()) return {status:'denied'};
    const {ref,active,lane,review}=pin;
    const stable=async()=>{
      const latest=await load(ref.decisionId,lane,active);
      return !!latest.pin && JSON.stringify(latest.pin.review)===JSON.stringify(review);
    };
    let invoked=false;
    try {
      if (!review.canReauthenticateWithPassword || Date.parse(review.expiresAt)<=Date.now() || !await stable() || !ports.permitted())
        return {status:'held'};
      const proof=await ports.proof(password.data,{...ref,modeVersion:review.modeVersion,reviewId:review.reviewId});
      if (!/^[A-Za-z0-9_-]{43}$/u.test(proof.token) || !ports.permitted() || !await stable() || !ports.permitted()
        || Date.parse(review.expiresAt)<=Date.now()) return {status:'held'};
      invoked=true;
      const result=reply.safeParse(await ports.submit({...ref,reviewId:review.reviewId,token:proof.token},lane));
      const now=workspace.safeParse(await ports.workspace());
      if (!result.success || !now.success || !same(now.data,active) || !ports.permitted()) return {status:'unknown'};
      if (result.data.status==='held' || result.data.status==='denied') return {status:result.data.status};
      if ('reviewId' in result.data && result.data.reviewId===review.reviewId && result.data.status===allowed(lane))
        return {status:result.data.status};
      return {status:'unknown'};
    } catch { return {status:invoked?'unknown':'held'}; }
  }
  return {load,submit};
}
