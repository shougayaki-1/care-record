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

async function browserClient() {
  if (!isAttendanceV2RuntimePermitted()) return null;
  const client = await createSessionClient();
  if (!isAttendanceV2RuntimePermitted()) return null;
  return client;
}

async function mutate(name: 'confirm_attendance_v2_manual_grant_review' | 'apply_attendance_v2_manual_grant_decision',
  args: { organizationId: string; decisionId: string; reviewId: string }, proof: string) {
  const client = await browserClient();
  if (!client) return { status: 'denied' };
  const { data, error } = await client.rpc(name, {
    p_organization_id: args.organizationId, p_decision_id: args.decisionId, p_review_id: args.reviewId, p_reauth_token: proof,
  });
  return error ? null : data;
}
const access = manualGrantCaseWeb({
  permitted: isAttendanceV2RuntimePermitted,
  readWorkspace: readSelfAttendanceActiveWorkspace,
  issueProof: issueAttendanceV2PrivilegeDecisionReauth,
  async readCase({ organizationId, decisionId }) {
    const client = await browserClient();
    if (!client) return { status: 'denied' };
    const { data, error } = await client.rpc('read_attendance_v2_manual_grant_decision', {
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
