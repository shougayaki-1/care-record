import assert from 'node:assert/strict';
import { test } from 'vitest';
import { assembleVersionedRecalculationReceipt } from './versionedReceipt';

type Input = Parameters<typeof assembleVersionedRecalculationReceipt>[0];

function fixture() {
  const target = {
    key: 'staff-a-week1',
    kind: 'week' as const,
    subject: { organizationId: 'office-a', employerId: 'employer-a', staffId: 'staff-a' },
    span: { startSecond: 100, endSecond: 704900 },
  };
  const readSet = 'coherent-read-2';
  const anchor = { target, readSet };
  const rule = { ruleVersion: 'rule-2', contextVersion: 'assignment-order-2' };
  const refs = [{ key: 'record:111', revision: 'source-2' }, { key: 'shift:111', revision: 'source-8' }];
  const ref = [{ key: 'record:111', revision: 'source-1' }, { key: 'shift:111', revision: 'source-8' }];
  const basis = { candidateVersion: 'candidate-2', sources: refs, rule };
  const recorded = {
    targetKey: target.key,
    version: { input: 'input-2', rule: rule.ruleVersion, calculation: 'calc-2', output: 'result-2', stateEpoch: 'epoch-2' },
    requiredKeys: ['assigned-source-set', 'scheduled-work-coverage'],
    evidence: [
      { key: 'assigned-source-set', kind: 'complete' as const, revision: 'read-2' },
      { key: 'scheduled-work-coverage', kind: 'complete' as const, revision: 'coverage-1' },
    ],
  };
  const historicalBasis = {
    candidateVersion: 'candidate-1', sources: ref,
    rule: { ruleVersion: 'rule-1', contextVersion: 'assignment-order-1' },
  };
  return structuredClone({
    current: {
      ...anchor,
      value: {
        candidateVersion: basis.candidateVersion,
        approval: { kind: 'retained' as const, approvalVersion: 'approval-1', candidateVersion: historicalBasis.candidateVersion },
        result: recorded,
      },
    },
    sources: { ...anchor, value: { kind: 'complete' as const, refs } },
    rules: { ...anchor, value: { kind: 'resolved' as const, versions: rule } },
    approval: { ...anchor, value: { kind: 'retained' as const, approvalVersion: 'approval-1', basis: historicalBasis } },
    feature: { ...anchor, value: { mode: 'formal' as const, epoch: recorded.version.stateEpoch } },
    calculation: { ...anchor, value: { basis, result: recorded, status: 'complete' as const, purpose: 'formal' as const } },
  } satisfies Input);
}

function matchesHeld(input: Input, reason: string) {
  assert.deepEqual(assembleVersionedRecalculationReceipt(input), { kind: 'held', reason });
}

test('joins current candidate and older exact retained approval without substituting either', () => {
  const f = fixture();
  const before = JSON.stringify(f);
  const out = assembleVersionedRecalculationReceipt(f);
  assert.equal(out.kind, 'assembled');
  assert.equal(out.approvalRelation, 'different-candidate');
  assert.equal(out.candidate.candidateVersion, 'candidate-2');
  assert.equal(out.candidate.rule.contextVersion, 'assignment-order-2');
  assert.equal(out.retainedApproval.kind, 'retained');
  assert.equal(out.retainedApproval.approvalVersion, 'approval-1');
  assert.equal(out.retainedApproval.basis.candidateVersion, 'candidate-1');
  assert.equal(out.retainedApproval.basis.rule.contextVersion, 'assignment-order-1');
  assert.equal(out.retainedApproval.basis.sources[0].revision, 'source-1');
  assert.equal(out.dependencies.length, 2);
  assert.equal(JSON.stringify(f), before);
  f.current.target.subject.staffId = 'mutated';
  f.approval.value.basis.sources[0].revision = 'mutated';
  f.current.value.result.evidence[0].revision = 'mutated';
  assert.equal(out.target.subject.staffId, 'staff-a');
  assert.equal(out.retainedApproval.basis.sources[0].revision, 'source-1');
  assert.equal(out.dependencies[0].revision, 'read-2');
});

