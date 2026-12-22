import {
  buildActualCandidate,
  type ActualCandidateInput,
  type ActualSourceFact,
  type ActualWorkScope,
  type SourceMode,
} from './actualSource';

type ScopedWork = ActualWorkScope & Readonly<{ organization: string }>;
type ScopedFact = Omit<ActualSourceFact, 'scope'> & Readonly<{ scope: ScopedWork }>;

type Selection = Readonly<{
  scope: ScopedWork;
  selectedSource: SourceMode;
  ruleRevision: string;
  resolutionContextRevision: string;
  evidenceSnapshotRevision: string;
}>;

type ActualSourceRequest = Selection & Readonly<{ candidateRevision: string }>;
type SourceRead =
  | Readonly<{ state: 'unavailable' }>
  | (Selection & Readonly<{
      state: 'observed';
      coverage: ActualCandidateInput['coverage'];
      facts: readonly ScopedFact[];
    }>);

type HoldReason =
  | 'invalid_request'
  | 'source_unavailable'
  | 'scope_mismatch'
  | 'selection_mismatch'
  | 'stale_snapshot'
  | 'invalid_source_evidence';

type ActualSourceOutcome =
  | Readonly<{ state: 'disabled' }>
  | Readonly<{ state: 'held'; reason: HoldReason }>
  | Readonly<{
      state: 'review_candidate';
      evidenceSnapshotRevision: string;
      organization: string;
      candidate: ReturnType<typeof buildActualCandidate>;
    }>;

const names = ['organization', 'employer', 'worker', 'work'] as const;
const kinds = ['clock', 'service', 'travel', 'internal', 'manual', 'planned'];

function versioned(value: string): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

function validScope(scope: ScopedWork): boolean {
  return !!scope && names.every(key => versioned(scope[key]));
}

function sameScope(expected: ScopedWork, observed: ScopedWork): boolean {
  return validScope(observed) && names.every(key => expected[key] === observed[key]);
}

function isSourceMode(value: SourceMode): boolean {
  return value === 'clock' || value === 'care_records' || value === 'manual';
}

function validFact(fact: ScopedFact): boolean {
  if (!kinds.includes(fact.kind) || !versioned(fact.id) || !versioned(fact.revision)
    || !Array.isArray(fact.evidence)) return false;
  for (const item of fact.evidence) {
    if (!item || !(item.state === 'confirmed'
      || (item.state === 'estimated' && item.basis === 'recorded_gap_candidate')
      || (item.state === 'unplaced' && (item.reason === 'interval_not_established' || item.reason === 'missing_endpoint')))) {
      return false;
    }
  }
  return true;
}

function workScope({ employer, worker, work }: ScopedWork): ActualWorkScope {
  return { employer, worker, work };
}

/**
 * Assembles a candidate from independently resolved current pins and an observation.
 * The caller must establish authorization, scope, current revisions, and read completeness;
 * neither a successful comparison nor a complete candidate constitutes approval.
 */
export function resolveActualSourceEvidence(
  enabled: boolean | undefined,
  expected: ActualSourceRequest,
  read: SourceRead,
): ActualSourceOutcome {
  if (enabled !== true) return { state: 'disabled' };

  if (!expected || !validScope(expected.scope) || !isSourceMode(expected.selectedSource)
    || ![expected.candidateRevision, expected.ruleRevision, expected.resolutionContextRevision,
      expected.evidenceSnapshotRevision].every(versioned)) {
    return { state: 'held', reason: 'invalid_request' };
  }

  if (read?.state !== 'observed') return { state: 'held', reason: 'source_unavailable' };
  if (!sameScope(expected.scope, read.scope)) return { state: 'held', reason: 'scope_mismatch' };
  if (expected.selectedSource !== read.selectedSource || expected.ruleRevision !== read.ruleRevision
    || expected.resolutionContextRevision !== read.resolutionContextRevision) {
    return { state: 'held', reason: 'selection_mismatch' };
  }
  if (expected.evidenceSnapshotRevision !== read.evidenceSnapshotRevision) {
    return { state: 'held', reason: 'stale_snapshot' };
  }

  if (!['complete', 'partial', 'unknown'].includes(read.coverage) || !Array.isArray(read.facts)) {
    return { state: 'held', reason: 'invalid_source_evidence' };
  }
  const facts: ActualSourceFact[] = [];
  for (const fact of read.facts) {
    if (!fact || !sameScope(expected.scope, fact.scope)) return { state: 'held', reason: 'scope_mismatch' };
    if (!validFact(fact)) return { state: 'held', reason: 'invalid_source_evidence' };
    facts.push({ kind: fact.kind, id: fact.id, revision: fact.revision, scope: workScope(fact.scope), evidence: fact.evidence });
  }

  return {
    state: 'review_candidate',
    organization: expected.scope.organization,
    evidenceSnapshotRevision: expected.evidenceSnapshotRevision,
    candidate: buildActualCandidate({
      scope: workScope(expected.scope),
      selectedSource: expected.selectedSource,
      ruleRevision: expected.ruleRevision,
      resolutionContextRevision: expected.resolutionContextRevision,
      candidateRevision: expected.candidateRevision,
      coverage: read.coverage,
      facts,
    }),
  };
}
