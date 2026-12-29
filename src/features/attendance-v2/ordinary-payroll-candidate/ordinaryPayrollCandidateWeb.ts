import 'server-only';
import { readSelfAttendanceActiveWorkspace } from '@/app/app/attendance-v2/me/readSelfAttendanceWorkspace';
import { createSessionClient } from '@/utils/supabase/auth';
import { isAttendanceV2RuntimePermitted } from '../access/runtimeSwitch';
import { ordinaryPayrollCandidateReader, type CheckPayrollAssignments, type PayrollCandidatePage } from './ordinaryPayrollCandidateReader';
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

type WorkspaceCheck = (current: Awaited<ReturnType<typeof readSelfAttendanceActiveWorkspace>>) => boolean;
type TimeFrameCheck = Parameters<typeof ordinaryPayrollCandidateReader>[0]['checkTimeFrame'];
const readerFor = (check?: WorkspaceCheck, checkTimeFrame?: TimeFrameCheck) => ordinaryPayrollCandidateReader({
  checkTimeFrame,
  permitted: ordinaryPayrollCandidateEnabled,
  readWorkspace: check ? async () => {
    const current = await readSelfAttendanceActiveWorkspace();
    return check(current) ? current : null;
  } : readSelfAttendanceActiveWorkspace,
  list: (organizationId, page) => invoke(c => c.rpc('list_attendance_v2_ordinary_payroll_candidate_page', {
    p_organization_id: organizationId, p_direction: page.direction,
    ...('anchorCaseId' in page ? { p_anchor_case_id: page.anchorCaseId } : {}),
  })),
  read: (organizationId, id) => invoke(c => c.rpc('read_attendance_v2_ordinary_payroll_candidate_case', {
    p_organization_id: organizationId, p_case_id: id,
  })),
});
const reader = readerFor();

export async function readOrdinaryPayrollCandidatePage(page: PayrollCandidatePage, check?: CheckPayrollAssignments) {
  const found = await reader.list(page, check);
  if (!found || !ordinaryPayrollCandidateEnabled() || found.deadline <= Date.now()) return null;
  const { cases, previousCaseId, nextCaseId } = found;
  return { cases, previousCaseId, nextCaseId };
}
export async function listOrdinaryPayrollCandidateCases() {
  return (await readOrdinaryPayrollCandidatePage({ direction: 'first' }))?.cases ?? null;
}
export async function readOrdinaryPayrollCandidateCase(id: string) {
  return reader.read(id);
}
// Server-only proof; never pass workspace/deadline through a page component.
export async function readOrdinaryPayrollCandidateReceipt(id: string, check?: WorkspaceCheck,
  checkTimeFrame?: TimeFrameCheck) {
  const found = await (check || checkTimeFrame ? readerFor(check, checkTimeFrame) : reader).readReceipt(id);
  return found&&ordinaryPayrollCandidateEnabled()&&found.deadline>Date.now()?found:null;
}
export async function readOrdinaryPayrollCandidateEntry() {
  const found = await reader.list({ direction: 'entry' });
  if (!found?.cases.length || !ordinaryPayrollCandidateEnabled() || found.deadline <= Date.now()) return null;
  return { workspace: found.workspace, available: true as const, deadline: found.deadline };
}
