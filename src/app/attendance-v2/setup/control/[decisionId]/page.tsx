import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { isAttendanceV2SetupRuntimePermitted } from '@/features/attendance-v2/setup-mode/runtimeSwitch';
import { InitialSetupCaseView } from '../../InitialSetupCaseView';
import { InitialSetupModeDecision, type SetupModeConfirmAction } from '../../InitialSetupModeDecision';
import { confirmSetupModeForm, prepareSetupModeDecisionPage } from '../../setupAuthorizedDecisionWeb';
import { readSetupBrowserScope } from '../../setupBrowserScope';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

const ports = {
  permitted: isAttendanceV2SetupRuntimePermitted,
  browserScope: () => readSetupBrowserScope(isAttendanceV2SetupRuntimePermitted),
  readDecision: async (input: Readonly<{ organizationId: string; decisionId: string }>) => {
    const { readAttendanceV2SetupModeDecision } = await import('@/app/actions/attendanceV2SetupMode');
    return readAttendanceV2SetupModeDecision(input);
  },
  confirmDecision: async (input: Readonly<{ organizationId: string; decisionId: string; reviewId: string; password: string }>) => {
    const { confirmAttendanceV2SetupModeDecision } = await import('@/app/actions/attendanceV2SetupMode');
    return confirmAttendanceV2SetupModeDecision(input);
  },
};

export default async function SetupModeDecisionPage({ params }: Readonly<{ params: Promise<{ decisionId: string }> }>) {
  if (!isAttendanceV2SetupRuntimePermitted()) notFound();
  const { decisionId } = await params;
  const prepared = await prepareSetupModeDecisionPage(decisionId, ports);
  if (!isAttendanceV2SetupRuntimePermitted() || prepared.state === 'denied') notFound();
  if (prepared.state === 'held') return <InitialSetupCaseView outcome="held" />;

  const { pin, view, canConfirm } = prepared;
  const confirm: SetupModeConfirmAction = async (_, data) => {
    'use server';
    return confirmSetupModeForm(pin, data, ports);
  };
  return <InitialSetupModeDecision decision={view} confirmAction={canConfirm ? confirm : undefined} />;
}
