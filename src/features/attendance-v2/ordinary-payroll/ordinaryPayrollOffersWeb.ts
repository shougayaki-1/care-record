import 'server-only';
import { z } from 'zod';
import { isPrivilegeJstDate } from '../privileged-delegation/privilegeScope';

const id=z.uuid();
const month=z.string().refine(s=>s.endsWith('-01')&&isPrivilegeJstDate(s));
const workspace=z.strictObject({organizationId:id,actorId:id,sessionId:z.string().min(1).max(512)});
const card=z.strictObject({offerId:id,workerLabel:z.string().min(1).max(120).refine(s=>!/[\u0000-\u001f\u007f]/u.test(s)),
  periodStart:month,expiresAt:z.iso.datetime({offset:true}),
  offerKind:z.enum(['issued-adjustment','unissued-replacement']).optional()});
const listResult=z.discriminatedUnion('status',[
  z.strictObject({status:z.literal('denied')}),
  z.strictObject({status:z.literal('ready'),offers:z.array(card).min(1).max(40)}),
]);
const startResult=z.discriminatedUnion('status',[
  z.strictObject({status:z.literal('denied')}),z.strictObject({status:z.literal('held')}),
  z.strictObject({status:z.literal('started'),caseId:id}),
]);
type Workspace=z.infer<typeof workspace>;
type Card=z.infer<typeof card>;
export type PayrollOfferOutcome='initial'|'started'|'held'|'unknown';
type Pin=Readonly<{scope:Workspace;card:Card}>;
function same(a:Workspace,b:Workspace) {
  return a.organizationId===b.organizationId&&a.actorId===b.actorId&&a.sessionId===b.sessionId;
}
export function ordinaryPayrollOffersWeb(ports:Readonly<{
  enabled:()=>boolean;
  workspace:()=>Promise<unknown>;
  list:(organizationId:string,periodStart:string)=>Promise<unknown>;
  start:(organizationId:string,offerId:string)=>Promise<unknown>;
}>) {
  async function read(period:unknown,expected?:Workspace) {
    const parsed=month.safeParse(period);
    if(!parsed.success||!ports.enabled())return null;
    try {
      const w=workspace.safeParse(await ports.workspace());
      if(!w.success||(expected&&!same(expected,w.data))||!ports.enabled())return null;
      const raw=listResult.safeParse(await ports.list(w.data.organizationId,parsed.data));
      if(!raw.success||raw.data.status!=='ready'||!ports.enabled())return null;
      const after=workspace.safeParse(await ports.workspace());
      if(!after.success||!same(w.data,after.data)||!ports.enabled())return null;
      const r=listResult.safeParse(await ports.list(after.data.organizationId,parsed.data));
      if(!r.success||r.data.status!=='ready'||!ports.enabled()||JSON.stringify(r.data)!==JSON.stringify(raw.data))return null;
      const finalWorkspace=workspace.safeParse(await ports.workspace());
      if(!finalWorkspace.success||!same(finalWorkspace.data,after.data)||!ports.enabled())return null;
      const offers=r.data.offers;
      if(new Set(offers.map(o=>o.offerId)).size!==offers.length||offers.some(o=>o.periodStart!==parsed.data||Date.parse(o.expiresAt)<=Date.now()))return null;
      return {periodStart:parsed.data,offers,workspace:finalWorkspace.data};
    }catch{return null;}
  }
  async function start(pin:Pin,prior:PayrollOfferOutcome,form:FormData):Promise<PayrollOfferOutcome>{
    if(prior!=='initial')return prior;
    if(!ports.enabled()||form.getAll('intent').length!==1||form.get('intent')!=='start-payroll-verification-offer')return 'held';
    let invoked=false;
    try {
      const state=await read(pin.card.periodStart,pin.scope);
      const exact=state?.offers.find(o=>o.offerId===pin.card.offerId);
      if(!state||!exact||JSON.stringify(exact)!==JSON.stringify(pin.card)||!ports.enabled()
        ||Date.parse(pin.card.expiresAt)<=Date.now())return 'held';
      invoked=true;
      const raw=startResult.safeParse(await ports.start(pin.scope.organizationId,pin.card.offerId));
      const after=workspace.safeParse(await ports.workspace());
      if(!after.success||!same(after.data,pin.scope)||!ports.enabled()||!raw.success)return 'unknown';
      return raw.data.status==='started'?'started':'held';
    }catch{return invoked?'unknown':'held';}
  }
  return {read,start};
}
