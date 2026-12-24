import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AppButton } from '@/components/ui/AppButton';
import { isAttendanceV2SetupRuntimePermitted } from '@/features/attendance-v2/setup-mode/runtimeSwitch';
import { InitialSetupCaseConfirm, type InitialSetupConfirmAction } from '../InitialSetupCaseConfirm';
import { InitialSetupCaseView } from '../InitialSetupCaseView';
import { readSetupBrowserScope } from '../setupBrowserScope';
import { OfficeIntakePrepare, type PrepareOfficeIntakeAction } from './OfficeIntakePrepare';
import { confirmOfficeIntakeReviewForm, prepareOfficeIntakeForm, readOfficeInboxPage } from './setupOfficeInboxWeb';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

const ports = {
  permitted: isAttendanceV2SetupRuntimePermitted,
  browserScope: () => readSetupBrowserScope(isAttendanceV2SetupRuntimePermitted),
  readInbox: async (scope: Readonly<{ organizationId: string }>) => {
    const { readAttendanceV2PrivilegeBootstrapSetupInbox } = await import('@/app/actions/attendanceV2PrivilegeBootstrapSetup');
    return readAttendanceV2PrivilegeBootstrapSetupInbox(scope);
  },
  prepareIntake: async (scope: Readonly<{ organizationId: string; intakeId: string }>) => {
    const { prepareAttendanceV2PrivilegeBootstrapSetupFromIntake } = await import('@/app/actions/attendanceV2PrivilegeBootstrapSetup');
    return prepareAttendanceV2PrivilegeBootstrapSetupFromIntake(scope);
  },
  reviewIntake: async (scope: Readonly<{ organizationId: string; intakeId: string; reviewId: string; password: string }>) => {
    const { confirmAttendanceV2PrivilegeBootstrapSetupReviewFromIntake } = await import('@/app/actions/attendanceV2PrivilegeBootstrapSetup');
    return confirmAttendanceV2PrivilegeBootstrapSetupReviewFromIntake(scope);
  },
};

export default async function OfficeSetupInboxPage() {
  if (!isAttendanceV2SetupRuntimePermitted()) notFound();
  const current = await readOfficeInboxPage(ports);
  if (!isAttendanceV2SetupRuntimePermitted() || current.state === 'denied') notFound();
  if (current.state === 'held') return <InitialSetupCaseView outcome="held" />;
  if (current.state === 'register') {
    return <InitialSetupCaseView outcome="ready" summary={current.view}
      action={<AppButton href={current.href} variant="outlined" intent="secondary">確認済みの登録へ</AppButton>} />;
  }

  if (current.state === 'prepare') {
    const { pin, view } = current;
    const start: PrepareOfficeIntakeAction = async (_, data) => {
      'use server';
      return prepareOfficeIntakeForm(pin, data, ports);
    };
    return <OfficeIntakePrepare view={view} prepareAction={start} />;
  }
  const { pin, view, canConfirm } = current;
  const review: InitialSetupConfirmAction = async (_, data) => {
    'use server';
    return confirmOfficeIntakeReviewForm(pin, data, ports);
  };
  return canConfirm
    ? <InitialSetupCaseConfirm summary={view} confirmAction={review} />
    : <InitialSetupCaseView outcome="ready" summary={view} />;
}
