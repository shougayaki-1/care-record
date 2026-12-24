import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { isAttendanceV2SetupRuntimePermitted } from '@/features/attendance-v2/setup-mode/runtimeSwitch';
import { InitialSetupCaseView } from '../../InitialSetupCaseView';
import { InitialSetupCaseConfirm, type InitialSetupConfirmAction } from '../../InitialSetupCaseConfirm';
import { confirmInitialResponsibleForm, prepareInitialResponsiblePage } from '../../setupAuthorizedDecisionWeb';
import { readSetupBrowserScope } from '../../setupBrowserScope';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

const binding = {
  permitted: isAttendanceV2SetupRuntimePermitted,
  browserScope: () => readSetupBrowserScope(isAttendanceV2SetupRuntimePermitted),
  readDecision: async (input: Readonly<{ organizationId: string; decisionId: string }>) => {
    const { readAttendanceV2SetupInitialResponsible } = await import('@/app/actions/attendanceV2SetupMode');
    return readAttendanceV2SetupInitialResponsible(input);
  },
  confirmDecision: async (input: Readonly<{ organizationId: string; decisionId: string; reviewId: string; password: string }>) => {
    const { confirmAttendanceV2SetupInitialResponsible } = await import('@/app/actions/attendanceV2SetupMode');
    return confirmAttendanceV2SetupInitialResponsible(input);
  },
};

export default async function SetupResponsiblePage({ params }: Readonly<{ params: Promise<{ decisionId: string }> }>) {
  if (!isAttendanceV2SetupRuntimePermitted()) notFound();
  const { decisionId } = await params;
  const prepared = await prepareInitialResponsiblePage(decisionId, binding);
  if (!isAttendanceV2SetupRuntimePermitted() || prepared.state === 'denied') notFound();
  if (prepared.state === 'held') return <InitialSetupCaseView outcome="held" />;

  const { pin, view, canConfirm } = prepared;
  if (!canConfirm) return <InitialSetupCaseView outcome="ready" summary={view} />;
  const confirm: InitialSetupConfirmAction = async (_, data) => {
    'use server';
    return confirmInitialResponsibleForm(pin, data, binding);
  };
  return <InitialSetupCaseConfirm summary={view} confirmAction={confirm} />;
}
