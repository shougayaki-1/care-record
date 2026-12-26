import { describe, expect, it } from 'vitest';
import { appendScheduleChange, finalizeScheduledShift } from '@/features/attendance-v2/schedule/finalizedScheduleLedger';
import { classifyDesignatedWeek, type DesignatedWeek } from '../../scripts/testing/overtime-designated-week';
import { compareSyntheticVariablePeriod } from '../../scripts/testing/overtime-variable-period-comparison';

const hour = 3_600;
const at = (day: number, h: number) => Date.UTC(2027, 1, day, h - 9) / 1_000;
const period = { id: 'feb', startMinute: at(1, 0) / 60, endMinute: at(29, 0) / 60 };
const workerId = 'synthetic';
const settingsRevision = 'feb-settings';
const sourceRevision = 'feb-roster';
const weeklyLimitSeconds = 40 * hour;
const W40 = 'AAAAA--';
const W38 = 'AAAAG--';
const W42 = 'AAAAB--';
const W44 = 'AAAABC-';
const W36 = 'AAAAF--';

function spans(day: number, code: string) {
  const span = (start: number, end: number) => ({ startSecond: at(day, start), endSecond: at(day, end) });
  switch (code) {
    case '-': return [];
    case 'C': return [span(9, 11)];
    case 'F': return [span(9, 13)];
    case 'A': return [span(9, 12), span(13, 18)];
    case 'B': return [span(9, 12), span(13, 20)];
    case 'G': return [span(9, 12), span(13, 16)];
    case 'X': return [span(9, 12), span(13, 21)];
    default: throw new Error('Unknown shift fixture');
  }
}

function designation(day: number, code: string) {
  const parts = spans(day, code);
  if (!parts.length) return 'off' as const;
  const plan = {
    workerId, startMinute: parts[0].startSecond / 60, endMinute: parts[parts.length - 1].endSecond / 60,
    breaks: parts.length === 1 ? [] : [{ startMinute: at(day, 12) / 60, endMinute: at(day, 13) / 60 }],
  };
  const source = { regime: 'monthly_variable', mode: 'individual', period, settingsRevision, sourceRevision } as const;
  const shiftId = 'd' + day;
  const publishedAtMinute = period.startMinute - 60;
  const result = finalizeScheduledShift({ shiftId, source, plan, publishedAtMinute, revision: 'v1' }, {
    ...source, plan, shiftId, publishedAtMinute, originalRevision: 'v1',
    verification: 'trusted_adapter_verified', reference: 'advance-' + shiftId,
  });
  if (result.status !== 'finalized') throw new Error('Invalid designation fixture');
  return [result.ledger];
}

function week(plan: string, start = 1, changes: Record<number, string> = {}): DesignatedWeek {
  return {
    regime: 'one-month-variable', coverage: 'complete-synthetic', weekStartsOn: 1,
    workerId, period, settingsRevision, sourceRevision, startSecond: at(start, 0),
    dailyLimitSeconds: 8 * hour, weeklyLimitSeconds,
    days: [...plan].map((code, i) => ({
      startSecond: at(start + i, 0), schedule: designation(start + i, code),
      work: spans(start + i, changes[start + i] ?? code),
    })),
  };
}

function month(plans: string[], changes: Record<number, string> = {}) {
  const weeks = plans.map((plan, i) => {
    const result = classifyDesignatedWeek(week(plan, 1 + 7 * i, changes));
    if (result.status !== 'comparison-only') throw new Error(result.reason);
    return result;
  });
  const work = weeks.flatMap(w => w.work);
  const result = compareSyntheticVariablePeriod({
    regime: 'one-month-variable', coverage: 'complete-synthetic', schedule: 'preconfirmed-synthetic',
    window: { startSecond: at(1, 0), endSecond: at(29, 0) }, weeklyLimitSeconds, work,
  });
  if (result.status !== 'comparison-only') throw new Error(result.reason);
  return {
    worked: result.workedSeconds / hour,
    overSchedule: weeks.reduce((sum, w) => sum + w.excessScheduledDurationSeconds, 0) / hour,
    daily: work.filter(s => s.classification === 'daily'),
    weekly: work.filter(s => s.classification === 'additional-weekly'),
    periodMinutes: result.additionalPeriod.numeratorSeconds / result.additionalPeriod.denominator / 60,
    tail: result.tailComparison,
  };
}

