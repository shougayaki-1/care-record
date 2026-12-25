import 'server-only';
import {z} from 'zod';
import {pinWorkspace,workspaceSchema} from '../../../admin/identity/additional/additionalIdentityWeb';
const stage=z.enum(['start','approve','apply']);
const cursor=z.strictObject({id:z.uuid(),stage});
const card=z.strictObject({id:z.uuid(),stage,officeLabel:z.string().trim().min(1).max(120).refine(s=>!/[\p{Cc}\p{Cf}]/u.test(s)),
 source:z.enum(['clock','care_records','manual']),from:z.iso.date(),until:z.iso.date(),expiresAt:z.iso.datetime({offset:true})}).refine(t=>t.from<t.until);
const page=z.strictObject({status:z.literal('ready'),tasks:z.array(card).max(20),next:cursor.nullable()})
 .refine(p=>new Set(p.tasks.map(t=>t.stage+':'+t.id)).size===p.tasks.length)
 .refine(p=>!p.next||(p.tasks.length===20&&p.next.id===p.tasks[19].id&&p.next.stage===p.tasks[19].stage));
export type OfficeSourceTaskCursor=z.infer<typeof cursor>;
export type OfficeSourceTask=z.infer<typeof card>;
export type OfficeSourceTaskPorts=Readonly<{
 permitted():boolean;readWorkspace():Promise<unknown>;
 readPage(org:string,after:OfficeSourceTaskCursor|null):Promise<unknown>;
 start(org:string,id:string):Promise<unknown>;
}>;
export type SourceStartOutcome='idle'|'held'|'started'|'unknown';
export const officeSourceTaskInboxPath='/app/attendance-v2/settings/official/tasks';
export function parseOfficeSourceCursor(id:unknown,s:unknown):OfficeSourceTaskCursor|null|undefined{
 if(id===undefined&&s===undefined)return null;
 const parsed=cursor.safeParse({id,stage:s});return parsed.success?parsed.data:undefined;
}
export function officeSourceTaskPageUrl(next:OfficeSourceTaskCursor){return officeSourceTaskInboxPath+'?after='+encodeURIComponent(next.id)+'&stage='+encodeURIComponent(next.stage);}
export function officeSourceDecisionUrl(org:string,t:OfficeSourceTask){
 return '/app/attendance-v2/settings/official/review/'+encodeURIComponent(t.id)+'?organizationId='+encodeURIComponent(org);
}
export async function readOfficeSourceTasks(ports:OfficeSourceTaskPorts,after:OfficeSourceTaskCursor|null=null){
 if(!ports.permitted()||(after!==null&&!cursor.safeParse(after).success))return null;
 try{
  const w=workspaceSchema.safeParse(await ports.readWorkspace());if(!w.success||!ports.permitted())return null;
  const pin=pinWorkspace(w.data),same=async()=>{const a=workspaceSchema.safeParse(await ports.readWorkspace());return a.success&&pinWorkspace(a.data)===pin;};
  const first=page.safeParse(await ports.readPage(w.data.organizationId,after));
  if(!first.success||(!after&&!first.data.tasks.length)||!ports.permitted()||!await same()||!ports.permitted())return null;
  const second=page.safeParse(await ports.readPage(w.data.organizationId,after));
  if(!second.success||JSON.stringify(first.data)!==JSON.stringify(second.data)||
   second.data.tasks.some(t=>Date.parse(t.expiresAt)<=Date.now())||!ports.permitted()||!await same()||!ports.permitted()||
   second.data.tasks.some(t=>Date.parse(t.expiresAt)<=Date.now()))return null;
  return {workspace:pin,organizationId:w.data.organizationId,tasks:second.data.tasks,next:second.data.next};
 }catch{return null;}
}
export async function startOfficeSourceTask(ports:OfficeSourceTaskPorts,expectedWorkspace:string,task:OfficeSourceTask,
 after:OfficeSourceTaskCursor|null,previous:SourceStartOutcome,form:FormData):Promise<SourceStartOutcome>{
 if(!ports.permitted()||previous!=='idle'||task.stage!=='start'||form.getAll('intent').length!==1||form.get('intent')!=='start-office-source')return 'held';
 let dispatched=false;
 try{
  const current=await readOfficeSourceTasks(ports,after);
  if(!current||current.workspace!==expectedWorkspace||!current.tasks.some(t=>JSON.stringify(t)===JSON.stringify(task))||!ports.permitted())return 'held';
  dispatched=true;
  const result=z.strictObject({status:z.enum(['held','started'])}).safeParse(await ports.start(current.organizationId,task.id));
  const observed=workspaceSchema.safeParse(await ports.readWorkspace());
  if(!result.success||!observed.success||pinWorkspace(observed.data)!==expectedWorkspace||!ports.permitted())return 'unknown';
  return result.data.status;
 }catch{return dispatched?'unknown':'held';}
}
