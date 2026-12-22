// #455: one injected pass over already scoped, synthetic candidate work.
// There is no storage, retry, logging or publication port in this boundary.
import {
  assessRecalculationReadiness,
  findAffectedPeriods,
  type ChangeImpact,
  type DependencyIssue,
  type PeriodNode,
  type Subject,
} from './contract';

type ReadinessInput = Parameters<typeof assessRecalculationReadiness>[0];
type Snapshot = ReadinessInput['current'];
type Mode = ReadinessInput['mode'];
type ActiveMode = Extract<Mode, 'comparison' | 'formal'>;
type ObservedCandidate = NonNullable<ReadinessInput['candidate']>;
type ReadIssue = Extract<DependencyIssue, 'read-failed' | 'scope-unavailable' | 'coverage-unproved'>;
type ReadFacts = Readonly<{ kind: ReadIssue }> | Readonly<{
  kind: 'read';
  target: Omit<PeriodNode, 'dependsOn'>;
  mode: Mode;
  current: Snapshot;
}>;

type CalculationFacts = Readonly<{
  target: Omit<PeriodNode, 'dependsOn'>;
  candidate: ObservedCandidate;
}>;

type Ports = Readonly<{
  // Supply an independent current read, scoped to this exact target. Do not
  // reuse a previous receipt or assemble expected facts from calculate().
  readCurrent: (target: PeriodNode) => Promise<ReadFacts>;
  calculate: (target: PeriodNode) => Promise<CalculationFacts>;
}>;

type HeldReason = DependencyIssue | 'impact-unproved' | 'dependency-blocked' |
  'mode-blocked' | 'recalculation-in-progress';
type Outcome =
  | Readonly<{ key: string; status: 'held'; reasons: readonly HeldReason[] }>
  | Readonly<{ key: string; status: 'stale' | 'failed' | 'comparison-only' | 'review-candidate' }>;

type RunResult =
  | Readonly<{ status: 'disabled' }>
  | Readonly<{
    status: 'checked';
    impactCoverage: ReturnType<typeof findAffectedPeriods>['coverage'];
    outcomes: readonly Outcome[];
  }>;

type Disposition = Readonly<{ outcome: Outcome; outputRevision?: string }>;

const held = (key: string, ...reasons: HeldReason[]): Disposition =>
  ({ outcome: { key, status: 'held', reasons } });

function isDependencyIssue(reason: string): reason is DependencyIssue {
  return reason === 'missing' || reason === 'contradictory' || reason === 'read-failed' ||
    reason === 'coverage-unproved' || reason === 'scope-unavailable';
}

function activeMode(mode: Mode | undefined): mode is ActiveMode {
  return mode === 'comparison' || mode === 'formal';
}

function hasScope(subject: Subject): boolean {
  return [subject.organizationId, subject.employerId, subject.staffId].every((value) => value.trim().length > 0);
}

function localized(change: ChangeImpact): boolean {
  if (!change.workId.trim()) return false;
  return change.kind === 'unresolved-attribution'
    ? change.possibleSubjects.length > 0 && change.possibleSubjects.every(hasScope)
    : (change.before !== null || change.after !== null) &&
      (!change.before || hasScope(change.before.subject)) && (!change.after || hasScope(change.after.subject));
}

function sameTarget(a: PeriodNode, b: Omit<PeriodNode, 'dependsOn'>): boolean {
  return a.key === b.key && a.kind === b.kind &&
    a.subject.organizationId === b.subject.organizationId && a.subject.employerId === b.subject.employerId &&
    a.subject.staffId === b.subject.staffId &&
    a.span.startSecond === b.span.startSecond && a.span.endSecond === b.span.endSecond;
}

function copyTarget(node: PeriodNode): PeriodNode {
  return { ...node, subject: { ...node.subject }, span: { ...node.span }, dependsOn: [...node.dependsOn] };
}

function detach(snapshot: Snapshot): Snapshot {
  // Own the before-read values; do not let a reused provider object turn
  // the before/after comparison into an alias comparison.
  return {
    targetKey: snapshot.targetKey,
    version: { ...snapshot.version },
    requiredKeys: [...snapshot.requiredKeys],
    evidence: snapshot.evidence.map((item) => ({ ...item })),
  };
}

async function read(
  target: PeriodNode, mode: ActiveMode, ports: Ports,
): Promise<Readonly<{ current: Snapshot }> | Disposition> {
  const key = target.key;
  let facts: ReadFacts;
  try {
    facts = await ports.readCurrent(copyTarget(target));
  } catch {
    return held(key, 'read-failed');
  }
  if (facts.kind !== 'read') return held(key, facts.kind);
  if (facts.mode !== mode) return held(key, 'mode-blocked');
  if (!sameTarget(target, facts.target) || facts.current.targetKey !== key) return held(key, 'scope-unavailable');

  const current = detach(facts.current);
  if (Object.values(current.version).some((value) => !value.trim())) return held(key, 'coverage-unproved');

  const readiness = assessRecalculationReadiness({ mode, current, candidate: null });
  if (readiness.state === 'held') {
    const issues = readiness.reasons.filter(isDependencyIssue);
    if (issues.length) return held(key, ...issues);
  }
  return { current };
}

