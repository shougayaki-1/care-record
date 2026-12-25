import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ManualCorrectionPanel } from '../../../ManualCorrectionPanel';
import { prepareManualCorrection, writeManualCorrection } from '../../../manualRevisionServer';
import type { CorrectionInput } from '../../../manualRevisionContract';
import { reviewReturn, type ReviewReturnParams } from '../../workbench/reviewReturn';
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };
export default async function ReviewManualCorrection({ params, searchParams }: Readonly<{ params: Promise<{ caseId: string }>; searchParams?: Promise<ReviewReturnParams> }>) {
  const { caseId } = await params;
  const correction = await prepareManualCorrection({ caseId });
  if (!correction) notFound();
  const { pin, view } = correction;
  const detail = `/app/attendance-v2/initial-reviews/${caseId}`;
  const returnTo=reviewReturn(await searchParams,view.workDate);
  async function action(input: CorrectionInput) {
    'use server';
    return writeManualCorrection(pin, input);
  }
  return <ManualCorrectionPanel view={view} action={action} href={`${detail}/revision`+(returnTo?.query??'')} back={returnTo?.href??detail}
    backLabel={returnTo?'担当案件一覧へ戻る':undefined} />;
}
