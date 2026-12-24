'use server';

import { isAttendanceV2SetupRuntimePermitted } from '@/features/attendance-v2/setup-mode/runtimeSwitch';
import { attendanceV2OfficeDecisionAdmin } from '@/features/attendance-v2/privileged-delegation/officeDecisionAdmin';
import { attendanceV2SetupModeAdmin } from '@/features/attendance-v2/setup-mode/setupModeAdmin';
import { createSessionClient } from '@/utils/supabase/auth';
import { issueAttendanceV2PrivilegeDecisionReauth, issueAttendanceV2SetupModeDecisionReauth } from '@/utils/supabase/reauth';

type ReviewArgs = Readonly<{ p_org_id: string; p_decision_id: string }>;
type ApplyArgs = ReviewArgs & Readonly<{ p_review_id: string; p_reauth_token: string }>;
type Reply = PromiseLike<{ data: unknown; error: unknown }>;
type SetupRpc = {
  (name: 'review_attendance_v2_setup_mode_decision' | 'review_attendance_v2_setup_initial_responsible', args: ReviewArgs): Reply;
  (name: 'apply_attendance_v2_setup_mode_decision' | 'apply_attendance_v2_setup_initial_responsible', args: ApplyArgs): Reply;
};

async function getSetupRpc(): Promise<SetupRpc | null> {
  if (!isAttendanceV2SetupRuntimePermitted()) return null;
  const client = await createSessionClient();
  if (!isAttendanceV2SetupRuntimePermitted()) return null;
  // The integration regenerates the shared Database type from its exact SQL.
  return client.rpc.bind(client) as unknown as SetupRpc;
}

const setupMode = attendanceV2SetupModeAdmin({
  enabled: isAttendanceV2SetupRuntimePermitted,
  checkPassword: issueAttendanceV2SetupModeDecisionReauth,
  async read({ organizationId, decisionId }) {
    const rpc = await getSetupRpc();
    if (!rpc) return null;
    const { data, error } = await rpc('review_attendance_v2_setup_mode_decision', {
      p_org_id: organizationId, p_decision_id: decisionId,
    });
    return error ? null : data;
  },
  async apply({ organizationId, decisionId, reviewId, reauthToken }) {
    const rpc = await getSetupRpc();
    if (!rpc) return { status: 'denied' };
    const { data, error } = await rpc('apply_attendance_v2_setup_mode_decision', {
      p_org_id: organizationId, p_decision_id: decisionId, p_review_id: reviewId, p_reauth_token: reauthToken,
    });
    return error ? null : data;
  },
});

const initialResponsible = attendanceV2OfficeDecisionAdmin({
  enabled: isAttendanceV2SetupRuntimePermitted,
  checkPassword: issueAttendanceV2PrivilegeDecisionReauth,
  async connect() {
    const rpc = await getSetupRpc();
    return {
      async read({ organizationId, decisionId }) {
        if (!rpc) return null;
        const { data, error } = await rpc('review_attendance_v2_setup_initial_responsible', {
          p_org_id: organizationId, p_decision_id: decisionId,
        });
        return error ? null : data;
      },
      async apply({ organizationId, decisionId, reviewId, reauthToken }) {
        if (!rpc) return { status: 'denied' };
        const { data, error } = await rpc('apply_attendance_v2_setup_initial_responsible', {
          p_org_id: organizationId, p_decision_id: decisionId, p_review_id: reviewId, p_reauth_token: reauthToken,
        });
        return error ? null : data;
      },
    };
  },
});

export async function readAttendanceV2SetupModeDecision(input: unknown) { return setupMode.read(input); }
export async function confirmAttendanceV2SetupModeDecision(input: unknown) { return setupMode.confirm(input); }
export async function readAttendanceV2SetupInitialResponsible(input: unknown) { return initialResponsible.read(input); }
export async function confirmAttendanceV2SetupInitialResponsible(input: unknown) { return initialResponsible.confirm(input); }
