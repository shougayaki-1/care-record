// Limited, non-saving interchange format for a reviewed hourly-base-value
// candidate. No form write, current settings lookup or approval in this module.
export type HourlyRatePrefill={
  kind:'hourly_rate_candidate_v1'|'hourly_rate_candidate_v2';
  organization_id:string;staff_id:string;contract_id:string;expected_term_id:string;
  effective_on:string;current_base_yen:string|null;candidate_base_yen:string;
  document_id:string;document_version:string;clauses:string[];
};
type Context={
  organizationId:string;staffId:string;contractId:string;termId:string;active:boolean;
  unit:string;currentBase:string|null;from:string;effectiveUntil:string|null;
};
const id=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);
const ref=(v:unknown):v is string=>typeof v==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(v);
const whole=(v:unknown):v is string=>typeof v==='string'&&/^[1-9][0-9]{0,7}$/.test(v);
const date=(v:unknown):v is string=>{
 if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||v.startsWith('0000'))return false;
 const d=new Date(v+'T00:00:00Z');return Number.isFinite(d.valueOf())&&d.toISOString().slice(0,10)===v;
};
const keys=['kind','organization_id','staff_id','contract_id','expected_term_id','effective_on','current_base_yen',
 'candidate_base_yen','document_id','document_version','clauses'].sort().join(',');
export function parseHourlyRatePrefill(raw:unknown):HourlyRatePrefill|null{
 if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).sort().join(',')!==keys)return null;
 const o=raw as Record<string,unknown>;
 if((o.kind!=='hourly_rate_candidate_v1'&&o.kind!=='hourly_rate_candidate_v2')||!id(o.organization_id)||!id(o.staff_id)||!id(o.contract_id)||!id(o.expected_term_id)
  ||!date(o.effective_on)||(o.kind==='hourly_rate_candidate_v1'?!whole(o.current_base_yen):o.current_base_yen!==null)||!whole(o.candidate_base_yen)||o.current_base_yen===o.candidate_base_yen
  ||!ref(o.document_id)||!ref(o.document_version)||!Array.isArray(o.clauses)||o.clauses.length<1||o.clauses.length>5
  ||!o.clauses.every(ref)||new Set(o.clauses).size!==o.clauses.length)return null;
 // Keep provenance bounded so it fits the normal formal reason field.
 const out=o as HourlyRatePrefill;
 return prefillReason(out).length<=250?out:null;
}
export function prefillReason(value:HourlyRatePrefill){
 return '規程比較候補：'+value.document_id+'／'+value.document_version+'／'+value.clauses.join('・');
}
export function parseHourlyRatePrefillText(text:string){
 if(text.length>4096)return null;
 try{return parseHourlyRatePrefill(JSON.parse(text));}catch{return null;}
}
export function matchesHourlyRatePrefill(value:HourlyRatePrefill,current:Context){
 return current.active&&current.unit==='hour'&&current.currentBase!==null
  && /^\d+(?:\.0+)?$/.test(current.currentBase)&&(value.kind==='hourly_rate_candidate_v2'?Number(current.currentBase)!==Number(value.candidate_base_yen):Number(current.currentBase)===Number(value.current_base_yen))
  && value.organization_id.toLowerCase()===current.organizationId.toLowerCase()
  && value.staff_id.toLowerCase()===current.staffId.toLowerCase()
  && value.contract_id.toLowerCase()===current.contractId.toLowerCase()
  && value.expected_term_id.toLowerCase()===current.termId.toLowerCase()
  && value.effective_on>=current.from
  && (!current.effectiveUntil||value.effective_on<current.effectiveUntil);
}
