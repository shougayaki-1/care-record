import { describe, expect, it } from 'vitest';

import {
  assessRecalculationReadiness,
  findAffectedPeriods,
  type PeriodNode,
  type Subject,
} from './contract';

const staff = (staffId: string, organizationId = 'office-a', employerId = 'employer-a'): Subject =>
  ({ organizationId, employerId, staffId });

const span = (startSecond: number, endSecond: number) => ({ startSecond, endSecond });

function node(
  key: string,
  subject: Subject,
  start: number,
  end: number,
  kind: PeriodNode['kind'] = 'day',
  dependsOn: readonly string[] = [],
): PeriodNode {
  return { key, subject, kind, span: span(start, end), dependsOn };
}

describe('recalculation impact', () => {
  it('keeps the other nine people and independent days out of an affected person’s dependency window', () => {
    const people = Array.from({ length: 10 }, (_, i) => staff(String(i)));
    const nodes = people.flatMap((subject, i) => [
      node(`day-${i}`, subject, 0, 86400),
      node(`week-${i}`, subject, 0, 604800, 'week', [`day-${i}`]),
      node(`variable-${i}`, subject, 0, 2678400, 'variable-period', [`week-${i}`]),
      node(`premium-${i}`, subject, 0, 345600, 'premium-month', [`variable-${i}`]),
      node(`payroll-${i}`, subject, 86400, 345600, 'payroll-period', [`premium-${i}`]),
      node(`independent-day-${i}`, subject, 172800, 259200),
    ]);
    expect(findAffectedPeriods({ coverage: 'attested', nodes }, [{
      kind: 'attributed', workId: 'missing-clock-out', before: null,
      after: { subject: people[3], span: span(0, 86400) },
    }])).toEqual({
      coverage: 'attested',
      affectedKeys: ['day-3', 'payroll-3', 'premium-3', 'variable-3', 'week-3'],
      reconciliationKeys: [],
    });
  });

  it('includes old and new assignees, deduplicates 50 changes, and is input-order independent', () => {
    const before = { subject: staff('one'), span: span(3, 5) };
    const after = { subject: staff('two'), span: span(10, 12) };
    const nodes = [
      node('old-day', before.subject, 0, 10),
      node('new-day', after.subject, 10, 20),
      node('old-payroll', before.subject, 20, 30, 'payroll-period', ['old-day']),
      node('new-payroll', after.subject, 20, 30, 'payroll-period', ['new-day']),
      node('same-office-other-staff', staff('three'), 0, 20),
      node('same-staff-other-employer', staff('two', 'office-a', 'employer-b'), 0, 20),
      node('same-staff-other-office', staff('two', 'office-b'), 0, 20),
    ];
    const changes = Array.from({ length: 50 }, (_, i) =>
      ({ kind: 'attributed' as const, workId: `work-${i}`, before, after }));
    const expected = {
      coverage: 'attested',
      affectedKeys: ['new-day', 'new-payroll', 'old-day', 'old-payroll'],
      reconciliationKeys: [],
    };
    expect(findAffectedPeriods({ coverage: 'attested', nodes }, changes)).toEqual(expected);
    expect(findAffectedPeriods({ coverage: 'attested', nodes: [...nodes].reverse() }, [...changes].reverse()))
      .toEqual(expected);
  });

  it('follows explicit same-worker/same-employer edges across offices, never a different worker or employer', () => {
    const subject = staff('one');
    const nodes = [
      node('start', subject, 0, 10),
      node('actual-other-office', staff('one', 'office-b'), 20, 30, 'week', ['start']),
      node('payroll', subject, 30, 40, 'payroll-period', ['actual-other-office']),
      node('invalid-other-worker', staff('two'), 20, 30, 'week', ['start']),
      node('invalid-other-employer', staff('one', 'office-b', 'employer-b'), 20, 30, 'week', ['start']),
      node('unrelated', staff('three'), 0, 10),
    ];
    expect(findAffectedPeriods({ coverage: 'attested', nodes }, [{
      kind: 'attributed', workId: 'change', before: null, after: { subject, span: span(0, 10) },
    }])).toEqual({
      coverage: 'reconciliation-required',
      affectedKeys: ['actual-other-office', 'payroll', 'start'],
      reconciliationKeys: ['actual-other-office', 'payroll', 'start'],
    });
    expect(findAffectedPeriods({ coverage: 'attested', nodes }, [{
      kind: 'attributed', workId: 'independent-change', before: null,
      after: { subject: staff('three'), span: span(0, 10) },
    }])).toEqual({ coverage: 'attested', affectedKeys: ['unrelated'], reconciliationKeys: [] });
    expect(findAffectedPeriods({ coverage: 'attested', nodes }, [
      { kind: 'attributed', workId: 'change', before: null, after: { subject, span: span(0, 10) } },
      { kind: 'attributed', workId: 'independent-change', before: null,
        after: { subject: staff('three'), span: span(0, 10) } },
    ])).toEqual({
      coverage: 'reconciliation-required',
      affectedKeys: ['actual-other-office', 'payroll', 'start', 'unrelated'],
      reconciliationKeys: ['actual-other-office', 'payroll', 'start'],
    });
  });

  it('reconciles an affected malformed edge owner without involving its unrelated declared predecessor', () => {
    const subject = staff('one');
    const nodes = [
      node('valid-target', subject, 0, 10, 'week', ['wrong-predecessor', 'missing-predecessor']),
      node('wrong-predecessor', staff('two'), 0, 10),
      node('unrelated', staff('three'), 0, 10),
    ];
    expect(findAffectedPeriods({ coverage: 'attested', nodes }, [{
      kind: 'attributed', workId: 'change', before: null, after: { subject, span: span(0, 10) },
    }])).toEqual({
      coverage: 'reconciliation-required',
      affectedKeys: ['valid-target'],
      reconciliationKeys: ['valid-target'],
    });
  });

  it('holds a reached cycle and its downstream targets, without holding an independent or upstream target', () => {
    const subject = staff('cycle');
    const nodes = [
      node('upstream', subject, 0, 10),
      node('cycle-a', subject, 10, 20, 'week', ['upstream', 'cycle-b']),
      node('cycle-b', staff('cycle', 'office-b'), 20, 30, 'premium-month', ['cycle-a']),
      node('payroll', subject, 30, 40, 'payroll-period', ['cycle-b']),
      node('independent', subject, 0, 10),
      node('unrelated-cycle', staff('someone'), 0, 10, 'week', ['unrelated-cycle']),
    ];
    expect(findAffectedPeriods({ coverage: 'attested', nodes }, [{
      kind: 'attributed', workId: 'change', before: null, after: { subject, span: span(0, 10) },
    }])).toEqual({
      coverage: 'reconciliation-required',
      affectedKeys: ['cycle-a', 'cycle-b', 'independent', 'payroll', 'upstream'],
      reconciliationKeys: ['cycle-a', 'cycle-b', 'payroll'],
    });
    expect(findAffectedPeriods({ coverage: 'attested', nodes }, [{
      kind: 'attributed', workId: 'direct-payroll-change', before: null, after: { subject, span: span(30, 40) },
    }])).toEqual({
      coverage: 'reconciliation-required',
      affectedKeys: ['payroll'],
      reconciliationKeys: ['payroll'],
    });
  });

  it('honors half-open second-level boundaries', () => {
    const subject = staff('one');
    const nodes = [
      node('prior', subject, 0, 24),
      node('next', subject, 24, 48),
      node('next-day', subject, 48, 72),
    ];
    expect(findAffectedPeriods({ coverage: 'attested', nodes }, [{
      kind: 'attributed', workId: 'boundary', before: null, after: { subject, span: span(24, 48) },
    }]).affectedKeys).toEqual(['next']);
  });

  it('does not turn unknown bounds into no work or widen beyond the known subject', () => {
    const subject = staff('one');
    const nodes = [
      node('first', subject, 0, 24), node('second', subject, 24, 48),
      node('other-person', staff('two'), 0, 72),
    ];
    for (const unknown of [null, span(48, 24)]) {
      expect(findAffectedPeriods({ coverage: 'attested', nodes }, [{
        kind: 'attributed', workId: 'uncertain', before: { subject, span: unknown }, after: null,
      }])).toEqual({ coverage: 'reconciliation-required', affectedKeys: ['first', 'second'], reconciliationKeys: ['first', 'second'] });
    }
  });

  it('allows only explicit targets for unresolved attribution and never attests an unknown person', () => {
    const subject = staff('one');
    const nodes = [node('maybe', subject, 0, 24), node('other', staff('two'), 0, 24)];
    expect(findAffectedPeriods({ coverage: 'attested', nodes }, [{
      kind: 'unresolved-attribution', workId: 'not-mapped', possibleSubjects: [subject],
    }])).toEqual({ coverage: 'reconciliation-required', affectedKeys: ['maybe'], reconciliationKeys: ['maybe'] });
    expect(findAffectedPeriods({ coverage: 'attested', nodes }, [{
      kind: 'unresolved-attribution', workId: 'not-mapped', possibleSubjects: [],
    }])).toEqual({ coverage: 'reconciliation-required', affectedKeys: [], reconciliationKeys: [] });
  });

  it('keeps an incomplete catalog explicit even without a known impact', () => {
    expect(findAffectedPeriods({ coverage: 'unproved', nodes: [] }, []))
      .toEqual({ coverage: 'reconciliation-required', affectedKeys: [], reconciliationKeys: [] });
    const missing = node('known', staff('one'), 0, 24, 'week', ['unread-day']);
    expect(findAffectedPeriods({ coverage: 'attested', nodes: [missing, missing] }, []).coverage)
      .toBe('reconciliation-required');
  });
});