test('requires explicit and current proof of no earlier approval', () => {
  const f = fixture();
  const cursorNone: NonNullable<Input['current']> = {
    ...f.current, value: { ...f.current.value, approval: { kind: 'none' } },
  };
  const none: NonNullable<Input['approval']> = { ...f.approval, value: { kind: 'none' } };
  matchesHeld({ ...f, current: cursorNone, approval: null }, 'missing-fact');
  matchesHeld({ ...f, current: cursorNone }, 'stale-approval');
  matchesHeld({ ...f, approval: none }, 'stale-approval');
  const out = assembleVersionedRecalculationReceipt({ ...f, current: cursorNone, approval: none });
  assert.equal(out.kind, 'assembled');
  assert.equal(out.approvalRelation, 'none');
});

test('returns same-candidate only if the immutable approval and candidate use identical source/rule context', () => {
  const f = fixture();
  const same = {
    ...f,
    current: { ...f.current, value: { ...f.current.value, approval: {
      ...f.current.value.approval, candidateVersion: f.calculation.value.basis.candidateVersion,
    } } },
    approval: { ...f.approval, value: { ...f.approval.value, basis: f.calculation.value.basis } },
  };
  const out = assembleVersionedRecalculationReceipt(same);
  assert.equal(out.kind, 'assembled');
  assert.equal(out.approvalRelation, 'same-candidate');

  for (const basis of [
    { ...same.approval.value.basis, rule: { ...same.approval.value.basis.rule, contextVersion: 'different-assignment' } },
    { ...same.approval.value.basis, sources: [same.approval.value.basis.sources[0]] },
  ]) {
    matchesHeld({ ...same, approval: { ...same.approval, value: { ...same.approval.value, basis } } }, 'contradictory-approved-basis');
  }
});

test('rejects each missing or differently pinned observation', () => {
  for (const key of ['current', 'sources', 'rules', 'approval', 'feature', 'calculation'] as const) {
    const f = fixture();
    matchesHeld({ ...f, [key]: null }, 'missing-fact');
    if (key !== 'current') {
      matchesHeld({ ...f, [key]: { ...f[key], readSet: 'coherent-read-1' } }, 'mixed-read-set');
    }
  }
});

test('rejects same-key evidence for a different office, employer, worker, period kind or interval', () => {
  const f = fixture();
  const { target } = f.current;
  for (const wrongTarget of [
    { ...target, key: 'other-key' },
    { ...target, subject: { ...target.subject, organizationId: 'office-b' } },
    { ...target, subject: { ...target.subject, employerId: 'employer-b' } },
    { ...target, subject: { ...target.subject, staffId: 'staff-b' } },
    { ...target, kind: 'day' as const },
    { ...target, span: { ...target.span, endSecond: target.span.endSecond + 1 } },
  ]) {
    for (const key of ['sources', 'rules', 'approval', 'feature', 'calculation'] as const) {
      matchesHeld({ ...f, [key]: { ...f[key], target: wrongTarget } }, 'scope-mismatch');
    }
  }
});

test('rejects incomplete, duplicate and empty source coverage, or a changed reference revision', () => {
  const f = fixture();
  matchesHeld({ ...f, sources: { ...f.sources, value: { kind: 'unproved' } } }, 'source-unproved');
  const { refs } = f.sources.value;
  for (const malformed of [[], [...refs, refs[0]], [{ key: '', revision: 'source-2' }], [{ key: 'record:111', revision: ' ' }]]) {
    matchesHeld({ ...f, sources: { ...f.sources, value: { kind: 'complete', refs: malformed } } }, 'source-unproved');
  }
  matchesHeld({ ...f, sources: { ...f.sources, value: {
    kind: 'complete', refs: [...refs.slice(0, 1), { ...refs[1], revision: 'source-9' }],
  } } }, 'stale-source');
  const reordered = assembleVersionedRecalculationReceipt({ ...f, sources: {
    ...f.sources, value: { kind: 'complete', refs: [...refs].reverse() },
  } });
  assert.equal(reordered.kind, 'assembled');
});

