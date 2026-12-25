import 'server-only';
import {createHash} from 'node:crypto';
import {z} from 'zod';
import {pinWorkspace} from '../../identity/additional/additionalIdentityWeb';
const id=z.uuid().regex(/^[0-9a-f-]+$/);
const label=z.string().min(1).max(120).refine(x=>x===x.trim()&&!/[\p{Cc}\p{Cf}\p{Cs}]/u.test(x));
const fields={status:z.literal('ready'),caseId:id,stage:z.enum(['review','apply']),action:z.enum(['issue','revoke']),
 workerLabel:label,officeLabel:label,from:z.iso.date(),until:z.iso.date(),expiresAt:z.iso.datetime({offset:true}),canReauthenticateWithPassword:z.boolean()} as const;
const card=z.strictObject(fields).refine(x=>x.from<x.until);
const detail=z.strictObject({...fields,reviewId:id}).refine(x=>x.from<x.until&&(x.stage==='review'?x.reviewId!==x.caseId:x.reviewId===x.caseId));
const page=z.strictObject({status:z.literal('ready'),tasks:z.array(card).max(20),next:id.nullable()})
 .refine(p=>new Set(p.tasks.map(t=>t.caseId)).size===p.tasks.length&&(!p.next||(p.tasks.length===20&&p.next===p.tasks[19]?.caseId)));
const ws=z.strictObject({organizationId:id,actorId:id,sessionId:id});
const reply=z.strictObject({status:z.enum(['held','confirmed','applied'])});
const proof=z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const digest=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const current=(x:{expiresAt:string})=>Date.parse(x.expiresAt)>Date.now();
export type WorkerBindingTicket=z.output<typeof detail>;
export type WorkerBindingOutcome='idle'|'held'|'unknown'|'confirmed'|'applied';
type Scope={organizationId:string;caseId:string};
type Write=Scope&{reviewId:string};
export type WorkerBindingPorts=Readonly<{
 permitted():boolean;readWorkspace():Promise<unknown>;readPage(org:string,after:string|null):Promise<unknown>;
 readCase(scope:Scope):Promise<unknown>;proof(password:string,binding:{organizationId:string;decisionId:string;reviewId:string}):Promise<unknown>;
 review(scope:Write,token:string):Promise<unknown>;apply(scope:Write,token:string):Promise<unknown>;
}>;
async function workspace(p:WorkerBindingPorts){
 if(!p.permitted())return null;const a=ws.safeParse(await p.readWorkspace());if(!a.success||!p.permitted())return null;
 return {organizationId:a.data.organizationId,pin:pinWorkspace(a.data)};
}
export const workerBindingPath='/app/attendance-v2/admin/permissions/worker-bindings';
export const workerBindingCasePath=(caseId:string)=>workerBindingPath+'/'+encodeURIComponent(caseId);
export const workerBindingPagePath=(after:string)=>workerBindingPath+'?after='+encodeURIComponent(after);
export function parseWorkerBindingCursor(value:unknown){if(value===undefined)return null;const p=id.safeParse(value);return p.success?p.data:undefined;}
export async function readWorkerBindingTasks(p:WorkerBindingPorts,after:string|null=null,beforeFinal?:()=>Promise<unknown>){
 if(!p.permitted()||(after!==null&&!id.safeParse(after).success))return null;
 try{
  const w=await workspace(p);if(!w)return null;
  const read=async()=>page.safeParse(await p.readPage(w.organizationId,after));
  const a=await read();if(!a.success||(!after&&!a.data.tasks.length)||a.data.tasks.some(x=>!current(x))||(await workspace(p))?.pin!==w.pin)return null;
  if(beforeFinal){await beforeFinal();if((await workspace(p))?.pin!==w.pin)return null;}
  const b=await read();if(!b.success||digest(a.data)!==digest(b.data)||(await workspace(p))?.pin!==w.pin||!p.permitted()||b.data.tasks.some(x=>!current(x)||x.caseId===after)||(after!==null&&b.data.next===after))return null;
  return {workspace:w.pin,organizationId:w.organizationId,tasks:b.data.tasks,next:b.data.next};
 }catch{return null;}
}
type Pin={caseId:string;workspace:string;binding:string};
async function readCase(p:WorkerBindingPorts,value:unknown,prior?:Pin){
 if(!p.permitted())return null;const caseId=id.safeParse(value);const w=await workspace(p);
 if(!caseId.success||!w||(prior&&(prior.caseId!==caseId.data||prior.workspace!==w.pin)))return null;
 const scope={organizationId:w.organizationId,caseId:caseId.data};
 const read=async()=>detail.safeParse(await p.readCase(scope));
 const a=await read();if(!a.success||a.data.caseId!==scope.caseId||!current(a.data)||(await workspace(p))?.pin!==w.pin)return null;
 const binding=digest(a.data);if(prior&&binding!==prior.binding)return null;
 const b=await read();if(!b.success||digest(b.data)!==binding||(await workspace(p))?.pin!==w.pin||!p.permitted()||!current(b.data))return null;
 return {scope,ticket:b.data,pin:{caseId:scope.caseId,workspace:w.pin,binding}};
}
export async function readWorkerBindingCase(p:WorkerBindingPorts,caseId:unknown){try{return await readCase(p,caseId);}catch{return null;}}
export async function confirmWorkerBinding(p:WorkerBindingPorts,pin:Pin,prior:WorkerBindingOutcome,form:FormData):Promise<WorkerBindingOutcome>{
 if(prior!=='idle')return prior;
 if(!p.permitted()||form.getAll('intent').length!==1||form.get('intent')!=='worker-binding-confirm'||form.getAll('password').length!==1)return 'held';
 const password=z.string().min(1).max(1024).safeParse(form.get('password'));if(!password.success)return 'held';
 let dispatched=false;
 try{
  const a=await readCase(p,pin.caseId,pin);if(!a||!a.ticket.canReauthenticateWithPassword)return 'held';
  const token=proof.safeParse(await p.proof(password.data,{organizationId:a.scope.organizationId,decisionId:a.scope.caseId,reviewId:a.ticket.reviewId}));
  if(!token.success||!p.permitted())return 'held';
  const b=await readCase(p,pin.caseId,pin);if(!b||!b.ticket.canReauthenticateWithPassword)return 'held';
  const reviewing=b.ticket.stage==='review';dispatched=true;
  const out=reply.safeParse(await (reviewing?p.review:p.apply)({...b.scope,reviewId:b.ticket.reviewId},token.data));
  if(!out.success||(await workspace(p))?.pin!==pin.workspace||!p.permitted())return 'unknown';
  return out.data.status==='held'||out.data.status===(reviewing?'confirmed':'applied')?out.data.status:'unknown';
 }catch{return dispatched?'unknown':'held';}
}
