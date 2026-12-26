import { describe, expect, it } from 'vitest';
import { selectRehearsalRevision } from './rehearsal';

type Input = Parameters<typeof selectRehearsalRevision>[0];
type History = NonNullable<Input['history']>;
const span = (fromJst: string, untilJstExclusive: string) => ({ fromJst, untilJstExclusive });

function fixture(dutyDateJst = '2027-01-01') {
  const target = {
    key: 'target-duty-a',
    subject: { organizationId: 'office-a', employerId: 'employer-a', staffId: 'staff-a' },
    dutyDateJst,
  };
  const read = { target, readSet: 'coherent-read-2' };
  const version = {
    input: 'source-2', calculation: 'plan-calc-1', rule: 'rules-recorded-as-of-duty-1', ruleContext: 'assignment-1',
    output: 'rehearsal-output-2', epoch: 'operation-2',
  };
  return structuredClone({
    intent: 'prospective' as const,
    expected: { ...read, value: {
      featureEpoch: version.epoch, historyCursor: 'history-read-2', planRevision: 'effective-plan-2',
      expectedCandidate: {
        revision: 'candidate-rehearsal-2', purpose: 'prospective-rehearsal' as const, version, dependencyManifest: 'scope-set-2',
      },
      applicableWeek: span('2026-12-28', '2027-01-04'),
      additionalWindows: [span('2026-12-27', '2026-12-30'), span('2027-01-03', '2027-01-05')],
    } },
    feature: { ...read, value: { mode: 'formal' as const, epoch: version.epoch } },
    plan: { ...read, value: {
      revision: 'effective-plan-2', effectiveFromJst: '2027-01-01',
      comparisonWindow: span('2026-12-29', '2027-01-03'),
    } },
    history: { ...read, value: { status: 'none' as const, cursor: 'history-read-2' } },
    candidate: { ...read, value: {
      revision: 'candidate-rehearsal-2', purpose: 'prospective-rehearsal' as const, version,
      freshness: { status: 'complete' as const, dependencyManifest: 'scope-set-2', coverage: span('2026-12-27', '2027-01-05') },
    } },
  } satisfies Input);
}

function comparison(f: ReturnType<typeof fixture>) {
  return {
    ...f, intent: 'comparison' as const,
    expected: { ...f.expected, value: { ...f.expected.value, expectedCandidate: {
      ...f.expected.value.expectedCandidate, purpose: 'comparison' as const,
    } } },
    candidate: { ...f.candidate, value: { ...f.candidate.value, purpose: 'comparison' as const } },
  };
}

function finalized(f: Pick<ReturnType<typeof fixture>, 'history'>, payment: 'not-paid' | 'paid' | 'unverified' = 'paid') {
  return {
    ...f.history, value: {
      status: 'finalized' as const, cursor: f.history.value.cursor, snapshot: {
        revision: 'old-finalized-revision', payment, version: {
          input: 'old-input', calculation: 'old-calculation', rule: 'old-rule', ruleContext: 'old-assignment',
          output: 'old-official-output', epoch: 'operation-old',
        },
      },
    },
  } satisfies History;
}

