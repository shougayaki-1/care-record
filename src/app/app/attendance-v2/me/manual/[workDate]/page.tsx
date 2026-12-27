import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ManualOwnEntryPanel, type SubmitManualOwnEntry } from '../ManualOwnEntryPanel';
import { manualOwnEntryPorts } from '../manualOwnEntryPorts';
import { prepareManualCorrection } from '../../../manualRevisionServer';
import { submitManualOwnEntry } from '../manualOwnEntryWeb';
import { ownManualWorkspacePin, readManualDayWithReturnPin, readOwnActualsDayReturn, readOwnManualDayReturn } from '../ownDayReturn';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default async function ManualOwnEntryPage({ params }: Readonly<{ params: Promise<{ workDate: string }> }>) {
  if (!manualOwnEntryPorts.permitted()) notFound();
  const { workDate } = await params;
  const initial = await readManualDayWithReturnPin(workDate, manualOwnEntryPorts);
  const { page, sourcePin } = initial;
  if (!sourcePin || initial.scopeChanged || !manualOwnEntryPorts.permitted()) notFound();
  const readbackHref = `/app/attendance-v2/me/manual/${workDate}`;
  async function sameWorkspace() {
    if (!manualOwnEntryPorts.permitted() || ownManualWorkspacePin(await manualOwnEntryPorts.readWorkspace().catch(() => null)) !== sourcePin ||
        !manualOwnEntryPorts.permitted()) notFound();
  }
  function held() {
    return <ManualOwnEntryPanel workDate={workDate} readbackHref={readbackHref} state="held" />;
  }
  if (page.state === 'denied') {
    // An initial-lane denial is not a correction denial. However, the
    // independently prepared correction must belong to this exact actor,
    // organization, session and day. No self-current return is inferred here.
    const revision = await prepareManualCorrection({ workDate });
    if (!revision || revision.pin.workspace !== sourcePin || revision.view.workDate !== workDate) notFound();
    await sameWorkspace();
    return <ManualOwnEntryPanel workDate={workDate} readbackHref={readbackHref} state="submitted"
      revisionHref={readbackHref + '/revision'} />;
  }
  if (page.state === 'held') return held();

  const entry = await readOwnManualDayReturn(workDate, sourcePin);
  if (entry.state === 'scope-changed' || !manualOwnEntryPorts.permitted()) notFound();
  const actuals = page.state === 'submitted' ? await readOwnActualsDayReturn(workDate, sourcePin) : null;
  if (actuals?.state === 'scope-changed' || !manualOwnEntryPorts.permitted()) notFound();
  // The additional self-context probe must not leave the earlier manual
  // grant, selection/source version or submission status visible after it
  // changes. Read exactly the original day under the original workspace.
  const latest = await readManualDayWithReturnPin(workDate, manualOwnEntryPorts, sourcePin);
  if (latest.scopeChanged || latest.sourcePin !== sourcePin || !manualOwnEntryPorts.permitted() ||
      latest.page.state === 'denied') notFound();
  const fresh = latest.page;
  if (fresh.state === 'held') return held();
  const sameProof = JSON.stringify(page) === JSON.stringify(fresh);
  const returnHref = sameProof && entry.state === 'available' ? entry.href : undefined;

  if (fresh.state === 'submitted') {
    // The submitted readback contract has no source version. Show the fresh
    // public review state, but do not infer a version. A correction link must
    // independently pass its current exact pin/date check after this read.
    const revision = await prepareManualCorrection({ workDate });
    await sameWorkspace();
    return <ManualOwnEntryPanel workDate={workDate} readbackHref={readbackHref} state="submitted"
      review={fresh.review} returnHref={returnHref}
      actualsHref={sameProof && actuals?.state === 'available' ? actuals.href : undefined}
      revisionHref={revision && revision.pin.workspace === sourcePin && revision.view.workDate === workDate
        ? readbackHref + '/revision' : undefined} />;
  }
  if (fresh.state !== 'ready' || page.state !== 'ready' || !sameProof) return held();
  const { pin } = fresh;
  const submit: SubmitManualOwnEntry = async (input) => {
    'use server';
    return submitManualOwnEntry(pin, input, manualOwnEntryPorts);
  };
  return <ManualOwnEntryPanel key={workDate} workDate={workDate} readbackHref={readbackHref} state="ready"
    submitAction={submit} returnHref={returnHref} />;
}
