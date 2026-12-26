import { describe, expect, it } from 'vitest';
import { selectExtendedRegimeEvidence } from './extendedRegimeEvidence';

type Expected = Parameters<typeof selectExtendedRegimeEvidence>[0];
type Observed = NonNullable<Parameters<typeof selectExtendedRegimeEvidence>[1]>;
type Extended = Extract<Expected['regime'], 'annual-variable' | 'nonstandard-weekly' | 'flextime'>;
const range = (fromJst: string, untilJstExclusive: string) => ({ fromJst, untilJstExclusive });
const regimeRefs = {
  'annual-variable': ['annual-designation-terms', 'annual-advance-schedule'],
  'nonstandard-weekly': ['weekly-industry-and-scale', 'weekly-advance-schedule'],
  flextime: ['flex-settlement-terms', 'flex-designated-total-hours'],
} as const;

function fixture(regime: Extended) {
  const configured = regime === 'annual-variable' ? range('2026-04-01', '2027-04-01')
    : regime === 'nonstandard-weekly' ? range('2026-12-28', '2027-01-04') : range('2026-11-15', '2027-02-15');
  const pin = {
    readSet: 'scope-read-2',
    subject: { officeId: 'office-a', employerId: 'employer-a', staffId: 'staff-a', employmentContractId: 'employment-a' },
    dutyDateJst: '2027-01-01', regime, assignmentRevision: 'assignment-2',
    period: { ...configured, id: 'configured-A', revision: 'period-3' },
    rule: { revision: 'as-of-based-rule-2', contextRevision: 'assignment-context-4', effective: range('2026-12-01', '2027-02-01') },
    calendarRevision: 'calendar-2',
  };
  const required = regimeRefs[regime].map((kind, i) => ({ kind, documentId: 'authoritative-doc-' + i, revision: 'revision-' + i }));
  const expected: Expected = { ...pin, required,
    ...(regime === 'flextime' ? { flexTotal: { value: 27001, unit: 'minutes' as const } } : {}),
  };
  const observed: Observed = { pin, applicability: 'qualified',
    calendarCoverage: { status: 'complete', range: configured },
    evidence: required.map(reference => ({ reference, status: 'verified',
      ...(reference.kind === 'flex-designated-total-hours' ? { flexTotal: {
        value: 27001, unit: 'minutes' as const, period: { ...pin.period },
        ruleRevision: pin.rule.revision, ruleContextRevision: pin.rule.contextRevision,
      } } : {}),
    })),
  };
  return structuredClone({ expected, observed });
}

