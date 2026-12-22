import { describe, expect, it } from 'vitest';
import type { ActualWorkEvidence } from './actualSource';
import { resolveActualSourceEvidence } from './resolveActualSourceEvidence';

type Expected = Parameters<typeof resolveActualSourceEvidence>[1];
type Observation = Extract<Parameters<typeof resolveActualSourceEvidence>[2], { state: 'observed' }>;
type Fact = Observation['facts'][number];

const scope = { organization: 'SYN-org', employer: 'SYN-employer', worker: 'SYN-worker', work: 'SYN-work' };
const selection = {
  scope,
  selectedSource: 'clock',
  ruleRevision: 'rules-v1',
  resolutionContextRevision: 'settings-v1',
  evidenceSnapshotRevision: 'snapshot-v2',
} as const;
const expected: Expected = { ...selection, candidateRevision: 'candidate-v3' };
const clock: Fact = { kind: 'clock', id: 'clock-1', revision: 'r2', scope, evidence: [
  { state: 'confirmed', startSecond: 0, endSecond: 21_600 },
  { state: 'estimated', startSecond: 21_600, endSecond: 28_800, basis: 'recorded_gap_candidate' },
] };
const plan: Fact = { kind: 'planned', id: 'shift-1', revision: 'r8', scope, evidence: [
  { state: 'confirmed', startSecond: 0, endSecond: 36_000 },
] };
const observation: Observation = { ...selection, state: 'observed', coverage: 'complete', facts: [plan, clock] };