describe('issue #295 synthetic schedule to exclusive daily, weekly and period intervals', () => {
  const first = ['BAAAG--', W40, W40, W40];
  const last = [W42, W40, W40, W38];
  const normal = { worked: 160, overSchedule: 0, daily: [], weekly: [], periodMinutes: 0, tail: [] };

  it('T35 preserves a predesignated ten-hour Monday', () => {
    expect(month(first)).toEqual(normal);
  });

  it('T36 excludes only 20–21 from weekly and period comparison', () => {
    expect(month(first, { 1: 'X' })).toEqual({ ...normal, worked: 161, overSchedule: 1,
      daily: [{ startSecond: at(1, 20), endSecond: at(1, 21), classification: 'daily' }] });
  });

  it('T37 keeps a two-hour scheduled duration overrun separate from daily overtime', () => {
    expect(month(['GAAAA--', W40, W40, W40], { 1: 'A' })).toEqual({ ...normal, overSchedule: 2 });
  });

  it('T38 honors 44 scheduled hours without changing the supplied 40-hour rule', () => {
    expect(month([W44, W36, W40, W40])).toEqual(normal);
  });

  it('T39 excludes the two additional Saturday hours before comparing the period', () => {
    expect(month([W44, W36, W40, W40], { 6: 'F' })).toEqual({ ...normal, worked: 162, overSchedule: 2,
      weekly: [{ startSecond: at(6, 11), endSecond: at(6, 13), classification: 'additional-weekly' }] });
  });

  it('T40 derives the two-hour period tail without any pre-labelled intervals', () => {
    expect(month(last, { 26: 'A' })).toEqual({ ...normal, worked: 162, overSchedule: 2, periodMinutes: 120,
      tail: [{ startSecond: at(26, 16), startFractionSevenths: 0, endSecond: at(26, 18) }] });
  });

  it('T41 classifies two hours on 22 February as daily at the same total of 162 hours', () => {
    expect(month(last, { 22: 'B' })).toEqual({ ...normal, worked: 162, overSchedule: 2,
      daily: [{ startSecond: at(22, 18), endSecond: at(22, 20), classification: 'daily' }] });
  });

  it('T42 returns no quantities without the advance schedule', () => {
    const input = week(first[0]);
    expect(classifyDesignatedWeek({ ...input, days: input.days.map(day => ({ ...day, schedule: 'missing' })) }))
      .toEqual({ status: 'incomplete', reason: 'schedule' });
  });
});

