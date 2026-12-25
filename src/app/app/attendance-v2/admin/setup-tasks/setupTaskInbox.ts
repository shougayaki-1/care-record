import 'server-only';
import { z } from 'zod';
import { pinWorkspace, workspaceSchema } from '../identity/additional/additionalIdentityWeb';

const kind=z.enum(['manual-issue','manual-revoke','payroll-setup']);
const stage=z.enum(['review','apply']);
const cursor=z.strictObject({id:z.uuid(),kind,stage});
export type SetupTaskCursor=z.infer<typeof cursor>;
const card=z.strictObject({kind,stage,decisionId:z.uuid(),label:z.string().trim().min(1).max(120).refine(s=>!/[\p{Cc}\p{Cf}]/u.test(s)),
 expiresAt:z.iso.datetime({offset:true}),effectiveFrom:z.iso.date(),effectiveUntil:z.iso.date()})
 .refine(t=>t.effectiveFrom<t.effectiveUntil && t.label!=='対象者（登録名を確認できません）');
const page=z.strictObject({status:z.literal('ready'),tasks:z.array(card).max(20),next:cursor.nullable()})
 .refine(p=>new Set(p.tasks.map(t=>t.kind+':'+t.decisionId)).size===p.tasks.length)
 .refine(p=>!p.next||(p.tasks.length===20&&p.next.id===p.tasks[19].decisionId&&p.next.kind===p.tasks[19].kind&&p.next.stage===p.tasks[19].stage));
export type SetupTaskCard=z.infer<typeof card>;
export const setupTaskInboxPath='/app/attendance-v2/admin/setup-tasks';
export type SetupTaskPorts=Readonly<{
 permitted():boolean;
 payrollPermitted():boolean;
 readWorkspace():Promise<unknown>;
 readPage(org:string,payroll:boolean,after:SetupTaskCursor|null):Promise<unknown>;
}>;
export function parseSetupTaskCursor(id:unknown,k:unknown,s:unknown):SetupTaskCursor|null|undefined {
 if(id===undefined&&k===undefined&&s===undefined)return null;
 const parsed=cursor.safeParse({id,kind:k,stage:s});return parsed.success?parsed.data:undefined;
}
export function setupTaskPageUrl(next:SetupTaskCursor){
 return setupTaskInboxPath+'?after='+encodeURIComponent(next.id)+'&kind='+encodeURIComponent(next.kind)+'&stage='+encodeURIComponent(next.stage);
}
export function setupTaskUrl(t:SetupTaskCard){
 return t.kind==='payroll-setup'?'/app/attendance-v2/admin/ordinary-payroll-setup/'+encodeURIComponent(t.decisionId)+(t.stage==='review'?'/review':'')
 :'/app/attendance-v2/admin/permissions/self-submission/'+encodeURIComponent(t.decisionId);
}
export async function readSetupTaskInbox(ports:SetupTaskPorts,after:SetupTaskCursor|null=null){
 if(!ports.permitted()||(after!==null&&!cursor.safeParse(after).success))return null;
 try{
  const w=workspaceSchema.safeParse(await ports.readWorkspace());if(!w.success||!ports.permitted())return null;
  const pay=ports.payrollPermitted(),pin=pinWorkspace(w.data);
  const allowed=()=>ports.permitted()&&ports.payrollPermitted()===pay;
  const same=async()=>{const x=workspaceSchema.safeParse(await ports.readWorkspace());return x.success&&pinWorkspace(x.data)===pin;};
  if(after?.kind==='payroll-setup'&&!pay)return null;
  const first=page.safeParse(await ports.readPage(w.data.organizationId,pay,after));
  if(!first.success||(!after&&!first.data.tasks.length)||!allowed()||!await same()||!allowed())return null;
  const second=page.safeParse(await ports.readPage(w.data.organizationId,pay,after));
  if(!second.success||JSON.stringify(first.data)!==JSON.stringify(second.data)||
    (!pay&&second.data.tasks.some(t=>t.kind==='payroll-setup'))||
    second.data.tasks.some(t=>Date.parse(t.expiresAt)<=Date.now())||!allowed()||!await same()||!allowed()||
    second.data.tasks.some(t=>Date.parse(t.expiresAt)<=Date.now()))return null;
  return {workspace:pin,tasks:second.data.tasks,next:second.data.next};
 }catch{return null;}
}
