import { z } from 'zod';
import { isManualWorkDate } from '../../me/manual/manualIntervalInput';

type Workspace = Readonly<{ actorId:string; organizationId:string; sessionId:string }>;
export type PendingReviewPorts = Readonly<{
  permitted:()=>boolean;
  readWorkspace:()=>Promise<Workspace|null>;
  readEntry:(org:string)=>Promise<unknown>;
  readPage:(org:string,periodStart:string,day?:string,after?:string)=>Promise<unknown>;
}>;
export const pendingReviewPath='/app/attendance-v2/initial-reviews/workbench';
const month=z.string().length(7).regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/u);
const id=z.uuid().refine(value=>value.length===36);
const day=z.string().refine(isManualWorkDate);
const label=z.string().min(1).refine(s=>s===s.trim()&&Array.from(s).length<=120&&!/[\p{Cc}\p{Cf}\p{Cs}]/u.test(s));
const entrySchema=z.strictObject({status:z.literal('ready'),month});
const pageSchema=z.strictObject({status:z.literal('ready'),cases:z.array(z.strictObject({
  caseId:id,workDate:day,workerLabel:label,kind:z.enum(['initial','correction']),
})).max(20),nextCaseId:id.nullable()}).refine(v=>new Set(v.cases.map(c=>c.caseId)).size===v.cases.length);
const same=(a:Workspace,b:Workspace|null)=>!!b&&a.actorId===b.actorId&&a.organizationId===b.organizationId&&a.sessionId===b.sessionId;
const todayJst=(now:Date)=>new Date(now.getTime()+9*3_600_000).toISOString().slice(0,10);
export function parsePendingSearch(value:{ month?:unknown; workDate?:unknown; after?:unknown },now=new Date()){
  const m=month.safeParse(value.month);
  const d=value.workDate===undefined?undefined:day.safeParse(value.workDate);
  const cursor=value.after===undefined?undefined:id.safeParse(value.after);
  const today=todayJst(now);
  if(!m.success||m.data>today.slice(0,7)||(d&&(!d.success||!d.data.startsWith(m.data+'-')||d.data>today))||(cursor&&!cursor.success))return null;
  return {month:m.data,workDate:d?.data,after:cursor?.data};
}
async function stable<T>(ports:PendingReviewPorts,fetch:(org:string,scope:Workspace)=>Promise<T|null>,otherRootReads?:Promise<unknown>){
  if(!ports.permitted())return null;
  try{
    const w=await ports.readWorkspace();
    if(!w?.sessionId||!ports.permitted())return null;
    const first=await fetch(w.organizationId,w);
    if(first===null||!ports.permitted())return null;
    // Root siblings can finish later. Re-read the native admission itself
    // only after they finish, under the same actor, workspace and session.
    if(otherRootReads)await otherRootReads;
    if(!ports.permitted()||!same(w,await ports.readWorkspace())||!ports.permitted())return null;
    const next=await fetch(w.organizationId,w);
    if(next===null||JSON.stringify(first)!==JSON.stringify(next)||!ports.permitted()||
      !same(w,await ports.readWorkspace())||!ports.permitted())return null;
    return next;
  }catch{return null;}
}
function parseEntry(raw:unknown,now:Date){
  const r=entrySchema.safeParse(raw);
  return r.success&&r.data.month<=todayJst(now).slice(0,7)?r.data.month:null;
}
type PendingSearch = NonNullable<ReturnType<typeof parsePendingSearch>>;
function parsePage(raw:unknown,parsed:PendingSearch,now:Date){
  const r=pageSchema.safeParse(raw);
  if(!r.success||(parsed.after!==undefined&&r.data.nextCaseId===parsed.after)||
    r.data.cases.some(c=>!c.workDate.startsWith(parsed.month+'-')||c.workDate>todayJst(now)||
      (parsed.workDate!==undefined&&c.workDate!==parsed.workDate)))return null;
  return r.data;
}
export async function readPendingReviewEntry(ports:PendingReviewPorts,now=new Date(),otherRootReads?:Promise<unknown>){
  return stable(ports,async org=>parseEntry(await ports.readEntry(org),now),otherRootReads);
}
/** Root-only receipt: carry the same proven principal snapshot so parallel
 * admissions cannot combine different current actors, organizations or sessions. */
export async function readPendingReviewRootEntry(ports:PendingReviewPorts,now=new Date(),otherRootReads?:Promise<unknown>){
  return stable(ports,async (org,w)=>{
    const m=parseEntry(await ports.readEntry(org),now);
    return m?{month:m,workspace:{...w}}:null;
  },otherRootReads);
}
export async function readPendingReviewPage(ports:PendingReviewPorts,query:{ month?:unknown;workDate?:unknown;after?:unknown },now=new Date()){
  const parsed=parsePendingSearch(query,now);
  if(!parsed)return null;
  return stable(ports,async org=>parsePage(await ports.readPage(org,parsed.month+'-01',parsed.workDate,parsed.after),parsed,now));
}

/** The default month and the page are one principal-bound view. An explicit
 * month/day can instead be independently admitted by the scoped page RPC:
 * broad month discovery may intentionally HOLD when grants exceed its cap. */
export async function readPendingReviewWorkbench(ports:PendingReviewPorts,raw:{month?:unknown;workDate?:unknown;after?:unknown},now=new Date()){
  const normalized={month:raw.month,workDate:raw.workDate===''?undefined:raw.workDate,after:raw.after};
  const explicit=parsePendingSearch(normalized,now);
  return stable(ports,async (org,w)=>{
    if(explicit){
      // This is the same bounded, current-authority, exact-date/continuation
      // RPC as the established list, not an inference from a broad admission.
      const found=parsePage(await ports.readPage(org,explicit.month+'-01',explicit.workDate,explicit.after),explicit,now);
      if(found)return {query:explicit,found,valid:true};
      if(!ports.permitted()||!same(w,await ports.readWorkspace())||!ports.permitted())return null;
      // Preserve the neutral narrowing/retry screen only when the original
      // discovery authorization succeeds. A denied exact page reveals no rows.
      const entry=parseEntry(await ports.readEntry(org),now);
      if(!entry)return null;
      return {query:explicit,found:null,valid:true};
    }
    const entry=parseEntry(await ports.readEntry(org),now);
    if(!entry||!ports.permitted()||!same(w,await ports.readWorkspace())||!ports.permitted())return null;
    const requested=parsePendingSearch({...normalized,month:normalized.month??entry},now);
    const parsed=requested??parsePendingSearch({month:entry},now);
    if(!parsed)return null;
    const found=requested?parsePage(await ports.readPage(org,parsed.month+'-01',parsed.workDate,parsed.after),parsed,now):null;
    return {query:parsed,found,valid:!!requested};
  });
}
