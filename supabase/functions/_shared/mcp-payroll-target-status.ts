import {z} from 'npm:zod@^4.3.6';
import { payrollWorkflowUrl } from './mcp-payroll-workflow.ts';

export const payrollTargetStatusSelector=z.strictObject({
  organization_id:z.uuid(), staff_id:z.uuid(), contract_id:z.uuid(),
  period_start:z.iso.date(), period_end:z.iso.date(),
});
type Input=z.output<typeof payrollTargetStatusSelector>;
const response=z.strictObject({
  staff_id:z.guid(),contract_id:z.guid(),period_start:z.iso.date(),period_end:z.iso.date(),
  state:z.enum(['held','candidate','reviewed','finalized','published']),
  reason:z.enum(['paused','invalid','terms','employer','allocation','excluded','outside','partial','period','transition','gap',
    'fixed-period','future','unsealed','attendance','rules','history','archive','frequency','recipient','leave','materials',
    'precision','premium','rate','reconcile','review','rounding','stale','unavailable']).nullable(),
  statement_id:z.guid().nullable(),csv_issued:z.boolean().nullable(),
  can_publish:z.boolean(),has_issued_history:z.boolean(),
});
export async function readPayrollTargetStatus(input:Input,read:(args:{p_org:string;p_staff:string;p_contract:string;p_start:string;p_end:string})=>PromiseLike<{data:unknown;error:unknown}>,appOrigin?:string) {
  let consent_url:string|null=null;
  const unavailable=()=>({state:'unavailable',web_url:null,consent_url,formal_write_supported:false,message:'対象期間の給与状態を確認できません。許可・対象・権限をWebで確認してください。未計算・未確定とは断定できません。'} as const);
  try{
    const args=payrollTargetStatusSelector.parse(input);
    const days=(Date.parse(args.period_end)-Date.parse(args.period_start))/86_400_000;
    if(!Number.isInteger(days)||days<1||days>62)return unavailable();
    try{
      const origin=new URL(appOrigin??'');
      if(origin.protocol==='https:'&&!origin.username&&!origin.password&&origin.pathname==='/'&&!origin.search&&!origin.hash){
        consent_url=new URL('/app/attendance-v2/me/connector?'+new URLSearchParams({
          payrollStaff:args.staff_id,payrollContract:args.contract_id,payrollStart:args.period_start,payrollEnd:args.period_end,
        }).toString(),origin).href;
      }
    }catch{/* Invalid deployment origin. */}
    const {data,error}=await read({p_org:args.organization_id,p_staff:args.staff_id,p_contract:args.contract_id,p_start:args.period_start,p_end:args.period_end});
    if(error)return unavailable();
    const r=response.parse(data);
    const final=r.state==='finalized'||r.state==='published';
    if(r.staff_id.toLowerCase()!==args.staff_id.toLowerCase()||r.contract_id.toLowerCase()!==args.contract_id.toLowerCase()||
      r.period_start!==args.period_start||r.period_end!==args.period_end||
      final!==(r.statement_id!==null)||final!==(r.csv_issued!==null)||
      (r.can_publish&&r.state!=='finalized')||(r.csv_issued===true&&!r.has_issued_history)||
      (r.state==='held')!==(r.reason!==null))return unavailable();
    // The RPC has verified membership and exact purpose/target/period. Reuse
    // the Web link builder for this verified context, without making another
    // data query or changing any formal state. Web still revalidates it.
    const closingMonth=new Date(Date.parse(args.period_end)-86_400_000).toISOString().slice(0,7);
    const web_url=payrollWorkflowUrl({...args,closing_month:closingMonth,statement_id:r.statement_id??undefined,
      operation:r.state==='candidate'?'review':r.state==='reviewed'?'finalize':r.state==='finalized'?'release':'overview'},
      appOrigin);
    return {...r,web_url,consent_url,formal_write_supported:false,
      message:'明示許可された職員・契約・期間の現在の状態のみです。給与金額・内訳・支給状況は取得していません。計算、確認、確定、本人公開、CSV発行・再取得はCareRecordの既存Web画面で対象と版を確認して実行してください。'} as const;
  }catch{return unavailable();}
}
