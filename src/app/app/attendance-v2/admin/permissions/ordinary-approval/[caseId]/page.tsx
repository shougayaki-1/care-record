import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { createSessionClient } from '@/utils/supabase/auth';
import { issueAttendanceV2PrivilegeDecisionReauth } from '@/utils/supabase/reauth';
import { readSelfAttendanceActiveWorkspace } from '../../../../me/readSelfAttendanceWorkspace';
import { OrdinaryApprovalCaseView, type ConfirmOrdinaryApproval } from './OrdinaryApprovalCaseView';
import { ordinaryApprovalCaseWeb } from './ordinaryApprovalCaseWeb';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

async function sessionClient() {
  if (!isAttendanceV2RuntimePermitted()) return null;
  const client = await createSessionClient();
  return isAttendanceV2RuntimePermitted() ? client : null;
}

type CaseWrite = { organizationId: string; caseId: string; reviewId: string };
async function mutate(
  method: 'confirm_attendance_v2_ordinary_approval_case' | 'apply_attendance_v2_ordinary_approval_case',
  scope: CaseWrite, proof: string,
) {
  const db = await sessionClient();
  if (!db) return { status: 'denied' };
  const { data, error } = await db.rpc(method, {
    p_organization_id: scope.organizationId, p_case_id: scope.caseId, p_review_id: scope.reviewId, p_reauth_token: proof,
  });
  return error || !isAttendanceV2RuntimePermitted() ? null : data;
}

const handler = ordinaryApprovalCaseWeb({
  enabled: isAttendanceV2RuntimePermitted,
  readWorkspace: readSelfAttendanceActiveWorkspace,
  async readCase(scope) {
    const db = await sessionClient();
    if (!db) return { status: 'denied' };
    const { data, error } = await db.rpc('read_attendance_v2_ordinary_approval_case', {
      p_organization_id: scope.organizationId, p_case_id: scope.caseId,
    });
    return error || !isAttendanceV2RuntimePermitted() ? null : data;
  },
  async proof(password, binding) {
    if (!isAttendanceV2RuntimePermitted()) return null;
    const { token } = await issueAttendanceV2PrivilegeDecisionReauth(password, binding);
    return isAttendanceV2RuntimePermitted() ? token : null;
  },
  confirmReview: (scope, proof) => mutate('confirm_attendance_v2_ordinary_approval_case', scope, proof),
  apply: (scope, proof) => mutate('apply_attendance_v2_ordinary_approval_case', scope, proof),
});

export default async function OrdinaryApprovalCasePage({ params }: Readonly<{ params: Promise<{ caseId: string }> }>) {
  if (!isAttendanceV2RuntimePermitted()) notFound();
  const { caseId } = await params;
  const result = await handler.read(caseId);
  if (!isAttendanceV2RuntimePermitted() || result.state === 'denied') notFound();
  if (result.state !== 'ready') return <OrdinaryApprovalCaseView initialOutcome={result.state} />;
  const { view, pin } = result;
  const action: ConfirmOrdinaryApproval = async (prior, form) => {
    'use server';
    return handler.dispatch(pin, prior, form);
  };
  return <OrdinaryApprovalCaseView view={view} action={view.canReauthenticateWithPassword ? action : undefined} />;
}
