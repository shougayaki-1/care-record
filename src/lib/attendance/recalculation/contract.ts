// #455: An unwired, pure comparison contract. Callers remain responsible for
// authoritative period boundaries, complete snapshots, and authorization.
export type PeriodKind = 'day' | 'week' | 'variable-period' | 'premium-month' | 'payroll-period';

export type Subject = Readonly<{
  organizationId: string;
  employerId: string;
  staffId: string;
}>;

export type TimeSpan = Readonly<{ startSecond: number; endSecond: number }>;

export type PeriodNode = Readonly<{
  key: string;
  subject: Subject;
  kind: PeriodKind;
  span: TimeSpan;
  dependsOn: readonly string[];
}>;

type ImpactSide = Readonly<{ subject: Subject; span: TimeSpan | null }>;

// A null side means no old/new assignment (creation/deletion), not unknown
// attribution. Unknown attribution has its own outcome.
export type ChangeImpact =
  | Readonly<{ kind: 'attributed'; workId: string; before: ImpactSide | null; after: ImpactSide | null }>
  | Readonly<{ kind: 'unresolved-attribution'; workId: string; possibleSubjects: readonly Subject[] }>;

type PeriodCatalog = Readonly<{
  coverage: 'attested' | 'unproved';
  nodes: readonly PeriodNode[];
}>;

type ImpactResult = Readonly<{
  affectedKeys: readonly string[];
  reconciliationKeys: readonly string[];
  coverage: 'attested' | 'reconciliation-required';
}>;

function validSpan(span: TimeSpan): boolean {
  return Number.isSafeInteger(span.startSecond) &&
    Number.isSafeInteger(span.endSecond) &&
    span.startSecond < span.endSecond;
}

function validSubject(subject: Subject): boolean {
  return [subject.organizationId, subject.employerId, subject.staffId].every((id) => id.trim().length > 0);
}

function sameWorker(a: Subject, b: Subject): boolean {
  return a.employerId === b.employerId && a.staffId === b.staffId;
}

function sameSubject(a: Subject, b: Subject): boolean {
  return a.organizationId === b.organizationId && sameWorker(a, b);
}

function overlaps(a: TimeSpan, b: TimeSpan): boolean {
  return a.startSecond < b.endSecond && b.startSecond < a.endSecond;
}

function includeDependents(keys: Set<string>, edges: ReadonlyMap<string, ReadonlySet<string>>): void {
  for (const key of keys) {
    for (const child of edges.get(key) ?? []) keys.add(child);
  }
}

export function findAffectedPeriods(catalog: PeriodCatalog, changes: readonly ChangeImpact[]): ImpactResult {
  const nodes = new Map<string, PeriodNode>();
  const duplicates = new Set<string>();
  for (const node of catalog.nodes) {
    if (nodes.has(node.key)) duplicates.add(node.key);
    else nodes.set(node.key, node);
  }
  for (const key of duplicates) nodes.delete(key);

  const catalogProved = catalog.coverage === 'attested' &&
    duplicates.size === 0 &&
    catalog.nodes.every((node) => node.key.trim().length > 0 && validSubject(node.subject) && validSpan(node.span));
  let proved = catalogProved;
  const suspect = new Set<string>();
  const dependents = new Map<string, Set<string>>();
  const incoming = new Map<string, number>();
  for (const node of nodes.values()) {
    if (!node.key.trim() || !validSubject(node.subject)) continue;
    for (const dependency of new Set(node.dependsOn)) {
      const upstream = nodes.get(dependency);
      // A cross-office edge is explicit and belongs to the same resolved
      // worker/employer. Invalid edges are not used to propagate any impact.
      if (!upstream || !upstream.key.trim() || !validSubject(upstream.subject) ||
          !sameWorker(node.subject, upstream.subject)) {
        suspect.add(node.key);
        if (upstream) suspect.add(upstream.key);
        continue;
      }
      const children = dependents.get(dependency) ?? new Set<string>();
      children.add(node.key);
      dependents.set(dependency, children);
      incoming.set(node.key, (incoming.get(node.key) ?? 0) + 1);
    }
  }

  // A topological pass isolates cycles and anything that relies on them.
  // They are not a usable ordering/proof, even though reachability terminates.
  const ready = [...nodes.keys()].filter((key) => !incoming.has(key));
  for (const key of ready) {
    for (const child of dependents.get(key) ?? []) {
      const left = (incoming.get(child) ?? 0) - 1;
      incoming.set(child, left);
      if (left === 0) ready.push(child);
    }
  }
  for (const [key, left] of incoming) {
    if (left > 0) suspect.add(key);
  }

  const scopedChanges: ImpactSide[] = [];
  for (const change of changes) {
    if (!change.workId.trim()) proved = false;
    if (change.kind === 'unresolved-attribution') {
      proved = false;
      for (const subject of change.possibleSubjects) scopedChanges.push({ subject, span: null });
    } else {
      if (!change.before && !change.after) proved = false;
      if (change.before) scopedChanges.push(change.before);
      if (change.after) scopedChanges.push(change.after);
    }
  }

  const affected = new Set<string>();
  for (const side of scopedChanges) {
    if (!validSubject(side.subject)) {
      proved = false;
      continue;
    }
    const span = side.span && validSpan(side.span) ? side.span : null;
    if (!span) proved = false;
    for (const node of nodes.values()) {
      // Keep known ranges for this exact subject when the changed span cannot
      // be proved; do not infer other office/worker roots from an unknown span.
      if (node.key.trim() && sameSubject(side.subject, node.subject) &&
          (!span || !validSpan(node.span) || overlaps(span, node.span))) {
        affected.add(node.key);
        if (!span || !catalogProved) suspect.add(node.key);
      }
    }
  }

  includeDependents(affected, dependents);
  includeDependents(suspect, dependents);
  const affectedKeys = [...affected].sort();
  const reconciliationKeys = affectedKeys.filter((key) => suspect.has(key));
  return {
    affectedKeys,
    reconciliationKeys,
    coverage: proved && reconciliationKeys.length === 0 ? 'attested' : 'reconciliation-required',
  };
}

