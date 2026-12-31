import 'server-only';
import { createSessionClient } from '@/utils/supabase/auth';
import { sanitizeDbError } from '@/utils/errors';
import { issueAttendanceV2PrivilegeDecisionReauth } from '@/utils/supabase/reauth';
import { multirateEnabled } from '@/features/attendance-v2/multirate/multirateWeb';
import { statementHandler } from '@/features/attendance-v2/ordinary-payroll-candidate/statementWeb';
import { verificationWorkspace } from '@/features/attendance-v2/ordinary-payroll-candidate/payrollVerificationInbox';
import { readSelfAttendanceActiveWorkspace } from '../../me/readSelfAttendanceWorkspace';
import { payrollSourceVerificationEnabled } from './payrollVerificationPorts';

export function statementsEnabled() {
  return payrollSourceVerificationEnabled()
    && process.env.CARE_RECORD_ATTENDANCE_V2_PAYROLL_VALUE_EVIDENCE_ENABLED === 'true';
}

type Client = Awaited<ReturnType<typeof createSessionClient>>;
async function run(call: (db: Client) => PromiseLike<{ data: unknown; error: unknown }>) {
  if (!statementsEnabled()) return null;
  const db = await createSessionClient();
  if (!statementsEnabled()) return null;
  const result = await call(db);
  if (result.error) throw sanitizeDbError(result.error, 'attendanceV2Statement');
  return statementsEnabled() ? result.data : null;
}

const access = { permitted: statementsEnabled, workspace: readSelfAttendanceActiveWorkspace };
export const statements = statementHandler({
  ...access, multi: multirateEnabled,
  proof: issueAttendanceV2PrivilegeDecisionReauth,
  read: ref => run(db => db.rpc('read_attendance_v2_statement', { p_org: ref.organizationId, p_case: ref.caseId })),
  apply: a => run(db => db.rpc('apply_attendance_v2_statement', {
    p_org: a.organizationId, p_case: a.caseId, p_pin: a.pin, p_request: a.requestId, p_stage: a.stage, p_token: a.token,
  })),
});

export async function statementEntry(caseId: string) {
  try {
    const actor = await verificationWorkspace(access);
    if (!actor) return null;
    const shown = await run(db => db.rpc('probe_attendance_v2_statement', { p_org: actor.organizationId, p_case: caseId }));
    return shown === true && (await verificationWorkspace(access))?.key === actor.key && statementsEnabled() ? actor.key : null;
  } catch { return null; }
}
