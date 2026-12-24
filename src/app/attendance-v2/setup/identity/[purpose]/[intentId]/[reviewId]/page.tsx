import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { isAttendanceV2SetupRuntimePermitted } from '@/features/attendance-v2/setup-mode/runtimeSwitch';
import { readSetupBrowserScope } from '../../../../setupBrowserScope';
import { IdentityOnboardingCaseDetail, type IdentityCaseAction } from '../../../IdentityOnboardingCases';
import { confirmIdentityOnboardingForm, readIdentityOnboardingDetail } from '../../../identityOnboardingWeb';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

type Selected = Readonly<{ organizationId: string; intentId: string; reviewId: string }>;
const ports = {
  permitted: isAttendanceV2SetupRuntimePermitted,
  browserScope: () => readSetupBrowserScope(isAttendanceV2SetupRuntimePermitted),
  readCase: async (input: Selected & Readonly<{ purpose: 'review' | 'register' }>) => {
    const { readIdentityOnboarding } = await import('@/features/attendance-v2/identity-canonical/manageIdentityOnboarding');
    return readIdentityOnboarding(input);
  },
  reviewCase: async (input: Selected & Readonly<{ password: string }>) => {
    const { reviewIdentityOnboarding } = await import('@/features/attendance-v2/identity-canonical/manageIdentityOnboarding');
    return reviewIdentityOnboarding(input);
  },
  registerCase: async (input: Selected & Readonly<{ password: string }>) => {
    const { registerIdentityOnboarding } = await import('@/features/attendance-v2/identity-canonical/manageIdentityOnboarding');
    return registerIdentityOnboarding(input);
  },
};

export default async function IdentityOnboardingDetailPage({ params }: Readonly<{
  params: Promise<{ purpose: string; intentId: string; reviewId: string }>;
}>) {
  if (!isAttendanceV2SetupRuntimePermitted()) notFound();
  const { purpose, intentId, reviewId } = await params;
  const prepared = await readIdentityOnboardingDetail(purpose, { intentId, reviewId }, ports);
  if (!prepared || !isAttendanceV2SetupRuntimePermitted()) notFound();

  const { pin, view, canConfirm } = prepared;
  const confirm: IdentityCaseAction = async (_, data) => {
    'use server';
    return confirmIdentityOnboardingForm(pin, data, ports);
  };
  return <IdentityOnboardingCaseDetail view={view} confirmAction={canConfirm ? confirm : undefined} />;
}
