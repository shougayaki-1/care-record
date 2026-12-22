// #455 candidate (unwired). This joins server-owned read facts; it authenticates
// none of them. Never populate the anchor or any producer with request data.
import {
  assessRecalculationReadiness,
  type DependencyEvidence,
  type PeriodKind,
  type ResultVersion,
  type Subject,
  type TimeSpan,
} from './contract';

type Target = Readonly<{
  subject: Subject;
  key: string;
  kind: PeriodKind;
  span: TimeSpan;
}>;
type Bound<T> = Readonly<{ target: Target; readSet: string; value: T }>;
type Version = string;
type Source = Readonly<{ key: string; revision: Version }>;
type RuleContext = Readonly<{ ruleVersion: Version; contextVersion: Version }>;
type Basis = Readonly<{
  candidateVersion: Version;
  sources: readonly Source[];
  rule: RuleContext;
}>;
type ApprovalCursor =
  | Readonly<{ kind: 'none' }>
  | Readonly<{ kind: 'retained'; approvalVersion: Version; candidateVersion: Version }>;
type Approval =
  | Readonly<{ kind: 'none' }>
  | Readonly<{ kind: 'retained'; approvalVersion: Version; basis: Basis }>;
type Feature = Readonly<{
  mode: 'off' | 'comparison' | 'formal' | 'stopped' | 'emergency-stop';
  epoch: Version;
}>;
type Snapshot = Readonly<{
  targetKey: string;
  version: ResultVersion;
  requiredKeys: readonly string[];
  evidence: readonly DependencyEvidence[];
}>;
type Calculation = Readonly<{
  basis: Basis;
  result: Snapshot;
  status: 'queued' | 'running' | 'failed' | 'complete';
  purpose: 'comparison' | 'formal';
}>;

type ReceiptInput = Readonly<{
  // The separately scoped producer of the current dependency/version manifest
  // must also pin the currently selected candidate and retained-approval cursor.
  current: Bound<Readonly<{
    candidateVersion: Version;
    approval: ApprovalCursor;
    result: Snapshot;
  }>> | null;
  sources: Bound<
    Readonly<{ kind: 'complete'; refs: readonly Source[] }> | Readonly<{ kind: 'unproved' }>
  > | null;
  rules: Bound<
    Readonly<{ kind: 'resolved'; versions: RuleContext }> | Readonly<{ kind: 'unresolved' }>
  > | null;
  approval: Bound<Approval> | null;
  feature: Bound<Feature> | null;
  calculation: Bound<Calculation> | null;
}>;

type Reason =
  | 'missing-fact'
  | 'invalid-anchor'
  | 'mixed-read-set'
  | 'scope-mismatch'
  | 'mode-blocked'
  | 'source-unproved'
  | 'rule-unproved'
  | 'stale-candidate'
  | 'stale-approval'
  | 'contradictory-approved-basis'
  | 'stale-state-epoch'
  | 'stale-rule-context'
  | 'stale-source'
  | 'comparison-only'
  | 'freshness-held';

type Freshness = ReturnType<typeof assessRecalculationReadiness>;
type Held = Readonly<{
  kind: 'held';
  reason: Reason;
  freshness?: Extract<Freshness, { state: 'held' }>['reasons'];
}>;
type Joined = Readonly<{
  kind: 'assembled';
  readSet: string;
  target: Target;
  candidate: Basis;
  retainedApproval: Approval;
  approvalRelation: 'same-candidate' | 'different-candidate' | 'none';
  resultVersion: ResultVersion;
  dependencies: readonly Readonly<{ key: string; revision: Version }>[];
}>;

const periodKinds: readonly PeriodKind[] = ['day', 'week', 'variable-period', 'premium-month', 'payroll-period'];

