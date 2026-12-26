import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ManualOwnEntryPanel, type SubmitManualOwnEntry } from '../ManualOwnEntryPanel';
import { manualOwnEntryPorts } from '../manualOwnEntryPorts';
import { prepareManualCorrection } from '../../../manualRevisionServer';
import { submitManualOwnEntry } from '../manualOwnEntryWeb';
import { readManualDayWithReturnPin, readOwnManualDayReturn } from '../ownDayReturn';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default async function ManualOwnEntryPage({ params }: Readonly<{ params: Promise<{ workDate: string }> }>) {
  if (!manualOwnEntryPorts.permitted()) notFound();
  const { workDate } = await params;
  const { page, sourcePin: selectedPin } = await readManualDayWithReturnPin(workDate, manualOwnEntryPorts);
  async function dayReturn(pin: string | null | undefined) {
    const entry = await readOwnManualDayReturn(workDate, pin);
    if (entry.state === 'scope-changed' || !manualOwnEntryPorts.permitted()) notFound();
    return entry.state === 'available' ? entry.href : undefined;
  }
  if (!manualOwnEntryPorts.permitted()) notFound();
  const readbackHref = `/app/attendance-v2/me/manual/${workDate}`;
  if (page.state === 'denied') {
    // A denied initial-submit read is not a denial of the independent
    // correction grant. The revision boundary confirms the original receipt.
    const revision = await prepareManualCorrection({ workDate });
    if (!manualOwnEntryPorts.permitted() || !revision) notFound();
    return <ManualOwnEntryPanel workDate={workDate} readbackHref={readbackHref} state="submitted"
      returnHref={await dayReturn(revision.pin.workspace)} revisionHref={readbackHref + '/revision'} />;
  }
  if (page.state !== 'ready') {
    const revision = page.state === 'submitted' ? await prepareManualCorrection({ workDate }) : null;
    if (!manualOwnEntryPorts.permitted()) notFound();
    const returnHref = page.state === 'submitted' ? await dayReturn(selectedPin) : undefined;
    return <ManualOwnEntryPanel workDate={workDate} readbackHref={readbackHref}
      state={page.state} review={page.state === 'submitted' ? page.review : undefined} returnHref={returnHref}
      revisionHref={revision && revision.pin.workspace === selectedPin ? `${readbackHref}/revision` : undefined} />;
  }
  const { pin } = page;
  const submit: SubmitManualOwnEntry = async (input) => {
    'use server';
    return submitManualOwnEntry(pin, input, manualOwnEntryPorts);
  };
  return <ManualOwnEntryPanel key={workDate} workDate={workDate} readbackHref={readbackHref} state="ready" submitAction={submit} returnHref={await dayReturn(pin.workspacePin)} />;
}
