import type { WorkMutation } from './contract';

// Only opaque IDs and existing operation coordinates, never form inputs.
export type ReceiptCoordinate =
 | { organization_id:string; staff_id:string; request_id:string; scope:'own'|'admin'; operation:'event'; day:string }
 | { organization_id:string; staff_id:string; request_id:string; scope:'own'|'admin'; operation:'internal'; record_id:string }
 | { organization_id:string; staff_id:string; request_id:string; scope:'own'|'admin'; operation:'internal_create' }
 | { organization_id:string; staff_id:string; request_id:string; scope:'admin'; operation:'close'; start:string; end:string };

export function workReceiptCoordinate(org:string,m:WorkMutation):ReceiptCoordinate|undefined{
 if(m.operation==='event'&&(!('kind' in m.command)||['work','break','subtract','leave'].includes(m.command.kind)))return {organization_id:org,staff_id:m.staff,request_id:m.request,scope:m.employee?'own':'admin',operation:'event',day:m.date};
 if(m.operation==='internal')return {organization_id:org,staff_id:m.staff,request_id:m.request,
   scope:m.command.verb==='resubmit'?'own':'admin',operation:'internal',record_id:m.record};
 if(m.operation==='close')return {organization_id:org,staff_id:m.staff,request_id:m.request,scope:'admin',operation:'close',start:m.start,end:m.end};
 return undefined;
}