describe('resolveActualSourceEvidence (#288)', () => {
  it('returns disabled without reading evidence or selections unless explicitly enabled', () => {
    const unreadable = new Proxy(expected, { get() { throw new Error('must not read'); } });
    expect(resolveActualSourceEvidence(undefined, unreadable, observation)).toEqual({ state: 'disabled' });
    expect(resolveActualSourceEvidence(false, expected, new Proxy(observation, { get() { throw new Error('must not read'); } })))
      .toEqual({ state: 'disabled' });
  });

  it('takes actuals from the current selected source, not from a plan or parallel source', () => {
    const manual: Fact = { ...clock, kind: 'manual', id: 'manual-1' };
    expect(resolveActualSourceEvidence(true, expected, { ...observation, facts: [plan, manual, clock] })).toMatchObject({
      state: 'review_candidate', evidenceSnapshotRevision: 'snapshot-v2', organization: 'SYN-org',
      candidate: {
        state: 'incomplete', confirmedSeconds: 21_600, estimatedSeconds: 7_200, predictedSeconds: 28_800,
        selectedFacts: [{ id: 'clock-1', revision: 'r2' }],
        comparisonRefs: [{ id: 'shift-1', revision: 'r8' }, { id: 'manual-1' }],
        candidateRevision: 'candidate-v3', ruleRevision: 'rules-v1', resolutionContextRevision: 'settings-v1',
      },
    });
  });

  it('keeps the service and internal-work evidence when care records are the selected source', () => {
    const careSelection = { ...selection, selectedSource: 'care_records' as const };
    const service: Fact = { ...clock, kind: 'service', id: 'service-1', evidence: [
      { state: 'confirmed', startSecond: 0, endSecond: 18_000 },
    ] };
    const internal: Fact = { ...clock, kind: 'internal', id: 'internal-1', evidence: [
      { state: 'confirmed', startSecond: 18_000, endSecond: 36_000 },
    ] };
    expect(resolveActualSourceEvidence(true, { ...expected, ...careSelection },
      { ...observation, ...careSelection, facts: [service, internal, plan, clock] })).toMatchObject({
      state: 'review_candidate', candidate: {
        state: 'complete', confirmedSeconds: 36_000,
        selectedFacts: [{ id: 'service-1', evidence: service.evidence }, { id: 'internal-1', evidence: internal.evidence }],
        comparisonRefs: [{ id: 'shift-1' }, { id: 'clock-1' }],
      },
    });
  });

  it('does not infer a full result from a partially read batch', () => {
    const known: Fact = { ...clock, evidence: [{ state: 'confirmed', startSecond: 0, endSecond: 21_600 }] };
    expect(resolveActualSourceEvidence(true, expected, { ...observation, coverage: 'partial', facts: [known] }))
      .toMatchObject({ state: 'review_candidate', candidate: {
        state: 'incomplete', confirmedSeconds: 21_600, estimatedSeconds: null, predictedSeconds: null,
        reasons: ['coverage_not_confirmed'],
      } });
  });

  it('holds an old or unavailable read before exposing a candidate', () => {
    expect(resolveActualSourceEvidence(true, expected, { ...observation, evidenceSnapshotRevision: 'snapshot-v1' }))
      .toEqual({ state: 'held', reason: 'stale_snapshot' });
    expect(resolveActualSourceEvidence(true, expected, { state: 'unavailable' }))
      .toEqual({ state: 'held', reason: 'source_unavailable' });
  });

  it.each([
    { selectedSource: 'manual' as const },
    { ruleRevision: 'rules-v0' },
    { resolutionContextRevision: 'settings-v0' },
  ])('does not fall back when the selected source or configuration changed: %o', stale => {
    expect(resolveActualSourceEvidence(true, expected, { ...observation, ...stale }))
      .toEqual({ state: 'held', reason: 'selection_mismatch' });
  });

  it.each(['organization', 'employer', 'worker', 'work'] as const)('holds mismatched batch scope: %s', key => {
    expect(resolveActualSourceEvidence(true, expected, { ...observation, scope: { ...scope, [key]: 'other' } }))
      .toEqual({ state: 'held', reason: 'scope_mismatch' });
  });

  it('does not return any result if a comparison fact has a different scope', () => {
    const outside: Fact = { ...plan, scope: { ...scope, organization: 'another-org' } };
    expect(resolveActualSourceEvidence(true, expected, { ...observation, facts: [clock, outside] }))
      .toEqual({ state: 'held', reason: 'scope_mismatch' });
  });

  it('retains known work but no full prediction when a second selected source record has no interval evidence', () => {
    const known: Fact = { ...clock, evidence: [{ state: 'confirmed', startSecond: 0, endSecond: 21_600 }] };
    const missing: Fact = { ...clock, id: 'clock-2', evidence: [] };
    expect(resolveActualSourceEvidence(true, expected, { ...observation, facts: [known, missing] })).toMatchObject({
      state: 'review_candidate', candidate: {
        state: 'incomplete', confirmedSeconds: 21_600, estimatedSeconds: null, predictedSeconds: null,
        reasons: ['source_missing'], selectedFacts: [{ id: 'clock-1' }, { id: 'clock-2', evidence: [] }],
      },
    });
  });

  it('never promotes an unplaced reported duration to confirmed or estimated time', () => {
    const unplaced: Fact = { ...clock, id: 'clock-2', evidence: [
      { state: 'unplaced', reason: 'interval_not_established', reportedSeconds: 7_200 },
    ] };
    expect(resolveActualSourceEvidence(true, expected, { ...observation, facts: [unplaced] })).toMatchObject({
      state: 'review_candidate', candidate: {
        state: 'incomplete', confirmedSeconds: null, estimatedSeconds: null, predictedSeconds: null,
        selectedFacts: [{ id: 'clock-2', evidence: unplaced.evidence }],
      },
    });
  });

  it.each([
    { state: 'confirmed', startSecond: { invalid: true }, endSecond: 21_600 },
    { state: 'estimated', startSecond: 21_600, endSecond: '28800', basis: 'recorded_gap_candidate' },
    { state: 'confirmed', startSecond: 0, endSecond: undefined },
    { state: 'confirmed', startSecond: Number.NaN, endSecond: 21_600 },
    { state: 'unplaced', reason: 'missing_endpoint', reportedSeconds: { invalid: true } },
    { state: 'unplaced', reason: 'missing_endpoint', reportedSeconds: -1 },
  ])('does not expose malformed endpoint or duration evidence: %o', malformed => {
    const bad: Fact = { ...clock, evidence: [malformed as ActualWorkEvidence] };
    expect(resolveActualSourceEvidence(true, expected, { ...observation, facts: [bad] }))
      .toEqual({ state: 'held', reason: 'invalid_source_evidence' });
  });

  it('preserves an explicitly unknown endpoint alongside known work without inventing time', () => {
    const observed: Fact = { ...clock, evidence: [
      { state: 'confirmed', startSecond: 0, endSecond: 21_600 },
      { state: 'unplaced', reason: 'missing_endpoint' },
    ] };
    expect(resolveActualSourceEvidence(true, expected, { ...observation, facts: [observed] })).toMatchObject({
      state: 'review_candidate', candidate: {
        state: 'incomplete', confirmedSeconds: 21_600, estimatedSeconds: null, predictedSeconds: null,
        selectedFacts: [{ evidence: observed.evidence }], reasons: ['unplaced_evidence'],
      },
    });
  });

  it('holds sparse evidence arrays or other unversioned source material', () => {
    const sparse = [...clock.evidence] as ActualWorkEvidence[];
    sparse.length += 1;
    expect(resolveActualSourceEvidence(true, expected, { ...observation, facts: [{ ...clock, evidence: sparse }] }))
      .toEqual({ state: 'held', reason: 'invalid_source_evidence' });
    expect(resolveActualSourceEvidence(true, expected, { ...observation, facts: [clock, { ...plan, revision: ' ' }] }))
      .toEqual({ state: 'held', reason: 'invalid_source_evidence' });
  });
});
