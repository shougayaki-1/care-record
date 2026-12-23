import { notFound } from 'next/navigation';

import { PageBody, PageHeader, PageLayout } from '@/components/ui/Layout';
import { CorrectionReviewPanel, type CorrectionReviewCommand } from '@/features/attendance-v2/correction-review/CorrectionReviewPanel';
import {
  isAttendanceV2CorrectionPermitted,
  readAttendanceV2CorrectionReview,
  submitAttendanceV2CorrectionDecision,
} from '@/features/attendance-v2/correction-review/correctionServer';

export const dynamic = 'force-dynamic';

export default async function AttendanceCorrectionReviewPage({ params }: { params: Promise<{ reviewKey: string }> }) {
  if (!isAttendanceV2CorrectionPermitted()) notFound();
  const { reviewKey } = await params;
  const result = await readAttendanceV2CorrectionReview(reviewKey);
  if (!result) notFound();
  // Capture only exact review identity and freshness pins. Never pass the
  // original request text or display payload to the bound server action.
  const {
    expectedRevision, modeVersion, controlVersion, assignmentVersion, viewGrantVersion, approveGrantVersion, remandGrantVersion,
  } = result;
  const binding = { reviewKey, expectedRevision, modeVersion, controlVersion, assignmentVersion, viewGrantVersion, approveGrantVersion, remandGrantVersion };
  async function submitDecisionAction(command: CorrectionReviewCommand) {
    'use server';
    return submitAttendanceV2CorrectionDecision(binding, command);
  }

  return (
    <PageLayout>
      <PageBody>
        <PageHeader title="勤怠の審査" description="修正候補と以前の承認済み実績を比較します。" />
        <CorrectionReviewPanel record={{
          reviewKey, expectedRevision,
          state: result.state, evidence: result.evidence, subjectLabel: result.subjectLabel,
          workDate: result.workDate, previousApprovedSeconds: result.previousApprovedSeconds,
          proposedSeconds: result.proposedSeconds, reason: result.reason,
          reviewOperations: { approve: approveGrantVersion !== null, remand: remandGrantVersion !== null },
        }} routeReadback submitDecisionAction={submitDecisionAction} />
      </PageBody>
    </PageLayout>
  );
}
