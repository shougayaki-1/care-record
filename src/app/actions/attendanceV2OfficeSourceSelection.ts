'use server';

import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { attendanceV2OfficeSourceAdmin } from '@/features/attendance-v2/office-settings/officeSourceAdmin';
import { createSessionClient } from '@/utils/supabase/auth';
import { issueAttendanceV2OfficeSourceSelectionDecisionReauth } from '@/utils/supabase/reauth';

type Ref = Readonly<{ p_org_id: string; p_decision_id: string }>;
type Response = PromiseLike<{ data: unknown; error: unknown }>;
type ScopedOfficeSourceRpc = {
  (name: 'read_attendance_v2_office_source_selection', args: { p_org_id: string; p_office_id: string; p_on_date: string }): Response;
  (name: 'review_attendance_v2_office_source_selection', args: Ref): Response;
  (name: 'approve_attendance_v2_office_source_selection' | 'apply_attendance_v2_office_source_selection', args: Ref & { p_review_id: string; p_reauth_token: string }): Response;
};

async function getRpc(): Promise<ScopedOfficeSourceRpc | null> {
  if (!isAttendanceV2RuntimePermitted()) return null;
  const client = await createSessionClient();
  if (!isAttendanceV2RuntimePermitted()) return null;
  // Shared native Database types are regenerated on the integration branch.
  return client.rpc.bind(client) as unknown as ScopedOfficeSourceRpc;
}
const officeSource = attendanceV2OfficeSourceAdmin({
  enabled: isAttendanceV2RuntimePermitted,
  issuePasswordProof: issueAttendanceV2OfficeSourceSelectionDecisionReauth,
  async lookup({ organizationId, officeId, onDate }) {
    const rpc = await getRpc();
    if (!rpc) return { status: 'denied' };
    const { data, error } = await rpc('read_attendance_v2_office_source_selection', {
      p_org_id: organizationId, p_office_id: officeId, p_on_date: onDate,
    });
    return error ? null : data;
  },
  async review({ organizationId, decisionId }) {
    const rpc = await getRpc();
    if (!rpc) return { status: 'denied' };
    const { data, error } = await rpc('review_attendance_v2_office_source_selection', {
      p_org_id: organizationId, p_decision_id: decisionId,
    });
    return error ? null : data;
  },
  async confirm({ organizationId, decisionId, reviewId, stage, reauthToken }) {
    const rpc = await getRpc();
    if (!rpc) return { status: 'denied' };
    const { data, error } = await rpc(stage === 'approve' ? 'approve_attendance_v2_office_source_selection' : 'apply_attendance_v2_office_source_selection', {
      p_org_id: organizationId, p_decision_id: decisionId, p_review_id: reviewId, p_reauth_token: reauthToken,
    });
    return error ? null : data;
  },
});

export async function readAttendanceV2OfficeSourceSelection(input: unknown) { return officeSource.lookupSource(input); }
export async function reviewAttendanceV2OfficeSourceSelection(input: unknown) { return officeSource.reviewSource(input); }
export async function confirmAttendanceV2OfficeSourceSelection(input: unknown) { return officeSource.confirmSource(input); }
