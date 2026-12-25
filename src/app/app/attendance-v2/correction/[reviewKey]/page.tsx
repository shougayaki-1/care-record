import { notFound } from 'next/navigation';

import { PageBody, PageHeader, PageLayout } from '@/components/ui/Layout';
import { OwnCorrectionRequestPanel } from '@/features/attendance-v2/correction-review/OwnCorrectionRequestPanel';
import {
  isAttendanceV2CorrectionPermitted,
  readOwnAttendanceV2Correction,
  submitOwnAttendanceV2Correction,
  type OwnCorrectionCommand,
  type OwnCorrectionResult,
} from '@/features/attendance-v2/correction-review/correctionServer';

export const dynamic = 'force-dynamic';

export default async function OwnAttendanceCorrectionPage({ params }: { params: Promise<{ reviewKey: string }> }) {
  if (!isAttendanceV2CorrectionPermitted()) notFound();
  const { reviewKey } = await params;
  const view = await readOwnAttendanceV2Correction(reviewKey);
  if (!view) notFound();
  const { kind, expectedRevision, modeVersion, controlVersion, assignmentVersion, grantVersion, workDate, applicationState, candidates } = view;
  const binding = { kind, reviewKey, expectedRevision, modeVersion, controlVersion, assignmentVersion, grantVersion };
  // The rendered choices are intentionally captured from the authoritative
  // owner read. The authenticated SQL RPC still rechecks grant, source and case versions.
  const candidateKeys = candidates.map(candidate => candidate.key);
  async function submitRequestAction(command: OwnCorrectionCommand): Promise<OwnCorrectionResult> {
    'use server';
    if (applicationState === 'pending' || !candidateKeys.includes(command?.candidateKey)) return { status: 'unavailable' };
    return submitOwnAttendanceV2Correction(binding, command);
  }
  return (
    <PageLayout>
      <PageBody>
        <PageHeader title="勤怠の訂正申請" description="自分の訂正候補を確認して申請します。" />
        <OwnCorrectionRequestPanel reviewKey={reviewKey} expectedRevision={expectedRevision}
          workDate={workDate} candidates={candidates} applicationState={applicationState} routeReadback submitRequestAction={submitRequestAction} />
      </PageBody>
    </PageLayout>
  );
}
