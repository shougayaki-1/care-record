import 'server-only';
import {z} from 'zod';
import {pinWorkspace,workspaceSchema} from '../../../identity/additional/additionalIdentityWeb';
const positive=z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const label=z.string().min(1).max(120).refine(x=>x===x.trim()&&!/[\p{Cc}\p{Cf}\p{Cs}]/u.test(x));
const date=z.iso.date(),time=z.iso.datetime({offset:true});
const scope=z.strictObject({grantVersion:positive,workerLabel:label,officeLabel:label,from:date,until:date,expiresAt:time}).refine(x=>x.from<x.until);
const versionFields={version:positive,previousVersion:positive.nullable(),publishedHead:z.boolean(),selectedAtAsOf:z.boolean(),current:z.boolean(),
 effectiveFrom:date,effectiveUntil:date,confirmedAt:time};
const version=z.strictObject(versionFields).refine(x=>x.effectiveFrom<x.effectiveUntil&&x.previousVersion!==x.version&&(!x.current||x.publishedHead));
const scopePage=z.strictObject({status:z.literal('ready'),scopes:z.array(scope).max(20),next:positive.nullable()})
 .refine(x=>new Set(x.scopes.map(y=>y.grantVersion)).size===x.scopes.length&&(x.next===null||x.scopes.length===20&&x.scopes.at(-1)?.grantVersion===x.next));
const list=z.strictObject({status:z.literal('ready'),state:z.enum(['applied','unconfigured','held']),versions:z.array(version).max(20),next:positive.nullable(),
 expiresAt:time,workerLabel:label,officeLabel:label,scopeFrom:date,scopeUntil:date,asOf:time.nullable()})
 .refine(x=>x.scopeFrom<x.scopeUntil&&new Set(x.versions.map(y=>y.version)).size===x.versions.length&&
 (x.next===null||x.versions.length===20&&x.versions.at(-1)?.version===x.next));
const summary=z.strictObject({regime:z.literal('ordinary'),weekStartsOn:z.number().int().min(0).max(6),
 dailyLimitSeconds:z.literal(28800),weeklyLimitSeconds:z.union([z.literal(144000),z.literal(158400)]),
 nightWindow:z.strictObject({startSecond:z.literal(79200),endSecond:z.literal(18000)}),
 monthlyOvertimePeriod:z.strictObject({startDay:z.number().int().min(1).max(28)}),
 crossWeekAllocation:z.literal('unresolved'),payrollBoundaryAllocation:z.literal('unresolved')});
const origin=z.strictObject({layer:z.enum(['staff','group','workplace','organization']),rank:z.number().int().min(0).max(999999).nullable(),from:date,until:date})
 .refine(x=>x.from<x.until&&(x.layer==='group'||x.rank===null));
const origins=z.strictObject({regime:z.array(origin).min(1).max(32),weekStartsOn:z.array(origin).min(1).max(32),
 dailyLimitSeconds:z.array(origin).min(1).max(32),weeklyLimitSeconds:z.array(origin).min(1).max(32),
 special44Applicable:z.array(origin).min(1).max(32),nightWindow:z.array(origin).min(1).max(32),
 monthlyOvertimePeriod:z.array(origin).min(1).max(32),crossWeekAllocation:z.array(origin).min(1).max(32),payrollBoundaryAllocation:z.array(origin).min(1).max(32)});
// The evidence projection uses UTC with six fractional digits. Keep
// microseconds when checking the order of closely spaced approvals.
const instant = z.iso.datetime({ precision: 6 });
const detail=z.strictObject({...versionFields,registeredAt:instant,proposedAt:instant,confirmedAt:instant,summary,special44Applicable:z.boolean(),origins,expiresAt:time,workerLabel:label,officeLabel:label})
 .refine(x=>x.registeredAt<=x.proposedAt&&x.proposedAt<=x.confirmedAt&&
 x.effectiveFrom<x.effectiveUntil&&x.previousVersion!==x.version&&(!x.current||x.publishedHead)&&
 x.special44Applicable===(x.summary.weeklyLimitSeconds===158400)&&Object.values(x.origins).every(a=>a.every(r=>r.from<=x.effectiveFrom&&r.until>=x.effectiveUntil)));
export type RuleHistoryScope=z.output<typeof scope>;
export type RuleHistoryList=z.output<typeof list>;
export type RuleHistoryDetail=z.output<typeof detail>;
export type HistoryQuery=Readonly<{grantVersion:number;from:string;until:string;asOf:string|null;after:number|null}>;
export type RuleHistoryPorts=Readonly<{permitted():boolean;readWorkspace():Promise<unknown>;
 scopes(org:string,after:number|null):Promise<unknown>;versions(org:string,q:HistoryQuery):Promise<unknown>;
 version(org:string,grant:number,version:number):Promise<unknown>}>;
