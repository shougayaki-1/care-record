import { randomUUID } from 'node:crypto';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ManualCorrectionPanel } from '../../../ManualCorrectionPanel';
import { prepareManualCorrection, writeManualCorrection } from '../../../manualRevisionServer';
import type { CorrectionInput } from '../../../manualRevisionContract';
import { reviewReturn } from '../../workbench/reviewReturn';
import { dailyReviewReturn, type InitialReviewReturnParams } from '../../dailyReviewReturn';
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };
export default async function ReviewManualCorrection({ params, searchParams }: Readonly<{ params: Promise<{ caseId: string }>; searchParams?: Promise<InitialReviewReturnParams> }>) {
  const { caseId } = await params;
  const correction = await prepareManualCorrection({ caseId });
  if (!correction) notFound();
  const { pin, view } = correction;
  const detail = `/app/attendance-v2/initial-reviews/${caseId}`;
  const navigation = await searchParams;
  const workbenchReturn = navigation?.returnDate === undefined ? reviewReturn(navigation, view.workDate) : null;
  const dailyReturn = dailyReviewReturn(navigation, view.workDate);
  const returnTo = workbenchReturn ?? dailyReturn;
  async function action(input: CorrectionInput) {
    'use server';
    return writeManualCorrection(pin, input);
  }
  // Each read binds a fresh action. Never transfer confirmation or a remand reason to its new pin.
  return <ManualCorrectionPanel key={randomUUID()} view={view} action={action} href={`${detail}/revision`+(returnTo?.query??'')} back={returnTo?.href??detail}
    initialReviewHref={detail + (returnTo?.query ?? '')}
    backLabel={dailyReturn ? '対象日の審査一覧へ' : workbenchReturn ? '担当案件一覧へ戻る' : undefined} />;
}