describe('designated-week boundaries', () => {
  const input = week(W40);
  const monday = input.days[0];
  const replaceMonday = (changes: Partial<typeof monday>) => ({
    ...input, days: [{ ...monday, ...changes }, ...input.days.slice(1)],
  });

  it('uses the frozen original after the published 8-hour plan changes to 10 hours', () => {
    const original = designation(1, 'A');
    if (original === 'off') throw new Error('Expected a working day');
    const updated = appendScheduleChange(original[0], {
      kind: 'adjust_time', shiftId: 'd1', expectedRevision: 'v1', revision: 'v2',
      recordedAtMinute: at(1, 8) / 60, reason: 'same-day adjustment',
      startMinute: at(1, 9) / 60, endMinute: at(1, 20) / 60, breaks: original[0].original.plan.breaks,
    });
    expect(updated.status).toBe('appended');
    const actual = classifyDesignatedWeek(replaceMonday({ schedule: [updated.ledger], work: spans(1, 'B') }));
    expect(actual).toEqual(classifyDesignatedWeek(week(W40, 1, { 1: 'B' })));
    expect(actual).toMatchObject({ status: 'comparison-only', excessScheduledDurationSeconds: 2 * hour });
  });

  it('partitions a single span exactly at distinct weekly and daily boundaries, in either input order', () => {
    const seconds = at(6, 10);
    const saturday = { startSecond: seconds, endSecond: seconds + 5 };
    const base = week('-------');
    const days = base.days.map((day, i) => i === 5 ? { ...day, work: [saturday] } : day);
    const tiny = { ...base, dailyLimitSeconds: 4, weeklyLimitSeconds: 2, days };
    expect(classifyDesignatedWeek({ ...tiny, days: [...tiny.days].reverse() })).toEqual({
      status: 'comparison-only', excessScheduledDurationSeconds: 5,
      work: [
        { startSecond: seconds, endSecond: seconds + 2, classification: 'remaining' },
        { startSecond: seconds + 2, endSecond: seconds + 4, classification: 'additional-weekly' },
        { startSecond: seconds + 4, endSecond: seconds + 5, classification: 'daily' },
      ],
    });
    expect(classifyDesignatedWeek({ ...input, days: [...input.days].reverse()
      .map(day => ({ ...day, work: [...day.work].reverse() })) })).toEqual(classifyDesignatedWeek(input));
  });

  it('never infers the weekly exemption, and respects an explicit different limit', () => {
    const extra = week(W40, 1, { 6: 'F' });
    const result = classifyDesignatedWeek(extra);
    const other = classifyDesignatedWeek({ ...extra, weeklyLimitSeconds: 44 * hour });
    if (result.status !== 'comparison-only' || other.status !== 'comparison-only') throw new Error('Incomplete week');
    expect(result.work.at(-1)?.classification).toBe('additional-weekly');
    expect(other.work.at(-1)?.classification).toBe('remaining');
  });

  it('holds a missing or repeated day, partial coverage and cross-period weeks without zero filling', () => {
    for (const days of [input.days.slice(1), [...input.days.slice(1), input.days[6]]]) {
      expect(classifyDesignatedWeek({ ...input, days })).toEqual({ status: 'incomplete', reason: 'coverage' });
    }
    expect(classifyDesignatedWeek({ ...input, coverage: 'incomplete' }))
      .toEqual({ status: 'incomplete', reason: 'coverage' });
    for (const window of [{ startSecond: at(1, 1) }, { weekStartsOn: 0 as const },
      { period: { ...period, startMinute: at(2, 0) / 60 } }]) {
      expect(classifyDesignatedWeek({ ...input, ...window })).toEqual({ status: 'incomplete', reason: 'window' });
    }
  });

  it('withholds a partial or oversized calendar period even if the entire week is designated off', () => {
    for (const endMinute of [at(8, 0) / 60, at(30, 0) / 60, at(60, 0) / 60]) {
      expect(classifyDesignatedWeek({ ...week('-------'), period: { ...period, endMinute } }))
        .toEqual({ status: 'incomplete', reason: 'window' });
    }
  });

  it('rejects a mismatched designation, duplicate shifts and an empty plan distinct from confirmed time off', () => {
    for (const pin of [{ workerId: 'other' }, { settingsRevision: 'stale' }, { sourceRevision: 'old' },
      { period: { ...period, id: 'other' } }]) {
      expect(classifyDesignatedWeek({ ...input, ...pin })).toEqual({ status: 'incomplete', reason: 'schedule' });
    }
    const shifts = designation(1, 'A');
    if (shifts === 'off') throw new Error('Expected a working day');
    for (const schedule of [[], [...shifts, ...shifts], designation(2, 'A')]) {
      expect(classifyDesignatedWeek(replaceMonday({ schedule }))).toEqual({ status: 'incomplete', reason: 'schedule' });
    }
  });

  it('withholds results for ordinary rules, invalid thresholds or invalid work', () => {
    expect(classifyDesignatedWeek({ ...input, regime: 'ordinary' })).toEqual({ status: 'incomplete', reason: 'regime' });
    for (const value of [0, -1, 1.5, Infinity, NaN, 7 * 86_400 + 1]) {
      expect(classifyDesignatedWeek({ ...input, weeklyLimitSeconds: value }))
        .toEqual({ status: 'incomplete', reason: 'threshold' });
    }
    for (const work of [[...monday.work, ...monday.work],
      [{ startSecond: at(1, 22), endSecond: at(2, 1) }],
      [{ startSecond: at(1, 12), endSecond: at(1, 12) + 0.5 }]]) {
      expect(classifyDesignatedWeek(replaceMonday({ work }))).toEqual({ status: 'incomplete', reason: 'work' });
    }
  });
});
