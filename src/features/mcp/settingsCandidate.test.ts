import { describe,it,expect } from 'vitest';
import { inspectAssignmentCandidate, inspectAlertCandidate } from './settingsCandidate';
const org='86300000-0000-4000-8000-000000000001',client='86300000-0000-4000-8000-000000000002',a='86300000-0000-4000-8000-000000000003',b='86300000-0000-4000-8000-000000000004';
const ctx={organizationId:org,clientId:client,staff:[{id:a,name:'同名'},{id:b,name:'同名'}],ids:[a,b],costs:{[a]:'',[b]:'0'}};
const input={organization_id:org,client_id:client,snapshot:{completeness:'complete_claimed',assignments:[{staff_id:a,default_travel_cost_yen:null},{staff_id:b,default_travel_cost_yen:0}]},changes:[{operation:'change_cost',staff_id:a,default_travel_cost_yen:20}]};
describe('trusted Web form adoption',()=>{
 it('preserves untouched 0 and treats null distinctly',()=>{
   const plan=inspectAssignmentCandidate(JSON.stringify({candidate:input}),ctx);
   expect(plan.costs).toEqual({[a]:'20',[b]:'0'});expect(plan.ids).toEqual([a,b]);
 });
 it('rejects stale, partial, scoped or extra target before any edit',()=>{
   expect(()=>inspectAssignmentCandidate(JSON.stringify(input),{...ctx,ids:[a]})).toThrow();
   expect(()=>inspectAssignmentCandidate(JSON.stringify(input),{...ctx,costs:{[a]:'0',[b]:'0'}})).toThrow();
   expect(()=>inspectAssignmentCandidate(JSON.stringify({...input,organization_id:client}),ctx)).toThrow();
   expect(()=>inspectAssignmentCandidate(JSON.stringify({...input,changes:[{operation:'remove',staff_id:client}]}),ctx)).toThrow();
 });
 it('compares notification draft exactly with live own preference',()=>{
   const current={enabled:false,frequency:'daily' as const,pending_reports:false,unassigned_shifts:false};
   const desired={...current,enabled:true,pending_reports:true};
   const draft={organization_id:org,current,desired};
   expect(inspectAlertCandidate(JSON.stringify({candidate:draft}),org,current).desired).toEqual(desired);
   expect(()=>inspectAlertCandidate(JSON.stringify(draft),client,current)).toThrow();
   expect(()=>inspectAlertCandidate(JSON.stringify(draft),org,desired)).toThrow();
   expect(()=>inspectAlertCandidate(JSON.stringify({...draft,desired:{...current,enabled:true}}),org,current)).toThrow();
 });
});

import { inspectAccountRoleCandidate } from './settingsCandidate';
describe('explicit account role assignment candidate',()=>{
 const context={organizationId:org,accountId:client,currentUserId:a,isActive:true,isOwnerAccount:false,
  roleIds:[b],availableRoles:[{id:b,name:'職員',is_dangerous:false},{id:a,name:'管理者',is_dangerous:true}]};
 const draft={organization_id:org,account_id:client,current_role_ids:[b],changes:[{operation:'remove',role_id:b}]};
 it('preserves explicit removal and excludes unrelated identities',()=>{
   expect(inspectAccountRoleCandidate(JSON.stringify(draft),context)).toEqual({ids:[],changes:[{id:b,name:'職員',operation:'remove'}]});
 });
 it('rejects self, inactive, owner, stale and danger',()=>{
   for(const ctx of [{...context,currentUserId:client},{...context,isActive:false},{...context,isOwnerAccount:true},{...context,roleIds:[]}]){
    expect(()=>inspectAccountRoleCandidate(JSON.stringify(draft),ctx)).toThrow();
   }
   expect(()=>inspectAccountRoleCandidate(JSON.stringify({...draft,changes:[{operation:'add',role_id:a}]}),context)).toThrow();
 });
});

import {assignmentComparisonSource,roleComparisonSource} from './settingsCandidate';
describe('explicit local comparison source',()=>{
 it('copies complete one-client current set plus selected staff IDs only, retaining null/zero',()=>{
  const extra='86300000-0000-4000-8000-000000000005';
  const context={...ctx,staff:[...ctx.staff,{id:extra,name:'別の職員'}]};
  const source=assignmentComparisonSource(context,[extra]);
  expect(source).toEqual({input_template:{organization_id:org,client_id:client,
    snapshot:{completeness:'complete_claimed',assignments:[{staff_id:a,default_travel_cost_yen:null},{staff_id:b,default_travel_cost_yen:0}]},changes:[]},selected_staff_ids:[extra]});
  expect(JSON.stringify(source)).not.toContain('別の職員');
  expect(()=>assignmentComparisonSource(context,[client])).toThrow();
  expect(()=>assignmentComparisonSource({...context,ids:[a,'unknown']},[])).toThrow();
 });
 it('copies only selected ordinary role identifiers and blocks dangerous/current incomplete scope',()=>{
  const context={organizationId:org,accountId:client,currentUserId:a,isActive:true,isOwnerAccount:false,roleIds:[b],
   availableRoles:[{id:b,name:'介護職員',is_dangerous:false},{id:a,name:'危険ロール',is_dangerous:true}]};
  const result=roleComparisonSource(context,[b]);
  expect(result).toEqual({input_template:{organization_id:org,account_id:client,current_role_ids:[b],changes:[]},selected_role_ids:[b]});
  expect(JSON.stringify(result)).not.toContain('介護職員');
  expect(()=>roleComparisonSource(context,[a])).toThrow();
  expect(()=>roleComparisonSource({...context,roleIds:[a]},[])).toThrow();
  expect(()=>roleComparisonSource({...context,currentUserId:client},[])).toThrow();
 });
});
