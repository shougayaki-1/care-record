import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ManualOwnEntryPanel, type SubmitManualOwnEntry } from '../ManualOwnEntryPanel';
import { manualOwnEntryPorts } from '../manualOwnEntryPorts';
import { prepareManualCorrection } from '../../../manualRevisionServer';
import { readManualOwnEntry, submitManualOwnEntry } from '../manualOwnEntryWeb';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default async function ManualOwnEntryPage({ params }: Readonly<{ params: Promise<{ workDate: string }> }>) {
  if (!manualOwnEntryPorts.permitted()) notFound();
  const { workDate } = await params;
  const page = await readManualOwnEntry(workDate, manualOwnEntryPorts);
  if (!manualOwnEntryPorts.permitted()) notFound();
  const readbackHref = `/app/attendance-v2/me/manual/${workDate}`;
  if (page.state === 'denied') {
    // A denied initial-submit read is not a denial of the independent
    // correction grant. The revision boundary confirms the original receipt.
    const revision = await prepareManualCorrection({ workDate });
    if (!manualOwnEntryPorts.permitted() || !revision) notFound();
    return <ManualOwnEntryPanel workDate={workDate} readbackHref={readbackHref} state="submitted"
      revisionHref={readbackHref + '/revision'} />;
  }
  if (page.state !== 'ready') {
    const revision = page.state === 'submitted' ? await prepareManualCorrection({ workDate }) : null;
    if (!manualOwnEntryPorts.permitted()) notFound();
    return <ManualOwnEntryPanel workDate={workDate} readbackHref={readbackHref}
    state={page.state} review={page.state === 'submitted' ? page.review : undefined}
      revisionHref={revision ? `${readbackHref}/revision` : undefined} />;
  }
  const { pin } = page;
  const submit: SubmitManualOwnEntry = async (input) => {
    'use server';
    return submitManualOwnEntry(pin, input, manualOwnEntryPorts);
  };
  return <ManualOwnEntryPanel key={workDate} workDate={workDate} readbackHref={readbackHref} state="ready" submitAction={submit} />;
}
