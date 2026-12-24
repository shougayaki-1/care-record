import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { confirmAttendanceV2PrivilegeOfficeDecision, readAttendanceV2PrivilegeOfficeDecision } from '@/app/actions/attendanceV2Privileges';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { readSelfAttendanceWorkspace } from '../../../me/readSelfAttendanceWorkspace';
import { OfficePrivilegeDecisionConfirm, type ConfirmOfficePrivilegeAction } from '../OfficePrivilegeDecisionConfirm';
import { OfficePrivilegeDecisionPanel } from '../OfficePrivilegeDecisionPanel';
import { confirmOfficePrivilegeDecisionForm, readOfficePrivilegeDecisionPage } from '../officePrivilegeDecisionWeb';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

const ports = {
  permitted: isAttendanceV2RuntimePermitted,
  getWorkspace: readSelfAttendanceWorkspace,
  readDecision: readAttendanceV2PrivilegeOfficeDecision,
  confirmDecision: confirmAttendanceV2PrivilegeOfficeDecision,
};

export default async function OfficePrivilegeDecisionPage({ params }: Readonly<{ params: Promise<{ decisionId: string }> }>) {
  if (!isAttendanceV2RuntimePermitted()) notFound();
  const { decisionId } = await params;
  const prepared = await readOfficePrivilegeDecisionPage(decisionId, ports);
  if (!isAttendanceV2RuntimePermitted() || prepared.state === 'denied') notFound();
  if (prepared.state !== 'ready') return <OfficePrivilegeDecisionPanel outcome="held" />;

  const { pin, view, canReauthenticateWithPassword } = prepared;
  if (!canReauthenticateWithPassword) return <OfficePrivilegeDecisionPanel outcome="review" review={view} />;
  const confirm: ConfirmOfficePrivilegeAction = async (_, formData) => {
    'use server';
    return confirmOfficePrivilegeDecisionForm(pin, formData, ports);
  };
  return <OfficePrivilegeDecisionConfirm review={view} confirmAction={confirm} />;
}
