import {deepStrictEqual as equal} from 'node:assert';
import {roleAssignmentDraftInput,prepareRoleAssignmentDraft} from './mcp-role-assignment-draft.ts';
const org='86300000-0000-4000-8000-000000000001',account='86300000-0000-4000-8000-000000000002',a='86300000-0000-4000-8000-000000000003',b='86300000-0000-4000-8000-000000000004';
const draft={organization_id:org,account_id:account,current_role_ids:[a],changes:[{operation:'add' as const,role_id:b}]};
Deno.test('role input is unverified supplied draft; no permission change',()=>{
 const output=prepareRoleAssignmentDraft(draft,null);
 equal(output.state,'draft_only');equal(output.saved,false);equal(output.snapshot_source,'user_supplied_not_verified');
 equal(roleAssignmentDraftInput.safeParse({...draft,permissions:{owner:true}}).success,false);
});
Deno.test('stale or duplicate changes held',()=>{
 equal(prepareRoleAssignmentDraft({...draft,changes:[{operation:'remove',role_id:b}]},null).state,'held');
 equal(prepareRoleAssignmentDraft({...draft,current_role_ids:[a,a]},null).state,'held');
 equal(prepareRoleAssignmentDraft({...draft,changes:[...draft.changes,...draft.changes]},null).state,'held');
});
