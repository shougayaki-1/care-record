import { describe, expect, it } from 'vitest';
import { normalizeSyntheticDuty, type SyntheticDutyEvidence } from '../../scripts/testing/overtime-duty-normalization';

const at = (jst: string) => Date.parse(`${jst}:00+09:00`) / 1_000;
const span = (from: string, to: string) => ({ startSecond: at(from), endSecond: at(to) });
const evidence = (reference: string, kind: SyntheticDutyEvidence['kind'], from: string, to: string) =>
  ({ reference, kind, ...span(from, to) });
const covered = 'complete-synthetic' as const;

describe('issue #293 offline confirmed-work and rest normalization', () => {
  it('deduplicates the same evidence reference but preserves distinct overlapping tasks and counts work once', () => {
    const first = evidence('original-a', 'confirmed-task', '2026-12-14T08:00', '2026-12-14T13:00');
    const second = evidence('original-b', 'confirmed-task', '2026-12-14T11:00', '2026-12-14T16:00');
    const duty = { dutyId: 'synthetic-1', coverage: covered, ...span('2026-12-14T08:00', '2026-12-14T16:00') };
    const result = normalizeSyntheticDuty({ ...duty, evidence: [second, first, { ...first }] });
    expect(result).toMatchObject({ status: 'comparison-only', workedSeconds: 480 * 60,
      overlappingTaskSeconds: 120 * 60, confirmedBreakSeconds: 0, unknownSeconds: 0 });
    expect(result).toMatchObject({ parts: [
      { kind: 'work', activeReferences: ['original-a'], ...span('2026-12-14T08:00', '2026-12-14T11:00') },
      { kind: 'work', activeReferences: ['original-a', 'original-b'], ...span('2026-12-14T11:00', '2026-12-14T13:00') },
      { kind: 'work', activeReferences: ['original-b'], ...span('2026-12-14T13:00', '2026-12-14T16:00') },
    ] });
    expect(normalizeSyntheticDuty({ ...duty, evidence: [first, second] })).toEqual(result);
  });

  it('counts explicitly confirmed rest, not midnight itself, and keeps one duty ID', () => {
    const bounds = span('2026-12-31T20:00', '2027-01-01T07:00');
    const result = normalizeSyntheticDuty({ dutyId: 'overnight', coverage: covered, ...bounds, evidence: [
      evidence('observed', 'confirmed-attendance', '2026-12-31T20:00', '2027-01-01T07:00'),
      evidence('rest', 'confirmed-break', '2027-01-01T01:00', '2027-01-01T02:00'),
    ] });
    expect(result).toMatchObject({ status: 'comparison-only', workedSeconds: 600 * 60, confirmedBreakSeconds: 60 * 60,
      unknownSeconds: 0, dutyStartSecond: bounds.startSecond, parts: [
        { dutyId: 'overnight', dutyStartSecond: bounds.startSecond, kind: 'work',
          ...span('2026-12-31T20:00', '2027-01-01T01:00') },
        { dutyId: 'overnight', dutyStartSecond: bounds.startSecond, kind: 'confirmed-break',
          ...span('2027-01-01T01:00', '2027-01-01T02:00') },
        { dutyId: 'overnight', dutyStartSecond: bounds.startSecond, kind: 'work',
          ...span('2027-01-01T02:00', '2027-01-01T07:00') },
      ] });
  });

  it('does not subtract a call-out during a recorded break and exposes both original references', () => {
    const bounds = span('2026-12-14T09:00', '2026-12-14T18:00');
    const result = normalizeSyntheticDuty({ dutyId: 'day', coverage: covered, ...bounds, evidence: [
      evidence('inclusive-attendance', 'confirmed-attendance', '2026-12-14T09:00', '2026-12-14T18:00'),
      evidence('rest', 'confirmed-break', '2026-12-14T12:00', '2026-12-14T13:00'),
      evidence('call', 'confirmed-task', '2026-12-14T12:15', '2026-12-14T12:30'),
    ] });
    expect(result).toMatchObject({ status: 'comparison-only', workedSeconds: 495 * 60,
      confirmedBreakSeconds: 45 * 60, restInterruptedSeconds: 15 * 60 });
    expect(result).toHaveProperty('parts', expect.arrayContaining([expect.objectContaining({
      kind: 'work', activeReferences: ['call'], breakReferences: ['rest'],
      ...span('2026-12-14T12:15', '2026-12-14T12:30'),
    })]));
  });

  it('keeps an evidence gap unknown and never subtracts a merely planned break', () => {
    const bounds = span('2026-12-14T09:00', '2026-12-14T19:00');
    const result = normalizeSyntheticDuty({ dutyId: 'missing', coverage: covered, ...bounds, evidence: [
      evidence('confirmed-start', 'confirmed-task', '2026-12-14T09:00', '2026-12-14T12:00'),
      evidence('plan', 'planned-break', '2026-12-14T12:00', '2026-12-14T13:00'),
      evidence('confirmed-end', 'confirmed-task', '2026-12-14T13:00', '2026-12-14T19:00'),
    ] });
    expect(result).toMatchObject({ status: 'comparison-only', workedSeconds: 540 * 60, unknownSeconds: 60 * 60,
      confirmedBreakSeconds: 0, plannedBreakUnconfirmedSeconds: 60 * 60 });
    expect(result).toHaveProperty('parts', expect.arrayContaining([expect.objectContaining({ kind: 'unknown',
      ...span('2026-12-14T12:00', '2026-12-14T13:00'), plannedBreakReferences: ['plan'] })]));
  });

  it('shows a missing break during confirmed attendance without inventing a rest exclusion', () => {
    const bounds = span('2026-12-14T09:00', '2026-12-14T19:00');
    const result = normalizeSyntheticDuty({ dutyId: 'no-break-proof', coverage: covered, ...bounds, evidence: [
      evidence('actual', 'confirmed-attendance', '2026-12-14T09:00', '2026-12-14T19:00'),
      evidence('plan', 'planned-break', '2026-12-14T12:00', '2026-12-14T13:00'),
    ] });
    expect(result).toMatchObject({ status: 'comparison-only', workedSeconds: 600 * 60, unknownSeconds: 0,
      confirmedBreakSeconds: 0, plannedBreakUnconfirmedSeconds: 60 * 60 });
  });

  it('withholds incomplete sources, incompatible repeats and out-of-duty evidence', () => {
    const bounds = span('2026-12-14T08:00', '2026-12-14T16:00');
    const base = { dutyId: 'no-guess', coverage: covered, ...bounds };
    expect(normalizeSyntheticDuty({ ...base, coverage: 'incomplete', evidence: [] }))
      .toEqual({ status: 'incomplete', reason: 'coverage' });
    expect(normalizeSyntheticDuty({ ...base, evidence: [
      evidence('id', 'confirmed-task', '2026-12-14T08:00', '2026-12-14T13:00'),
      evidence('id', 'confirmed-task', '2026-12-14T11:00', '2026-12-14T16:00'),
    ] })).toEqual({ status: 'incomplete', reason: 'conflicting-reference' });
    expect(normalizeSyntheticDuty({ ...base, evidence: [
      evidence('past', 'confirmed-task', '2026-12-14T07:59', '2026-12-14T13:00'),
    ] })).toEqual({ status: 'incomplete', reason: 'evidence' });
  });
});
