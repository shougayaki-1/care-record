'use server';

import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { attendanceV2OfficeDecisionAdmin } from '@/features/attendance-v2/privileged-delegation/officeDecisionAdmin';
import { createSessionClient } from '@/utils/supabase/auth';
import { issueAttendanceV2PrivilegeDecisionReauth } from '@/utils/supabase/reauth';

type PlainArgs = { p_org_id: string; p_decision_id: string };
type ApplyArgs = PlainArgs & { p_review_id: string; p_reauth_token: string };
type ScopedDecisionRpc = {
  (name: 'review_attendance_v2_privilege_office_decision', args: PlainArgs): PromiseLike<{ data: unknown; error: unknown }>;
  (name: 'apply_attendance_v2_privilege_office_decision', args: ApplyArgs): PromiseLike<{ data: unknown; error: unknown }>;
};

const admin = attendanceV2OfficeDecisionAdmin({
  enabled: isAttendanceV2RuntimePermitted,
  checkPassword: issueAttendanceV2PrivilegeDecisionReauth,
  connect: async () => {
    const supabase = await createSessionClient();
    // Deliberately narrow; integration owns building the shared generated
    // Database type after both source migrations. The SQL derives identity
    // and purpose from the same cookie-scoped verified database session.
    const rpc = supabase.rpc.bind(supabase) as unknown as ScopedDecisionRpc;
    return {
      read: async ({ organizationId, decisionId }) => {
        const { data, error } = await rpc('review_attendance_v2_privilege_office_decision', {
          p_org_id: organizationId, p_decision_id: decisionId,
        });
        return error ? null : data;
      },
      apply: async ({ organizationId, decisionId, reviewId, reauthToken }) => {
        const { data, error } = await rpc('apply_attendance_v2_privilege_office_decision', {
          p_org_id: organizationId, p_decision_id: decisionId, p_review_id: reviewId, p_reauth_token: reauthToken,
        });
        return error ? null : data;
      },
    };
  },
});

export async function readAttendanceV2PrivilegeOfficeDecision(input: unknown) {
  return admin.read(input);
}

// The bound proof never leaves the Server Action. One explicit human request
// verifies the password then dispatches exactly one immutable reviewed decision.
export async function confirmAttendanceV2PrivilegeOfficeDecision(input: unknown) {
  return admin.confirm(input);
}
