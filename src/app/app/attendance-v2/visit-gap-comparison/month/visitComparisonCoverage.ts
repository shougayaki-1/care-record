import type { VisitMonthDay } from './visitMonth';

// Operates only on the already admitted, parsed month. Never treat an unavailable
// day, an old confirmation, or a pending amendment as a zero difference.
export function visitComparisonCoverage(days: readonly VisitMonthDay[]) {
  let elapsed = 0, aligned = 0, nonwork = 0, unpaired = 0;
  const outside: { date: string; seconds: number }[] = [];
  for (const row of days) {
    if (row.state === 'not-ended') continue;
    elapsed++;
    if (row.state === 'nonwork') { nonwork++; continue; }
    if (row.state !== 'confirmed' || row.visitSeconds === null) { unpaired++; continue; }
    const seconds = row.workSeconds - row.visitSeconds;
    if (seconds > 0) outside.push({ date: row.date, seconds });
    else if (seconds === 0) aligned++;
    else unpaired++;
  }
  return { elapsed, aligned, outside, nonwork, unpaired };
}
