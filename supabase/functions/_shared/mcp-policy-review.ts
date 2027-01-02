import { z } from 'npm:zod@^4.3.6';
import { reviewPolicyDiff } from './review-policy-diff.ts';
import {parseHourlyRatePrefill} from './payroll-term-prefill.ts';

const reference = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/);
const scope=z.strictObject({workspaceId:z.uuid(),level:z.enum(['organization','office','group','worker']),scopeId:reference});
const scalar=z.union([z.number().finite().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER),z.boolean(),reference]);
const fieldType=z.discriminatedUnion('kind',[
  z.strictObject({kind:z.literal('number'),canonicalUnit:reference}),
  z.strictObject({kind:z.literal('boolean')}),
  z.strictObject({kind:z.literal('choice'),choices:z.array(reference).min(1).max(50)}),
]);
const currentValue=z.discriminatedUnion('kind',[
  z.strictObject({kind:z.literal('set'),value:scalar}),
  z.strictObject({kind:z.literal('unset')}),
  z.strictObject({kind:z.literal('unknown')}),
]);
const snapshot=z.strictObject({
  scope,settingsVersion:reference,effectiveOn:z.iso.date(),coverage:z.enum(['complete','unknown']),
  fields:z.array(z.strictObject({key:reference,type:fieldType,current:currentValue})).max(150),
});
// Missing or unrecognized clauses stay unresolved in the pure comparator.
const clause=z.string().max(128);
const proposal=z.strictObject({
  scope,expectedSettingsVersion:reference,effectiveOn:z.iso.date(),documentId:reference,documentVersion:reference,
  entries:z.array(z.discriminatedUnion('kind',[
    z.strictObject({key:reference,clause,kind:z.literal('reviewed'),candidate:scalar}),
    z.strictObject({key:reference,clause,kind:z.literal('unresolved')}),
  ])).max(300),
});
const pair=z.strictObject({current:snapshot,proposal,
  payroll_term:z.strictObject({contract_id:z.uuid(),unit:z.literal('hour')}).optional(),
});
export const policyReviewSelector=z.strictObject({
  // Limit cross-target processing to an explicit selection. This never
  // reads CareRecord, authenticates snapshot evidence, or applies settings.
  organization_id:z.uuid(),
  area:z.enum(['work','payroll']),
  targets:z.array(pair).min(1).max(10),
});
type Input=z.output<typeof policyReviewSelector>;

