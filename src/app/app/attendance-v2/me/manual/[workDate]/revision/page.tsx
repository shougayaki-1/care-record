import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ManualCorrectionPanel } from '../../../../ManualCorrectionPanel';
import { prepareManualCorrection, writeManualCorrection } from '../../../../manualRevisionServer';
import type { CorrectionInput } from '../../../../manualRevisionContract';
import { readOwnManualDayReturn } from '../../ownDayReturn';
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };
export default async function OwnManualCorrection({ params }: Readonly<{ params: Promise<{ workDate: string }> }>) {
  const { workDate } = await params;
  const correction = await prepareManualCorrection({ workDate });
  if (!correction) notFound();
  const { pin, view } = correction;
  const href = `/app/attendance-v2/me/manual/${workDate}/revision`;
  const entry = await readOwnManualDayReturn(view.workDate, pin.workspace);
  if (entry.state === 'scope-changed') notFound();
  const back = entry.state === 'available' ? entry.href : `/app/attendance-v2/me/corrections?workDate=${workDate}`;
  async function action(input: CorrectionInput) {
    'use server';
    return writeManualCorrection(pin, input);
  }
  return <ManualCorrectionPanel view={view} action={action} href={href} back={back} backLabel={entry.state === 'available' ? '同じ日のマイ勤怠へ戻る' : '訂正の日付選択へ戻る'} />;
}
