import { describe, expect, it } from 'vitest';
import { explainVisitDutyExceptions } from './visitDutyExceptions';
import type { VisitDutyVisibleRecord, VisitDutyVisibleSource } from './visitDutyWeb';
import type { VisitDutyInterval } from './visitDutyContract';

const span = (startSecond: number, endSecond: number) => ({ startSecond, endSecond });
const work = (startSecond: number, endSecond: number): VisitDutyInterval => ({ kind: 'work', category: 'service', ...span(startSecond, endSecond) });
const source: VisitDutyVisibleSource = { status: 'observed', intervals: [span(32400, 36000)] };
const pending: VisitDutyVisibleRecord = { revision: 1, kind: 'work', intervals: [work(32400, 36000)], complete: true,
  status: 'pending', eligibleForConfirmation: true, reviewReason: null };

describe('current authorized visit duty exception explanations (#289)', () => {
  it('never treats a missing declaration or partial evidence as zero work or rest', () => {
    expect(explainVisitDutyExceptions({ status: 'observed', intervals: [] }, null)).toEqual([{ code: 'not-submitted' }]);
    expect(explainVisitDutyExceptions({ ...source, status: 'partial' }, null)).toEqual([
      { code: 'source-partial' }, { code: 'not-submitted' },
    ]);
  });
  it('keeps an independently confirmable case distinct from a case with unknown eligibility', () => {
    expect(explainVisitDutyExceptions(source, pending)).toEqual([]);
    expect(explainVisitDutyExceptions(source, { ...pending, eligibleForConfirmation: false })).toEqual([{ code: 'confirmation-unavailable' }]);
    expect(explainVisitDutyExceptions(source, { ...pending, status: 'confirmed', eligibleForConfirmation: false })).toEqual([]);
  });
  it('reports one aggregated gap/overlap cause each, exact second ranges, never derives work or breaks', () => {
    const record = { ...pending, complete: false, eligibleForConfirmation: false, intervals: [
      work(32400, 34201), work(33001, 34800), work(33600, 33700), work(36001, 36600), work(37201, 37800),
    ] };
    const before = structuredClone(record);
    const issues = explainVisitDutyExceptions(source, record);
    expect(issues).toEqual([{ code: 'attestation-incomplete' },
      { code: 'gap', spans: [span(34800, 36001), span(36600, 37201)] },
      { code: 'overlap', spans: [span(33001, 34201)] },
    ]);
    expect(record).toEqual(before);
    expect(JSON.stringify(issues)).not.toMatch(/workedSeconds|breakSeconds|payroll|sourcePin|revision/);
  });
  it('does not classify unobserved time before or after a submitted period or reference-only gaps', () => {
    const records = { ...source, intervals: [span(32400, 36000), span(37200, 40800), span(46200, 46800)] };
    const incomplete = { ...pending, complete: false, eligibleForConfirmation: false };
    expect(explainVisitDutyExceptions(records, incomplete)).toEqual([{ code: 'attestation-incomplete' }]);
    expect(explainVisitDutyExceptions(records, null)).toEqual([{ code: 'not-submitted' }]);
  });
  it('preserves explicit no-work only as a current declaration; positive contradictory evidence is not hidden by partial observation', () => {
    const none: VisitDutyVisibleRecord = { ...pending, kind: 'no-work', intervals: [] };
    expect(explainVisitDutyExceptions({ status: 'observed', intervals: [] }, none)).toEqual([]);
    expect(explainVisitDutyExceptions(source, { ...none, eligibleForConfirmation: false })).toEqual([{ code: 'source-conflict' }]);
    expect(explainVisitDutyExceptions({ ...source, status: 'partial' }, none)).toEqual([
      { code: 'source-partial' }, { code: 'source-conflict' },
    ]);
  });
  it('keeps stale, returned and boundary cases explicit and does not assert unsupported source conflicts', () => {
    expect(explainVisitDutyExceptions(source, { ...pending, status: 'stale', eligibleForConfirmation: false })).toEqual([{ code: 'source-changed' }]);
    expect(explainVisitDutyExceptions(source, { ...pending, status: 'returned', eligibleForConfirmation: false, reviewReason: 'incomplete' })).toEqual([{ code: 'returned' }]);
    expect(explainVisitDutyExceptions(source, { ...pending, eligibleForConfirmation: false, intervals: [work(0, 36000)] })).toEqual([{ code: 'boundary' }]);
    expect(explainVisitDutyExceptions(source, { ...pending, eligibleForConfirmation: false, intervals: [work(32400, 36600)] })).toEqual([{ code: 'source-conflict' }]);
  });
  it('does not treat adjacent confirmed work and explicitly attested break as a gap or overlap', () => {
    const row = { ...pending, intervals: [work(32400, 36000), { kind: 'break', category: 'break', ...span(36000, 36600) },
      { kind: 'work', category: 'internal', ...span(36600, 37200) }] } satisfies VisitDutyVisibleRecord;
    expect(explainVisitDutyExceptions(source, row)).toEqual([]);
  });
});
