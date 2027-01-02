import { deepStrictEqual as equal } from 'node:assert';
import { clientAssignmentReviewInput, reviewClientAssignments } from './mcp-master-settings-review.ts';

const org = '86300000-0000-4000-8000-000000000001';
const client = '86300000-0000-4000-8000-000000000002';
const a = '86300000-0000-4000-8000-000000000003';
const b = '86300000-0000-4000-8000-000000000004';
const c = '86300000-0000-4000-8000-000000000005';
const input = { organization_id: org, client_id: client,
  snapshot: { completeness: 'complete_claimed' as const, assignments: [{ staff_id: a, default_travel_cost_yen: null }, {staff_id:b, default_travel_cost_yen:350}] },
  changes: [{ operation: 'change_cost' as const, staff_id: a, default_travel_cost_yen: 0 }],
};
Deno.test('draft diff distinguishes null and zero and protects untouched supplied assignment', () => {
  const result = reviewClientAssignments(input, 'https://example.invalid');
  equal(result.state, 'draft_only');
  if (result.state !== 'draft_only') throw new Error('not ready');
  equal(result.saved, false);
  equal(result.snapshot_source, 'user_supplied_not_verified');
  equal(result.unchanged_count_in_supplied_snapshot, 1);
  equal(result.changes, [{ staff_id:a,operation:'change_cost',before:{default_travel_cost_yen:null},after:{default_travel_cost_yen:0} }]);
  equal(result.web_url, 'https://example.invalid/app/clients/' + client + '?tab=assignments');
});
Deno.test('incomplete, duplicates, unknown target and invalid amount fail closed', () => {
  equal(reviewClientAssignments({...input,snapshot:{...input.snapshot,completeness:'partial'}},null).state,'held');
  equal(reviewClientAssignments({...input,snapshot:{...input.snapshot,assignments:[...input.snapshot.assignments,input.snapshot.assignments[0]]}},null).state,'held');
  equal(reviewClientAssignments({...input,changes:[{operation:'remove',staff_id:c}]},null).state,'held');
  equal(reviewClientAssignments({...input,changes:[...input.changes,{operation:'remove',staff_id:a}]},null).state,'held');
  equal(clientAssignmentReviewInput.safeParse({...input,changes:[{operation:'change_cost',staff_id:a,default_travel_cost_yen:-1}]}).success,false);
});
Deno.test('explicit removal/addition only, no implied full-set payload',()=>{
  const result=reviewClientAssignments({...input,changes:[
    {operation:'remove',staff_id:a},{operation:'add',staff_id:c,default_travel_cost_yen:null}
  ]},null);
  if(result.state!=='draft_only') throw Error('not ready');
  equal(result.changes,[
    {staff_id:a,operation:'remove',before:{default_travel_cost_yen:null},after:null},
    {staff_id:c,operation:'add',before:null,after:{default_travel_cost_yen:null}},
  ]);
  equal(result.unchanged_count_in_supplied_snapshot,1);
  equal('staff_ids' in result,false);
});
