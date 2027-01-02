import {z} from 'npm:zod@^4.3.6';
import { payrollTargetStatusSelector, readPayrollTargetStatus } from './mcp-payroll-target-status.ts';

const operation=z.enum(['materials','review','finalize','release','csv_issue','csv_retrieve']);
const preparationOperation=z.enum([...operation.options,'rate_comparison'] as const);
export const preparePayrollOperationSelector=payrollTargetStatusSelector.extend({operation:preparationOperation});
export const payrollOperationReceiptSelector=payrollTargetStatusSelector.extend({operation,request_id:z.uuid()});
type Preparation=z.output<typeof preparePayrollOperationSelector>;
type Receipt=z.output<typeof payrollOperationReceiptSelector>;
type TargetRpc=(args:{p_org:string;p_staff:string;p_contract:string;p_start:string;p_end:string})=>PromiseLike<{data:unknown;error:unknown}>;
type ReceiptRpc=(args:Parameters<TargetRpc>[0]&{p_operation:string;p_request:string})=>PromiseLike<{data:unknown;error:unknown}>;
const labels:Record<Preparation['operation'],string>={
 materials:'算定根拠の入力・再計算',review:'計算結果の確認',finalize:'給与確定',
 release:'本人公開',csv_issue:'CSVの新規発行',csv_retrieve:'発行済みCSVの再取得',rate_comparison:'未保存の時給比較',
};
export async function preparePayrollOperation(input:Preparation,read:TargetRpc,appOrigin?:string) {
 const {operation, ...target}=preparePayrollOperationSelector.parse(input);
 const current=await readPayrollTargetStatus(target,read,appOrigin);
 if(current.state==='unavailable')return current;
 const allowed=operation==='materials'?current.state==='held'&&current.reason==='materials'
   :operation==='review'?current.state==='candidate'
   :operation==='finalize'?current.state==='reviewed'
   :operation==='release'?current.state==='finalized'
   :operation==='rate_comparison'?['candidate','reviewed','finalized','published'].includes(current.state)
   :operation==='csv_issue'?['finalized','published'].includes(current.state)&&current.csv_issued===false
   :['finalized','published'].includes(current.state)&&current.csv_issued===true;
 return {
   state:allowed&&current.web_url?'web_confirmation_required':'held',
   requested_operation:operation,current_state:current.state,reason:current.reason,
   statement_id:current.statement_id,web_url:current.web_url,formal_write_supported:false,
   message:allowed?(operation==='rate_comparison'?'CareRecordで同じ対象期間の「未保存の時給比較」を開き、仮の基本時給を入力してください。比較の成立条件はWebで確認します。試算金額はMCPで取得せず、正式な保存や給与確定は行いません。':
     labels[operation]+'を行う候補です。CareRecordで最新の対象・版・金額・根拠を確認し、本人が既存の操作を実行してください。操作後に表示される照会用IDを会話に戻すと、実際に記録された操作結果を確認できます。'):
     '現在の状態は指定した操作と一致しません。CareRecordで最新の状態を確認してください。別操作を自動実行しません。',
 };
}
const receiptResponse=z.strictObject({
 state:z.literal('recorded'),staff_id:z.guid(),contract_id:z.guid(),period_start:z.iso.date(),period_end:z.iso.date(),
 operation,request_id:z.guid(),record_id:z.guid(),statement_id:z.guid().nullable(),
});
export async function readPayrollOperationReceipt(input:Receipt,read:ReceiptRpc) {
 const unavailable={state:'unavailable',message:'操作結果が確認できません。未処理とは断定できません。CareRecordの履歴を確認し、同じ操作を盲目的に再送しないでください。'} as const;
 try{
   const args=payrollOperationReceiptSelector.parse(input);
   const days=(Date.parse(args.period_end)-Date.parse(args.period_start))/86_400_000;
   if(!Number.isInteger(days)||days<1||days>62)return unavailable;
   const {data,error}=await read({p_org:args.organization_id,p_staff:args.staff_id,p_contract:args.contract_id,
     p_start:args.period_start,p_end:args.period_end,p_operation:args.operation,p_request:args.request_id});
   if(error)return unavailable;
   const r=receiptResponse.parse(data);
   if(r.staff_id.toLowerCase()!==args.staff_id.toLowerCase()||r.contract_id.toLowerCase()!==args.contract_id.toLowerCase()
     ||r.period_start!==args.period_start||r.period_end!==args.period_end||r.request_id.toLowerCase()!==args.request_id.toLowerCase()
     ||r.operation!==args.operation||(['finalize','release','csv_issue','csv_retrieve'].includes(r.operation)!==(r.statement_id!==null)))return unavailable;
   return {...r,message:labels[r.operation]+'の実際の記録を確認しました。操作時点の記録であり、現在の給与状態・支給・端末へのCSV保存を保証するものではありません。'} as const;
 }catch{return unavailable;}
}
