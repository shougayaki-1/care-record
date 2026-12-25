import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { isAttendanceV2SetupRuntimePermitted } from '@/features/attendance-v2/setup-mode/runtimeSwitch';
import { readSetupBrowserScope } from '../../setupBrowserScope';
import { IdentityOnboardingCaseList } from '../IdentityOnboardingCases';
import { prepareIdentityOnboardingForm, readIdentityOnboardingList, type StartOnboardingOutcome } from '../identityOnboardingWeb';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

const ports = {
  permitted: isAttendanceV2SetupRuntimePermitted,
  browserScope: () => readSetupBrowserScope(isAttendanceV2SetupRuntimePermitted),
  listCases: async (input: Readonly<{ organizationId: string; purpose: 'review' | 'register' }>) => {
    const { listIdentityOnboarding } = await import('@/features/attendance-v2/identity-canonical/manageIdentityOnboarding');
    return listIdentityOnboarding(input);
  },
  prepareCase: async (input: Readonly<{ organizationId: string; sourceId: string; sourceVersion: number }>) => {
    const { prepareIdentityOnboarding } = await import('@/features/attendance-v2/identity-canonical/manageIdentityOnboarding');
    return prepareIdentityOnboarding(input);
  },
};

export default async function IdentityOnboardingListPage({ params }: Readonly<{ params: Promise<{ purpose: string }> }>) {
  if (!isAttendanceV2SetupRuntimePermitted()) notFound();
  const { purpose } = await params;
  const prepared = await readIdentityOnboardingList(purpose, ports);
  if (!prepared || !isAttendanceV2SetupRuntimePermitted()) notFound();

  return <IdentityOnboardingCaseList cases={prepared.cases.map(({ view, startPin }) => {
    async function start(_: StartOnboardingOutcome, data: FormData): Promise<StartOnboardingOutcome> {
      'use server';
      return startPin ? prepareIdentityOnboardingForm(startPin, data, ports) : 'denied';
    }
    return { candidate: view, startAction: startPin ? start : undefined };
  })} />;
}
