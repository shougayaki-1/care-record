// #288 domain calculation. Call through resolveActualSourceEvidence after authorization and source resolution.
// This calculation never authorizes a read or approves actual work.
export type ActualWorkScope = Readonly<{ employer: string; worker: string; work: string }>;
export type SourceMode = 'clock' | 'care_records' | 'manual';
type SourceKind = 'clock' | 'service' | 'travel' | 'internal' | 'manual' | 'planned';
type SourceRef = Readonly<{ kind: SourceKind; id: string; revision: string }>;

export type ActualWorkEvidence =
  | Readonly<{ state: 'confirmed'; startSecond: number; endSecond: number }>
  | Readonly<{ state: 'estimated'; startSecond: number; endSecond: number; basis: 'recorded_gap_candidate' }>
  | Readonly<{ state: 'unplaced'; reason: 'interval_not_established' | 'missing_endpoint'; reportedSeconds?: number }>;

export type ActualSourceFact = SourceRef & Readonly<{ scope: ActualWorkScope; evidence: readonly ActualWorkEvidence[] }>;
export type ActualCandidateInput = Readonly<{
  scope: ActualWorkScope;
  selectedSource: SourceMode;
  candidateRevision: string;
  ruleRevision: string;
  resolutionContextRevision: string;
  coverage: 'complete' | 'partial' | 'unknown';
  facts: readonly ActualSourceFact[];
}>;
type IncompleteReason = 'scope_mismatch' | 'source_missing' | 'source_revision_conflict' | 'coverage_not_confirmed'
  | 'contains_estimate' | 'unplaced_evidence' | 'invalid_evidence' | 'overlap_not_normalized' | 'missing_version';

type Interval = Extract<ActualWorkEvidence, { state: 'confirmed' | 'estimated' }>;

function belongsToMode(kind: SourceKind, mode: SourceMode): boolean {
  return mode === 'care_records' ? kind === 'service' || kind === 'travel' || kind === 'internal' : kind === mode;
}

function isSameScope(one: ActualWorkScope, other: ActualWorkScope): boolean {
  return one.employer === other.employer && one.worker === other.worker && one.work === other.work;
}

function snapshotEvidence(evidence: readonly ActualWorkEvidence[]): ActualWorkEvidence[] {
  return evidence.map(item => item.state === 'unplaced' ? {
    state: item.state, reason: item.reason,
    ...(item.reportedSeconds === undefined ? {} : { reportedSeconds: item.reportedSeconds }),
  } : {
    state: item.state, startSecond: item.startSecond, endSecond: item.endSecond,
    ...(item.state === 'estimated' ? { basis: item.basis } : {}),
  } as ActualWorkEvidence);
}

function validInterval(interval: Interval): boolean {
  return Number.isSafeInteger(interval.startSecond) && Number.isSafeInteger(interval.endSecond)
    && Number.isSafeInteger(interval.endSecond - interval.startSecond) && interval.endSecond > interval.startSecond;
}

function noOverlap(intervals: readonly Interval[]): boolean {
  const sorted = [...intervals].sort((a, b) => a.startSecond - b.startSecond || a.endSecond - b.endSecond);
  return sorted.every((item, index) => index === 0 || sorted[index - 1].endSecond <= item.startSecond);
}

function total(intervals: readonly Interval[]): number | null {
  const seconds = intervals.reduce((sum, item) => sum + (item.endSecond - item.startSecond), 0);
  return Number.isSafeInteger(seconds) ? seconds : null;
}

export function buildActualCandidate(input: ActualCandidateInput) {
  const reasons = new Set<IncompleteReason>();
  const selectedFacts: ActualSourceFact[] = [];
  const comparisonRefs: SourceRef[] = [];
  const versionsByRecord = new Map<string, Map<string, string>>();
  if (![input.candidateRevision, input.ruleRevision, input.resolutionContextRevision].every(value => value.trim().length > 0)) {
    reasons.add('missing_version');
  }
  if (input.coverage !== 'complete') reasons.add('coverage_not_confirmed');

  for (const fact of input.facts) {
    if (!isSameScope(input.scope, fact.scope)) {
      reasons.add('scope_mismatch');
      continue;
    }
    const ref = { kind: fact.kind, id: fact.id, revision: fact.revision };
    if (!belongsToMode(fact.kind, input.selectedSource)) {
      comparisonRefs.push(ref);
      continue;
    }
    if (!fact.id.trim() || !fact.revision.trim()) reasons.add('missing_version');
    const evidence = snapshotEvidence(fact.evidence);
    const signature = JSON.stringify(evidence);
    const key = JSON.stringify([fact.kind, fact.id]);
    const versions = versionsByRecord.get(key) ?? new Map<string, string>();
    if (versions.get(fact.revision) === signature) continue;
    if (versions.size > 0) reasons.add('source_revision_conflict');
    versions.set(fact.revision, signature);
    versionsByRecord.set(key, versions);
    selectedFacts.push({ ...ref, scope: { ...fact.scope }, evidence });
  }

  const evidence = selectedFacts.flatMap(fact => fact.evidence);
  if (evidence.length === 0 || selectedFacts.some(fact => fact.evidence.length === 0)) reasons.add('source_missing');
  const intervals = evidence.filter((item): item is Interval => item.state !== 'unplaced');
  const confirmed = intervals.filter(item => item.state === 'confirmed');
  const estimated = intervals.filter(item => item.state === 'estimated');
  if (estimated.length > 0) reasons.add('contains_estimate');
  if (evidence.some(item => item.state === 'unplaced')) reasons.add('unplaced_evidence');
  if (intervals.some(item => !validInterval(item)) || evidence.some(item => item.state === 'unplaced'
    && item.reportedSeconds !== undefined && (!Number.isSafeInteger(item.reportedSeconds) || item.reportedSeconds < 0))) {
    reasons.add('invalid_evidence');
  }
  // Placing unlocated time and resolving overlaps belongs to the interval-normalization layer (#293).
  if (!noOverlap(intervals)) reasons.add('overlap_not_normalized');
  const invalid = reasons.has('source_revision_conflict') || reasons.has('invalid_evidence') || reasons.has('missing_version');
  const confirmedSeconds = !invalid && confirmed.length > 0 && noOverlap(confirmed) ? total(confirmed) : null;
  const estimatedSeconds = !invalid && estimated.length > 0 && noOverlap(estimated) ? total(estimated) : null;
  const predictedSeconds = evidence.length > 0 && !invalid && [...reasons].every(reason => reason === 'contains_estimate')
    ? total(intervals) : null;
  if (predictedSeconds === null && reasons.size === 0) reasons.add('invalid_evidence');
  return {
    scope: { ...input.scope }, selectedSource: input.selectedSource,
    candidateRevision: input.candidateRevision, ruleRevision: input.ruleRevision,
    resolutionContextRevision: input.resolutionContextRevision,
    state: reasons.size === 0 ? 'complete' as const : 'incomplete' as const,
    confirmedSeconds, estimatedSeconds, predictedSeconds, selectedFacts, comparisonRefs,
    reasons: [...reasons],
  };
}
