import 'server-only';
import {createSessionClient} from '@/utils/supabase/auth';
import {isAttendanceV2RuntimePermitted} from '@/features/attendance-v2/access/runtimeSwitch';
import {readSelfAttendanceActiveWorkspace} from '../../../../me/readSelfAttendanceWorkspace';
import type {OfficePreparePorts} from './officeGrantDirectory';
export const officeGrantDirectoryPorts:OfficePreparePorts={
 permitted:isAttendanceV2RuntimePermitted,readWorkspace:readSelfAttendanceActiveWorkspace,
 async readPage(org,office,after){
  const db=await createSessionClient();if(!isAttendanceV2RuntimePermitted())return null;
  const {data,error}=await db.rpc('read_attendance_v2_office_grant_prepare_directory',{p_organization_id:org,...(office?{p_office_id:office}:{}),...(after?{p_after_staff:after}:{})});
  return error||!isAttendanceV2RuntimePermitted()?null:data;
 },
 async prepare(org,o,t,p){
  const db=await createSessionClient();if(!isAttendanceV2RuntimePermitted())return undefined;
  const {data,error}=await db.rpc('prepare_attendance_v2_office_grant_from_directory',{
   p_organization_id:org,p_office_id:o.officeId,p_target_actor:t.actorId,p_target_staff:t.staffId,
   p_expected_issuer:o.issuerVersion,p_expected_binding:o.bindingVersion,p_expected_mode:o.modeVersion,
   p_expected_account:t.accountVersion,p_expected_assignment:t.assignmentVersion,p_expected_authority:t.authorityVersion,
   ...(t.incidentVersion===null?{}:{p_expected_incident:t.incidentVersion}),p_permission:p.permission,p_valid_from:p.validFrom,p_valid_until:p.validUntil,p_reason:p.reason,
  });
  return error||!isAttendanceV2RuntimePermitted()?undefined:data;
 },
};
