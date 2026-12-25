import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
const stub=vi.hoisted(()=>({rpc:vi.fn(),client:vi.fn(),runtime:vi.fn(),workspace:vi.fn(),proof:vi.fn()}));
vi.mock('@/utils/supabase/auth',()=>({createSessionClient:stub.client}));
vi.mock('@/utils/supabase/reauth',()=>({issueAttendanceV2PrivilegeDecisionReauth:stub.proof}));
vi.mock('@/features/attendance-v2/access/runtimeSwitch',()=>({isAttendanceV2RuntimePermitted:stub.runtime}));
vi.mock('../../me/readSelfAttendanceWorkspace',()=>({readSelfAttendanceActiveWorkspace:stub.workspace}));
import {allocationValueReader} from './allocationValuePorts';
const ids=(n:number)=>'46000000-0000-4000-8000-'+String(n).padStart(12,'0');
const org=ids(1),actorId=ids(2),sessionId=ids(3),caseId=ids(4),actionId=ids(5),closeCaseId=ids(6),claimId=ids(7),cursor=ids(8);
const expiresAt='9999-01-01T00:00:00Z',token='a'.repeat(43);
const shape={kind:'expense',unit:'distance',method:'per-unit',basisTreatment:'not-applicable'};
const card={...shape,caseId,stage:'propose',workerLabel:'合成担当',periodFrom:'2026-09-01',periodUntil:'2026-10-01',itemLabel:'合成交通費',replacesPrior:false,expiresAt};
const detail={...card,status:'ready',unitYen:'20.2500',actionId,canReauthenticateWithPassword:true};
const claim={claimId,workDate:'2026-09-15',itemLabel:'合成交通費',kind:'expense',unit:'distance',expiresAt};
const claims={status:'ready',closeCaseId,periodFrom:'2026-09-01',periodUntil:'2026-10-01',expiresAt,tasks:[claim],nextCursor:null};
const line={...claim,...shape,closeCaseId,periodFrom:claims.periodFrom,periodUntil:claims.periodUntil,formalPayroll:false,wholeMonthTotalReady:false,
 status:'ready',operand:'10.2000',unitYen:'20.2500',linePin:'a'.repeat(64)};
beforeEach(()=>{
 vi.resetAllMocks();stub.runtime.mockReturnValue(true);stub.workspace.mockResolvedValue({organizationId:org,actorId,sessionId});
 stub.client.mockResolvedValue({rpc:stub.rpc});stub.proof.mockResolvedValue({token});
 for(const flag of ['ALLOCATION_VALUE_POLICY','ALLOCATION_VALUE_CANDIDATE','ORDINARY_PAYROLL_CANDIDATE','ALLOCATION_CLAIM']){
  vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_'+flag+'_ENABLED','true');
 }
});
afterEach(()=>vi.unstubAllEnvs());
describe('allocation value official 247-generated session RPCs',()=>{
 it('omits only the null cursor; keeps both list scopes and subsequent UUIDs exact',async()=>{
  stub.rpc.mockImplementation(async(name:string)=>({data:name==='list_attendance_v2_allocation_value_policies'
   ?{status:'ready',tasks:[card],nextCursor:null}:claims,error:null}));
  expect(await allocationValueReader.readPolicyInbox()).not.toBeNull();
  expect(stub.rpc).toHaveBeenNthCalledWith(1,'list_attendance_v2_allocation_value_policies',{p_organization_id:org});
  expect(stub.rpc).toHaveBeenNthCalledWith(2,'list_attendance_v2_allocation_value_policies',{p_organization_id:org});
  expect(await allocationValueReader.readPolicyInbox(cursor)).not.toBeNull();
  expect(stub.rpc).toHaveBeenLastCalledWith('list_attendance_v2_allocation_value_policies',{p_organization_id:org,p_after:cursor});
  expect(await allocationValueReader.readClaims(closeCaseId)).not.toBeNull();
  expect(stub.rpc).toHaveBeenLastCalledWith('list_attendance_v2_allocation_value_claims',{p_organization_id:org,p_close_case_id:closeCaseId});
  expect(await allocationValueReader.readClaims(closeCaseId,cursor)).not.toBeNull();
  expect(stub.rpc).toHaveBeenLastCalledWith('list_attendance_v2_allocation_value_claims',{p_organization_id:org,p_close_case_id:closeCaseId,p_after:cursor});
 });
 it('uses strictly pinned policy action and separately scoped candidate item RPCs without formal money',async()=>{
  stub.rpc.mockImplementation(async(name:string)=>({data:name==='read_attendance_v2_allocation_value_policy'?detail
   :name==='read_attendance_v2_allocation_value_candidate'?line:{status:'proposed'},error:null}));
  const found=await allocationValueReader.loadPolicy(caseId);expect(found?.pin).not.toBeNull();
  expect(stub.rpc).toHaveBeenLastCalledWith('read_attendance_v2_allocation_value_policy',{p_organization_id:org,p_case_id:caseId});
  const form=new FormData();form.set('sourceReceipt',caseId);form.set('password','synthetic-password');
  expect(await allocationValueReader.submitPolicy(found!.pin!,form)).toEqual({status:'proposed'});
  expect(stub.rpc).toHaveBeenLastCalledWith('confirm_attendance_v2_allocation_value_policy_stage',
   {p_organization_id:org,p_case_id:caseId,p_action_id:actionId,p_stage:'propose',p_reauth_token:token});
  expect(await allocationValueReader.loadLine(closeCaseId,claimId)).toMatchObject({formalPayroll:false,wholeMonthTotalReady:false,amount:{numeratorYen:'4131',denominator:'20'}});
  expect(stub.rpc).toHaveBeenLastCalledWith('read_attendance_v2_allocation_value_candidate',{p_organization_id:org,p_close_case_id:closeCaseId,p_claim_id:claimId});
 });
 it('global/dedicated/independent old candidate or claim OFF prevents any client/RPC probe',async()=>{
  stub.runtime.mockReturnValue(false);
  expect(await allocationValueReader.readPolicyInbox()).toBeNull();
  expect(await allocationValueReader.readClaims(closeCaseId)).toBeNull();
  stub.runtime.mockReturnValue(true);
  vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ALLOCATION_VALUE_POLICY_ENABLED','false');
  expect(await allocationValueReader.loadPolicy(caseId)).toBeNull();
  for(const flag of ['ALLOCATION_VALUE_CANDIDATE','ORDINARY_PAYROLL_CANDIDATE','ALLOCATION_CLAIM']){
   vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_'+flag+'_ENABLED','false');
   expect(await allocationValueReader.loadLine(closeCaseId,claimId)).toBeNull();
   vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_'+flag+'_ENABLED','true');
  }
  expect(stub.client).not.toHaveBeenCalled();expect(stub.rpc).not.toHaveBeenCalled();
 });
});
