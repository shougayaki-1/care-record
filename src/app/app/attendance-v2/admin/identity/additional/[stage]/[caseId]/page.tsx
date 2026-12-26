import { randomUUID } from 'node:crypto';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { withSafeError } from '@/utils/errors';
import { createSessionClient } from '@/utils/supabase/auth';
import { issueAttendanceV2IdentitySetupDecisionReauth } from '@/utils/supabase/reauth';
import { readSelfAttendanceActiveWorkspace } from '../../../../../me/readSelfAttendanceWorkspace';
import { IdentityStagePanel } from '../../IdentityAdditionalPanels';
import { confirmStage, readStage, readStageReceipt, type ConfirmOutcome, type Proof, type Scope, type WriteScope } from '../../additionalIdentityWeb';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

const ports = {
  permitted: isAttendanceV2RuntimePermitted,
  readWorkspace: readSelfAttendanceActiveWorkspace,
  async readCase(scope: Scope) {
    const db = await createSessionClient();
    if (!isAttendanceV2RuntimePermitted()) return null;
    const { data, error } = await db.rpc('read_attendance_v2_additional_identity_case', {
      p_organization_id: scope.organizationId, p_case_id: scope.caseId, p_stage: scope.stage,
    });
    return error || !isAttendanceV2RuntimePermitted() ? null : data;
  },
  async canReauthenticate() {
    const db = await createSessionClient();
    if (!isAttendanceV2RuntimePermitted()) return false;
    const { data, error } = await db.rpc('current_user_has_password');
    return !error && data === true && isAttendanceV2RuntimePermitted();
  },
  async issueProof(password: string, scope: Proof) {
    if (!isAttendanceV2RuntimePermitted()) return null;
    const result = await issueAttendanceV2IdentitySetupDecisionReauth(password, scope);
    return isAttendanceV2RuntimePermitted() ? result.token : null;
  },
  async confirmCase(scope: WriteScope) {
    const db = await createSessionClient();
    if (!isAttendanceV2RuntimePermitted()) return false;
    const { data, error } = await db.rpc('confirm_attendance_v2_additional_identity_case', {
      p_organization_id: scope.organizationId, p_case_id: scope.caseId, p_stage: scope.stage,
      p_expected_mode_version: scope.expectedModeVersion, p_reauth_token: scope.reauthToken,
    });
    return error || !isAttendanceV2RuntimePermitted() ? null : data;
  },
};

export default async function AdditionalIdentityStage({ params }: { params: Promise<{ stage: string; caseId: string }> }) {
  if (!isAttendanceV2RuntimePermitted()) notFound();
  const ready = await readStage(await params, ports);
  if (!ready || !isAttendanceV2RuntimePermitted()) notFound();
  const { view, pin, canConfirm } = ready;
  async function confirm(prior: ConfirmOutcome, data: FormData) {
    'use server';
    return confirmStage(pin, prior, data, ports);
  }
  async function readReceipt() {
    'use server';
    return withSafeError('readAdditionalIdentityStageReceipt', async () => readStageReceipt(pin, ports));
  }
  // Never reuse a password field or receipt across authenticated renders of the same URL.
  return <IdentityStagePanel key={randomUUID()} view={view} confirmAction={canConfirm ? confirm : undefined}
    readReceiptAction={canConfirm ? readReceipt : undefined} />;
}
