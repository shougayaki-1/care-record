// #292 synthetic preflight only. This module has no writes, authority or payment/export side effects.
// #284/#285/#455 provide the rule, authorization and dependency decisions to a future real adapter.
type ClosingKind = 'attendance' | 'payroll' | 'billing';
type ReadyTarget = Readonly<{
  target: string;
  candidateRevision: string;
  ruleRevision: string;
  contextRevision: string;
  dependencyRevision: string;
  // Opaque #455 operation generation; the supplying adapter must rotate it on a state transition.
  stateEpoch: string;
}>;
type ExclusionReason = 'unavailable' | 'approval_required' | 'dependency_pending' | 'separate_review_required' | 'changed';
type ExcludedTarget = Readonly<{ target: string; reason: ExclusionReason }>;
type Preflight = Readonly<{ kind: ClosingKind; ready: readonly ReadyTarget[]; excluded: readonly ExcludedTarget[] }>;

export type SyntheticFinalizationRow = ReadyTarget & Readonly<{
  kind: ClosingKind;
  actionPermitted: boolean;
  operationState: 'formal_allowed' | 'blocked';
  phase: 'open' | 'closed' | 'paid';
  approvedRevision: string | null;
  approvedRuleRevision: string | null;
  approvedContextRevision: string | null;
  dependencyState: 'current' | 'incomplete' | 'unknown';
}>;

function exclusion(kind: ClosingKind, row: SyntheticFinalizationRow): ExclusionReason | null {
  if (!row.target.trim() || row.kind !== kind || !row.actionPermitted || row.operationState !== 'formal_allowed'
    || typeof row.stateEpoch !== 'string' || !row.stateEpoch.trim()) return 'unavailable';
  if (row.phase !== 'open') return 'separate_review_required';
  if (!row.candidateRevision.trim() || !row.ruleRevision.trim() || !row.contextRevision.trim()
    || row.candidateRevision !== row.approvedRevision || row.ruleRevision !== row.approvedRuleRevision
    || row.contextRevision !== row.approvedContextRevision) return 'approval_required';
  if (row.dependencyState !== 'current' || !row.dependencyRevision.trim()) return 'dependency_pending';
  return null;
}

function pinned(row: SyntheticFinalizationRow): ReadyTarget {
  return {
    target: row.target, candidateRevision: row.candidateRevision, ruleRevision: row.ruleRevision,
    contextRevision: row.contextRevision, dependencyRevision: row.dependencyRevision, stateEpoch: row.stateEpoch,
  };
}

function counts(values: readonly Readonly<{ target: string }>[]): Map<string, number> {
  const result = new Map<string, number>();
  for (const row of values) result.set(row.target, (result.get(row.target) ?? 0) + 1);
  return result;
}

export function previewSyntheticFinalization(kind: ClosingKind, rows: readonly SyntheticFinalizationRow[]): Preflight {
  const ready: ReadyTarget[] = [];
  const excluded: ExcludedTarget[] = [];
  const count = counts(rows);
  const seen = new Set<string>();
  for (const row of rows) {
    if (seen.has(row.target)) continue;
    seen.add(row.target);
    const reason = count.get(row.target) !== 1 ? 'unavailable' : exclusion(kind, row);
    if (reason) excluded.push({ target: row.target, reason });
    else ready.push(pinned(row));
  }
  return { kind, ready, excluded };
}

// Recheck considers only preview.ready. For the full excluded list retain preview.excluded
// and append recheck.excluded, which contains only newly excluded targets.
export function recheckSyntheticFinalization(preview: Preflight, current: readonly SyntheticFinalizationRow[]): Preflight {
  const byTarget = new Map(current.map(row => [row.target, row]));
  const currentCounts = counts(current);
  const previewCounts = counts(preview.ready);
  const seen = new Set<string>();
  const ready: ReadyTarget[] = [];
  const excluded: ExcludedTarget[] = [];
  for (const expected of preview.ready) {
    if (seen.has(expected.target)) continue;
    seen.add(expected.target);
    const row = byTarget.get(expected.target);
    if (!row || currentCounts.get(expected.target) !== 1 || previewCounts.get(expected.target) !== 1) {
      excluded.push({ target: expected.target, reason: 'unavailable' });
      continue;
    }
    const reason = exclusion(preview.kind, row);
    if (reason) excluded.push({ target: expected.target, reason });
    else if (expected.candidateRevision !== row.candidateRevision || expected.ruleRevision !== row.ruleRevision
      || expected.contextRevision !== row.contextRevision || expected.dependencyRevision !== row.dependencyRevision
      || expected.stateEpoch !== row.stateEpoch) {
      excluded.push({ target: expected.target, reason: 'changed' });
    } else ready.push(pinned(row));
  }
  // Ready means an eligible candidate, not a successful write. A real executor must recheck atomically.
  return { kind: preview.kind, ready, excluded };
}
