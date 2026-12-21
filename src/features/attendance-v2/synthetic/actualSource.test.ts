import { describe, expect, it } from 'vitest';
import {
  buildSyntheticActualCandidate,
  type SyntheticActualInput,
  type SyntheticSourceFact,
} from './actualSource';

const scope = { employer: 'SYN-employer', worker: 'SYN-worker', work: 'SYN-work' };
const confirmed = { state: 'confirmed', startSecond: 0, endSecond: 30_600 } as const;
const clock: SyntheticSourceFact = { kind: 'clock', id: 'clock-1', revision: 'r1', scope, evidence: [confirmed] };
const other: SyntheticSourceFact = { kind: 'planned', id: 'shift-1', revision: 'r9', scope, evidence: [confirmed] };
const input: SyntheticActualInput = {
  selectedSource: 'clock', scope, candidateRevision: 'candidate-v1', ruleRevision: 'rules-v1',
  resolutionContextRevision: 'resolved-settings-v2', coverage: 'complete', facts: [clock, other],
};

function build(overrides: Partial<SyntheticActualInput> = {}) {
  return buildSyntheticActualCandidate({ ...input, ...overrides });
}

describe('synthetic actual source contract (#288)', () => {
  it('selects one source, keeps input versions and does not count a plan or alternate actual source', () => {
    const manual = { ...clock, kind: 'manual', id: 'manual-1', revision: 'r3' } as const;
    expect(build({ facts: [other, manual, clock] })).toMatchObject({
      state: 'complete', confirmedSeconds: 30_600, predictedSeconds: 30_600,
      candidateRevision: 'candidate-v1', ruleRevision: 'rules-v1', resolutionContextRevision: 'resolved-settings-v2',
      selectedFacts: [{ id: 'clock-1', revision: 'r1' }],
      comparisonRefs: [{ kind: 'planned', id: 'shift-1', revision: 'r9' }, { kind: 'manual', id: 'manual-1', revision: 'r3' }],
    });
  });

  it('keeps 6h confirmed and 2h estimated separate even when prediction is available', () => {
    const out = build({ facts: [{ ...clock, evidence: [
      { state: 'confirmed', startSecond: 0, endSecond: 21_600 },
      { state: 'estimated', startSecond: 21_600, endSecond: 28_800, basis: 'recorded_gap_candidate' },
    ] }] });
    expect(out).toMatchObject({ state: 'incomplete', confirmedSeconds: 21_600, estimatedSeconds: 7_200, predictedSeconds: 28_800 });
    expect(out.reasons).toContain('contains_estimate');
  });

  it('does not infer the missing hour when an inner-work record has 3h window and 2h quantity', () => {
    const unresolved: SyntheticSourceFact = { ...clock, kind: 'internal', evidence: [
      { state: 'unplaced', reason: 'interval_not_established', reportedSeconds: 7_200 },
    ] };
    const out = build({ selectedSource: 'care_records', facts: [unresolved] });
    expect(out).toMatchObject({ state: 'incomplete', confirmedSeconds: null, predictedSeconds: null });
    expect(out.selectedFacts[0].evidence).toEqual(unresolved.evidence);
  });

  it('counts each source ID/version only once and does not choose a latest conflicting version', () => {
    expect(build({ facts: [clock, { ...clock }] }).confirmedSeconds).toBe(30_600);
    const out = build({ facts: [clock, { ...clock, revision: 'r2' }] });
    expect(out).toMatchObject({ state: 'incomplete', confirmedSeconds: null, predictedSeconds: null });
    expect(out.reasons).toContain('source_revision_conflict');
    expect(out.selectedFacts.map(fact => fact.revision)).toEqual(['r1', 'r2']);
  });

  it('rejects divergent same-version data instead of choosing one copy', () => {
    const out = build({ facts: [clock, { ...clock, evidence: [{ ...confirmed, endSecond: 60 }] }] });
    expect(out.reasons).toContain('source_revision_conflict');
    expect(out.confirmedSeconds).toBeNull();
  });

  it('does not accept an out-of-scope record or infer no work from an incomplete fetch', () => {
    const out = build({ coverage: 'unknown', facts: [{ ...clock, scope: { ...scope, worker: 'another-worker' } }, other] });
    expect(out).toMatchObject({ state: 'incomplete', confirmedSeconds: null, predictedSeconds: null, selectedFacts: [] });
    expect(out.reasons).toEqual(expect.arrayContaining(['scope_mismatch', 'source_missing', 'coverage_not_confirmed']));
  });

  it('preserves separate service, travel and internal facts in the care-record mode', () => {
    const facts = (['service', 'travel', 'internal'] as const).map((kind, i) => ({ ...clock, kind, id: kind,
      evidence: [{ ...confirmed, startSecond: i * 100, endSecond: (i + 1) * 100 }],
    }));
    const out = build({ selectedSource: 'care_records', facts: [...facts, other] });
    expect(out).toMatchObject({ state: 'complete', confirmedSeconds: 300, predictedSeconds: 300 });
    expect(out.selectedFacts.map(fact => fact.kind)).toEqual(['service', 'travel', 'internal']);
  });

  it('retains overlap and leaves normalization and unknown time to the owning layer', () => {
    const overlap = { ...clock, id: 'clock-2', evidence: [{ ...confirmed, startSecond: 10 }] };
    const out = build({ facts: [clock, overlap] });
    expect(out).toMatchObject({ state: 'incomplete', confirmedSeconds: null, predictedSeconds: null });
    expect(out.reasons).toContain('overlap_not_normalized');
    expect(out.selectedFacts).toHaveLength(2);
  });

  it('preserves known work when coverage is missing but never calculates a full prediction', () => {
    const out = build({ coverage: 'partial', facts: [clock] });
    expect(out).toMatchObject({ state: 'incomplete', confirmedSeconds: 30_600, predictedSeconds: null });
    expect(out.reasons).toContain('coverage_not_confirmed');
  });
});
