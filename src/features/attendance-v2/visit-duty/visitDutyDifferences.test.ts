import { describe, expect, it } from 'vitest';
import { visitDutySourceCovered, type VisitDutyInterval } from './visitDutyContract';
import { visitDutyConflictDetails } from './visitDutyDifferences';
import type { VisitDutyVisibleRecord, VisitDutyVisibleSource } from './visitDutyWeb';

const span = (startSecond: number, endSecond: number) => ({ startSecond, endSecond });
const service = (start: number, end: number): VisitDutyInterval => ({ kind: 'work', category: 'service', ...span(start, end) });
const source: VisitDutyVisibleSource = {
  status: 'observed',
  intervals: [span(32400, 33600), span(32400, 33600), span(33000, 34800), span(34800, 36000)],
};
const pending: VisitDutyVisibleRecord = {
  revision: 1, kind: 'work', complete: true, status: 'pending', eligibleForConfirmation: false, reviewReason: null,
  intervals: [
    service(32401, 33000),
    { kind: 'break', category: 'break', ...span(33000, 33001) },
    service(33001, 36060), service(36060, 36120),
    { kind: 'work', category: 'travel', ...span(36120, 37000) },
  ],
};

describe('visible visit duty mismatch ranges', () => {
  it('unions duplicate, overlapping and adjacent visits, excludes breaks from work and travel from service', () => {
    const before = structuredClone({ source, pending });
    expect(visitDutySourceCovered(source, pending)).toBe(false);
    expect(visitDutyConflictDetails(source, pending)).toEqual({
      outsideWork: [span(32400, 32401), span(33000, 33001)],
      outsideVisits: [span(36000, 36120)],
    });
    expect({ source, pending }).toEqual(before);
  });
  it('does not infer a contradiction from non-service work, and does not merge across a covered span', () => {
    const covered: VisitDutyVisibleRecord = { ...pending, intervals: [
      service(32400, 36000), { kind: 'work', category: 'travel', ...span(36000, 37000) },
    ] };
    expect(visitDutySourceCovered(source, covered)).toBe(true);
    expect(visitDutyConflictDetails(source, covered)).toBeNull();
    const wider = { ...pending, intervals: [service(32399, 36001)] };
    expect(visitDutyConflictDetails(source, wider)).toEqual({
      outsideWork: [], outsideVisits: [span(32399, 32400), span(36000, 36001)],
    });
  });
  it('shows observed times once for explicit no-work without extrapolating partial observations', () => {
    const none: VisitDutyVisibleRecord = { ...pending, kind: 'no-work', intervals: [] };
    expect(visitDutyConflictDetails(source, none)).toEqual({ outsideWork: [span(32400, 36000)], outsideVisits: [] });
    expect(visitDutyConflictDetails({ ...source, status: 'partial' }, none)).toBeNull();
    expect(visitDutyConflictDetails(source, { ...none, status: 'stale' })).toBeNull();
  });
  it('does not expand incomplete, stale, partial, discontinuous, overlapping or boundary observations', () => {
    expect(visitDutyConflictDetails({ ...source, status: 'partial' }, pending)).toBeNull();
    const stale: VisitDutyVisibleRecord = { ...pending, status: 'stale' };
    expect(visitDutyConflictDetails(source, stale)).toBeNull();
    expect(visitDutyConflictDetails(source, { ...pending, complete: false })).toBeNull();
    for (const intervals of [
      [service(32400, 33000), service(33001, 36000)],
      [service(32400, 33001), service(33000, 36000)],
      [service(0, 36000)], [service(32400, 86400)],
    ]) expect(visitDutyConflictDetails(source, { ...pending, intervals })).toBeNull();
  });
});
