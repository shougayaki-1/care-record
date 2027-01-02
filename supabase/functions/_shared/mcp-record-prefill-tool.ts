import { z } from 'npm:zod@^4.3.6';
import { readClientRecordForm } from './mcp-client-record-form.ts';
import { makeRecordPrefill } from './record-prefill-candidate.ts';
import { recordWorkflowGuidance } from './mcp-record-workflow.ts';

export const recordPrefillInput = z.object({
  organization_id:z.uuid(),client_id:z.uuid(),record_id:z.uuid().nullable().default(null),
  expected_version:z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).default(0),
  answers:z.record(z.string().max(255),z.unknown()),
});
type Rpc=(name:string,args:Record<string,unknown>)=>PromiseLike<{data:unknown;error:unknown}>;
export async function prepareRecordPrefill(input:z.infer<typeof recordPrefillInput>, appOrigin:string|undefined, rpc:Rpc){
  try {
    const organization_id=input.organization_id.toLowerCase(),client_id=input.client_id.toLowerCase(),record_id=input.record_id?.toLowerCase()??null;
    const {expected_version,answers}=input;
    const form=await readClientRecordForm(client_id,appOrigin,()=>rpc('get_mcp_record_form',{p_org:organization_id,p_client:client_id}));
    let status='new',web_url=form.web_url;
    if(record_id){
      const {data,error}=await rpc('get_mcp_record',{p_organization_id:organization_id,p_record_id:record_id});
      const record=z.object({id:z.guid(),client_id:z.guid(),status:z.enum(['draft','pending','remanded']),current_version:z.number().int().nonnegative()}).safeParse(data);
      if(error||!record.success||record.data.id!==record_id||record.data.client_id!==client_id||record.data.current_version!==expected_version)throw new Error();
      status=record.data.status;
      web_url=recordWorkflowGuidance(record.data,record_id,appOrigin)?.web_url??null;
    }else if(expected_version!==0)throw new Error();
    const candidate=makeRecordPrefill({organization_id,client_id,record_id,expected_version,status},form.form,answers);
    if(web_url){const target=new URL(web_url);target.searchParams.set('mcpPrefill','1');web_url=target.href;}
    const output={status:'candidate_only',candidate,web_url,message:'未保存の入力候補です。対象のCareRecord記録画面を開き、入力候補JSONへ候補を貼り付けて確認・反映してください。その後に日時・担当者・区間・交通費などを確認し、通常の下書き保存または送信を行ってください。候補の返却だけでは記録は保存されていません。'};
    return {structuredContent:output,content:[{type:'text' as const,text:JSON.stringify(output)}]};
  }catch{throw new Error('入力候補を作成できません。対象・現在の版・フォーム・回答値を確認してください。');}
}
