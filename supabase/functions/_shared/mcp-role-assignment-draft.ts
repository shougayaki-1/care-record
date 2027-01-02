import {z} from 'npm:zod@^4.3.6';
const id=z.uuid().transform(value=>value.toLowerCase());
export const roleAssignmentDraftInput=z.strictObject({
  organization_id:id, account_id:id,
  current_role_ids:z.array(id).max(100),
  changes:z.array(z.strictObject({operation:z.enum(['add','remove']),role_id:id})).min(1).max(100),
});
type Input=z.output<typeof roleAssignmentDraftInput>;
export function prepareRoleAssignmentDraft(input:Input,appOrigin:string|null){
  const candidate=roleAssignmentDraftInput.parse(input);
  const current=new Set(candidate.current_role_ids),seen=new Set<string>();
  const base={organization_id:candidate.organization_id,account_id:candidate.account_id,saved:false,
    authorization:'web_recheck_required',snapshot_source:'user_supplied_not_verified',
    web_url:appOrigin?`${appOrigin}/app/accounts`:null};
  for(const change of candidate.changes){
    if(seen.has(change.role_id)||current.size!==candidate.current_role_ids.length||
      (change.operation==='add'?current.has(change.role_id):!current.has(change.role_id))) return {...base,state:'held' as const,reason:'指定した現在のロールと増減が一致しません。'};
    seen.add(change.role_id);
  }
  if(current.size + candidate.changes.filter(c=>c.operation==='add').length-candidate.changes.filter(c=>c.operation==='remove').length>100)return {...base,state:'held' as const,reason:'候補ロール数が上限を超えます。'};
  return {...base,state:'draft_only' as const,candidate,
    message:'提示されたIDの増減案です。現在の権限・ロール定義・アカウントは取得しません。指定事業所の対象アカウントで本人が差分を確認し、既存の保存を行ってください。自分自身、オーナー、危険な権限のロール変更は候補反映の対象外です。'};
}
