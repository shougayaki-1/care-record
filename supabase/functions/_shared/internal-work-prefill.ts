// Shared Web/Edge candidate contract: no persistence, no formal action, no
// DateTime-local truncation (timestamps must be exactly minute-aligned).
export const internalWorkPrefillTypes=['meeting','training','office','recording','other'] as const;
type WorkType=typeof internalWorkPrefillTypes[number];
export type InternalWorkPrefill={
 kind:'care-record-internal-work-v1'; organization_id:string; staff_id:string; title:string;
 work_type:WorkType; start_at:string; end_at:string; work_hours:number; note:string;
};
const keys=['end_at','kind','note','organization_id','staff_id','start_at','title','work_hours','work_type'];
const id=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function isMinuteInstant(value:unknown):value is string{
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:00(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/.test(value))return false;
 const instant=Date.parse(value),d=Date.parse(value.slice(0,10)+'T00:00:00Z');
 return Number.isFinite(instant)&&Number.isFinite(d)&&new Date(d).toISOString().slice(0,10)===value.slice(0,10)
   &&value.slice(0,4)>='1001'&&value.slice(0,4)<='9998';
}
export function parseInternalWorkPrefill(raw:unknown):InternalWorkPrefill|null{
 if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).sort().join(',')!==keys.join(','))return null;
 const v=raw as Record<string,unknown>;
 if(v.kind!=='care-record-internal-work-v1'||typeof v.organization_id!=='string'||!id.test(v.organization_id)
  ||typeof v.staff_id!=='string'||!id.test(v.staff_id)||typeof v.title!=='string'||!v.title.trim()||v.title.trim().length>100
  ||typeof v.work_type!=='string'||!internalWorkPrefillTypes.includes(v.work_type as WorkType)
  ||!isMinuteInstant(v.start_at)||!isMinuteInstant(v.end_at)||Date.parse(v.end_at)<=Date.parse(v.start_at)
  ||typeof v.work_hours!=='number'||!Number.isFinite(v.work_hours)||v.work_hours<=0||v.work_hours>24
  ||typeof v.note!=='string'||v.note.length>500)return null;
 return {kind:'care-record-internal-work-v1',organization_id:v.organization_id.toLowerCase(),staff_id:v.staff_id.toLowerCase(),
  title:v.title.trim(),work_type:v.work_type as WorkType,start_at:v.start_at,end_at:v.end_at,work_hours:v.work_hours,note:v.note.trim()};
}
