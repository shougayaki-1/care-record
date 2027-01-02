import { z } from 'npm:zod@^4.3.6';
import { reviewPolicyDiff } from './review-policy-diff.ts';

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
const pair=z.strictObject({current:snapshot,proposal});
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
      return {result:difference,classification};
    });
    let web_url:string|null=null;
    try{
      const origin=new URL(appOrigin??'');
      if(origin.protocol==='https:'&&!origin.username&&!origin.password&&origin.pathname==='/'&&!origin.search&&!origin.hash){
        const path='/app/attendance-v2/settings/'+data.area;
        web_url=new URL(path,origin).href;
      }
    }catch{/* Invalid deployment origin. */}
    return {
      state:'comparison_only',formal_write_supported:false,source:'explicit_input_only',web_url,results,
      message:'入力された資料参照と設定スナップショットの構造差分です。現行設定・法的妥当性・権限・正式給与は確認していません。設定変更前に同じ事業所のWebで対象・適用日・現行版を確認してください。未提案項目、矛盾・不足、表現不能は自動反映しません。金額試算は未実施です。',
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
