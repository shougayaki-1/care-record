import 'server-only';
import { readSelfAttendanceActiveWorkspace } from '@/app/app/attendance-v2/me/readSelfAttendanceWorkspace';
import { createSessionClient } from '@/utils/supabase/auth';
import { isAttendanceV2RuntimePermitted } from '../access/runtimeSwitch';
import { ordinaryPayrollCandidateReader } from './ordinaryPayrollCandidateReader';
export type { OrdinaryPayrollCandidateView } from './calculateOrdinaryPayrollCandidate';
export type { OrdinaryPayrollCandidateCase } from './ordinaryPayrollCandidateReader';

export function ordinaryPayrollCandidateEnabled() {
  return isAttendanceV2RuntimePermitted() && process.env.CARE_RECORD_ATTENDANCE_V2_ORDINARY_PAYROLL_CANDIDATE_ENABLED === 'true';
}

type Client = Awaited<ReturnType<typeof createSessionClient>>;
async function invoke(call: (client: Client) => PromiseLike<{ data: unknown; error: unknown }>) {
  if (!ordinaryPayrollCandidateEnabled()) return null;
  const client = await createSessionClient();
  if (!ordinaryPayrollCandidateEnabled()) return null;
  const response = await call(client);
  return response.error || !ordinaryPayrollCandidateEnabled() ? null : response.data;
}

const reader = ordinaryPayrollCandidateReader({
  permitted: ordinaryPayrollCandidateEnabled, readWorkspace: readSelfAttendanceActiveWorkspace,
  list: organizationId => invoke(c => c.rpc('list_attendance_v2_ordinary_payroll_candidate_cases', { p_organization_id: organizationId })),
  read: (organizationId, id) => invoke(c => c.rpc('read_attendance_v2_ordinary_payroll_candidate_case', {
    p_organization_id: organizationId, p_case_id: id,
  })),
});

export async function listOrdinaryPayrollCandidateCases() {
  const found = await reader.list();
  return found && ordinaryPayrollCandidateEnabled() && found.deadline > Date.now() ? found.cases : null;
}
export async function readOrdinaryPayrollCandidateCase(id: string) {
  return reader.read(id);
}
// Server-only proof; never pass workspace/deadline through a page component.
export async function readOrdinaryPayrollCandidateReceipt(id: string) {
  const found=await reader.readReceipt(id);
  return found&&ordinaryPayrollCandidateEnabled()&&found.deadline>Date.now()?found:null;
}
export async function readOrdinaryPayrollCandidateEntry() {
  const found = await reader.list();
  if (!found?.cases.length || !ordinaryPayrollCandidateEnabled() || found.deadline <= Date.now()) return null;
  return { workspace: found.workspace, available: true as const, deadline: found.deadline };
}
