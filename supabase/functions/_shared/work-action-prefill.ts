// Pure shared Web/Edge candidate schema. This is input only and not an event
// or an idempotency key; formal validation still lives in the existing RPC.
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const id=(x:unknown):x is string=>typeof x==='string'&&uuid.test(x);
const date=(x:unknown):x is string=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&
 x>='1001-01-01'&&x<='9998-12-31'&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
const seconds=(x:unknown):x is number=>typeof x==='number'&&Number.isInteger(x)&&x>=0&&x<=86400;
type Base={kind:'care-record-work-action-v1';organization_id:string;staff_id:string;day:string;previous_id:string|null};
export type ManualPrefill=Base&{action:'manual';work_kind:'work'|'break'|'subtract';start:number;end:number;reason:string};
export type LeavePrefill=Base&{action:'leave';leave_id:string|null;unit:'day'|'am'|'pm'|'hour';start:number|null;end:number|null;reason:string};
export type WorkActionPrefill=ManualPrefill|LeavePrefill;
const base=['kind','organization_id','staff_id','day','previous_id','action'];
const keyset=(x:Record<string,unknown>,keys:string[])=>Object.keys(x).sort().join(',')===[...keys].sort().join(',');
export function parseWorkActionPrefill(value:unknown):WorkActionPrefill|null{
 if(!value||typeof value!=='object'||Array.isArray(value))return null;
 const v=value as Record<string,unknown>;
 if(v.kind!=='care-record-work-action-v1'||!id(v.organization_id)||!id(v.staff_id)||!date(v.day)
   ||!(v.previous_id===null||id(v.previous_id))||typeof v.reason!=='string'||v.reason.length>500)return null;
 const common={kind:v.kind as Base['kind'],organization_id:v.organization_id.toLowerCase(),staff_id:v.staff_id.toLowerCase(),
   day:v.day,previous_id:v.previous_id?.toLowerCase()??null};
 if(v.action==='manual'){
   if(!keyset(v,[...base,'work_kind','start','end','reason'])||
     !(v.work_kind==='work'||v.work_kind==='break'||v.work_kind==='subtract')||!seconds(v.start)||!seconds(v.end)||v.start>=v.end||!v.reason.trim())return null;
   return {...common,action:'manual',work_kind:v.work_kind,start:v.start,end:v.end,reason:v.reason.trim()};
 }
 if(v.action==='leave'){
   if(!keyset(v,[...base,'leave_id','unit','start','end','reason'])||!(v.leave_id===null||id(v.leave_id))||
     !(v.unit==='day'||v.unit==='am'||v.unit==='pm'||v.unit==='hour')||
     (v.unit==='hour'?!(seconds(v.start)&&seconds(v.end)&&v.start<v.end&&(v.end-v.start)%3600===0):v.start!==null||v.end!==null)
     ||(v.previous_id!==null&&!v.reason.trim())||(v.previous_id===null&&v.reason!==''))return null;
   return {...common,action:'leave',leave_id:v.leave_id?.toLowerCase()??null,unit:v.unit,start:v.start as number|null,end:v.end as number|null,reason:v.reason.trim()};
 }
 return null;
}
