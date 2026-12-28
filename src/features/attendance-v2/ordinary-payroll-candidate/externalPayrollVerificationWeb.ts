import 'server-only';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { pinWorkspace, workspaceSchema } from '@/app/app/attendance-v2/admin/identity/additional/additionalIdentityWeb';

const stage = z.enum(['review','finalize','release','issue','retrieve']);
const progress = z.enum(['pending','waiting','completed']);
const pin = z.string().regex(/^[a-f0-9]{64}$/u);
const id = z.uuid();
const amount = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const card = z.strictObject({
  status:z.literal('ready'),sourceKind:z.literal('external-confirmed'),resultId:id,caseId:id,stage,progress,
  deadline:z.iso.datetime({offset:true}),canReauthenticateWithPassword:z.boolean(),
  proofActionId:id.nullable(),reviewId:id.nullable(),workedSeconds:amount.max(2678400).nullable(),grossYen:amount.nullable(),pin,
});
const reply = z.strictObject({status:z.enum(['held','reviewed','finalized','released','issued'])});
const retrieved = z.strictObject({status:z.literal('retrieved'),document:z.strictObject({
  documentKind:z.literal('external-confirmed-nonpayment-v1'),recordId:id,sealVersion:amount.positive(),
  workedSeconds:amount.max(2678400),grossYen:amount,sourceKind:z.literal('external-confirmed'),formalPayroll:z.literal(false),
})});
type Scope = Readonly<{organizationId:string;caseId:string}>;
type Card = z.infer<typeof card>;
export type ExternalVerificationPin = Readonly<{caseId:string;workspace:string;digest:string;deadline:number}>;
export type ExternalVerificationView = Readonly<Pick<Card,'stage'|'progress'|'workedSeconds'|'grossYen'|'canReauthenticateWithPassword'>>;
export type ExternalVerificationReply =
  | Readonly<{status:'held'|'unknown'|'reviewed'|'finalized'|'released'|'issued'}>
  | Readonly<{status:'retrieved';document:z.infer<typeof retrieved>['document']}>;
type Ports = Readonly<{
  permitted:()=>boolean;workspace:()=>Promise<unknown>;read:(s:Scope)=>Promise<unknown>;
  proof:(password:string,s:{organizationId:string;decisionId:string;reviewId:string})=>Promise<{token:string}>;
  apply:(s:{organizationId:string;resultId:string;stage:Card['stage'];pin:string;requestId:string;token:string})=>Promise<unknown>;
}>;
const held={status:'held'} as const;
const unknown={status:'unknown'} as const;
const success={review:'reviewed',finalize:'finalized',release:'released',issue:'issued'} as const;
export function externalPayrollVerificationHandler(p:Ports) {
  async function workspace() {
    if(!p.permitted())return null;
    const w=workspaceSchema.safeParse(await p.workspace());
    return w.success&&p.permitted()?{organizationId:w.data.organizationId,key:pinWorkspace(w.data)}:null;
  }
  async function observe(caseId:string,expected?:ExternalVerificationPin) {
    if(!id.safeParse(caseId).success||expected&&expected.deadline<=Date.now())return null;
    const w=await workspace();
    if(!w||expected&&expected.workspace!==w.key)return null;
    const parsed=card.safeParse(await p.read({organizationId:w.organizationId,caseId}));
    if(!parsed.success||!p.permitted()||parsed.data.caseId!==caseId)return null;
    const c=parsed.data;
    const deciding=c.stage!=='issue'&&c.stage!=='retrieve';
    if(deciding?(c.proofActionId!==c.resultId||!c.reviewId||c.workedSeconds===null||c.grossYen===null)
      :(c.proofActionId!==null||c.reviewId!==null||c.workedSeconds!==null||c.grossYen!==null||c.canReauthenticateWithPassword))return null;
    const deadline=Date.parse(c.deadline),digest=createHash('sha256').update(JSON.stringify(c)).digest('hex');
    if(!Number.isFinite(deadline)||deadline<=Date.now()||expected&&(expected.caseId!==caseId||expected.digest!==digest||expected.deadline!==deadline)
      ||(await workspace())?.key!==w.key||!p.permitted()||deadline<=Date.now())return null;
    return {c,w,pin:{caseId,workspace:w.key,digest,deadline}};
  }
  async function read(caseId:string) {
    try {
      const first=await observe(caseId);if(!first)return null;
      const next=await observe(caseId,first.pin);if(!next)return null;
      const {stage,progress,workedSeconds,grossYen,canReauthenticateWithPassword}=next.c;
      const view:ExternalVerificationView={stage,progress,workedSeconds,grossYen,canReauthenticateWithPassword};
      return {view,pin:next.pin};
    }catch{return null;}
  }
  async function dispatch(expected:ExternalVerificationPin,requestId:string,form:FormData):Promise<ExternalVerificationReply>{
    let sent=false;
    try{
      if(!id.safeParse(requestId).success||!p.permitted())return held;
      const fresh=await observe(expected.caseId,expected);if(!fresh||fresh.c.progress!=='pending')return held;
      const {c,w}=fresh;let token='';
      const fields=Array.from(form.keys());
      if(c.stage!=='issue'&&c.stage!=='retrieve'){
        const password=z.string().min(1).max(1024).safeParse(form.get('password'));
        if(fields.length!==1||fields[0]!=='password'||!password.success||!c.canReauthenticateWithPassword||!c.reviewId||c.proofActionId!==c.resultId)return held;
        const proof=await p.proof(password.data,{organizationId:w.organizationId,decisionId:c.resultId,reviewId:c.reviewId});
        if(!z.string().regex(/^[A-Za-z0-9_-]{43}$/u).safeParse(proof.token).success||!await observe(expected.caseId,expected))return held;
        token=proof.token;
      }else if(fields.length)return held;
      if(!p.permitted()||expected.deadline<=Date.now())return held;
      sent=true;
      const result=await p.apply({organizationId:w.organizationId,resultId:c.resultId,stage:c.stage,pin:c.pin,requestId,token});
      if(!p.permitted()||(await workspace())?.key!==expected.workspace||expected.deadline<=Date.now())return unknown;
      const parsed=reply.safeParse(result);
      if(parsed.success)return parsed.data.status==='held'?held:c.stage!=='retrieve'&&success[c.stage]===parsed.data.status?parsed.data:unknown;
      if(c.stage!=='retrieve'||!await observe(expected.caseId,expected))return unknown;
      const document=retrieved.safeParse(result);
      return document.success?document.data:unknown;
    }catch{return sent?unknown:held;}
  }
  return {read,dispatch};
}
