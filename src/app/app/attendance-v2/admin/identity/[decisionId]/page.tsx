import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { applyCanonicalIdentityDecision, readCanonicalIdentityDecision } from '@/features/attendance-v2/identity-canonical/manageCanonicalIdentity';
import { issueAttendanceV2IdentitySetupDecisionReauth } from '@/utils/supabase/reauth';
import { readSelfAttendanceWorkspace } from '../../../me/readSelfAttendanceWorkspace';
import { IdentityDecisionPanel, type IdentityDecisionOutcome } from '../IdentityDecisionPanel';
import { applyIdentityDecisionForm, readIdentityDecisionPage } from '../identityDecisionWeb';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

const reads = {
  permitted: isAttendanceV2RuntimePermitted,
  getWorkspace: readSelfAttendanceWorkspace,
  readDecision: readCanonicalIdentityDecision,
};
const writes = {
  ...reads,
  async reauthenticateDecision({ organizationId, decisionId, expectedModeVersion, password }: Readonly<{
    organizationId: string; decisionId: string; expectedModeVersion: number; password: string;
  }>) {
    const grant = await issueAttendanceV2IdentitySetupDecisionReauth(password, {
      organizationId, decisionId, modeVersion: expectedModeVersion,
    });
    return { status: 'ready', token: grant.token };
  },
  applyDecision: applyCanonicalIdentityDecision,
};

export default async function IdentityDecisionPage({ params }: Readonly<{ params: Promise<{ decisionId: string }> }>) {
  if (!isAttendanceV2RuntimePermitted()) notFound();
  const { decisionId } = await params;
  const prepared = await readIdentityDecisionPage(decisionId, reads);
  if (!prepared || !isAttendanceV2RuntimePermitted()) notFound();

  const { decision, pin, canReauthenticateWithPassword } = prepared;
  async function apply(_: IdentityDecisionOutcome, formData: FormData): Promise<IdentityDecisionOutcome> {
    'use server';
    return applyIdentityDecisionForm(pin, formData, writes);
  }

  return <IdentityDecisionPanel decision={decision} applyAction={canReauthenticateWithPassword ? apply : undefined} />;
}