describe('#310 extended regime evidence selection', () => {
  it('has a distinct manifest per regime, and returns evidence review only', () => {
    for (const regime of ['annual-variable', 'nonstandard-weekly', 'flextime'] as const) {
      const { expected, observed } = fixture(regime);
      expect(selectExtendedRegimeEvidence(expected, observed)).toEqual({
        kind: 'evidence-review-only', regime,
        period: expected.period, rule: expected.rule, calendarRevision: expected.calendarRevision,
        references: expected.required,
        ...(regime === 'flextime' ? { flexTotal: { value: 27001, unit: 'minutes' } } : {}),
      });
    }
  });

  it('does not fill the annual advance schedule with evidence from a different regime', () => {
    const { expected, observed } = fixture('annual-variable');
    const weekly = fixture('nonstandard-weekly').observed;
    const scheduleReplaced = [observed.evidence[0], weekly.evidence[1]];
    expect(selectExtendedRegimeEvidence(expected, { ...observed, evidence: scheduleReplaced }))
      .toEqual({ kind: 'held', reason: 'stale-evidence' });
    expect(selectExtendedRegimeEvidence({ ...expected, required: weekly.evidence.map(x => x.reference)
    }, observed))
      .toEqual({ kind: 'held', reason: 'invalid-manifest' });
  });

  it('requires annual advance publication, weekly industry/scale, and flex established total evidence', () => {
    for (const [regime, index] of [['annual-variable', 1], ['nonstandard-weekly', 0], ['flextime', 1]] as const) {
      const { expected, observed } = fixture(regime);
      const missing = observed.evidence.filter((_, i) => i !== index);
      const unproved = observed.evidence.map((x, i) => i === index ? { ...x, status: 'unproved' as const } : x);
      for (const evidence of [missing, unproved]) {
        expect(selectExtendedRegimeEvidence(expected, { ...observed, evidence }))
          .toEqual({ kind: 'held', reason: 'missing-evidence' });
      }
    }
  });

  it('holds inapplicable or unproved facts without using ordinary or monthly-variable as fallback', () => {
    const { expected, observed } = fixture('nonstandard-weekly');
    expect(selectExtendedRegimeEvidence(expected, null)).toEqual({ kind: 'held', reason: 'missing-assessment' });
    expect(selectExtendedRegimeEvidence(expected, { ...observed, applicability: 'unproved' }))
      .toEqual({ kind: 'held', reason: 'applicability-unproved' });
    expect(selectExtendedRegimeEvidence(expected, { ...observed, applicability: 'not-applicable' }))
      .toEqual({ kind: 'held', reason: 'outside-regime' });
    expect(selectExtendedRegimeEvidence({ ...expected, regime: 'unresolved' }, observed))
      .toEqual({ kind: 'held', reason: 'regime-unproved' });
    for (const regime of ['ordinary', 'one-month-variable'] as const) {
      expect(selectExtendedRegimeEvidence({ ...expected, regime }, observed))
        .toEqual({ kind: 'held', reason: 'regime-out-of-scope' });
    }
  });

  it('pins the contract, office, employer and worker independently rather than accepting similar assignment facts', () => {
    const { expected, observed } = fixture('annual-variable');
    for (const key of ['officeId', 'employerId', 'staffId', 'employmentContractId'] as const) {
      const pin = { ...observed.pin, subject: { ...observed.pin.subject, [key]: 'elsewhere' } };
      expect(selectExtendedRegimeEvidence(expected, { ...observed, pin }))
        .toEqual({ kind: 'held', reason: 'stale-or-mixed-assessment' });
    }
  });

  it('treats same labels with a new calendar, rule context or period as different evidence', () => {
    const { expected, observed } = fixture('flextime');
    for (const pin of [
      { ...observed.pin, readSet: 'old-read' },
      { ...observed.pin, assignmentRevision: 'old-assignment' },
      { ...observed.pin, period: { ...observed.pin.period, revision: 'other-period-version' } },
      { ...observed.pin, rule: { ...observed.pin.rule, revision: 'different-rule' } },
      { ...observed.pin, rule: { ...observed.pin.rule, contextRevision: 'different-context' } },
      { ...observed.pin, calendarRevision: 'different-calendar' },
      { ...observed.pin, regime: 'nonstandard-weekly' as const },
    ]) {
      expect(selectExtendedRegimeEvidence(expected, { ...observed, pin }))
        .toEqual({ kind: 'held', reason: 'stale-or-mixed-assessment' });
    }
  });

  it('matches each independently expected document revision and rejects duplicate or extra evidence', () => {
    const { expected, observed } = fixture('flextime');
    const [a,b] = observed.evidence;
    for (const evidence of [
      [a, {...b, reference: {...b.reference, revision:'obsolete'}}],
      [a, {...b, reference: {...b.reference, documentId:'different-doc'}}],
      [a,b,a],
      [a,b,fixture('annual-variable').observed.evidence[0]],
    ]) {
      expect(selectExtendedRegimeEvidence(expected, { ...observed, evidence }))
        .toEqual({ kind: 'held', reason: 'stale-evidence' });
    }
    for (const required of [[], [expected.required[0], ...expected.required], [
      { ...expected.required[0], revision: ' ' }, expected.required[1],
    ]]) {
      expect(selectExtendedRegimeEvidence({ ...expected, required }, observed))
        .toEqual({ kind: 'held', reason: 'invalid-manifest' });
    }
  });

  it('handles the half-open JST boundary, without choosing the applicable statute or period', () => {
    const { expected, observed } = fixture('nonstandard-weekly');
    for (const dutyDateJst of ['2026-12-27','2027-01-04','2027-02-30']) {
      expect(selectExtendedRegimeEvidence({ ...expected, dutyDateJst }, { ...observed, pin: { ...observed.pin, dutyDateJst } }))
        .toEqual({ kind: 'held', reason: 'invalid-pin' });
    }
    const dutyDateJst = '2026-12-28';
    expect(selectExtendedRegimeEvidence({ ...expected, dutyDateJst }, { ...observed, pin: { ...observed.pin, dutyDateJst } }))
      .toMatchObject({ kind: 'evidence-review-only' });
  });

  it('does not substitute a newly effective rule for the historic target', () => {
    const { expected, observed } = fixture('annual-variable');
    const futureRule = { ...expected.rule, revision: 'next-rule', effective: range('2027-01-02', '2027-04-01') };
    expect(selectExtendedRegimeEvidence({ ...expected, rule: futureRule }, { ...observed, pin: { ...observed.pin, rule: futureRule } }))
      .toEqual({ kind: 'held', reason: 'invalid-pin' });
    expect(selectExtendedRegimeEvidence(expected, observed)).toMatchObject({
      rule: { revision: 'as-of-based-rule-2' },
    });
  });

  it('distinguishes verified coverage of the whole period from unknown or trimmed boundary evidence', () => {
    const { expected, observed } = fixture('nonstandard-weekly');
    const cutoff = ['2026-12-29', '2027-01-03'];
    for (const calendarCoverage of [
      { status: 'unproved' as const },
      { status: 'complete' as const, range: range(cutoff[0], '2027-01-04') },
      { status: 'complete' as const, range: range('2026-12-28', cutoff[1]) },
    ]) {
      expect(selectExtendedRegimeEvidence(expected, { ...observed, calendarCoverage }))
        .toEqual({ kind: 'held', reason: 'calendar-unproved' });
    }
  });
});

