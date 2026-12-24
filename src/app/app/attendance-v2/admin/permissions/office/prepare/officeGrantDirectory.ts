import 'server-only';
import {z} from 'zod';
import {pinWorkspace,workspaceSchema} from '../../../identity/additional/additionalIdentityWeb';
import {officeGrantPrepareReply,officeSettingsPermission} from '@/features/attendance-v2/office-settings-authority/officeGrantContract';
const version=z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const label=z.string().trim().min(1).max(120).refine(s=>!/[\p{Cc}\p{Cf}]/u.test(s));
const office=z.strictObject({officeId:z.uuid(),officeLabel:label,issuerVersion:version,bindingVersion:version,modeVersion:version,minFrom:z.iso.date(),maxUntil:z.iso.date()})
 .refine(o=>o.minFrom<o.maxUntil);
const target=z.strictObject({staffId:z.uuid(),actorId:z.uuid(),label,assignmentVersion:version,accountVersion:version,authorityVersion:version,incidentVersion:version.nullable()});
const page=z.discriminatedUnion('status',[
 z.strictObject({status:z.literal('offices'),offices:z.array(office).min(1).max(16)}).refine(p=>new Set(p.offices.map(o=>o.officeId)).size===p.offices.length),
 z.strictObject({status:z.literal('ready'),office,targets:z.array(target).max(20),next:z.uuid().nullable()})
 .refine(p=>new Set(p.targets.map(t=>t.staffId)).size===p.targets.length).refine(p=>!p.next||(p.targets.length===20&&p.next===p.targets[19].staffId)),
]);
const proposal=z.strictObject({permission:officeSettingsPermission,validFrom:z.iso.date(),validUntil:z.iso.date(),
 reason:z.string().trim().min(1).max(200).refine(s=>!/[\p{Cc}\p{Cf}]/u.test(s))}).refine(p=>p.validFrom<p.validUntil);
export type OfficePrepareScope=z.infer<typeof office>;
export type OfficePrepareTarget=z.infer<typeof target>;
export type OfficePreparePorts=Readonly<{permitted():boolean;readWorkspace():Promise<unknown>;
 readPage(org:string,officeId:string|null,afterStaff:string|null):Promise<unknown>;
 prepare(org:string,office:OfficePrepareScope,target:OfficePrepareTarget,proposal:z.infer<typeof proposal>):Promise<unknown>;
}>;
export type OfficePrepareOutcome={status:'idle'|'held'|'denied'|'unknown'}|{status:'prepared';caseId:string};
export const officeGrantDirectoryPath='/app/attendance-v2/admin/permissions/office/prepare';
export function parseOfficeDirectorySelection(officeId:unknown,after:unknown){
 if(officeId===undefined&&after===undefined)return {officeId:null,after:null};
 const o=z.uuid().safeParse(officeId),a=after===undefined?null:z.uuid().safeParse(after);
 if(!o.success||(a&&!a.success))return undefined;
 return {officeId:o.data,after:a?.data??null};
}
export function officeGrantDirectoryUrl(officeId:string,after?:string){return officeGrantDirectoryPath+'?office='+encodeURIComponent(officeId)+(after?'&after='+encodeURIComponent(after):'');}
export async function readOfficeGrantDirectory(ports:OfficePreparePorts,officeId:string|null=null,after:string|null=null){
 if(!ports.permitted()||(officeId!==null&&!z.uuid().safeParse(officeId).success)||(after!==null&&(!officeId||!z.uuid().safeParse(after).success)))return null;
 try{
  const w=workspaceSchema.safeParse(await ports.readWorkspace());if(!w.success||!ports.permitted())return null;
  const pin=pinWorkspace(w.data),same=async()=>{const a=workspaceSchema.safeParse(await ports.readWorkspace());return a.success&&pinWorkspace(a.data)===pin;};
  const first=page.safeParse(await ports.readPage(w.data.organizationId,officeId,after));
  if(!first.success||(officeId===null?first.data.status!=='offices':first.data.status!=='ready'||first.data.office.officeId!==officeId)
   ||!ports.permitted()||!await same()||!ports.permitted())return null;
  const next=page.safeParse(await ports.readPage(w.data.organizationId,officeId,after));
  if(!next.success||JSON.stringify(first.data)!==JSON.stringify(next.data)||!ports.permitted()||!await same()||!ports.permitted())return null;
  return {workspace:pin,organizationId:w.data.organizationId,page:next.data};
 }catch{return null;}
}
export async function prepareOfficeGrantFromDirectory(ports:OfficePreparePorts,workspace:string,scope:OfficePrepareScope,selected:OfficePrepareTarget,
 after:string|null,previous:OfficePrepareOutcome,form:FormData):Promise<OfficePrepareOutcome>{
 if(previous.status!=='idle'||!ports.permitted()||['permission','validFrom','validUntil','reason','intent'].some(k=>form.getAll(k).length!==1)
  ||form.get('intent')!=='prepare-grant')return {status:'held'};
 const p=proposal.safeParse({permission:form.get('permission'),validFrom:form.get('validFrom'),validUntil:form.get('validUntil'),reason:form.get('reason')});
 if(!p.success||p.data.validFrom<scope.minFrom||p.data.validUntil>scope.maxUntil)return {status:'held'};
 let dispatched=false;
 try{
  const current=await readOfficeGrantDirectory(ports,scope.officeId,after);
  if(!current||current.workspace!==workspace||current.page.status!=='ready'||JSON.stringify(current.page.office)!==JSON.stringify(scope)
   ||!current.page.targets.some(t=>JSON.stringify(t)===JSON.stringify(selected))||!ports.permitted())return {status:'held'};
  dispatched=true;
  const answer=officeGrantPrepareReply.safeParse(await ports.prepare(current.organizationId,scope,selected,p.data));
  const w=workspaceSchema.safeParse(await ports.readWorkspace());
  return answer.success&&w.success&&pinWorkspace(w.data)===workspace&&ports.permitted()?answer.data:{status:'unknown'};
 }catch{return {status:dispatched?'unknown':'held'};}
}
