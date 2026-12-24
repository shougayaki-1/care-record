import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ManualCorrectionPanel } from '../../../ManualCorrectionPanel';
import { prepareManualCorrection, writeManualCorrection } from '../../../manualRevisionServer';
import type { CorrectionInput } from '../../../manualRevisionContract';
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };
export default async function ReviewManualCorrection({ params }: Readonly<{ params: Promise<{ caseId: string }> }>) {
  const { caseId } = await params;
  const correction = await prepareManualCorrection({ caseId });
  if (!correction) notFound();
  const { pin, view } = correction;
  const back = `/app/attendance-v2/initial-reviews/${caseId}`;
  async function action(input: CorrectionInput) {
    'use server';
    return writeManualCorrection(pin, input);
  }
  return <ManualCorrectionPanel view={view} action={action} href={`${back}/revision`} back={back} />;
}
