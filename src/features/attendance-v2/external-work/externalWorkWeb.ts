import 'server-only';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  externalWorkDate, externalWorkOwnReply, externalWorkReviewReply, externalWorkReviewInput, externalWorkUid,
  prepareExternalWorkInput, checkExternalWorkIntervals, type ExternalWorkInterval, type ExternalWorkKind,
  type externalWorkTask,
} from './externalWorkModel';

const workspace = z.strictObject({ actorId: externalWorkUid, organizationId: externalWorkUid, sessionId: externalWorkUid });
type Workspace = z.output<typeof workspace>;
type OwnReply = z.output<typeof externalWorkOwnReply>;
type ReviewTask = z.output<typeof externalWorkTask>;
type Base = Readonly<{ organizationId: string; date: string }>;
type Context = Readonly<{ workspace: Workspace; hash: string }>;
type OwnPin = Readonly<{ context: Context; receipt: OwnReply }>;
type ReviewPin = Readonly<{ context: Context; date: string; task: ReviewTask }>;
type Outcome = 'submitted' | 'confirmed' | 'returned' | 'held' | 'denied' | 'changed' | 'unknown';
export type ExternalWorkPorts=Readonly<{
  permitted(): boolean;
  readWorkspace(): Promise<unknown>;
  readOwn(input: Base): Promise<unknown>;
  readReview(input: Base): Promise<unknown>;
  submit(input: Base & Readonly<{
    viewGrant:number; submitGrant:number; mode:number; expectedHead:string|null; requestId:string;
    kind:ExternalWorkKind; intervals:readonly ExternalWorkInterval[]; reason:string
  }>): Promise<unknown>;
  review(input: Base & Readonly<{
    grant:number; mode:number; declarationId:string; requestId:string; action:'confirmed'|'returned'; reason:string|null
  }>): Promise<unknown>;
}>;
const simple = z.strictObject({status:z.enum(['held','denied','changed'])});
const written = z.strictObject({status:z.enum(['submitted','confirmed','returned']),workDate:externalWorkDate,id:externalWorkUid});
const outcome = z.union([simple,written]);

async function context(ports:ExternalWorkPorts):Promise<Context|null>{
  if(!ports.permitted())return null;
  const p=workspace.safeParse(await ports.readWorkspace());
  if(!p.success||!ports.permitted())return null;
  const w=p.data;
  return {workspace:w,hash:createHash('sha256').update(JSON.stringify([w.actorId,w.organizationId,w.sessionId])).digest('hex')};
}
async function same(c:Context,ports:ExternalWorkPorts) {
  const fresh=await context(ports);
  return fresh?.hash===c.hash&&ports.permitted();
}
export async function readOwnExternalWork(date:unknown,ports:ExternalWorkPorts):Promise<OwnPin|null>{
  if(!externalWorkDate.safeParse(date).success||!ports.permitted())return null;
  try{
    const c=await context(ports);if(!c)return null;
    const reply=externalWorkOwnReply.safeParse(await ports.readOwn({organizationId:c.workspace.organizationId,date:date as string}));
    if(!reply.success||reply.data.workDate!==date||!await same(c,ports))return null;
    const final=externalWorkOwnReply.safeParse(await ports.readOwn({organizationId:c.workspace.organizationId,date:date as string}));
    if(!final.success||JSON.stringify(final.data)!==JSON.stringify(reply.data)||!await same(c,ports))return null;
    return {context:c,receipt:final.data};
  }catch{return null;}
}
export async function readReviewExternalWork(date:unknown,ports:ExternalWorkPorts):Promise<Readonly<{context:Context;date:string;tasks:readonly ReviewTask[]}>|null>{
  if(!externalWorkDate.safeParse(date).success||!ports.permitted())return null;
  try{
    const c=await context(ports);if(!c)return null;
    const reply=externalWorkReviewReply.safeParse(await ports.readReview({organizationId:c.workspace.organizationId,date:date as string}));
    if(!reply.success||reply.data.workDate!==date||!await same(c,ports))return null;
    const final=externalWorkReviewReply.safeParse(await ports.readReview({organizationId:c.workspace.organizationId,date:date as string}));
    if(!final.success||JSON.stringify(final.data)!==JSON.stringify(reply.data)||!await same(c,ports))return null;
    return {context:c,date:date as string,tasks:final.data.tasks};
  }catch{return null;}
}
export async function submitOwnExternalWork(pin:OwnPin,input:unknown,ports:ExternalWorkPorts):Promise<Outcome>{
  const parsed=prepareExternalWorkInput(input);
  if(!parsed||!ports.permitted()||pin.receipt.submitGrant===null)return 'held';
  let dispatched=false;
  try{
    const fresh=await readOwnExternalWork(pin.receipt.workDate,ports);
    if(!fresh||fresh.context.hash!==pin.context.hash)return 'denied';
    if(JSON.stringify(fresh.receipt)!==JSON.stringify(pin.receipt)||fresh.receipt.submitGrant===null)return 'changed';
    const {workDate:date,viewGrant,submitGrant,mode,current}=fresh.receipt;
    if((current===null)!==(parsed.reason==='initial'))return 'held';
    dispatched=true;
    const response=outcome.safeParse(await ports.submit({organizationId:fresh.context.workspace.organizationId,date,
      viewGrant,submitGrant,mode,expectedHead:current?.id??null,requestId:parsed.requestId,
      kind:parsed.kind,intervals:parsed.intervals,reason:parsed.reason}));
    if(!response.success||!await same(fresh.context,ports))return 'unknown';
    if('id'in response.data)return response.data.status==='submitted'&&response.data.workDate===date?'submitted':'unknown';
    return response.data.status;
  }catch{return dispatched?'unknown':'denied';}
}
export async function reviewExternalWork(pin:ReviewPin,input:unknown,ports:ExternalWorkPorts):Promise<Outcome>{
  const parsed=externalWorkReviewInput.safeParse(input);
  if(!parsed.success||!ports.permitted()||pin.task.declaration.status!=='pending')return 'held';
  if(parsed.data.action==='confirmed'&&!checkExternalWorkIntervals(pin.task.declaration.kind,pin.task.declaration.intervals)?.complete)return 'held';
  let dispatched=false;
  try{
    const fresh=await readReviewExternalWork(pin.date,ports);
    if(!fresh||fresh.context.hash!==pin.context.hash)return 'denied';
    const matches=fresh.tasks.filter(t=>t.declaration.id===pin.task.declaration.id);
    if(matches.length!==1||JSON.stringify(matches[0])!==JSON.stringify(pin.task))return 'changed';
    dispatched=true;
    const response=outcome.safeParse(await ports.review({organizationId:fresh.context.workspace.organizationId,date:pin.date,
      grant:pin.task.grant,mode:pin.task.mode,declarationId:pin.task.declaration.id,
      requestId:parsed.data.requestId,action:parsed.data.action,reason:parsed.data.reason}));
    if(!response.success||!await same(fresh.context,ports))return 'unknown';
    if('id'in response.data)return response.data.workDate===pin.date&&response.data.id===pin.task.declaration.id&&
      response.data.status===parsed.data.action?response.data.status:'unknown';
    return response.data.status;
  }catch{return dispatched?'unknown':'denied';}
}
