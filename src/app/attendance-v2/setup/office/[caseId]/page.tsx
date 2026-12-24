import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { isAttendanceV2SetupRuntimePermitted } from '@/features/attendance-v2/setup-mode/runtimeSwitch';
import { InitialSetupCaseView } from '../../InitialSetupCaseView';
import { InitialSetupCaseConfirm, type InitialSetupConfirmAction } from '../../InitialSetupCaseConfirm';
import { readSetupBrowserScope } from '../../setupBrowserScope';
import { readOfficeSetupCasePage, registerOfficeSetupCaseForm } from '../../setupOfficeCaseWeb';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

const ports = {
  permitted: isAttendanceV2SetupRuntimePermitted,
  browserScope: () => readSetupBrowserScope(isAttendanceV2SetupRuntimePermitted),
  readCase: async (selection: Readonly<{ organizationId: string; caseId: string }>) => {
    const { readAttendanceV2PrivilegeBootstrapSetup } = await import('@/app/actions/attendanceV2PrivilegeBootstrapSetup');
    return readAttendanceV2PrivilegeBootstrapSetup(selection);
  },
  registerCase: async (submission: Readonly<{ organizationId: string; caseId: string; reviewId: string; password: string }>) => {
    const { registerAttendanceV2PrivilegeBootstrapSetup } = await import('@/app/actions/attendanceV2PrivilegeBootstrapSetup');
    return registerAttendanceV2PrivilegeBootstrapSetup(submission);
  },
};

export default async function OfficeSetupCasePage({ params }: Readonly<{ params: Promise<{ caseId: string }> }>) {
  if (!isAttendanceV2SetupRuntimePermitted()) notFound();
  const { caseId } = await params;
  const prepared = await readOfficeSetupCasePage(caseId, ports);
  if (!isAttendanceV2SetupRuntimePermitted() || prepared.state === 'denied') notFound();
  if (prepared.state !== 'ready') return <InitialSetupCaseView outcome={prepared.state} />;

  const { view, pin, canRegister } = prepared;
  if (!canRegister) {
    return <InitialSetupCaseView outcome="ready" summary={view} readOnlyReason={view.stage === 'review'
      ? '独立確認は、担当者の初期設定受付から進めてください。この画面では内容の確認のみ行えます。'
      : 'この案件に使える本人確認方法がありません。内容の確認のみ行えます。'} />;
  }
  const confirm: InitialSetupConfirmAction = async (_, data) => {
    'use server';
    return registerOfficeSetupCaseForm(pin, data, ports);
  };
  return <InitialSetupCaseConfirm summary={view} confirmAction={confirm} />;
}
