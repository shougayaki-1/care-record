import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
const stub=vi.hoisted(()=>({
 rpc:vi.fn(),createClient:vi.fn(),permitted:vi.fn(),workspace:vi.fn(),proof:vi.fn(),
}));
vi.mock('@/utils/supabase/auth',()=>({createSessionClient:stub.createClient}));
vi.mock('@/utils/supabase/reauth',()=>({issueAttendanceV2PrivilegeDecisionReauth:stub.proof}));
vi.mock('@/features/attendance-v2/access/runtimeSwitch',()=>({isAttendanceV2RuntimePermitted:stub.permitted}));
vi.mock('../me/readSelfAttendanceWorkspace',()=>({readSelfAttendanceActiveWorkspace:stub.workspace}));
import {allocationClaimReader} from './allocationClaimPorts';

const caseId='a1000000-0000-4000-8000-000000000001';
const org='a1000000-0000-4000-8000-000000000002';
const actorId='a1000000-0000-4000-8000-000000000003';
const sessionId='a1000000-0000-4000-8000-000000000004';
const actionId='a1000000-0000-4000-8000-000000000005';
const token='a'.repeat(43);
const base={caseId,stage:'submit',workerLabel:'合成職員',workDate:'2026-06-20',periodFrom:'2026-06-01',periodUntil:'2026-07-01',
 itemLabel:'合成距離',kind:'expense',unit:'distance',replacesPrior:false,expiresAt:'9999-01-01T00:00:00Z'};
const view={...base,status:'ready',operand:null,actionId,canReauthenticateWithPassword:true};

beforeEach(()=>{
 vi.resetAllMocks();vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ALLOCATION_CLAIM_ENABLED','true');
 stub.permitted.mockReturnValue(true);stub.createClient.mockResolvedValue({rpc:stub.rpc});
 stub.workspace.mockResolvedValue({organizationId:org,actorId,sessionId});stub.proof.mockResolvedValue({token});
});
afterEach(()=>vi.unstubAllEnvs());
describe('allocation claim official 244-generated RPC boundary',()=>{
 it('default null cursor omission and explicit cursor use only the authenticated session',async()=>{
  stub.rpc.mockResolvedValue({data:{status:'ready',tasks:[base],nextCursor:null},error:null});
  expect(await allocationClaimReader.readInbox()).not.toBeNull();
  expect(stub.rpc).toHaveBeenNthCalledWith(1,'list_attendance_v2_allocation_claims',{p_organization_id:org});
  expect(stub.rpc).toHaveBeenNthCalledWith(2,'list_attendance_v2_allocation_claims',{p_organization_id:org});
  expect(await allocationClaimReader.readInbox(caseId)).not.toBeNull();
  expect(stub.rpc).toHaveBeenNthCalledWith(3,'list_attendance_v2_allocation_claims',{p_organization_id:org,p_after:caseId});
 });
 it('sends SQL mutually-exclusive arguments as explicit null and preserves source precision',async()=>{
  for(const stage of ['submit','confirm'] as const){
   const operand=stage==='submit'?'10.2000':null;
   const decision=stage==='confirm'?'confirmed':null;
   stub.rpc.mockImplementation(async(name:string)=>name==='read_attendance_v2_allocation_claim'
    ?{data:{...view,stage,operand:stage==='confirm'?'10.2000':null},error:null}
    :{data:{status:stage==='submit'?'submitted':'confirmed'},error:null});
   const found=await allocationClaimReader.load(caseId);
   expect(found?.pin).not.toBeNull();
   const form=new FormData();form.set('password','synthetic-password');form.set('sourceReceipt',caseId);
   if(operand!==null)form.set('operand',operand);if(decision!==null)form.set('decision',decision);
   expect(await allocationClaimReader.submit(found!.pin!,form)).toEqual({status:stage==='submit'?'submitted':'confirmed'});
   expect(stub.rpc).toHaveBeenLastCalledWith('act_attendance_v2_allocation_claim',{p_organization_id:org,p_case_id:caseId,
    p_action_id:actionId,p_stage:stage,p_operand:operand,p_decision:decision,p_reauth_token:token});
  }
 });
 it('global or dedicated OFF prevents any new session client or RPC',async()=>{
  stub.permitted.mockReturnValue(false);
  expect(await allocationClaimReader.readInbox()).toBeNull();
  stub.permitted.mockReturnValue(true);vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ALLOCATION_CLAIM_ENABLED','false');
  expect(await allocationClaimReader.load(caseId)).toBeNull();expect(stub.createClient).not.toHaveBeenCalled();expect(stub.rpc).not.toHaveBeenCalled();
 });
});
