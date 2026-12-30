import type { ComparisonDutyEvidence } from './projectDutyEvidence';

// #281 §5. Only confirmed rest counts. This is never a deduction.
export function missingBreakSeconds(work: number, rest: number) {
  const required = work > 8 * 3600 ? 3600 : work > 6 * 3600 ? 2700 : 0;
  return Math.max(0, required - rest);
}

type Part = { workdayStartSecond: number; startSecond: number; endSecond: number; kind: string };

export function reviewWarnings(parts: readonly Part[], evidence: readonly ComparisonDutyEvidence[]) {
  const days = new Map<number, { work: number; rest: number }>();
  for (const part of parts) {
    const day = days.get(part.workdayStartSecond) ?? { work: 0, rest: 0 };
    day[part.kind === 'work' ? 'work' : 'rest'] += part.endSecond - part.startSecond;
    days.set(part.workdayStartSecond, day);
  }
  const shortages = [...days].flatMap(([day, { work, rest }]) => {
    const seconds = missingBreakSeconds(work, rest);
    return seconds ? [{ day, seconds }] : [];
  });
  const overlap = evidence.reduce((sum, e) => sum + e.overlappingConfirmedTaskSeconds, 0);
  const interrupted = evidence.reduce((sum, e) => sum + e.interruptedConfirmedBreakSeconds, 0);
  return shortages.length || overlap || interrupted ? { shortages, overlap, interrupted } : undefined;
}
