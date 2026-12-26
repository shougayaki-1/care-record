import { describe, expect, it } from 'vitest';
import { observeWorkRuns } from './observedWorkRuns';
import type { SelfVerifiedDay } from '../self-actuals/selfVerifiedActuals';

const dateAt = (day: number) => `2026-09-${String(day).padStart(2, '0')}`;
const work = (day: number): SelfVerifiedDay => ({ date: dateAt(day), state: 'verified-work', seconds: 1 });
const nonwork = (day: number): SelfVerifiedDay => ({ date: dateAt(day), state: 'confirmed-nonwork', seconds: 0 });
const unknown = (day: number): SelfVerifiedDay => ({ date: dateAt(day), state: 'unknown', reason: 'recheck-required', previousApprovedSeconds: 3600 });
const future = (day: number): SelfVerifiedDay => ({ date: dateAt(day), state: 'future' });

describe('only verified work days in the already admitted month (#300)', () => {
  it('observes the run but never assumes nonwork on either side of the month', () => {
    const days = Array.from({ length: 30 }, (_, i) => work(i + 1));
    expect(observeWorkRuns(days)).toEqual({ runs: [{ startDate: dateAt(1), endDate: dateAt(30), days: 30,
      before: 'outside-month', after: 'outside-month' }], longestObservedDays: 30,
      confirmedNonworkDays: 0, unconfirmedDays: 0, futureDays: 0 });
  });
  it('keeps unknown/previous approval/pending/returned distinct from explicit nonwork', () => {
    const days: SelfVerifiedDay[] = [work(1), work(2), unknown(3), work(4), work(5), nonwork(6), work(7),
      { date: dateAt(8), state: 'pending', seconds: 7200, previousApprovedSeconds: 3600 },
      { date: dateAt(9), state: 'remanded', previousApprovedSeconds: 7200 }, work(10), future(11)];
    const before = structuredClone(days);
    expect(observeWorkRuns(days)).toEqual({ runs: [
      { startDate: dateAt(1), endDate: dateAt(2), days: 2, before: 'outside-month', after: 'unconfirmed' },
      { startDate: dateAt(4), endDate: dateAt(5), days: 2, before: 'unconfirmed', after: 'confirmed-nonwork' },
      { startDate: dateAt(7), endDate: dateAt(7), days: 1, before: 'confirmed-nonwork', after: 'unconfirmed' },
      { startDate: dateAt(10), endDate: dateAt(10), days: 1, before: 'unconfirmed', after: 'future' },
    ], longestObservedDays: 2, confirmedNonworkDays: 1, unconfirmedDays: 3, futureDays: 1 });
    expect(days).toEqual(before);
  });
  it('returns no maximum without observed work, distinguishes nonwork, partial and future days', () => {
    expect(observeWorkRuns([nonwork(1), unknown(2), future(3)])).toEqual({ runs: [], longestObservedDays: null,
      confirmedNonworkDays: 1, unconfirmedDays: 1, futureDays: 1 });
    expect(observeWorkRuns([nonwork(1), nonwork(2)])).toMatchObject({ longestObservedDays: null, confirmedNonworkDays: 2, unconfirmedDays: 0 });
  });
  it('does not infer work from visit timestamps or aggregate nonzero unconfirmed values', () => {
    expect(observeWorkRuns([{ date: dateAt(1), state: 'unknown', reason: 'visit-only', verifiedVisits: [[32400, 36000]] },
      { date: dateAt(2), state: 'pending', seconds: 7200 }])).toMatchObject({ longestObservedDays: null, runs: [], unconfirmedDays: 2 });
  });
});