describe('#310 designated flextime total', () => {
  const { expected, observed } = fixture('flextime');
  const [terms, hours] = observed.evidence;
  const total = hours.flexTotal!;
  const withTotal = (flexTotal: typeof total): Observed => ({
    ...observed, evidence: [{ ...hours, flexTotal }, terms],
  });

  it('requires both the independently selected value and the verified document value', () => {
    const noValue = { reference: hours.reference, status: hours.status };
    expect(selectExtendedRegimeEvidence(expected, { ...observed, evidence: [terms, noValue] }))
      .toEqual({ kind: 'held', reason: 'flex-total-unproved' });
    expect(selectExtendedRegimeEvidence({ ...observed.pin, required: expected.required }, observed))
      .toEqual({ kind: 'held', reason: 'flex-total-unproved' });
    expect(selectExtendedRegimeEvidence(expected, { ...observed, evidence: [{ ...terms, flexTotal: total }, noValue] }))
      .toEqual({ kind: 'held', reason: 'stale-evidence' });
  });

  it('holds a mismatched quantity or unit even when a conversion would give the same duration', () => {
    for (const flexTotal of [
      { ...total, value: total.value + 1 },
      { ...total, unit: 'seconds' as const },
      { ...total, unit: 'seconds' as const, value: total.value * 60 },
    ]) {
      expect(selectExtendedRegimeEvidence(expected, withTotal(flexTotal)))
        .toEqual({ kind: 'held', reason: 'flex-total-mismatch' });
    }
  });

  it('pins the value itself to the whole settlement period and the selected rule context', () => {
    for (const change of [
      { period: { ...total.period, fromJst: '2026-11-16' } },
      { period: { ...total.period, untilJstExclusive: '2027-02-14' } },
      { period: { ...total.period, id: 'other-period' } },
      { period: { ...total.period, revision: 'replaced' } },
      { ruleRevision: 'next-version' }, { ruleContextRevision: 'other-contract-context' },
    ]) {
      expect(selectExtendedRegimeEvidence(expected, withTotal({ ...total, ...change })))
        .toEqual({ kind: 'held', reason: 'flex-total-mismatch' });
    }
  });

  it('holds unsafe quantities and unknown units even if both sources agree', () => {
    for (const value of [-1, 0.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) {
      const flexTotal = { ...total, value };
      expect(selectExtendedRegimeEvidence({ ...expected, flexTotal }, withTotal(flexTotal)))
        .toEqual({ kind: 'held', reason: 'flex-total-unproved' });
    }
    const malformed = { ...total, unit: 'days' } as unknown as typeof total;
    expect(selectExtendedRegimeEvidence({ ...expected, flexTotal: malformed }, withTotal(malformed)))
      .toEqual({ kind: 'held', reason: 'flex-total-unproved' });
  });

  it('preserves explicit zero and exact supplied units without returning arbitrary source properties', () => {
    for (const unit of ['seconds', 'minutes', 'hours'] as const) {
      const flexTotal = { ...total, unit, value: 0, privateText: 'synthetic detail' };
      const result = selectExtendedRegimeEvidence({ ...expected, flexTotal }, withTotal(flexTotal));
      expect(result.kind).toBe('evidence-review-only');
      if (result.kind === 'evidence-review-only') expect(result.flexTotal).toEqual({ unit, value: 0 });
    }
  });

  it('does not use flex totals in either other extended regime', () => {
    for (const regime of ['annual-variable', 'nonstandard-weekly'] as const) {
      const other = fixture(regime);
      expect(selectExtendedRegimeEvidence({ ...other.expected, flexTotal: total }, other.observed))
        .toEqual({ kind: 'held', reason: 'invalid-manifest' });
    }
  });
});
