import { z } from 'npm:zod@^4.3.6';
import { readClientRecordForm } from './mcp-client-record-form.ts';
import { makeRecordPrefill } from './record-prefill-candidate.ts';
import { recordWorkflowGuidance } from './mcp-record-workflow.ts';

export const recordPrefillInput = z.object({
  organization_id:z.uuid(),client_id:z.uuid(),record_id:z.uuid().nullable().default(null),
  expected_version:z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).default(0),
  target_shift_id:z.uuid().nullable().optional(),target_segment_id:z.uuid().nullable().optional(),
  answers:z.record(z.string().max(255),z.unknown()),
  meta:z.strictObject({
    start_at:z.iso.datetime({offset:true}).optional(),end_at:z.iso.datetime({offset:true}).optional(),
    service_time_hours:z.number().nonnegative().optional(),travel_time_hours:z.number().nonnegative().optional(),
    actual_service_type_id:z.uuid().nullable().optional(),
    actual_staffs:z.array(z.strictObject({staff_id:z.uuid(),staff_role_id:z.uuid().nullable()})).min(1).max(50).optional(),
    travel_expenses:z.array(z.strictObject({staff_id:z.uuid(),method:z.enum(['car','public_transport','other','none']),amount_yen:z.number().int().min(0).max(100000).nullable()})).min(1).max(50).optional(),
  }).optional(),
});
type Rpc=(name:string,args:Record<string,unknown>)=>PromiseLike<{data:unknown;error:unknown}>;
export async function prepareRecordPrefill(input:z.infer<typeof recordPrefillInput>, appOrigin:string|undefined, rpc:Rpc){
  try {
    const organization_id=input.organization_id.toLowerCase(),client_id=input.client_id.toLowerCase(),record_id=input.record_id?.toLowerCase()??null;
    const {expected_version,answers,meta}=input;
    const target_shift_id=input.target_shift_id?.toLowerCase()??null,target_segment_id=input.target_segment_id?.toLowerCase()??null;
    if((record_id&&(target_shift_id||target_segment_id))||(target_segment_id&&!target_shift_id))throw new Error();
    const form=await readClientRecordForm(client_id,appOrigin,()=>rpc('get_mcp_record_form',{p_org:organization_id,p_client:client_id}));
    let status='new',web_url=form.web_url;
    if(record_id){
      const {data,error}=await rpc('get_mcp_record',{p_organization_id:organization_id,p_record_id:record_id});
      const record=z.object({id:z.guid(),client_id:z.guid(),status:z.enum(['draft','pending','remanded']),current_version:z.number().int().nonnegative()}).safeParse(data);
      if(error||!record.success||record.data.id!==record_id||record.data.client_id!==client_id||record.data.current_version!==expected_version)throw new Error();
      status=record.data.status;
      web_url=recordWorkflowGuidance(record.data,record_id,appOrigin)?.web_url??null;
    }else if(expected_version!==0)throw new Error();
    if(target_shift_id){
      const {data,error}=await rpc('get_mcp_shift',{p_organization_id:organization_id,p_shift_id:target_shift_id});
      const detail=z.object({id:z.guid(),organization_id:z.guid(),client_id:z.guid(),status:z.string().nullable(),segments:z.array(z.object({id:z.guid()}))}).safeParse(data);
      if(error||!detail.success||detail.data.id!==target_shift_id||detail.data.organization_id!==organization_id||detail.data.client_id!==client_id||detail.data.status==='cancelled'||
        (detail.data.segments.length>0?!target_segment_id||!detail.data.segments.some(s=>s.id===target_segment_id):!!target_segment_id))throw new Error();
    }
    const candidate=makeRecordPrefill({organization_id,client_id,record_id,expected_version,status,...(target_shift_id?{target_shift_id,target_segment_id}:{})},form.form,answers,Date.now(),meta);
    if(web_url){const target=new URL(web_url);target.searchParams.set('mcpPrefill','1');if(target_shift_id)target.searchParams.set('shiftId',target_shift_id);if(target_segment_id)target.searchParams.set('segmentId',target_segment_id);web_url=target.href;}
    const output={status:'candidate_only',candidate,web_url,message:'未保存の入力候補です。対象のCareRecord記録画面を開き、入力候補JSONへ candidate オブジェクトのみ（またはこのJSON全体）をコピーして貼り付け、確認・反映してください。日時・担当者・区間・交通費の候補はWebで現在の選択肢と照合し、通常の下書き保存または送信を行ってください。候補の返却だけでは記録は保存されていません。'};
    return {structuredContent:output,content:[{type:'text' as const,text:JSON.stringify(output)}]};
  }catch{throw new Error('入力候補を作成できません。対象・現在の版・フォーム・回答値を確認してください。');}
}
