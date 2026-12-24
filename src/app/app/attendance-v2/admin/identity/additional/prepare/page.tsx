import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { createSessionClient } from '@/utils/supabase/auth';
import { readSelfAttendanceActiveWorkspace } from '../../../../me/readSelfAttendanceWorkspace';
import { IdentityPreparePanel } from '../IdentityAdditionalPanels';
import { prepareCase, readWorkspacePin, type PrepareOutcome, type Source } from '../additionalIdentityWeb';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

const ports = {
  permitted: isAttendanceV2RuntimePermitted,
  readWorkspace: readSelfAttendanceActiveWorkspace,
  async prepareCase(source: Source) {
    const db = await createSessionClient();
    if (!isAttendanceV2RuntimePermitted()) return null;
    const { data, error } = await db.rpc('prepare_attendance_v2_additional_identity_case', {
      p_organization_id: source.organizationId, p_source_id: source.sourceId, p_source_version: source.sourceVersion,
    });
    return error || !isAttendanceV2RuntimePermitted() ? undefined : data;
  },
};

export default async function AdditionalIdentityPreparePage() {
  const w = await readWorkspacePin(ports);
  if (!w || !isAttendanceV2RuntimePermitted()) notFound();
  const captured = w;
  async function prepare(prior: PrepareOutcome, data: FormData) {
    'use server';
    return prepareCase(captured, prior, data, ports);
  }
  return <IdentityPreparePanel prepareAction={prepare} />;
}
