import { dailyExcessSeconds } from '../comparison-service/kernels/attributedOvertime';
import { normalizeDuty, type DutyEvidence } from '../comparison-service/kernels/normalizeDuty';
import { resolveActualSourceEvidence } from './resolveActualSourceEvidence';

type SourceArgs = Parameters<typeof resolveActualSourceEvidence>;
type Binding = Readonly<{ office: string; assignmentRevision: string; employmentRevision: string }>;
type OfficeRequest = Binding & Readonly<{ request: SourceArgs[1] }>;
type OfficeObservation = Binding & Readonly<{ read: SourceArgs[2] }>;
type Day = Readonly<{
  employer: string;
  worker: string;
  workDate: string;
  dailyLimitSeconds: number;
  ruleRevision: string;
  coverage: 'complete' | 'partial' | 'unknown';
  offices: readonly OfficeRequest[];
}>;
type Review = Extract<ReturnType<typeof resolveActualSourceEvidence>, { state: 'review_candidate' }>;
const held = { state: 'held' } as const;
const present = (value: string) => typeof value === 'string' && value.trim().length > 0;

/**
 * Internal comparison only. The caller must independently establish the authorized
 * roster, current bindings and ordinary-day rule. Never expose this evidence to a viewer.
 * One complete selection per office. Overnight attribution and allocation stay unresolved.
 */
export function compareMultiOfficeActualDay(
  enabled: boolean | undefined, day: Day, observations: readonly OfficeObservation[],
) {
  if (enabled !== true) return { state: 'disabled' } as const;
  if (day.coverage !== 'complete' || day.offices.length < 2 || observations.length !== day.offices.length
    || ![day.employer, day.worker, day.ruleRevision].every(present)
    || !Number.isSafeInteger(day.dailyLimitSeconds) || day.dailyLimitSeconds <= 0 || day.dailyLimitSeconds > 86400
    || !/^\d{4}-\d{2}-\d{2}$/.test(day.workDate)) return held;
  const midnight = Date.parse(day.workDate + 'T00:00:00Z');
  if (!Number.isFinite(midnight) || new Date(midnight).toISOString().slice(0, 10) !== day.workDate) return held;
  const startSecond = midnight / 1000 - 9 * 3600;
  const endSecond = startSecond + 86400;
  const remaining = new Map(observations.map(row => [row.office, row]));
  const offices: (Binding & Review)[] = [];
  const evidence: DutyEvidence[] = [];
  const sources = new Set<string>();
  for (const { office, assignmentRevision, employmentRevision, request } of day.offices) {
    const observed = remaining.get(office);
    if (!observed || ![office, assignmentRevision, employmentRevision].every(present)
      || assignmentRevision !== observed.assignmentRevision || employmentRevision !== observed.employmentRevision
      || request.scope.employer !== day.employer || request.scope.worker !== day.worker) return held;
    remaining.delete(office);
    const review = resolveActualSourceEvidence(true, request, observed.read);
    if (review.state !== 'review_candidate' || review.candidate.state !== 'complete') return held;
    offices.push({ office, assignmentRevision, employmentRevision, ...review });
    for (const fact of review.candidate.selectedFacts) {
      // The same original cannot be claimed by two offices, even at different revisions.
      const source = JSON.stringify([review.organization, fact.kind, fact.id]);
      if (sources.has(source)) return held;
      sources.add(source);
      for (const [index, interval] of fact.evidence.entries()) {
        if (interval.state !== 'confirmed' || interval.startSecond <= startSecond || interval.endSecond >= endSecond) {
          return held;
        }
        evidence.push({ kind: 'confirmed-task', startSecond: interval.startSecond, endSecond: interval.endSecond,
          reference: JSON.stringify([office, fact.kind, fact.id, fact.revision, index]) });
      }
    }
  }

  // Use the sweep only for the union of confirmed spans. Its enclosing window
  // is not a new duty, and gaps are neither work nor inferred breaks.
  const union = normalizeDuty({ dutyId: day.workDate, startSecond, endSecond, coverage: 'complete', evidence });
  if (union.status !== 'comparison-only') return held;
  return {
    state: 'comparison-only',
    workDate: day.workDate, ruleRevision: day.ruleRevision, dailyLimitSeconds: day.dailyLimitSeconds,
    offices,
    intervals: union.parts.filter(part => part.kind === 'work')
      .map(({ startSecond, endSecond, activeReferences }) => ({ startSecond, endSecond, activeReferences })),
    workedSeconds: union.workedSeconds,
    overlappingSeconds: union.overlappingTaskSeconds,
    dailyExcessSeconds: dailyExcessSeconds(union.workedSeconds, day.dailyLimitSeconds),
    allocation: union.overlappingTaskSeconds > 0 ? 'held' : 'not-evaluated',
  } as const;
}
