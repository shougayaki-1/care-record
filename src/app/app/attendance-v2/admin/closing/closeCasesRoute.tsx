import 'server-only';

import { notFound } from 'next/navigation';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { createSessionClient } from '@/utils/supabase/auth';
import { issueAttendanceV2PrivilegeDecisionReauth } from '@/utils/supabase/reauth';
import { readSelfAttendanceActiveWorkspace } from '../../me/readSelfAttendanceWorkspace';
import { prepareCloseCase, confirmCloseCase, type CloseCasePorts, type CloseLane, type CloseOutcome } from './closeCaseWeb';
import { CloseCasePanel } from './CloseCasePanel';

const ports: CloseCasePorts = {
  permitted: isAttendanceV2RuntimePermitted,
  workspace: readSelfAttendanceActiveWorkspace,
  async read(lane, scope) {
    const client = await createSessionClient();
    if (!isAttendanceV2RuntimePermitted()) return null;
    const args = { p_organization_id: scope.organizationId, p_case_id: scope.caseId };
    const result = lane === 'nonwork' ? await client.rpc('read_attendance_v2_nonwork_case', args)
      : await client.rpc('read_attendance_v2_month_close_case', args);
    return !isAttendanceV2RuntimePermitted() || result.error ? null : result.data;
  },
  async proof(password, scope) {
    if (!isAttendanceV2RuntimePermitted()) return null;
    return (await issueAttendanceV2PrivilegeDecisionReauth(password, scope)).token;
  },
  async confirm(lane, scope) {
    const client = await createSessionClient();
    if (!isAttendanceV2RuntimePermitted()) return false;
    const args = { p_organization_id: scope.organizationId, p_case_id: scope.caseId, p_review_id: scope.reviewId, p_proof: scope.proof };
    const result = lane === 'nonwork' ? await client.rpc('confirm_attendance_v2_nonwork_case', args)
      : scope.revision === null ? null : await client.rpc('confirm_attendance_v2_month_close_case', { ...args, p_candidate_revision: scope.revision });
    return !isAttendanceV2RuntimePermitted() || !result || result.error ? null : result.data;
  },
};

export async function renderCloseCase(lane: CloseLane, caseId: string) {
  const prepared = await prepareCloseCase(lane, caseId, ports);
  if (!prepared || !isAttendanceV2RuntimePermitted()) notFound();
  const { view, pin } = prepared;
  async function confirm(previous: CloseOutcome, form: FormData) {
    'use server';
    return confirmCloseCase(pin, previous, form, ports);
  }
  return <CloseCasePanel lane={lane} view={view} action={view.status === 'ready' && view.canReauthenticateWithPassword ? confirm : undefined} />;
}