type Input = Parameters<typeof assessRecalculationReadiness>[0];
type Snapshot = Input['current'];

const snapshot = (): Snapshot => ({
  targetKey: 'one:month',
  version: { input: 'i2', rule: 'r2', calculation: 'c2', output: 'o2', stateEpoch: 'epoch-3' },
  requiredKeys: ['report-content-and-status', 'prior-week'],
  evidence: [
    { key: 'report-content-and-status', kind: 'complete', revision: 'report-v4/status-v7' },
    { key: 'prior-week', kind: 'complete', revision: 'visible-complete-p7' },
  ],
});

function assess(current: Snapshot, other: Snapshot = snapshot(), extra?: Partial<Input>) {
  return assessRecalculationReadiness({
    current,
    mode: 'formal',
    candidate: { snapshot: other, purpose: 'formal', status: 'complete' },
    ...extra,
  });
}

describe('recalculation readiness', () => {
  it('returns a candidate for review, not a finalization or authorization, for exact unordered coverage', () => {
    const current = snapshot();
    const other = { ...current, evidence: [...current.evidence].reverse(), requiredKeys: [...current.requiredKeys].reverse() };
    expect(assess(current, other)).toEqual({ state: 'ready-for-finalization-review' });
    expect(other.evidence[0].key).toBe('prior-week');
  });

  it.each(['missing', 'contradictory', 'read-failed', 'coverage-unproved', 'scope-unavailable'] as const)(
    'keeps %s separate from complete empty work',
    (kind) => {
      const current = snapshot();
      expect(assess({
        ...current, evidence: [current.evidence[0], { key: 'prior-week', kind }],
      })).toEqual({ state: 'held', reasons: [kind] });
    },
  );

  it('never treats an absent, duplicate or unexpected dependency receipt as complete', () => {
    const current = snapshot();
    for (const evidence of [
      [current.evidence[0]],
      [...current.evidence, current.evidence[0]],
      [...current.evidence, { key: 'unexpected', kind: 'complete' as const, revision: 'r0' }],
    ]) {
      expect(assess({ ...current, evidence })).toMatchObject({
        state: 'held', reasons: expect.arrayContaining(['coverage-unproved']),
      });
    }
    expect(assess({ ...current, requiredKeys: [], evidence: [] })).toMatchObject({
      state: 'held', reasons: expect.arrayContaining(['coverage-unproved']),
    });
  });

  it('accepts a proved empty predecessor window but rejects a changed required dependency set', () => {
    const current = snapshot();
    const emptyButProved = {
      ...current,
      evidence: [
        current.evidence[0],
        { key: 'prior-week', kind: 'complete' as const, revision: 'proved-empty-at-source-v2' },
      ],
    };
    expect(assess(emptyButProved, emptyButProved)).toEqual({ state: 'ready-for-finalization-review' });
    const newSet = {
      ...emptyButProved,
      requiredKeys: ['report-content-and-status'],
      evidence: [emptyButProved.evidence[0]],
    };
    expect(assess(newSet, emptyButProved)).toEqual({ state: 'held', reasons: ['stale'] });
  });

  it('reports a known changed revision without treating an unrelated unread window as proof of staleness', () => {
    const current = snapshot();
    expect(assess({
      ...current,
      evidence: [
        { key: 'report-content-and-status', kind: 'complete', revision: 'report-v4/status-v8' },
        { key: 'prior-week', kind: 'read-failed' },
      ],
    })).toEqual({ state: 'held', reasons: ['read-failed', 'stale'] });
  });

  it('rejects an earlier status revision even when the original content and result versions match', () => {
    const current = snapshot();
    const oldStatusEvidence = {
      ...current,
      evidence: [
        { key: 'report-content-and-status', kind: 'complete' as const, revision: 'report-v4/status-v6' },
        current.evidence[1],
      ],
    };
    expect(assess(current, oldStatusEvidence)).toEqual({ state: 'held', reasons: ['stale'] });
  });

  it.each(['input', 'rule', 'calculation', 'output', 'stateEpoch'] as const)(
    'rejects an in-flight result after the authoritative %s version changes',
    (field) => {
      const current = snapshot();
      expect(assess(current, { ...current, version: { ...current.version, [field]: 'old' } }))
        .toEqual({ state: 'held', reasons: ['stale'] });
    },
  );

  it('rejects a replay from a prior enable period or another target', () => {
    const current = snapshot();
    expect(assess(current, { ...current, targetKey: 'two:month' })).toEqual({ state: 'held', reasons: ['stale'] });
    const previous = { ...current, version: { ...current.version, stateEpoch: 'epoch-1' } };
    expect(assess(current, previous)).toEqual({ state: 'held', reasons: ['stale'] });
  });

  it.each(['off', 'stopped', 'emergency-stop'] as const)('cannot advance while %s', (mode) => {
    expect(assess(snapshot(), snapshot(), { mode })).toEqual({ state: 'held', reasons: ['mode-blocked'] });
  });

  it('does not promote comparison-only data to a formal candidate', () => {
    const current = snapshot();
    expect(assess(current, current, { mode: 'comparison' })).toEqual({ state: 'comparison-only' });
    expect(assess(current, current, {
      candidate: { snapshot: current, purpose: 'comparison', status: 'complete' },
    })).toEqual({ state: 'comparison-only' });
  });

  it('separates lack of a result, queued/running work, and recalculation failure', () => {
    const current = snapshot();
    expect(assess(current, current, { candidate: null }))
      .toEqual({ state: 'held', reasons: ['result-unavailable'] });
    for (const status of ['queued', 'running', 'failed'] as const) {
      expect(assess(current, current, { candidate: { snapshot: current, purpose: 'formal', status } }))
        .toEqual({
          state: 'held',
          reasons: [status === 'failed' ? 'recalculation-failed' : 'recalculation-in-progress'],
        });
    }
  });
});
