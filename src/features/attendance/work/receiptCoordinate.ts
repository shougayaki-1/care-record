import type { WorkEvent, WorkMutation } from './contract';

// Only opaque IDs and existing operation coordinates, never form inputs.
export type ReceiptCoordinate =
 | { organization_id:string; staff_id:string; request_id:string; scope:'own'|'admin'; operation:'event'; day:string }
 | { organization_id:string; staff_id:string; request_id:string; scope:'own'|'admin'; operation:'internal'; record_id:string }
 | { organization_id:string; staff_id:string; request_id:string; scope:'own'|'admin'; operation:'internal_create' }
 | { organization_id:string; staff_id:string; request_id:string; scope:'admin'; operation:'close'; start:string; end:string };

export function workReceiptCoordinate(org:string,m:WorkMutation,eventKind?:WorkEvent['kind']):ReceiptCoordinate|undefined{
 // Decision commands omit kind on the wire. The selected canonical history
 // row supplies it separately for display only; unknown is not eligible.
 if(m.operation==='event'&&['work','break','subtract','leave'].includes(
  (m.command.verb==='submit'&&'kind' in m.command?m.command.kind:
   m.command.verb==='resubmit'&&'kind' in m.command&&eventKind!==m.command.kind?undefined:eventKind)??''))return {organization_id:org,staff_id:m.staff,request_id:m.request,scope:m.employee?'own':'admin',operation:'event',day:m.date};
 if(m.operation==='internal')return {organization_id:org,staff_id:m.staff,request_id:m.request,
   scope:m.command.verb==='resubmit'?'own':'admin',operation:'internal',record_id:m.record};
 if(m.operation==='close')return {organization_id:org,staff_id:m.staff,request_id:m.request,scope:'admin',operation:'close',start:m.start,end:m.end};
 return undefined;
}