export const RULE_HISTORY_PATH='/app/attendance-v2/admin/rules/ordinary/history';
export const parsePositive=(x:unknown)=>typeof x==='string'&&/^[1-9]\d{0,15}$/u.test(x)?positive.safeParse(Number(x)).data:undefined;
export function parseJstAsOf(x:unknown){if(x===undefined||x==='')return null;
 if(typeof x!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/u.test(x)||!date.safeParse(x.slice(0,10)).success)return undefined;
 const candidate=x+':00+09:00';return time.safeParse(candidate).success&&Date.parse(candidate)<=Date.now()?candidate:undefined;}
export function parseHistoryQuery(q:Record<string,unknown>):HistoryQuery|null{
 const g=parsePositive(q.grant),from=date.safeParse(q.from),until=date.safeParse(q.until),asOf=parseJstAsOf(q.asOf),after=q.after===undefined?null:parsePositive(q.after);
 if(g===undefined||!from.success||!until.success||from.data>=until.data||asOf===undefined||after===undefined)return null;
 return {grantVersion:g,from:from.data,until:until.data,asOf,after};}
const live=(x:{expiresAt:string})=>Date.parse(x.expiresAt)>Date.now();
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
async function ws(p:RuleHistoryPorts){if(!p.permitted())return null;const w=workspaceSchema.safeParse(await p.readWorkspace());return w.success&&p.permitted()?w.data:null;}
async function readPinned<T>(p:RuleHistoryPorts,read:(org:string)=>Promise<T|null>,beforeFinal?:()=>Promise<unknown>){
 if(!p.permitted())return null;try{
 const w=await ws(p);if(!w)return null;const pin=pinWorkspace(w);
 const current=async()=>{const x=await ws(p);return x!==null&&pinWorkspace(x)===pin;};
 const a=await read(w.organizationId);if(a===null||!await current())return null;
 if(beforeFinal){await beforeFinal();if(!await current())return null;}
 const b=await read(w.organizationId);if(b===null||!same(a,b)||!await current()||!p.permitted())return null;
 return {workspace:pin,data:b};
 }catch{return null;}}
export async function readRuleHistoryScopes(p:RuleHistoryPorts,after:number|null=null,beforeFinal?:()=>Promise<unknown>){
 if(after!==null&&!positive.safeParse(after).success)return null;
 const r=await readPinned(p,async org=>{const x=scopePage.safeParse(await p.scopes(org,after));return x.success&&
 (after!==null||x.data.scopes.length>0)&&x.data.scopes.every(v=>live(v)&&(after===null||v.grantVersion>after))&&
 (after===null||x.data.next!==after)?x.data:null;},beforeFinal);
 return r&&r.data.scopes.every(live)?r:null;
}
export async function readOrdinaryRuleHistoryEntry(p:RuleHistoryPorts,beforeFinal?:()=>Promise<unknown>){
 const r=await readRuleHistoryScopes(p,null,beforeFinal);if(!r||!r.data.scopes.length)return null;
 const expiresAt=Math.min(...r.data.scopes.map(x=>Date.parse(x.expiresAt)));
 return expiresAt>Date.now()?{workspace:r.workspace,expiresAt}:null;
}
export async function readRuleHistoryList(p:RuleHistoryPorts,q:HistoryQuery){
 const parsed=z.strictObject({grantVersion:positive,from:date,until:date,asOf:time.nullable(),after:positive.nullable()}).safeParse(q);
 if(!parsed.success||q.from>=q.until||q.asOf!==null&&Date.parse(q.asOf)>Date.now())return null;
 const r=await readPinned(p,async org=>{const x=list.safeParse(await p.versions(org,q));return x.success&&live(x.data)&&
 x.data.scopeFrom<=q.from&&x.data.scopeUntil>=q.until&&((x.data.asOf===null&&q.asOf===null)||(x.data.asOf!==null&&q.asOf!==null&&Date.parse(x.data.asOf)===Date.parse(q.asOf)))&&
 x.data.versions.every(v=>v.effectiveFrom<q.until&&v.effectiveUntil>q.from&&(q.after===null||v.version<q.after))&&(q.after===null||x.data.next!==q.after)?x.data:null;});
 return r&&live(r.data)?r:null;
}
export async function readRuleHistoryVersion(p:RuleHistoryPorts,grant:number,requested:number){
 if(!positive.safeParse(grant).success||!positive.safeParse(requested).success)return null;
 const r=await readPinned(p,async org=>{const x=detail.safeParse(await p.version(org,grant,requested));return x.success&&x.data.version===requested&&live(x.data)?x.data:null;});
 return r&&live(r.data)?r:null;
}
