import 'server-only';
import {z} from 'zod';
import {pinWorkspace,workspaceSchema} from '../../../identity/additional/additionalIdentityWeb';
const stage=z.enum(['review','apply']);
const cursor=z.strictObject({id:z.uuid(),stage});
const label=z.string().trim().min(1).max(120).refine(s=>!/[\p{Cc}\p{Cf}]/u.test(s));
const card=z.strictObject({id:z.uuid(),stage,officeLabel:label,recipientLabel:label,permission:z.enum(['read-office-settings','configure-office-settings']),
 action:z.enum(['issue','revoke-grant']),from:z.iso.date(),until:z.iso.date(),expiresAt:z.iso.datetime({offset:true})}).refine(t=>t.from<t.until);
const page=z.strictObject({status:z.literal('ready'),tasks:z.array(card).max(20),next:cursor.nullable()})
 .refine(p=>new Set(p.tasks.map(t=>t.id)).size===p.tasks.length)
 .refine(p=>!p.next||(p.tasks.length===20&&p.next.id===p.tasks[19].id&&p.next.stage===p.tasks[19].stage));
export type OfficeGrantTaskCursor=z.infer<typeof cursor>;
export type OfficeGrantTask=z.infer<typeof card>;
export const officeGrantTaskInboxPath='/app/attendance-v2/admin/permissions/office/tasks';
export type OfficeGrantTaskPorts=Readonly<{permitted():boolean;readWorkspace():Promise<unknown>;
 readPage(org:string,after:OfficeGrantTaskCursor|null):Promise<unknown>;}>;
export function parseOfficeGrantTaskCursor(id:unknown,s:unknown):OfficeGrantTaskCursor|null|undefined{
 if(id===undefined&&s===undefined)return null;
 const a=cursor.safeParse({id,stage:s});return a.success?a.data:undefined;
}
export function officeGrantTaskPageUrl(next:OfficeGrantTaskCursor){return officeGrantTaskInboxPath+'?after='+encodeURIComponent(next.id)+'&stage='+encodeURIComponent(next.stage);}
export function officeGrantTaskUrl(t:OfficeGrantTask){return '/app/attendance-v2/admin/permissions/office/'+encodeURIComponent(t.id);}
export async function readOfficeGrantTasks(ports:OfficeGrantTaskPorts,after:OfficeGrantTaskCursor|null=null){
 if(!ports.permitted()||(after!==null&&!cursor.safeParse(after).success))return null;
 try{
  const w=workspaceSchema.safeParse(await ports.readWorkspace());if(!w.success||!ports.permitted())return null;
  const pin=pinWorkspace(w.data),same=async()=>{const a=workspaceSchema.safeParse(await ports.readWorkspace());return a.success&&pinWorkspace(a.data)===pin;};
  const a=page.safeParse(await ports.readPage(w.data.organizationId,after));
  if(!a.success||(!after&&!a.data.tasks.length)||!ports.permitted()||!await same()||!ports.permitted())return null;
  const b=page.safeParse(await ports.readPage(w.data.organizationId,after));
  if(!b.success||JSON.stringify(a.data)!==JSON.stringify(b.data)||b.data.tasks.some(t=>Date.parse(t.expiresAt)<=Date.now())
   ||!ports.permitted()||!await same()||!ports.permitted()||b.data.tasks.some(t=>Date.parse(t.expiresAt)<=Date.now()))return null;
  return {workspace:pin,tasks:b.data.tasks,next:b.data.next};
 }catch{return null;}
}
