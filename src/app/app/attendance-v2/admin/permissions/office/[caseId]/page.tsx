import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import {
  applyAttendanceV2OfficeSettingsGrant, confirmAttendanceV2OfficeSettingsGrantReview, readAttendanceV2OfficeSettingsGrant,
} from '@/app/actions/attendanceV2OfficeSettingsAuthority';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { readSelfAttendanceActiveWorkspace } from '../../../../me/readSelfAttendanceWorkspace';
import { OfficeGrantCaseScreen, type ConfirmOfficeGrantCaseAction } from './OfficeGrantCaseScreen';
import { confirmOfficeGrantCase, readOfficeGrantCase } from './officeGrantCaseWeb';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

const ports = {
  permitted: isAttendanceV2RuntimePermitted,
  readWorkspace: readSelfAttendanceActiveWorkspace,
  readCase: readAttendanceV2OfficeSettingsGrant,
  confirmReview: confirmAttendanceV2OfficeSettingsGrantReview,
  applyGrant: applyAttendanceV2OfficeSettingsGrant,
};

export default async function OfficeGrantCasePage({ params }: Readonly<{ params: Promise<{ caseId: string }> }>) {
  if (!ports.permitted()) notFound();
  const { caseId } = await params;
  const prepared = await readOfficeGrantCase(caseId, ports);
  if (!ports.permitted() || prepared.state === 'denied') notFound();
  if (prepared.state !== 'ready') return <OfficeGrantCaseScreen />;

  const { pin, view } = prepared;
  if (!view.canReauthenticateWithPassword) return <OfficeGrantCaseScreen view={view} />;
  const confirm: ConfirmOfficeGrantCaseAction = async (previous, form) => {
    'use server';
    return confirmOfficeGrantCase(pin, previous, form, ports);
  };
  return <OfficeGrantCaseScreen key={caseId + ':' + view.stage} view={view} confirmAction={confirm} />;
}
