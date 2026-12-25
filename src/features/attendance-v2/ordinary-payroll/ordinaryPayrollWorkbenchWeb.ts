import 'server-only';
import { z } from 'zod';
import { isPrivilegeJstDate } from '../privileged-delegation/privilegeScope';
import type { ordinaryPayrollOffersWeb } from './ordinaryPayrollOffersWeb';
import type { ordinaryPayrollTaskWeb } from './ordinaryPayrollTasksWeb';

const workspace=z.strictObject({organizationId:z.uuid(),actorId:z.uuid(),sessionId:z.string().min(1).max(512)});
type Workspace=z.infer<typeof workspace>;
type TaskPage=NonNullable<Awaited<ReturnType<ReturnType<typeof ordinaryPayrollTaskWeb>['read']>>>;
type OfferPage=NonNullable<Awaited<ReturnType<ReturnType<typeof ordinaryPayrollOffersWeb>['read']>>>;
function same(a:Workspace,b:Workspace) {
  return a.organizationId===b.organizationId&&a.actorId===b.actorId&&a.sessionId===b.sessionId;
}
export function previousPayrollMonth(now=new Date()) {
  const jst=new Date(now.getTime()+9*3600*1000);
  return new Date(Date.UTC(jst.getUTCFullYear(),jst.getUTCMonth()-1,1)).toISOString().slice(0,10);
}
export function ordinaryPayrollWorkbenchWeb(ports:Readonly<{
  enabled:()=>boolean;
  workspace:()=>Promise<unknown>;
  tasks:(period:string)=>Promise<TaskPage|null>;
  offers:(period:string)=>Promise<OfferPage|null>;
}>) {
  async function read(period:unknown) {
    if(typeof period!=='string'||!period.endsWith('-01')||!isPrivilegeJstDate(period)||!ports.enabled())return null;
    try {
      const before=workspace.safeParse(await ports.workspace());
      if(!before.success||!ports.enabled())return null;
      const [page,offerPage]=await Promise.all([ports.tasks(period),ports.offers(period)]);
      if(!page&&!offerPage)return null;
      if(page&&(!same(page.workspace,before.data)||page.periodStart!==period||!page.tasks.length))return null;
      if(offerPage&&(!same(offerPage.workspace,before.data)||offerPage.periodStart!==period||!offerPage.offers.length))return null;
      const after=workspace.safeParse(await ports.workspace());
      if(!after.success||!same(before.data,after.data)||!ports.enabled())return null;
      // Individual readers already re-read native state; no expired decision
      // or intake card can establish entry during the final workspace read.
      const now=Date.now();
      if(page?.tasks.some(t=>t.expiresAt!==null&&Date.parse(t.expiresAt)<=now)
        ||offerPage?.offers.some(o=>Date.parse(o.expiresAt)<=now))return null;
      if(!ports.enabled())return null;
      return {periodStart:period,workspace:after.data,page,offerPage};
    }catch{return null;}
  }
  async function readEntry(now=new Date()) {
    try {
      const state=await read(previousPayrollMonth(now));
      // Root receives only the month and same-session pin, not case/offer IDs,
      // names, amounts or inferred authority. Workbench rereads on navigation.
      return state?{workspace:state.workspace,month:state.periodStart.slice(0,7)}:null;
    }catch{return null;}
  }
  return {read,readEntry};
}
