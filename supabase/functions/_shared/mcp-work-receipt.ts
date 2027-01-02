import { z } from 'npm:zod@^4.3.6';

const base={organization_id:z.uuid(),staff_id:z.uuid(),request_id:z.uuid(),scope:z.enum(['own','admin'])};
export const workReceiptSelector=z.discriminatedUnion('operation',[
 z.strictObject({...base,operation:z.literal('event'),day:z.iso.date()}),
 z.strictObject({...base,operation:z.literal('internal'),record_id:z.uuid()}),
 z.strictObject({...base,operation:z.literal('internal_create')}),
 z.strictObject({...base,scope:z.literal('admin'),operation:z.literal('close'),start:z.iso.date(),end:z.iso.date()}),
]);
type Input=z.output<typeof workReceiptSelector>;
const states=z.enum(['pending','confirmed','remanded','cancelled']);
const internalStates=z.enum(['pending','approved','remanded']);
const response=z.discriminatedUnion('operation',[
 z.strictObject({operation:z.literal('event'),scope:base.scope,staff_id:z.guid(),request_id:z.guid(),
   resource_id:z.guid(),day:z.iso.date(),event_kind:z.enum(['work','break','subtract','leave']),receipt_state:states,current_state:states,current_resource_id:z.guid(),current:z.boolean()}),
 z.strictObject({operation:z.literal('internal'),scope:base.scope,staff_id:z.guid(),request_id:z.guid(),
   resource_id:z.guid(),record_id:z.guid(),receipt_state:internalStates,current_state:internalStates,current:z.boolean()}),
 z.strictObject({operation:z.literal('internal_create'),scope:base.scope,staff_id:z.guid(),request_id:z.guid(),
   resource_id:z.guid(),receipt_state:z.literal('created'),current_state:internalStates,current:z.literal(true)}),
 z.strictObject({operation:z.literal('close'),scope:z.literal('admin'),staff_id:z.guid(),request_id:z.guid(),
   resource_id:z.guid(),start:z.iso.date(),end:z.iso.date(),receipt_state:z.literal('sealed'),current_state:z.enum(['sealed','stale']),current:z.boolean()}),
]);
type Args={p_org:string;p_staff:string;p_request:string;p_scope:string;p_operation:string;p_day:string|null;p_record:string|null;p_start:string|null;p_end:string|null};
export async function readWorkReceipt(input:Input,rpc:(args:Args)=>PromiseLike<{data:unknown;error:unknown}>){
 const unavailable={state:'unavailable',message:'受付ID・対象・現在の権限・照会許可を確認できません。未実行とは断定できません。再送せず正規画面で結果を確認してください。'};
 try{
   const v=workReceiptSelector.parse(input);
   const args:Args={p_org:v.organization_id,p_staff:v.staff_id,p_request:v.request_id,p_scope:v.scope,p_operation:v.operation,
     p_day:v.operation==='event'?v.day:null,p_record:v.operation==='internal'?v.record_id:null,
     p_start:v.operation==='close'?v.start:null,p_end:v.operation==='close'?v.end:null};
   if(v.operation==='close'&&(!(v.start<v.end)||(Date.parse(v.end)-Date.parse(v.start))/86_400_000>62))return unavailable;
   const r=await rpc(args);
   const parsed=response.safeParse(r.data);
   if(r.error||!parsed.success)return unavailable;
   const d=parsed.data;
   if(d.operation!==v.operation||d.scope!==v.scope||d.staff_id.toLowerCase()!==v.staff_id.toLowerCase()||
     d.request_id.toLowerCase()!==v.request_id.toLowerCase())return unavailable;
   if(v.operation==='event'&&d.operation==='event'&&(d.day!==v.day||(d.current!==(d.resource_id.toLowerCase()===d.current_resource_id.toLowerCase())||d.current&&d.receipt_state!==d.current_state)))return unavailable;
   if(v.operation==='internal'&&d.operation==='internal'&&(d.record_id.toLowerCase()!==v.record_id.toLowerCase()||
     d.current&&d.receipt_state!==d.current_state))return unavailable;
   if(v.operation==='close'&&d.operation==='close'&&(d.start!==v.start||d.end!==v.end||d.current!==(d.current_state==='sealed')))return unavailable;
   return {state:'receipt_found',...d,message:'指定の正式処理受付が存在します。受付時と現在の状態を区別してください。現在の実績・給与金額や別の処理の成功は保証しません。'};
 }catch{return unavailable;}
}
