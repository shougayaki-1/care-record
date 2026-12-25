import 'server-only';
import { createSessionClient } from '@/utils/supabase/auth';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { ordinaryPayrollTaskWeb } from '@/features/attendance-v2/ordinary-payroll/ordinaryPayrollTasksWeb';
import { ordinaryPayrollOffersWeb } from '@/features/attendance-v2/ordinary-payroll/ordinaryPayrollOffersWeb';
import { ordinaryPayrollWorkbenchWeb } from '@/features/attendance-v2/ordinary-payroll/ordinaryPayrollWorkbenchWeb';
import { readSelfAttendanceActiveWorkspace } from '../../me/readSelfAttendanceWorkspace';

export function ordinaryPayrollWorkbenchEnabled() {
  return isAttendanceV2RuntimePermitted() && process.env.CARE_RECORD_ATTENDANCE_V2_ORDINARY_PAYROLL_VERIFICATION_ENABLED==='true';
}
const enabled=ordinaryPayrollWorkbenchEnabled;
const taskHandler=ordinaryPayrollTaskWeb({enabled,workspace:readSelfAttendanceActiveWorkspace,async list(organizationId,periodStart){
  if(!enabled())return null;
  const client=await createSessionClient();
  if(!enabled())return null;
  const {data,error}=await client.rpc('list_attendance_v2_ordinary_payroll_tasks',{p_organization_id:organizationId,p_period_start:periodStart});
  return error||!enabled()?null:data;
}});
const offerHandler=ordinaryPayrollOffersWeb({enabled,workspace:readSelfAttendanceActiveWorkspace,async list(organizationId,periodStart){
  if(!enabled())return null;
  const client=await createSessionClient();
  if(!enabled())return null;
  const {data,error}=await client.rpc('list_attendance_v2_ordinary_payroll_offers',{p_organization_id:organizationId,p_period_start:periodStart});
  return error||!enabled()?null:data;
},async start(organizationId,offerId){
  if(!enabled())return null;
  const client=await createSessionClient();
  if(!enabled())return null;
  const {data,error}=await client.rpc('start_attendance_v2_ordinary_payroll_offer',{p_organization_id:organizationId,p_offer_id:offerId});
  return error||!enabled()?null:data;
}});
const workbench=ordinaryPayrollWorkbenchWeb({enabled,workspace:readSelfAttendanceActiveWorkspace,tasks:taskHandler.read,offers:offerHandler.read});
export const readOrdinaryPayrollWorkbench=workbench.read;
export const readOrdinaryPayrollEntry=workbench.readEntry;
export const startOrdinaryPayrollOffer=offerHandler.start;
