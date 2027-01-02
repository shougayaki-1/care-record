import { z } from 'npm:zod@^4.3.6';
import { parseWorkActionPrefill } from './work-action-prefill.ts';

const base={organization_id:z.uuid(),staff_id:z.uuid(),day:z.iso.date(),previous_id:z.uuid().nullable().optional()};
const sec=z.int().min(0).max(86400);
export const workActionPrefillSelector=z.discriminatedUnion('action',[
 z.strictObject({...base,action:z.literal('manual'),work_kind:z.enum(['work','break','subtract']),start:sec,end:sec,reason:z.string().trim().min(1).max(500)}),
 z.strictObject({...base,action:z.literal('leave'),leave_id:z.uuid().nullable().optional(),unit:z.enum(['day','am','pm','hour']),
   start:sec.nullable().optional(),end:sec.nullable().optional(),reason:z.string().max(500).optional()}),
]);
type Input=z.output<typeof workActionPrefillSelector>;
export async function prepareWorkActionPrefill(input:Input,read:()=>PromiseLike<{data:unknown;error:unknown}>,appOrigin?:string){
 const unavailable={state:'unavailable',web_url:null,message:'入力・接続・事業所を確認してください。正式申請は実行されていません。'};
 try{
   const v=workActionPrefillSelector.parse(input);
   const candidate=parseWorkActionPrefill(v.action==='manual'
    ?{kind:'care-record-work-action-v1',...v,previous_id:v.previous_id??null}
    :{kind:'care-record-work-action-v1',...v,previous_id:v.previous_id??null,leave_id:v.leave_id??null,start:v.start??null,end:v.end??null,reason:v.reason??''});
   if(!candidate)return unavailable;
   const {data,error}=await read();
   const offices=z.array(z.object({id:z.guid(),name:z.string()})).parse(data),ids=new Set(offices.map(o=>o.id.toLowerCase()));
   if(error||ids.size!==offices.length||!ids.has(candidate.organization_id))return unavailable;
   let url:string|null=null;
   try{
     const o=new URL(appOrigin??'');
     if(o.protocol==='https:'&&!o.username&&!o.password&&o.pathname==='/'&&!o.search&&!o.hash)
       url=o.origin+'/app/attendance-v2/me/work?'+new URLSearchParams({day:candidate.day,mcpPrefill:candidate.action});
   }catch{/* no invalid URL */}
   return {state:'candidate_only',candidate,copy_json:JSON.stringify(candidate),web_url:url,
     message:'入力候補のみです。選んだ事業所で本人の対象日を開き、入力候補JSONを貼り付けて確認・反映してください。勤務・休暇の対象、時刻、実際の残数・区分、現在の版と権限を正規画面で再確認します。訂正は該当する差戻しの申請を開いてください。対象申請IDが不明なら候補を作らず、正規Webから直接訂正してください。自動の打刻・申請・承認・実働確定は行っていません。'};
 }catch{return unavailable;}
}