test('rejects missing resolution and changed assignment context even when rule revision is unchanged', () => {
  const f = fixture();
  matchesHeld({ ...f, rules: { ...f.rules, value: { kind: 'unresolved' } } }, 'rule-unproved');
  matchesHeld({ ...f, rules: { ...f.rules, value: {
    kind: 'resolved', versions: { ...f.rules.value.versions, contextVersion: 'assignment-order-3' },
  } } }, 'stale-rule-context');
});

test('rejects stale candidate or approval history independently', () => {
  const f = fixture();
  matchesHeld({ ...f, current: { ...f.current, value: { ...f.current.value, candidateVersion: 'candidate-3' } } }, 'stale-candidate');
  matchesHeld({ ...f, approval: { ...f.approval, value: { ...f.approval.value, approvalVersion: 'approval-0' } } }, 'stale-approval');
  matchesHeld({ ...f, approval: { ...f.approval, value: {
    ...f.approval.value, basis: { ...f.approval.value.basis, candidateVersion: 'candidate-0' },
  } } }, 'stale-approval');
});

test('blocks when disabled or stopped and does not accept an earlier result after resuming', () => {
  const f = fixture();
  for (const mode of ['off', 'stopped', 'emergency-stop'] as const) {
    matchesHeld({ ...f, feature: { ...f.feature, value: { mode, epoch: 'epoch-3' } } }, 'mode-blocked');
  }
  const result = f.current.value.result;
  const resumed: Input = {
    ...f,
    current: { ...f.current, value: { ...f.current.value, result: {
      ...result, version: { ...result.version, stateEpoch: 'epoch-4' },
    } } },
    feature: { ...f.feature, value: { mode: 'formal', epoch: 'epoch-4' } },
  };
  matchesHeld(resumed, 'stale-state-epoch');
});

test('never issues an assembled formal receipt for a comparison mode or comparison result', () => {
  const f = fixture();
  matchesHeld({ ...f, feature: { ...f.feature, value: { ...f.feature.value, mode: 'comparison' } } }, 'comparison-only');
  matchesHeld({ ...f, calculation: { ...f.calculation, value: { ...f.calculation.value, purpose: 'comparison' } } }, 'comparison-only');
});

test('inherits the #455 result-version and full dependency freshness checks', () => {
  const f = fixture();
  const { result } = f.calculation.value;
  const assembleModified = (next: NonNullable<Input['calculation']>['value']['result']) =>
    assembleVersionedRecalculationReceipt({ ...f, calculation: {
      ...f.calculation, value: { ...f.calculation.value, result: next },
    } });
  for (const key of ['input', 'calculation', 'output'] as const) {
    assert.deepEqual(assembleModified({ ...result, version: { ...result.version, [key]: 'old' } }), {
      kind: 'held', reason: 'freshness-held', freshness: ['stale'],
    });
  }
  assert.deepEqual(assembleModified({
    ...result, evidence: [{ ...result.evidence[0], revision: 'read-1' }, result.evidence[1]],
  }), { kind: 'held', reason: 'freshness-held', freshness: ['stale'] });
  for (const evidence of [[], result.evidence.slice(0, 1), [...result.evidence, result.evidence[0]]]) {
    assert.deepEqual(assembleModified({ ...result, evidence }), {
      kind: 'held', reason: 'freshness-held', freshness: ['coverage-unproved'],
    });
  }
  assert.deepEqual(assembleModified({
    ...result, evidence: [result.evidence[0], { key: 'scheduled-work-coverage', kind: 'scope-unavailable' }],
  }), { kind: 'held', reason: 'freshness-held', freshness: ['scope-unavailable'] });
  assert.deepEqual(assembleVersionedRecalculationReceipt({ ...f, calculation: {
    ...f.calculation, value: { ...f.calculation.value, status: 'failed' },
  } }), { kind: 'held', reason: 'freshness-held', freshness: ['recalculation-failed'] });
});

test('rejects blank pin, invalid interval and mismatched result key at the anchor', () => {
  const f = fixture();
  for (const current of [
    { ...f.current, readSet: ' ' },
    { ...f.current, target: { ...f.current.target, span: { startSecond: 200, endSecond: 200 } } },
    { ...f.current, value: { ...f.current.value, result: { ...f.current.value.result, targetKey: 'other-key' } } },
  ]) {
    matchesHeld({ ...f, current }, 'invalid-anchor');
  }
});
