// #852: a user-mediated, unsaved ordinary-form handoff. No authorization
// comes from this JSON; the loaded Web context and normal save enforce it.
type Value = string|number|boolean|string[];
type Field = {id:string;label:string;type:string;required?:boolean;options?:string;hasDetail?:boolean;detailMode?:string;detailLabel?:string};
type Scope = {organization_id:string;client_id:string;record_id:string|null;expected_version:number;status:string};
export type RecordPrefill = Scope & {format:'care-record-prefill-v1';expires_at:string;schema:string;answers:Record<string,Value>};
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const validVersion=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
const isObject=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const fixed=new Set(['service_time','travel_time','round_trip_distance_km','travel_cost_yen','travel_expenses','_helpers','__proto__','constructor','prototype','start_at','end_at','client_id','staff_id','helper_id','shift_id','segment_id','status','current_version']);
const options=(str?:string)=>(str??'').split(',').map(v=>v.trim()).filter(Boolean);
export function ordinaryFormSignature(fields:Field[]) {
  return JSON.stringify(fields.filter(f=>!fixed.has(f.id)).map(f=>[f.id,f.label,f.type,!!f.required,f.options??'',!!f.hasDetail,f.detailMode??'conditional',f.detailLabel??'']));
}
function validFieldValue(f:Field,v:unknown):v is Value {
  const opts=options(f.options);
  switch(f.type){
    case 'text':return typeof v==='string'&&v.length<=10000;
    case 'time':return typeof v==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v);
    case 'number':return typeof v==='number'&&Number.isFinite(v);
    case 'checkbox':return typeof v==='boolean';
    case 'select':return typeof v==='string'&&opts.includes(v);
    case 'multicheckbox':return Array.isArray(v)&&v.length<=100&&v.every(a=>typeof a==='string'&&opts.includes(a))&&new Set(v).size===v.length;
    default:return false;
  }
}
export function checkOrdinaryPrefillAnswers(raw:unknown,fields:Field[]):Record<string,Value> {
  if(!isObject(raw)||!Object.keys(raw).length||Object.keys(raw).length>200||JSON.stringify(raw).length>100000)throw new Error('候補の入力項目を確認してください。');
  const byId=new Map(fields.filter(f=>!fixed.has(f.id)&&f.type!=='section').map(f=>[f.id,f]));
  const entries=Object.entries(raw).map(([k,v]):[string,Value]=>{
    if(fixed.has(k))throw new Error('固定項目は通常の記録画面で入力してください。');
    const f=byId.get(k);
    if(f&&validFieldValue(f,v))return [k,v];
    const detail=k.endsWith('_detail')?byId.get(k.slice(0,-7)):undefined;
    if(!f&&detail?.hasDetail&&typeof v==='string'&&v.length<=10000){
      const base=raw[detail.id];
      const visible=detail.detailMode==='always'||base===true||(Array.isArray(base)?base:[base]).some(a=>typeof a==='string'&&a.includes('他'));
      if(visible)return [k,v];
    }
    throw new Error('現在のフォームに存在しない項目または回答型があります。');
  });
  return Object.fromEntries(entries);
}
function validScope(s:Record<string,unknown>):s is Scope & Record<string,unknown> {
  return uuid(s.organization_id)&&uuid(s.client_id)&&(s.record_id===null||uuid(s.record_id))&&validVersion(s.expected_version)
    && (s.record_id===null?s.expected_version===0&&s.status==='new':['draft','pending','remanded'].includes(String(s.status)));
}
export function makeRecordPrefill(scope:Scope, fields:Field[],raw:unknown, now=Date.now()):RecordPrefill {
  if(!validScope(scope))throw new Error('対象記録と版を確認してください。');
  const schema=ordinaryFormSignature(fields);
  if(schema.length>100000)throw new Error('現在のフォームが大きすぎます。');
  return {format:'care-record-prefill-v1',...scope,expires_at:new Date(now+10*60*1000).toISOString(),schema,answers:checkOrdinaryPrefillAnswers(raw,fields)};
}
export function readRecordPrefill(raw:unknown,scope:Scope,fields:Field[],now=Date.now()):RecordPrefill {
  if(!isObject(raw)||!Object.keys(raw).every(k=>['format','organization_id','client_id','record_id','expected_version','status','expires_at','schema','answers'].includes(k))
    ||raw.format!=='care-record-prefill-v1'||!validScope(raw)||!validScope(scope))throw new Error('候補の形式を確認してください。');
  for(const k of ['organization_id','client_id','record_id','expected_version','status'] as const)if(raw[k]!==scope[k])throw new Error('候補の対象・状態・版が現在の記録と一致しません。');
  const expires=typeof raw.expires_at==='string'?Date.parse(raw.expires_at):NaN;
  if(!Number.isFinite(expires)||expires<=now||expires>now+10*60*1000)throw new Error('候補の期限を確認してください。');
  if(raw.schema!==ordinaryFormSignature(fields))throw new Error('フォームが変更されました。現在のフォームに合わせた候補を作り直してください。');
  return {...scope,format:'care-record-prefill-v1',schema:raw.schema,expires_at:raw.expires_at as string,answers:checkOrdinaryPrefillAnswers(raw.answers,fields)};
}