export type DependencyIssue =
  | 'missing'
  | 'contradictory'
  | 'read-failed'
  | 'coverage-unproved'
  | 'scope-unavailable';

export type DependencyEvidence =
  | Readonly<{ key: string; kind: 'complete'; revision: string }>
  | Readonly<{ key: string; kind: DependencyIssue }>;

export type ResultVersion = Readonly<{
  input: string;
  rule: string;
  calculation: string;
  output: string;
  stateEpoch: string;
}>;

type TargetSnapshot = Readonly<{
  targetKey: string;
  version: ResultVersion;
  requiredKeys: readonly string[];
  evidence: readonly DependencyEvidence[];
}>;

type Candidate = Readonly<{
  snapshot: TargetSnapshot;
  purpose: 'comparison' | 'formal';
  status: 'queued' | 'running' | 'failed' | 'complete';
}>;

type FeatureState = 'off' | 'comparison' | 'formal' | 'stopped' | 'emergency-stop';

type HeldReason =
  | DependencyIssue
  | 'mode-blocked'
  | 'result-unavailable'
  | 'stale'
  | 'recalculation-failed'
  | 'recalculation-in-progress';

type Readiness =
  | Readonly<{ state: 'held'; reasons: readonly HeldReason[] }>
  | Readonly<{ state: 'comparison-only' }>
  | Readonly<{ state: 'ready-for-finalization-review' }>;

function inspectEvidence(snapshot: TargetSnapshot): {
  revisions: ReadonlyMap<string, string>;
  issues: readonly HeldReason[];
} {
  const revisions = new Map<string, string>();
  const issues = new Set<HeldReason>();
  const required = new Set(snapshot.requiredKeys);
  const seen = new Set<string>();
  if (required.size === 0 || required.size !== snapshot.requiredKeys.length) {
    issues.add('coverage-unproved');
  }
  for (const evidence of snapshot.evidence) {
    if (!evidence.key.trim() || !required.has(evidence.key) || seen.has(evidence.key)) {
      issues.add('coverage-unproved');
      continue;
    }
    seen.add(evidence.key);
    if (evidence.kind !== 'complete') issues.add(evidence.kind);
    else if (!evidence.revision.trim()) issues.add('coverage-unproved');
    else revisions.set(evidence.key, evidence.revision);
  }
  for (const key of required) {
    if (!key.trim() || !seen.has(key)) issues.add('coverage-unproved');
  }
  return { revisions, issues: [...issues] };
}

function sameVersion(a: ResultVersion, b: ResultVersion): boolean {
  const keys = ['input', 'rule', 'calculation', 'output', 'stateEpoch'] as const;
  return keys.every((key) => a[key].trim().length > 0 && a[key] === b[key]);
}

function knownRevisionChanged(a: ReadonlyMap<string, string>, b: ReadonlyMap<string, string>): boolean {
  return [...a].some(([key, revision]) => b.has(key) && b.get(key) !== revision);
}

function sameRequiredKeys(a: readonly string[], b: readonly string[]): boolean {
  const expected = new Set(a);
  const actual = new Set(b);
  return expected.size === actual.size && [...expected].every((key) => actual.has(key));
}

// No result is a permission or a finalization. The owning transactions must
// reread current authorization, state and dependency evidence before acting.
export function assessRecalculationReadiness(input: Readonly<{
  mode: FeatureState;
  current: TargetSnapshot;
  candidate: Candidate | null;
}>): Readiness {
  const { mode, current, candidate } = input;
  if (mode !== 'comparison' && mode !== 'formal') {
    return { state: 'held', reasons: ['mode-blocked'] };
  }

  const currentEvidence = inspectEvidence(current);
  if (!candidate) {
    const reasons = new Set<HeldReason>(['result-unavailable', ...currentEvidence.issues]);
    return { state: 'held', reasons: [...reasons].sort() };
  }

  const reasons = new Set<HeldReason>(currentEvidence.issues);
  const candidateEvidence = inspectEvidence(candidate.snapshot);
  for (const reason of candidateEvidence.issues) reasons.add(reason);
  if (!current.targetKey.trim() || current.targetKey !== candidate.snapshot.targetKey ||
      !sameVersion(current.version, candidate.snapshot.version) ||
      !sameRequiredKeys(current.requiredKeys, candidate.snapshot.requiredKeys) ||
      knownRevisionChanged(currentEvidence.revisions, candidateEvidence.revisions)) {
    reasons.add('stale');
  }
  if (candidate.status === 'failed') reasons.add('recalculation-failed');
  else if (candidate.status !== 'complete') reasons.add('recalculation-in-progress');
  if (reasons.size) return { state: 'held', reasons: [...reasons].sort() };

  return mode === 'comparison' || candidate.purpose === 'comparison'
    ? { state: 'comparison-only' }
    : { state: 'ready-for-finalization-review' };
}
