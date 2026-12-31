import 'server-only';
import { z } from 'zod';
import { isTransitionValid, mode, operation, targetMode } from '../operation';

const id=z.uuid();
const version=z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const paper=z.strictObject({decisionId:id,reviewId:id,organizationLabel:z.string().trim().min(1).max(120)
  .refine(s=>!/[\p{Cc}\p{Cf}]/u.test(s)),action:operation,expectedModeVersion:version,
previousMode:mode,effectiveFrom:z.iso.date().nullable(),
expiresAt:z.iso.datetime({offset:true}),canReauthenticateWithPassword:z.boolean()})
  .refine(row=>isTransitionValid(row.previousMode,row.action,row.effectiveFrom));
const workspace=z.strictObject({organizationId:id,actorId:id,sessionId:z.string().min(1).max(512)});
const response=z.discriminatedUnion('status',[
  z.strictObject({status:z.enum(['denied','held'])}),
  z.strictObject({status:z.literal('ready'),review:paper}),
  z.strictObject({status:z.literal('confirmed'),reviewId:id}),
  z.strictObject({status:z.literal('applied'),reviewId:id,modeVersion:version,mode:mode.exclude(['off'])}),
]);
type Active=z.infer<typeof workspace>;
type Paper=z.infer<typeof paper>;
type Ref=Readonly<{organizationId:string;decisionId:string}>;
export type FormalModeLane='review'|'apply';
type Pin=Readonly<{ref:Ref;active:Active;lane:FormalModeLane;review:Paper}>;
export type FormalModeOutcome=Readonly<{status:'denied'|'held'|'unknown'|'confirmed'}>|
  Readonly<{status:'applied'; mode:'formal'|'normal-stop'|'emergency-stop'}>;
export type FormalModeView=FormalModeOutcome|Readonly<{status:'ready';lane:FormalModeLane;review:Readonly<
  Pick<Paper,'organizationLabel'|'action'|'previousMode'|'effectiveFrom'|'expectedModeVersion'|'expiresAt'|'canReauthenticateWithPassword'>>}>;
type Ports=Readonly<{
  permitted:()=>boolean;workspace:()=>Promise<unknown>;
  read:(ref:Ref,lane:FormalModeLane)=>Promise<unknown>;
  proof:(password:string,scope:Ref&{modeVersion:number;reviewId:string})=>Promise<{token:string}>;
  submit:(ref:Ref&{reviewId:string;token:string},lane:FormalModeLane)=>Promise<unknown>;
}>;
const same=(a:Active,b:Active)=>a.organizationId===b.organizationId && a.actorId===b.actorId && a.sessionId===b.sessionId;
export function formalModeWeb(ports:Ports) {
  async function load(decisionId:unknown,lane:FormalModeLane,expected?:Active):Promise<{view:FormalModeView;pin?:Pin}> {
    const deny={view:{status:'denied'}} as const;
    try {
      const key=id.safeParse(decisionId);
      if (!key.success || !ports.permitted()) return deny;
      const active=workspace.safeParse(await ports.workspace());
      if (!active.success || (expected && !same(active.data,expected)) || !ports.permitted()) return deny;
      const ref={organizationId:active.data.organizationId,decisionId:key.data};
      const data=response.safeParse(await ports.read(ref,lane));
      if (!data.success || !ports.permitted()) return deny;
      const after=workspace.safeParse(await ports.workspace());
      if (!after.success || !same(after.data,active.data) || !ports.permitted()) return deny;
      const row=data.data;
      if (row.status==='denied' || row.status==='held') return {view:{status:row.status}};
      if (lane==='review' && row.status==='confirmed') return {view:{status:'confirmed'}};
      if (lane==='apply' && row.status==='applied') return {view:{status:'applied',mode:row.mode}};
      if (row.status!=='ready' || row.review.decisionId!==ref.decisionId) return deny;
      if (Date.parse(row.review.expiresAt)<=Date.now()) return {view:{status:'held'}};
      const {organizationLabel,action,previousMode,effectiveFrom,expectedModeVersion,expiresAt,canReauthenticateWithPassword}=row.review;
      return {view:{status:'ready',lane,review:{organizationLabel,action,previousMode,effectiveFrom,expectedModeVersion,expiresAt,canReauthenticateWithPassword}},
        pin:{ref,active:active.data,lane,review:row.review}};
    } catch {return deny;}
  }
  async function submit(pin:Pin,form:FormData):Promise<FormalModeOutcome> {
    const {ref,active,review,lane}=pin;
    const input=z.string().min(1).max(1024).safeParse(form.get('password'));
    if (!input.success || form.getAll('password').length!==1 || !ports.permitted()) return {status:'denied'};
    const stable=async()=>{
      const check=await load(ref.decisionId,lane,active);
      return !!check.pin && JSON.stringify(check.pin.review)===JSON.stringify(review);
    };
    let invoked=false;
    try {
      if (!review.canReauthenticateWithPassword || Date.parse(review.expiresAt)<=Date.now() || !await stable() || !ports.permitted())
        return {status:'held'};
      const auth=await ports.proof(input.data,{...ref,modeVersion:review.expectedModeVersion,reviewId:review.reviewId});
      if (!/^[A-Za-z0-9_-]{43}$/u.test(auth.token) || !ports.permitted() || !await stable()
        || !ports.permitted() || Date.parse(review.expiresAt)<=Date.now()) return {status:'held'};
      invoked=true;
      const r=response.safeParse(await ports.submit({...ref,reviewId:review.reviewId,token:auth.token},lane));
      const after=workspace.safeParse(await ports.workspace());
      if (!r.success || !after.success || !same(after.data,active) || !ports.permitted()) return {status:'unknown'};
      const row=r.data;
      if (row.status==='denied' || row.status==='held') return {status:row.status};
      if (lane==='review' && row.status==='confirmed' && row.reviewId===review.reviewId) return {status:'confirmed'};
      if (lane==='apply' && row.status==='applied' && row.reviewId===review.reviewId && row.modeVersion>review.expectedModeVersion
        && row.mode===targetMode[review.action]) return {status:'applied',mode:row.mode};
      return {status:'unknown'};
    } catch {return {status:invoked?'unknown':'held'};}
  }
  return {load,submit};
}