async function calculateOne(
  target: PeriodNode, mode: ActiveMode, ports: Ports, finished: ReadonlyMap<string, Disposition>,
): Promise<Disposition> {
  const key = target.key;
  const dependencies = [...new Set(target.dependsOn)];
  for (const dependency of dependencies) {
    const upstream = finished.get(dependency);
    if (upstream && (!upstream.outputRevision ||
        (mode === 'formal' && upstream.outcome.status === 'comparison-only'))) {
      return held(key, 'dependency-blocked');
    }
  }

  const before = await read(target, mode, ports);
  if ('outcome' in before) return before;

  // By this local contract, each period edge appears as a dependency evidence
  // key. For affected predecessors it must pin this pass's observed output,
  // not a previous output that happens to be visible in an otherwise valid read.
  const revisions = new Map(before.current.evidence.flatMap((item) =>
    item.kind === 'complete' ? [[item.key, item.revision] as const] : [],
  ));
  for (const dependency of dependencies) {
    const revision = revisions.get(dependency);
    const upstream = finished.get(dependency);
    if (!revision) return held(key, 'coverage-unproved');
    if (upstream && upstream.outputRevision !== revision) return { outcome: { key, status: 'stale' } };
  }

  let observed: ObservedCandidate;
  try {
    const calculated = await ports.calculate(copyTarget(target));
    if (!sameTarget(target, calculated.target)) return held(key, 'scope-unavailable');
    const { candidate } = calculated;
    observed = { ...candidate, snapshot: detach(candidate.snapshot) };
  } catch {
    return { outcome: { key, status: 'failed' } };
  }
  if (observed.status === 'failed') return { outcome: { key, status: 'failed' } };
  if (observed.status !== 'complete') return held(key, 'recalculation-in-progress');

  const after = await read(target, mode, ports);
  if ('outcome' in after) return after;

  const continuity = assessRecalculationReadiness({
    mode,
    current: after.current,
    candidate: { snapshot: before.current, purpose: mode, status: 'complete' },
  });
  const readiness = assessRecalculationReadiness({ mode, current: after.current, candidate: observed });
  if (continuity.state === 'held' || readiness.state === 'held') {
    const reasons = new Set([continuity, readiness].flatMap((check) =>
      check.state === 'held' ? check.reasons : [],
    ));
    if (reasons.has('stale')) return { outcome: { key, status: 'stale' } };
    const issues = [...reasons].filter(isDependencyIssue).sort();
    return issues.length ? held(key, ...issues) : held(key, 'coverage-unproved');
  }
  return {
    outcome: {
      key,
      status: readiness.state === 'comparison-only' ? 'comparison-only' : 'review-candidate',
    },
    outputRevision: after.current.version.output,
  };
}

/**
 * One serial pass over affected candidate periods. Inputs and injected reads
 * must already be validated and scoped by the owner. Outputs are observations
 * for a later review, never authorization, an atomic check, or a finalization.
 */
export async function runLocalRecalculationCandidates(
  input: Readonly<{
    admissionMode?: Mode;
    catalog: Parameters<typeof findAffectedPeriods>[0];
    changes: readonly ChangeImpact[];
  }>,
  ports: Ports,
): Promise<RunResult> {
  const mode = input.admissionMode;
  if (!activeMode(mode)) return { status: 'disabled' };

  const { catalog, changes } = input;
  const impact = findAffectedPeriods(catalog, changes);
  const scoped = changes.every(localized);
  const targets = new Map(catalog.nodes.map((node) => [node.key, copyTarget(node)]));
  const finished = new Map<string, Disposition>();
  const blocked = new Set(impact.reconciliationKeys);
  for (const key of impact.affectedKeys) {
    if (!scoped || blocked.has(key)) finished.set(key, held(key, 'impact-unproved'));
  }

  const pending = new Map(impact.affectedKeys.flatMap((key) => {
    const node = targets.get(key);
    return node && !finished.has(key) ? [[key, node] as const] : [];
  }));
  const dependents = new Map<string, string[]>();
  const remainingCount = new Map<string, number>();
  const ready: string[] = [];
  for (const [key, target] of pending) {
    const upstream = [...new Set(target.dependsOn)].filter((dependency) => pending.has(dependency));
    remainingCount.set(key, upstream.length);
    if (!upstream.length) ready.push(key);
    for (const dependency of upstream) {
      const next = dependents.get(dependency) ?? [];
      next.push(key);
      dependents.set(dependency, next);
    }
  }

  for (const key of ready) {
    const target = pending.get(key);
    if (!target) continue;
    finished.set(key, await calculateOne(target, mode, ports, finished));
    for (const dependent of dependents.get(key) ?? []) {
      const left = (remainingCount.get(dependent) ?? 1) - 1;
      remainingCount.set(dependent, left);
      if (!left) ready.push(dependent);
    }
  }

  return {
    status: 'checked',
    impactCoverage: scoped ? impact.coverage : 'reconciliation-required',
    outcomes: impact.affectedKeys.map((key) => (finished.get(key) ?? held(key, 'impact-unproved')).outcome),
  };
}
