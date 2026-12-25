import 'server-only';
import { createSessionClient } from '@/utils/supabase/auth';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { ordinaryPayrollTrialWeb } from '@/features/attendance-v2/ordinary-payroll/ordinaryPayrollTrialWeb';
import { readSelfAttendanceActiveWorkspace } from '../../../../me/readSelfAttendanceWorkspace';

export function ordinaryTrialPermitted(){return isAttendanceV2RuntimePermitted()
  && process.env.CARE_RECORD_ATTENDANCE_V2_ORDINARY_PAYROLL_VERIFICATION_ENABLED==='true';}
export const ordinaryTrialHandler=ordinaryPayrollTrialWeb({enabled:ordinaryTrialPermitted,workspace:readSelfAttendanceActiveWorkspace,
 async read(org,caseId){
  const client=await createSessionClient();if(!ordinaryTrialPermitted())return null;
  const {data,error}=await client.rpc('read_attendance_v2_ordinary_payroll_trial',{p_organization_id:org,p_case_id:caseId});
  return error||!ordinaryTrialPermitted()?null:data;
 },async compare(args){
  const client=await createSessionClient();if(!ordinaryTrialPermitted())return null;
  const {data,error}=await client.rpc('preview_attendance_v2_ordinary_payroll_trial',{p_organization_id:args.organizationId,p_case_id:args.caseId,
   p_expected_close_version:args.closeVersion,p_expected_rate_version:args.rateVersion,p_candidate_hourly_yen:args.candidateHourlyYen});
  return error||!ordinaryTrialPermitted()?null:data;
 }});
