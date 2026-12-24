import 'server-only';

import { isAttendanceV2RuntimePermitted } from '../access/runtimeSwitch';
import { createSessionClient } from '@/utils/supabase/auth';
import { issueAttendanceV2OfficeSettingsGrantReviewReauth, issueAttendanceV2PrivilegeDecisionReauth } from '@/utils/supabase/reauth';
import {
  officeGrantCase, officeGrantConfirmation, officeGrantEffectReply, officeGrantPrepareReply,
  officeGrantProof, officeGrantProposal, officeGrantReviewReply, officeGrantUsage,
} from './officeGrantContract';

const denied = { status: 'denied' } as const;
const held = { status: 'held' } as const;
const unknown = { status: 'unknown' } as const;
type Reply = PromiseLike<{ error: unknown; data: unknown }>;
type Permission = 'read-office-settings' | 'configure-office-settings';
type Ref = { p_org_id: string; p_case_id: string };
type Proof = Ref & { p_review_id: string; p_token: string };
type Rpc = {
  (name: 'prepare_attendance_v2_office_settings_grant', args: {
    p_org_id: string; p_office_id: string; p_permission: Permission; p_action: 'issue' | 'revoke-grant';
    p_target_actor_id: string; p_target_staff_id: string; p_replace_version: number | null;
    p_valid_from: string | null; p_valid_until: string | null; p_reason: string;
  }): Reply;
  (name: 'review_attendance_v2_office_settings_grant', args: Ref): Reply;
  (name: 'confirm_attendance_v2_office_settings_grant_review' | 'apply_attendance_v2_office_settings_grant', args: Proof): Reply;
  (name: 'check_attendance_v2_office_settings_authority', args: { p_org_id: string; p_office_id: string; p_permission: Permission }): Reply;
};

async function acquire() {
  const session = await createSessionClient();
  // These RPCs are defined in 210. The shared generated type is released separately.
  return session.rpc.bind(session) as unknown as Rpc;
}

export async function proposeOfficeGrant(input: unknown) {
  let dispatched = false;
  try {
    const parsed = officeGrantProposal.safeParse(input);
    if (!parsed.success || !isAttendanceV2RuntimePermitted()) return denied;
    const rpc = await acquire();
    if (!isAttendanceV2RuntimePermitted()) return denied;
    const s = parsed.data;
    dispatched = true;
    const response = await rpc('prepare_attendance_v2_office_settings_grant', {
      p_org_id: s.organizationId, p_office_id: s.officeId, p_permission: s.permission, p_action: s.action,
      p_target_actor_id: s.targetActorId, p_target_staff_id: s.targetStaffId, p_reason: s.reason,
      p_replace_version: s.action === 'revoke-grant' ? s.replaceVersion : null,
      p_valid_from: s.action === 'issue' ? s.validFrom : null, p_valid_until: s.action === 'issue' ? s.validUntil : null,
    });
    const reply = officeGrantPrepareReply.safeParse(response.data);
    return isAttendanceV2RuntimePermitted() && !response.error && reply.success ? reply.data : unknown;
  } catch {
    return dispatched ? unknown : denied;
  }
}

export async function inspectOfficeGrant(input: unknown) {
  try {
    const parsed = officeGrantCase.safeParse(input);
    if (!parsed.success || !isAttendanceV2RuntimePermitted()) return denied;
    const rpc = await acquire();
    if (!isAttendanceV2RuntimePermitted()) return denied;
    const { organizationId, caseId } = parsed.data;
    const response = await rpc('review_attendance_v2_office_settings_grant', { p_org_id: organizationId, p_case_id: caseId });
    const reply = officeGrantReviewReply.safeParse(response.data);
    if (!isAttendanceV2RuntimePermitted() || response.error || !reply.success) return denied;
    if (reply.data.status === 'ready' && reply.data.caseId !== caseId) return denied;
    return reply.data;
  } catch {
    return denied;
  }
}

export async function confirmOfficeGrant(input: unknown, stage: 'review' | 'apply') {
  let dispatched = false;
  try {
    const parsed = officeGrantConfirmation.safeParse(input);
    if (!parsed.success || !isAttendanceV2RuntimePermitted()) return denied;
    const s = parsed.data;
    const selection = { organizationId: s.organizationId, caseId: s.caseId };
    const scope = await inspectOfficeGrant(selection);
    if (scope.status !== 'ready' || scope.reviewId !== s.reviewId || scope.stage !== stage
      || !scope.canReauthenticateWithPassword || !isAttendanceV2RuntimePermitted()) return scope.status === 'denied' ? denied : held;
    const pins = { organizationId: s.organizationId, decisionId: s.caseId, reviewId: s.reviewId };
    const proof = await (stage === 'review' ? issueAttendanceV2OfficeSettingsGrantReviewReauth(s.password, pins)
      : issueAttendanceV2PrivilegeDecisionReauth(s.password, pins));
    if (!officeGrantProof.safeParse(proof.token).success || !isAttendanceV2RuntimePermitted()) return held;
    const rpc = await acquire();
    if (!isAttendanceV2RuntimePermitted()) return held;
    dispatched = true;
    const response = await rpc(stage === 'review' ? 'confirm_attendance_v2_office_settings_grant_review' : 'apply_attendance_v2_office_settings_grant', {
      p_org_id: s.organizationId, p_case_id: s.caseId, p_review_id: s.reviewId, p_token: proof.token,
    });
    const reply = officeGrantEffectReply.safeParse(response.data);
    if (!isAttendanceV2RuntimePermitted() || response.error || !reply.success
      || (stage === 'review' && reply.data.status === 'applied') || (stage === 'apply' && reply.data.status === 'confirmed')) return unknown;
    return reply.data;
  } catch {
    return dispatched ? unknown : held;
  }
}

export async function checkOfficeGrant(input: unknown): Promise<boolean> {
  try {
    const parsed = officeGrantUsage.safeParse(input);
    if (!parsed.success || !isAttendanceV2RuntimePermitted()) return false;
    const rpc = await acquire();
    if (!isAttendanceV2RuntimePermitted()) return false;
    const response = await rpc('check_attendance_v2_office_settings_authority', {
      p_org_id: parsed.data.organizationId, p_office_id: parsed.data.officeId, p_permission: parsed.data.permission,
    });
    return isAttendanceV2RuntimePermitted() && !response.error && response.data === true;
  } catch {
    return false;
  }
}
