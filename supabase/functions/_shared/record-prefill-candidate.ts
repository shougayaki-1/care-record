// #852: a user-mediated, unsaved ordinary-form handoff. No authorization
// comes from this JSON; the loaded Web context and normal save enforce it.
type Value = string|number|boolean|string[];
type Field = {id:string;label:string;type:string;required?:boolean;options?:string;hasDetail?:boolean;detailMode?:string;detailLabel?:string};
type Scope = {organization_id:string;client_id:string;record_id:string|null;expected_version:number;status:string;target_shift_id?:string|null;target_segment_id?:string|null};
export type RecordPrefillMeta={
  start_at?:string; end_at?:string;
  service_time_hours?:number; travel_time_hours?:number;
  actual_service_type_id?:string|null;
  actual_staffs?:Array<{staff_id:string;staff_role_id:string|null}>;
  travel_expenses?:Array<{staff_id:string;method:'car'|'public_transport'|'other'|'none';amount_yen:number|null}>;
};
export type RecordPrefill = Scope & {format:'care-record-prefill-v1';expires_at:string;schema:string;answers:Record<string,Value>;meta?:RecordPrefillMeta};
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
export function checkOrdinaryPrefillAnswers(raw:unknown,fields:Field[],allowEmpty=false):Record<string,Value> {
  if(!isObject(raw)||(!allowEmpty&&!Object.keys(raw).length)||Object.keys(raw).length>200||JSON.stringify(raw).length>100000)throw new Error('候補の入力項目を確認してください。');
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
// Only actual Web controls and minute-precision timestamps; no inferred
// names, totals, author, organization, record state or approval instructions.
function checkMeta(raw:unknown):RecordPrefillMeta|undefined{
  if(raw===undefined)return undefined;
  if(!isObject(raw)||!Object.keys(raw).length||!Object.keys(raw).every(k=>['start_at','end_at','service_time_hours','travel_time_hours','actual_service_type_id','actual_staffs','travel_expenses'].includes(k)))throw new Error('固定入力候補の形式が不正です。');
  const out:RecordPrefillMeta={};
  const iso=(v:unknown):v is string=>{
    if(typeof v!=='string')return false;
    const match=/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::00(?:\.0+)?)?(?:Z|[+-](\d{2}):(\d{2}))$/.exec(v);
    if(!match||!Number.isFinite(Date.parse(v)))return false;
    const [,ys,ms,ds,hs,mins,offh,offm]=match;
    const y=Number(ys),m=Number(ms),d=Number(ds);
    const days=[31,y%4===0&&(y%100!==0||y%400===0)?29:28,31,30,31,30,31,31,30,31,30,31];
    return m>=1&&m<=12&&d>=1&&d<=days[m-1]&&Number(hs)<24&&Number(mins)<60&&Number(offh??0)<24&&Number(offm??0)<60;
  };
  if('start_at' in raw || 'end_at' in raw){
    if(!iso(raw.start_at)||!iso(raw.end_at)||Date.parse(raw.end_at)<=Date.parse(raw.start_at))throw new Error('開始・終了の日時とタイムゾーンを確認してください。');
    out.start_at=raw.start_at;out.end_at=raw.end_at;
  }
  for(const key of ['service_time_hours','travel_time_hours'] as const)if(key in raw){
    const value=raw[key];if(typeof value!=='number'||!Number.isFinite(value)||value<0)throw new Error('時間は0以上の数値で入力してください。');out[key]=value;
  }
  if('actual_service_type_id' in raw){
    if(raw.actual_service_type_id!==null&&!uuid(raw.actual_service_type_id))throw new Error('サービス種別IDを確認してください。');
    out.actual_service_type_id=raw.actual_service_type_id===null?null:raw.actual_service_type_id.toLowerCase();
  }
  if('actual_staffs' in raw){
    if(!Array.isArray(raw.actual_staffs)||!raw.actual_staffs.length||raw.actual_staffs.length>50)throw new Error('対象スタッフをIDで確認してください。');
    out.actual_staffs=raw.actual_staffs.map(row=>{
      if(!isObject(row)||!Object.keys(row).every(k=>['staff_id','staff_role_id'].includes(k))||!uuid(row.staff_id)||!(row.staff_role_id===null||uuid(row.staff_role_id)))throw new Error('実績担当・役割IDを確認してください。');
      return {staff_id:row.staff_id.toLowerCase(),staff_role_id:row.staff_role_id===null?null:row.staff_role_id.toLowerCase()};
    });
    if(new Set(out.actual_staffs.map(s=>s.staff_id)).size!==out.actual_staffs.length)throw new Error('担当スタッフが重複しています。');
  }
  if('travel_expenses' in raw){
    if(!Array.isArray(raw.travel_expenses)||!raw.travel_expenses.length||raw.travel_expenses.length>50)throw new Error('交通費の対象を確認してください。');
    out.travel_expenses=raw.travel_expenses.map(row=>{
      if(!isObject(row)||!Object.keys(row).every(k=>['staff_id','method','amount_yen'].includes(k))||!uuid(row.staff_id)||!['car','public_transport','other','none'].includes(String(row.method))||
        !(row.amount_yen===null||(typeof row.amount_yen==='number'&&Number.isInteger(row.amount_yen)&&row.amount_yen>=0&&row.amount_yen<=100000))||(row.method==='none'&&row.amount_yen!==0))throw new Error('スタッフ別交通費を確認してください。');
      return {staff_id:row.staff_id.toLowerCase(),method:row.method as NonNullable<RecordPrefillMeta['travel_expenses']>[number]['method'],amount_yen:row.amount_yen as number|null};
    });
    if(new Set(out.travel_expenses.map(s=>s.staff_id)).size!==out.travel_expenses.length)throw new Error('交通費の担当スタッフが重複しています。');
  }
  return out;
}
function validScope(s:Record<string,unknown>):s is Scope & Record<string,unknown> {
  return uuid(s.organization_id)&&uuid(s.client_id)&&(s.record_id===null||uuid(s.record_id))&&validVersion(s.expected_version)
    && (s.record_id===null?s.expected_version===0&&s.status==='new':['draft','pending','remanded'].includes(String(s.status)))
    && (s.target_shift_id==null||uuid(s.target_shift_id))&&(s.target_segment_id==null||uuid(s.target_segment_id))
    && (!s.target_segment_id||!!s.target_shift_id)&&(!s.record_id||(!s.target_shift_id&&!s.target_segment_id));
}
export function makeRecordPrefill(scope:Scope, fields:Field[],raw:unknown, now=Date.now(),rawMeta?:unknown):RecordPrefill {
  if(!validScope(scope))throw new Error('対象記録と版を確認してください。');
  const schema=ordinaryFormSignature(fields);
  if(schema.length>100000)throw new Error('現在のフォームが大きすぎます。');
  const meta=checkMeta(rawMeta);
  return {format:'care-record-prefill-v1',...scope,expires_at:new Date(now+10*60*1000).toISOString(),schema,answers:checkOrdinaryPrefillAnswers(raw,fields,!!meta),...(meta?{meta}:{})};
}
export function readRecordPrefill(raw:unknown,scope:Scope,fields:Field[],now=Date.now()):RecordPrefill {
  if(!isObject(raw)||!Object.keys(raw).every(k=>['format','organization_id','client_id','record_id','expected_version','status','target_shift_id','target_segment_id','expires_at','schema','answers','meta'].includes(k))
    ||raw.format!=='care-record-prefill-v1'||!validScope(raw)||!validScope(scope))throw new Error('候補の形式を確認してください。');
  for(const k of ['organization_id','client_id','record_id','expected_version','status','target_shift_id','target_segment_id'] as const)if((raw[k]??null)!==(scope[k]??null))throw new Error('候補の対象・状態・版・区間が現在の記録と一致しません。');
  const expires=typeof raw.expires_at==='string'?Date.parse(raw.expires_at):NaN;
  if(!Number.isFinite(expires)||expires<=now||expires>now+10*60*1000)throw new Error('候補の期限を確認してください。');
  if(raw.schema!==ordinaryFormSignature(fields))throw new Error('フォームが変更されました。現在のフォームに合わせた候補を作り直してください。');
  const meta=checkMeta(raw.meta);
  return {...scope,format:'care-record-prefill-v1',schema:raw.schema,expires_at:raw.expires_at as string,answers:checkOrdinaryPrefillAnswers(raw.answers,fields,!!meta),...(meta?{meta}:{})};
}
