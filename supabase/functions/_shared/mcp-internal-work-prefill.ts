import { z } from 'npm:zod@^4.3.6';
import { internalWorkPrefillTypes, parseInternalWorkPrefill } from './internal-work-prefill.ts';

export const internalWorkPrefillSelector=z.strictObject({
 organization_id:z.uuid(),staff_id:z.uuid(),title:z.string().trim().min(1).max(100),
 work_type:z.enum(internalWorkPrefillTypes),start_at:z.iso.datetime({offset:true}),end_at:z.iso.datetime({offset:true}),
 work_hours:z.number().positive().max(24),note:z.string().max(500).optional(),
});
type Input=z.output<typeof internalWorkPrefillSelector>;
export async function prepareInternalWorkPrefill(input:Input,read:()=>PromiseLike<{data:unknown;error:unknown}>,appOrigin?:string){
 const unavailable={state:'unavailable',web_url:null,message:'入力・接続・対象事業所を確認してください。原本は作成されていません。'};
 try{
   const v=internalWorkPrefillSelector.parse(input);
   const candidate=parseInternalWorkPrefill({...v,note:v.note??'',kind:'care-record-internal-work-v1'});
   if(!candidate)return unavailable;
   const {data,error}=await read();
   const offices=z.array(z.object({id:z.guid(),name:z.string()})).parse(data),ids=new Set(offices.map(o=>o.id.toLowerCase()));
   if(error||ids.size!==offices.length||!ids.has(candidate.organization_id))return unavailable;
   // Only the month and explicit paste affordance enter browser history.
   let url:string|null=null;
   try{
     const u=new URL(appOrigin??'');
     if(u.protocol==='https:'&&!u.username&&!u.password&&u.pathname==='/'&&!u.search&&!u.hash){
       const month=new Date(Date.parse(candidate.start_at)+9*3600_000).toISOString().slice(0,7);
       url=u.origin+'/app/internal-work?'+new URLSearchParams({month,mcpPrefill:'1'});
     }
   }catch{/* no invalid deployment URLs */}
   return {state:'candidate_only',candidate,copy_json:JSON.stringify(candidate),web_url:url,
      message:'入力候補のみです。指定事業所に切り替え、内勤実績の入力画面にJSONを貼り付け、内容と対象職員を確認してから本人が保存してください。勤怠実績は通常承認後に反映されます。所属確認は内勤作成権限を保証しません。原本はまだ作成されていません。'};
 }catch{return unavailable;}
}