function token(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function validTarget(target: Target): boolean {
  const { subject, span } = target;
  return token(target.key) && periodKinds.includes(target.kind) &&
    token(subject.organizationId) && token(subject.employerId) && token(subject.staffId) &&
    Number.isSafeInteger(span.startSecond) && Number.isSafeInteger(span.endSecond) && span.startSecond < span.endSecond;
}

function sameTarget(a: Target, b: Target): boolean {
  return a.key === b.key && a.kind === b.kind && a.span.startSecond === b.span.startSecond &&
    a.span.endSecond === b.span.endSecond && a.subject.organizationId === b.subject.organizationId &&
    a.subject.employerId === b.subject.employerId && a.subject.staffId === b.subject.staffId;
}

function sourceMap(refs: readonly Source[]): ReadonlyMap<string, Version> | null {
  // An empty source set is not a formal candidate in this adapter. A future
  // explicitly verified zero-work path belongs to its domain owner.
  if (!refs.length) return null;
  const revisions = new Map<string, Version>();
  for (const { key, revision } of refs) {
    if (!token(key) || !token(revision) || revisions.has(key)) return null;
    revisions.set(key, revision);
  }
  return revisions;
}

function sameSources(a: ReadonlyMap<string, Version>, b: ReadonlyMap<string, Version>): boolean {
  return a.size === b.size && [...a].every(([key, rev]) => b.get(key) === rev);
}

function validRule(rule: RuleContext): boolean {
  return token(rule.ruleVersion) && token(rule.contextVersion);
}

function sameRule(a: RuleContext, b: RuleContext): boolean {
  return a.ruleVersion === b.ruleVersion && a.contextVersion === b.contextVersion;
}

function copyBasis(basis: Basis): Basis {
  const { candidateVersion, sources, rule: { ruleVersion, contextVersion } } = basis;
  return {
    candidateVersion,
    sources: sources.map(({ key, revision }) => ({ key, revision })),
    rule: { ruleVersion, contextVersion },
  };
}

const held = (reason: Reason): Held => ({ kind: 'held', reason });

// This is consistency evidence, not authorization or permission to finalize.
// Writers must reread live authorization and every bound revision atomically.
export function assembleVersionedRecalculationReceipt(input: ReceiptInput): Held | Joined {
  const { current, sources, rules, approval, feature, calculation } = input;
  if (!current || !sources || !rules || !approval || !feature || !calculation) return held('missing-fact');

  const { target, readSet } = current;
  if (!token(readSet) || !validTarget(target) || current.value.result.targetKey !== target.key) {
    return held('invalid-anchor');
  }
  const evidence = [sources, rules, approval, feature, calculation];
  if (evidence.some((fact) => fact.readSet !== readSet)) return held('mixed-read-set');
  if (evidence.some((fact) => !sameTarget(fact.target, target))) return held('scope-mismatch');

  const { result: recorded, basis } = calculation.value;
  const expected = current.value.result;
  const { mode, epoch } = feature.value;
  if (mode === 'comparison') return held('comparison-only');
  if (mode !== 'formal') return held('mode-blocked');
  if (calculation.value.purpose === 'comparison') return held('comparison-only');
  if (calculation.value.purpose !== 'formal') return held('mode-blocked');
  if (!token(epoch) || recorded.version.stateEpoch !== epoch || expected.version.stateEpoch !== epoch) {
    return held('stale-state-epoch');
  }

  if (sources.value.kind !== 'complete') return held('source-unproved');
  const currentSources = sourceMap(sources.value.refs);
  if (!currentSources) return held('source-unproved');
  const calculationSources = sourceMap(basis.sources);
  if (!calculationSources || !sameSources(currentSources, calculationSources)) return held('stale-source');
  if (rules.value.kind !== 'resolved' || !validRule(rules.value.versions)) return held('rule-unproved');
  const { versions: rule } = rules.value;
  if (!sameRule(basis.rule, rule) || expected.version.rule !== rule.ruleVersion ||
      recorded.version.rule !== rule.ruleVersion) {
    return held('stale-rule-context');
  }
  if (!token(current.value.candidateVersion) || current.value.candidateVersion !== basis.candidateVersion) {
    return held('stale-candidate');
  }

  const cursor = current.value.approval;
  const history = approval.value;
  let approvalRelation: Joined['approvalRelation'] = 'none';
  if (cursor.kind !== history.kind) return held('stale-approval');
  if (cursor.kind === 'retained' && history.kind === 'retained') {
    const approvedSources = sourceMap(history.basis.sources);
    if (!token(cursor.approvalVersion) || cursor.approvalVersion !== history.approvalVersion ||
        !token(cursor.candidateVersion) || cursor.candidateVersion !== history.basis.candidateVersion ||
        !approvedSources || !validRule(history.basis.rule)) {
      return held('stale-approval');
    }
    approvalRelation = cursor.candidateVersion === basis.candidateVersion ? 'same-candidate' : 'different-candidate';
    if (approvalRelation === 'same-candidate' &&
        (!sameRule(history.basis.rule, rule) || !sameSources(currentSources, approvedSources))) {
      return held('contradictory-approved-basis');
    }
  } else if (cursor.kind !== 'none' || history.kind !== 'none') {
    return held('stale-approval');
  }

  const freshness = assessRecalculationReadiness({
    mode,
    current: expected,
    candidate: { purpose: calculation.value.purpose, status: calculation.value.status, snapshot: recorded },
  });
  if (freshness.state === 'held') return { kind: 'held', reason: 'freshness-held', freshness: freshness.reasons };
  if (freshness.state !== 'ready-for-finalization-review') return held('comparison-only');

  const { organizationId, employerId, staffId } = target.subject;
  const { startSecond, endSecond } = target.span;
  const { input: inputVersion, rule: ruleVersion, calculation: calculationVersion, output, stateEpoch } = expected.version;
  return {
    kind: 'assembled',
    readSet,
    target: { key: target.key, kind: target.kind, subject: { organizationId, employerId, staffId }, span: { startSecond, endSecond } },
    candidate: copyBasis(basis),
    retainedApproval: history.kind === 'none'
      ? { kind: 'none' }
      : { kind: 'retained', approvalVersion: history.approvalVersion, basis: copyBasis(history.basis) },
    approvalRelation,
    resultVersion: { input: inputVersion, rule: ruleVersion, calculation: calculationVersion, output, stateEpoch },
    // #455 already checked exact required-key coverage, uniqueness and revisions.
    dependencies: expected.evidence.flatMap((dep) => dep.kind === 'complete' ? [{ key: dep.key, revision: dep.revision }] : []),
  };
}
