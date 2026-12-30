import type { CloseCaseView } from './closeCaseWeb';
import type { MonthBatchView } from './inbox/month/monthCloseBatch';

type Day = Extract<CloseCaseView, { days: unknown }>['days'][number];

/** Summarize supplied readback rows only. Do not infer a missing day, determine
 * a ready ticket, widen the selection, or compute payable time. */
export function summarizeCloseDays(days: readonly Day[]) {
  const counts = { work: 0, nonwork: 0, unconfirmed: 0 };
  for (const day of days) {
    if (day.state === 'work') counts.work++;
    else if (day.state === 'confirmed-nonwork') counts.nonwork++;
    else counts.unconfirmed++;
  }
  return counts;
}

export function summarizeCloseTickets(rows: Readonly<MonthBatchView['rows']>) {
  const counts = { ready: 0, incomplete: 0, ambiguous: 0, held: 0, 'no-password': 0 };
  for (const row of rows) counts[row.status]++;
  return counts;
}
