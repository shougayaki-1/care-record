import { randomUUID } from 'node:crypto';
import { readOwnActualsDayReturn, readOwnManualDayReturn } from '../../ownDayReturn';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ManualCorrectionPanel } from '../../../../ManualCorrectionPanel';
import { prepareManualCorrection, writeManualCorrection } from '../../../../manualRevisionServer';
import type { CorrectionInput } from '../../../../manualRevisionContract';
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };
export default async function OwnManualCorrection({ params }: Readonly<{ params: Promise<{ workDate: string }> }>) {
  const { workDate } = await params;
  const correction = await prepareManualCorrection({ workDate });
  if (!correction) notFound();
  const entry = await readOwnManualDayReturn(workDate, correction.pin.workspace);
  if (entry.state === 'scope-changed') notFound();
  const actuals = await readOwnActualsDayReturn(workDate, correction.pin.workspace);
  if (actuals.state === 'scope-changed') notFound();
  // The correction snapshot also pins the original grant, binding and revision.
  const latest = await prepareManualCorrection({ workDate });
  if (!latest || latest.pin.workspace !== correction.pin.workspace ||
      latest.pin.snapshot !== correction.pin.snapshot) notFound();
  const { pin, view } = latest;
  const returnHref = entry.state === 'available' ? entry.href : undefined;
  const href = `/app/attendance-v2/me/manual/${workDate}/revision`;
  const back = `/app/attendance-v2/me/corrections?workDate=${workDate}`;
  async function action(input: CorrectionInput) {
    'use server';
    return writeManualCorrection(pin, input);
  }
  // Each authorized read binds a fresh action. Never carry a draft or withdrawal
  // confirmation across reads, and keep the server's snapshot out of the key.
  return <ManualCorrectionPanel key={randomUUID()} view={view} returnHref={returnHref}
    actualsHref={actuals.state === 'available' ? actuals.href : undefined}
    action={action} href={href} back={back} backLabel="訂正の日付選択へ戻る" />;
}