export function reviewSuppliedPolicy(input:Input,appOrigin?:string) {
  const invalid={state:'unavailable',formal_write_supported:false,source:'explicit_input_only',
    message:'比較対象・設定版・資料を確認してください。CareRecordの状態や権限は確認していません。'} as const;
  try{
    const data=policyReviewSelector.parse(input);
    // Do not combine independent target scopes under a single implicit
    // organization. No cross-target values are returned on a mismatch.
    if(data.targets.some(x=>x.current.scope.workspaceId.toLowerCase()!==data.organization_id.toLowerCase() ||
      x.proposal.scope.workspaceId.toLowerCase()!==data.organization_id.toLowerCase())) return invalid;
    const keys=data.targets.map(x=>JSON.stringify([x.current.scope.level,x.current.scope.scopeId,x.current.effectiveOn]));
    if(new Set(keys).size!==keys.length)return invalid;
    let origin: URL | null = null;
    try {
      const configured = new URL(appOrigin ?? '');
      if(configured.protocol==='https:'&&!configured.username&&!configured.password&&configured.pathname==='/'&&!configured.search&&!configured.hash) origin=configured;
    } catch { /* Invalid deployment origin. */ }
    const results=data.targets.map(t=>{
      const difference=reviewPolicyDiff(t.current,t.proposal);
      // Six classifications remain distinct; only direct candidates are
      // established by supplied fields and typed differences. Other classes
      // require the actual authorized setting catalogue / human assessment.
      const classification=difference.kind==='held'?[]:[
        ...difference.rows.filter(row=>row.difference.kind!=='not-proposed').map(row=>({
          key:row.key,kind:row.difference.kind==='unresolved'
            ?'human_review_required':'existing_setting_candidate',
        })),
        ...difference.issues.filter(issue=>issue.reason==='unknown-setting').map(issue=>({
          key:issue.key,kind:'human_review_required',
        })),
      ];
      // A narrow import artifact is permitted only when the sole actual
      // proposal is a reviewed hourly base-rate difference. No partial
      // import that would silently omit other proposals.
      let hourly_prefill:null|ReturnType<typeof parseHourlyRatePrefill>=null;
      if(data.area==='payroll'&&t.payroll_term&&difference.kind==='preview'&&difference.scope.level==='worker'
        &&t.proposal.entries.length>0&&t.proposal.entries.every(e=>e.key==='baseYen'&&e.kind==='reviewed')){
        const row=difference.rows.find(r=>r.key==='baseYen');
        if(row?.difference.kind==='changed'&&row.current.kind==='set'&&row.valueKind==='number'
          &&row.canonicalUnit==='JPY'&&Number.isSafeInteger(row.current.value)&&Number.isSafeInteger(row.difference.candidate)){
          hourly_prefill=parseHourlyRatePrefill({
            kind:'hourly_rate_candidate_v1',organization_id:data.organization_id,staff_id:difference.scope.scopeId,
            contract_id:t.payroll_term.contract_id,expected_term_id:difference.settingsVersion,
            effective_on:difference.effectiveOn,current_base_yen:String(row.current.value),candidate_base_yen:String(row.difference.candidate),
            document_id:difference.documentId,document_version:difference.documentVersion,clauses:row.clauses,
          });
        }
      }
      // A candidate-only handoff can keep the actual amount inside Web.
      // It is not a verified difference: the Web checks the exact active
      // term, effective date and local current rate before allowing prefill.
      if(!hourly_prefill&&data.area==='payroll'&&t.payroll_term&&t.current.scope.level==='worker'
        &&t.current.coverage==='unknown'&&t.current.scope.scopeId===t.proposal.scope.scopeId
        &&t.current.scope.level===t.proposal.scope.level&&t.current.settingsVersion===t.proposal.expectedSettingsVersion
        &&t.current.effectiveOn===t.proposal.effectiveOn&&t.current.fields.length===1
        &&t.current.fields[0].key==='baseYen'&&t.current.fields[0].type.kind==='number'
        &&t.current.fields[0].type.canonicalUnit==='JPY'&&t.current.fields[0].current.kind==='unknown'
        &&t.proposal.entries.length===1){
        const entry=t.proposal.entries[0];
        if(entry.kind==='reviewed'&&entry.key==='baseYen'&&typeof entry.candidate==='number'&&Number.isSafeInteger(entry.candidate)){
          hourly_prefill=parseHourlyRatePrefill({
            kind:'hourly_rate_candidate_v2',organization_id:data.organization_id,staff_id:t.current.scope.scopeId,
            contract_id:t.payroll_term.contract_id,expected_term_id:t.current.settingsVersion,
            effective_on:t.current.effectiveOn,current_base_yen:null,candidate_base_yen:String(entry.candidate),
            document_id:t.proposal.documentId,document_version:t.proposal.documentVersion,clauses:[entry.clause],
          });
        }
      }
      const prefill_url = origin && hourly_prefill ? new URL('/app/attendance-v2/settings/payroll?'+new URLSearchParams({
        staff:hourly_prefill.staff_id,contract:hourly_prefill.contract_id,payrollTerm:hourly_prefill.expected_term_id,
      }).toString(),origin).href : null;
      return {result:difference,classification,...(hourly_prefill&&{hourly_prefill,prefill_json:JSON.stringify(hourly_prefill),prefill_url})};
    });
    const web_url=origin?new URL('/app/attendance-v2/settings/'+data.area,origin).href:null;
    return {
      state:'comparison_only',formal_write_supported:false,source:'explicit_input_only',web_url,results,
      message:'入力された資料参照と設定スナップショットの構造差分です。現行設定・法的妥当性・権限・正式給与は確認していません。設定変更前に同じ事業所のWebで対象・適用日・現行版を確認してください。未提案項目、矛盾・不足、表現不能は自動反映しません。整数の基本時給の単独候補（現行金額が不明なら差分未確認の候補）は、給与条件画面の「比較候補を取り込む」でWebの現行契約版と照合できます。金額試算は未実施です。',
      classifications:{
        existing_setting_candidate:'提供された設定型に合う候補',
        combination:'既存設定の組合せ（未判定）',
        existing_workflow:'既存手順で対応（未判定）',
        new_setting_candidate:'新規設定の候補（未判定）',
        out_of_scope:'対象外（未判定）',
        human_review_required:'人による確認が必要',
      },
    } as const;
  }catch{return invalid;}
}
