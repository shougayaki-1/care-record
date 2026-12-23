import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { createSessionClient } from '@/utils/supabase/auth';
import { issueAttendanceV2PrivilegeDecisionReauth } from '@/utils/supabase/reauth';
import { readSelfAttendanceActiveWorkspace } from '../../../../me/readSelfAttendanceWorkspace';
import { ManualGrantCaseScreen, type ConfirmManualGrantCaseAction } from './ManualGrantCaseScreen';
import { manualGrantCaseWeb } from './manualGrantCaseWeb';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

type Scope = { p_organization_id: string; p_decision_id: string };
type Reply = PromiseLike<{ data: unknown; error: unknown }>;
type Rpc = {
  (name: 'read_attendance_v2_manual_grant_decision', args: Scope): Reply;
  (name: 'confirm_attendance_v2_manual_grant_review' | 'apply_attendance_v2_manual_grant_decision',
    args: Scope & { p_review_id: string; p_reauth_token: string }): Reply;
};

async function browserRpc() {
  if (!isAttendanceV2RuntimePermitted()) return null;
  const client = await createSessionClient();
  if (!isAttendanceV2RuntimePermitted()) return null;
  // The named RPCs belong to the SDK-generated types in the 213/214 integration.
  return client.rpc.bind(client) as unknown as Rpc;
}

async function mutate(name: 'confirm_attendance_v2_manual_grant_review' | 'apply_attendance_v2_manual_grant_decision',
  args: { organizationId: string; decisionId: string; reviewId: string }, proof: string) {
  const rpc = await browserRpc();
  if (!rpc) return { status: 'denied' };
  const { data, error } = await rpc(name, {
    p_organization_id: args.organizationId, p_decision_id: args.decisionId, p_review_id: args.reviewId, p_reauth_token: proof,
  });
  return error ? null : data;
}
const access = manualGrantCaseWeb({
  permitted: isAttendanceV2RuntimePermitted,
  readWorkspace: readSelfAttendanceActiveWorkspace,
  issueProof: issueAttendanceV2PrivilegeDecisionReauth,
  async readCase({ organizationId, decisionId }) {
    const rpc = await browserRpc();
    if (!rpc) return { status: 'denied' };
    const { data, error } = await rpc('read_attendance_v2_manual_grant_decision', {
      p_organization_id: organizationId, p_decision_id: decisionId,
    });
    return error ? null : data;
  },
  confirmReview: (args, proof) => mutate('confirm_attendance_v2_manual_grant_review', args, proof),
  apply: (args, proof) => mutate('apply_attendance_v2_manual_grant_decision', args, proof),
});

export default async function SelfSubmissionGrantCasePage({ params }: Readonly<{ params: Promise<{ caseId: string }> }>) {
  if (!isAttendanceV2RuntimePermitted()) notFound();
  const { caseId } = await params;
  const result = await access.read(caseId);
  if (!isAttendanceV2RuntimePermitted() || result.state === 'denied') notFound();
  if (result.state !== 'ready') return <ManualGrantCaseScreen initialOutcome={result.state} />;

  const { pin, view } = result;
  if (!view.canReauthenticateWithPassword) return <ManualGrantCaseScreen view={view} />;
  const confirm: ConfirmManualGrantCaseAction = async (previous, form) => {
    'use server';
    return access.dispatch(pin, previous, form);
  };
  return <ManualGrantCaseScreen key={caseId + ':' + view.stage} view={view} confirmAction={confirm} />;
}
