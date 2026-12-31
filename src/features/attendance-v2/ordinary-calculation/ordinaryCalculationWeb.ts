import 'server-only';
import { createSessionClient } from '@/utils/supabase/auth';
import { readSelfAttendanceActiveWorkspace } from '@/app/app/attendance-v2/me/readSelfAttendanceWorkspace';
import { isAttendanceV2RuntimePermitted } from '../access/runtimeSwitch';
import { ordinaryCalculationReader, type BeforeTimeRecheck } from './ordinaryCalculationReader';
export type { OrdinaryCalculationView, OrdinaryCalculationReason, OrdinaryCalculationMeasure } from './calculateOrdinaryCandidate';
export type { OrdinaryCalculationCase } from './ordinaryCalculationReader';

export function ordinaryCalculationEnabled(){
  return isAttendanceV2RuntimePermitted()&&process.env.CARE_RECORD_ATTENDANCE_V2_ORDINARY_CALCULATION_ENABLED==='true';
}
type Client=Awaited<ReturnType<typeof createSessionClient>>;
async function invoke(call:(client:Client)=>PromiseLike<{data:unknown;error:unknown}>){
  if(!ordinaryCalculationEnabled())return null;
  const client=await createSessionClient();
  if(!ordinaryCalculationEnabled())return null;
  const v=await call(client);
  if(!ordinaryCalculationEnabled())return null;
  if(v.error){
    if(typeof v.error==='object' && 'code' in v.error && v.error.code==='42501')return null;
    throw new Error('ordinary-read-unavailable');
  }
  return v.data;
}
type WorkspaceCheck = (current: Awaited<ReturnType<typeof readSelfAttendanceActiveWorkspace>>) => boolean;
const readerFor = (check?: WorkspaceCheck) => ordinaryCalculationReader({
  permitted:ordinaryCalculationEnabled,
  readWorkspace: check ? async () => {
    const current = await readSelfAttendanceActiveWorkspace();
    return check(current) ? current : null;
  } : readSelfAttendanceActiveWorkspace,
  list:org=>invoke(c=>c.rpc('list_attendance_v2_ordinary_calculation_cases',{p_organization_id:org})),
  read:(org,caseId)=>invoke(c=>c.rpc('read_attendance_v2_ordinary_calculation_case',{p_organization_id:org,p_case_id:caseId})),
});
const reader = readerFor();
export async function listOrdinaryCalculationCases(){
  const result=await reader.list();
  return result&&ordinaryCalculationEnabled()?result.cases:null;
}
export async function readOrdinaryCalculationPage(caseId: string) {
  const result = await reader.readPage(caseId);
  return result && ordinaryCalculationEnabled() && (!('deadline' in result) || result.deadline > Date.now()) ? result : null;
}
export async function readOrdinaryCalculationCase(caseId:string){return reader.read(caseId);}
// Server-only admission receipt for cross-screen navigation.
export async function readOrdinaryCalculationReceipt(caseId:string, beforeFinal?: BeforeTimeRecheck, check?: WorkspaceCheck){
  const result=await (check ? readerFor(check) : reader).readReceipt(caseId, beforeFinal);
  return result&&ordinaryCalculationEnabled()&&result.deadline>Date.now()?result:null;
}
export async function readOrdinaryCalculationEntry(){
  const result=await reader.list();
  if(!result?.cases.length||!ordinaryCalculationEnabled()||result.deadline<=Date.now())return null;
  return {workspace:result.workspace,available:true as const,deadline:result.deadline};
}