describe('#311 JST version-selection rehearsal', () => {
  it('selects a rehearsal reference on the inclusive effective date, not one day earlier', () => {
    const before = fixture('2026-12-31');
    const on = fixture();
    expect(selectRehearsalRevision(before)).toEqual({ kind: 'held', reason: 'before-effective-date' });
    expect(selectRehearsalRevision(on)).toMatchObject({
      kind: 'prospective-rehearsal-revision', candidateRevision: 'candidate-rehearsal-2',
      version: { epoch: 'operation-2' }, operationalCutover: 'not-assessed',
    });
  });

  it('allows a historical comparison without inventing a three-month mandatory duration', () => {
    const before = comparison(fixture('2026-12-29'));
    const after = comparison(fixture('2027-01-03'));
    expect(selectRehearsalRevision(before)).toMatchObject({ kind: 'comparison-revision', operationalCutover: 'not-assessed' });
    expect(selectRehearsalRevision(after)).toEqual({ kind: 'held', reason: 'outside-comparison-window' });
  });

  it('requires the full applicable week on a midweek switch and both extra dependency windows', () => {
    const f = fixture();
    for (const coverage of [
      span('2027-01-01', '2027-01-05'), // Cannot use a "new-only" week.
      span('2026-12-28', '2027-01-05'), // Missing earlier adjacent context.
      span('2026-12-27', '2027-01-04'), // Missing later adjacent context.
    ]) {
      expect(selectRehearsalRevision({ ...f, candidate: { ...f.candidate, value: {
        ...f.candidate.value, freshness: { ...f.candidate.value.freshness, coverage },
      } } })).toEqual({ kind: 'held', reason: 'incomplete-window' });
    }
    expect(selectRehearsalRevision(f)).toMatchObject({ kind: 'prospective-rehearsal-revision' });
  });

  it('preserves closed references without needing a newer plan, and identifies only a difference review after payment', () => {
    const f = fixture();
    const history = finalized(f);
    const retained = { ...f, history, plan: null, candidate: null };
    expect(selectRehearsalRevision(retained)).toEqual({
      kind: 'preserved-finalized', finalized: history.value.snapshot, followUp: 'difference-review-only',
    });
    for (const payment of ['not-paid', 'unverified'] as const) {
      expect(selectRehearsalRevision({ ...retained, history: finalized(f, payment) })).toMatchObject({
        kind: 'preserved-finalized', followUp: 'read-only',
      });
    }
  });

  it('retains immutable prior input/rule/output while selecting a separate comparison, and is deterministic', () => {
    const f = fixture('2026-12-31');
    const history = finalized(f);
    const input = { ...comparison(f), history };
    const serialized = JSON.stringify(input);
    const output = selectRehearsalRevision(input);
    expect(output).toEqual(selectRehearsalRevision(input));
    expect(output).toMatchObject({
      kind: 'comparison-revision', version: { output: 'rehearsal-output-2' },
      retainedFinalized: history.value.snapshot, operationalCutover: 'not-assessed',
    });
    expect(JSON.stringify(input)).toBe(serialized);
    history.value.snapshot.version.rule = 'do-not-leak-reference-by-aliasing';
    expect(output).toMatchObject({ retainedFinalized: { version: { rule: 'old-rule' } } });
  });

  it('will not reuse an existing finalized calculation output as a comparison even under a new revision ID', () => {
    const f = comparison(fixture('2026-12-31'));
    const history = finalized(f);
    const same = { ...f.candidate.value.version, output: history.value.snapshot.version.output };
    expect(selectRehearsalRevision({
      ...f, history,
      expected: { ...f.expected, value: { ...f.expected.value, expectedCandidate: {
        ...f.expected.value.expectedCandidate, version: same,
      } } },
      candidate: { ...f.candidate, value: { ...f.candidate.value, version: same } },
    })).toEqual({ kind: 'held', reason: 'output-not-separate' });
  });

  it('holds conflicting or incomplete historical evidence even with the current cursor', () => {
    const f = fixture();
    const { value } = finalized(f);
    for (const raw of [
      { status: 'unknown', cursor: value.cursor },
      { ...value, status: 'none' },
      { ...value, snapshot: null },
      { ...value, snapshot: { ...value.snapshot, version: null } },
    ]) {
      const history = { ...f.history, value: raw } as unknown as History;
      for (const input of [f, comparison(f)]) {
        expect(selectRehearsalRevision({ ...input, history })).toEqual({ kind: 'held', reason: 'history-unproved' });
      }
    }
  });

  it('holds missing history, unclear history and outdated cursors instead of treating them as no previous official output', () => {
    const f = fixture();
    for (const history of [null, { ...f.history, value: { status: 'unproved' as const } }]) {
      expect(selectRehearsalRevision({ ...f, history })).toEqual({ kind: 'held', reason: 'history-unproved' });
    }
    expect(selectRehearsalRevision({ ...f, history: { ...f.history, value: {
      ...f.history.value, cursor: 'older',
    } } })).toEqual({ kind: 'held', reason: 'stale-history' });
  });

  it('does not use unrelated subject/office/date or mix observations across reads', () => {
    const f = fixture();
    for (const key of ['feature', 'history', 'plan', 'candidate'] as const) {
      const input = { ...f, [key]: { ...f[key], readSet: 'other-read' } };
      expect(selectRehearsalRevision(input)).toEqual({ kind: 'held', reason: 'mixed-read-or-target' });
      for (const target of [
        { ...f[key].target, subject: { ...f[key].target.subject, organizationId: 'office-b' } },
        { ...f[key].target, subject: { ...f[key].target.subject, employerId: 'employer-b' } },
        { ...f[key].target, subject: { ...f[key].target.subject, staffId: 'staff-b' } },
        { ...f[key].target, dutyDateJst: '2026-12-31' },
      ]) {
        expect(selectRehearsalRevision({ ...f, [key]: { ...f[key], target } }))
          .toEqual({ kind: 'held', reason: 'mixed-read-or-target' });
      }
    }
  });

  it('requires every current result version and never presents a comparison as a prospective basis', () => {
    const f = fixture();
    for (const key of ['input', 'rule', 'ruleContext', 'calculation', 'output', 'epoch'] as const) {
      expect(selectRehearsalRevision({ ...f, candidate: { ...f.candidate, value: {
        ...f.candidate.value, version: { ...f.candidate.value.version, [key]: 'wrong' },
      } } })).toEqual({ kind: 'held', reason: 'stale-candidate' });
    }
    expect(selectRehearsalRevision({ ...comparison(f), intent: 'prospective' }))
      .toEqual({ kind: 'held', reason: 'stale-candidate' });
  });

  it('does not relabel an independently pinned comparison as prospective under the same generation and revisions', () => {
    const f = fixture();
    const pinnedComparison = comparison(f);
    expect(selectRehearsalRevision(pinnedComparison))
      .toMatchObject({ kind: 'comparison-revision', operationalCutover: 'not-assessed' });
    expect(selectRehearsalRevision({
      ...pinnedComparison, intent: 'prospective', candidate: f.candidate,
    })).toEqual({ kind: 'held', reason: 'stale-candidate' });
    expect(selectRehearsalRevision({ ...pinnedComparison, candidate: f.candidate }))
      .toEqual({ kind: 'held', reason: 'stale-candidate' });
    expect(selectRehearsalRevision(f))
      .toMatchObject({ kind: 'prospective-rehearsal-revision', operationalCutover: 'not-assessed' });
  });

  it('distinguishes missing and stale coverage manifests, and refuses an unchecked new rule as historical input', () => {
    const f = comparison(fixture('2026-12-31'));
    expect(selectRehearsalRevision({ ...f, candidate: { ...f.candidate, value: {
      ...f.candidate.value, freshness: { status: 'unproved' },
    } } })).toEqual({ kind: 'held', reason: 'dependency-unproved' });
    expect(selectRehearsalRevision({ ...f, candidate: { ...f.candidate, value: {
      ...f.candidate.value, freshness: { ...f.candidate.value.freshness, dependencyManifest: 'old-catalog' },
    } } })).toEqual({ kind: 'held', reason: 'stale-dependency' });
    expect(selectRehearsalRevision({ ...f, candidate: { ...f.candidate, value: {
      ...f.candidate.value, version: { ...f.candidate.value.version, rule: 'new-current-rule' },
    } } })).toEqual({ kind: 'held', reason: 'stale-candidate' });
  });

  it('normal stop permits only a historical reference; emergency stop and off both yield no references', () => {
    const f = fixture();
    const history = finalized(f);
    for (const mode of ['off', 'emergency-stop'] as const) {
      expect(selectRehearsalRevision({ ...f, history, feature: { ...f.feature, value: { ...f.feature.value, mode } } }))
        .toEqual({ kind: 'held', reason: 'state-blocked' });
    }
    const stopped = { ...f, feature: { ...f.feature, value: { ...f.feature.value, mode: 'normal-stop' as const } } };
    expect(selectRehearsalRevision(stopped)).toEqual({ kind: 'held', reason: 'state-blocked' });
    expect(selectRehearsalRevision({ ...stopped, history })).toMatchObject({
      kind: 'preserved-finalized', finalized: history.value.snapshot, followUp: 'read-only',
    });
  });

  it('does not treat an existing finalized reference as future work in comparison-only mode', () => {
    const f = fixture();
    const feature = { ...f.feature, value: { ...f.feature.value, mode: 'comparison' as const } };
    const history = finalized(f);
    expect(selectRehearsalRevision({ ...f, feature, history }))
      .toEqual({ kind: 'held', reason: 'comparison-only-mode' });
    expect(selectRehearsalRevision({ ...comparison(f), feature, history }))
      .toMatchObject({ kind: 'comparison-revision', operationalCutover: 'not-assessed' });
  });

  it('rejects old evidence after a stop/resume even when the policy identity and mode name match', () => {
    const f = fixture();
    expect(selectRehearsalRevision({ ...f, feature: {
      ...f.feature, value: { mode: 'formal', epoch: 'operation-4' },
    } })).toEqual({ kind: 'held', reason: 'stale-state' });
    expect(selectRehearsalRevision({
      ...f,
      feature: { ...f.feature, value: { mode: 'formal', epoch: 'operation-4' } },
      expected: { ...f.expected, value: { ...f.expected.value, featureEpoch: 'operation-4' } },
    })).toEqual({ kind: 'held', reason: 'stale-candidate' });
  });

  it('does not infer a valid plan or dates from missing/invalid data', () => {
    const f = fixture();
    expect(selectRehearsalRevision({ ...f, plan: null })).toEqual({ kind: 'held', reason: 'plan-unproved' });
    expect(selectRehearsalRevision({ ...f, plan: { ...f.plan, value: { ...f.plan.value, revision: 'old-plan' } } }))
      .toEqual({ kind: 'held', reason: 'stale-plan' });
    expect(selectRehearsalRevision({ ...f, plan: { ...f.plan, value: {
      ...f.plan.value, effectiveFromJst: '2027-02-30',
    } } })).toEqual({ kind: 'held', reason: 'plan-unproved' });
    expect(selectRehearsalRevision({ ...f, candidate: null })).toEqual({ kind: 'held', reason: 'source-unproved' });
  });
});
