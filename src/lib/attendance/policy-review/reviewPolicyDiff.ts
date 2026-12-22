// #287: pure, unwired dry-run. The caller supplies a scoped settings snapshot
// and already reviewed clause references; this is not a document parser,
// an authorization check, an approval token, or an apply payload.
type Scope = Readonly<{
  workspaceId: string;
  level: 'organization' | 'office' | 'group' | 'worker';
  scopeId: string;
}>;

type Scalar = number | boolean | string;
type FieldType =
  | Readonly<{ kind: 'number'; canonicalUnit: string }>
  | Readonly<{ kind: 'boolean' }>
  | Readonly<{ kind: 'choice'; choices: readonly string[] }>;

type CurrentValue =
  | Readonly<{ kind: 'set'; value: Scalar }>
  | Readonly<{ kind: 'unset' | 'unknown' }>;

type CurrentField = Readonly<{ key: string; type: FieldType; current: CurrentValue }>;

export type PolicyReviewSnapshot = Readonly<{
  scope: Scope;
  settingsVersion: string;
  effectiveOn: string;
  coverage: 'complete' | 'unknown';
  fields: readonly CurrentField[];
}>;

type Proposal = Readonly<{ key: string; clause: string }> & (
  | Readonly<{ kind: 'reviewed'; candidate: Scalar }>
  | Readonly<{ kind: 'unresolved' }>
);

export type ReviewedPolicyProposal = Readonly<{
  scope: Scope;
  expectedSettingsVersion: string;
  effectiveOn: string;
  documentId: string;
  documentVersion: string;
  entries: readonly Proposal[];
}>;

type Difference =
  | Readonly<{ kind: 'added' | 'changed' | 'unchanged'; candidate: Scalar }>
  | Readonly<{ kind: 'not-proposed' | 'unresolved' }>;

type ReviewRow = Readonly<{
  key: string;
  current: CurrentValue;
  clauses: readonly string[];
  difference: Difference;
  valueKind: FieldType['kind'];
  canonicalUnit?: string;
}>;

type Issue = Readonly<{
  key: string | null;
  reason: 'unknown-setting' | 'missing-clause' | 'unresolved-proposal' | 'invalid-value'
    | 'current-unknown' | 'conflicting-proposals' | 'no-proposal-evidence';
}>;

type ReviewResult = Readonly<{
  purpose: 'dry-run';
  kind: 'held';
  reason: 'invalid-evidence' | 'different-target' | 'stale-settings' | 'snapshot-incomplete';
}> | Readonly<{
  purpose: 'dry-run';
  kind: 'preview' | 'needs-clarification';
  settingsVersion: string;
  documentId: string;
  documentVersion: string;
  effectiveOn: string;
  scope: Scope;
  rows: readonly ReviewRow[];
  issues: readonly Issue[];
}>;

// Opaque references only, never regulation text, personal names or credentials.
const id = (value: unknown): value is string => typeof value === 'string'
  && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(value);

function validScope(scope: Scope): boolean {
  return id(scope.workspaceId) && id(scope.scopeId)
    && ['organization', 'office', 'group', 'worker'].includes(scope.level);
}

function validDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date.startsWith('0000')) return false;
  const parsed = new Date(date + 'T00:00:00Z');
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === date;
}

function validType(type: FieldType): boolean {
  if (type.kind === 'number') return id(type.canonicalUnit);
  if (type.kind === 'choice') {
    return type.choices.length > 0 && type.choices.every(id) && new Set(type.choices).size === type.choices.length;
  }
  return type.kind === 'boolean';
}

function validValue(type: FieldType, value: unknown): value is Scalar {
  if (type.kind === 'number') return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER;
  if (type.kind === 'boolean') return typeof value === 'boolean';
  return typeof value === 'string' && type.choices.includes(value);
}

function validCurrent(type: FieldType, current: CurrentValue): boolean {
  if (current.kind === 'set') return validValue(type, current.value);
  return current.kind === 'unset' || current.kind === 'unknown';
}

function copyCurrent(current: CurrentValue): CurrentValue {
  return current.kind === 'set' ? { kind: 'set', value: current.value } : { kind: current.kind };
}

const held = (reason: Extract<ReviewResult, { kind: 'held' }>['reason']): ReviewResult =>
  ({ purpose: 'dry-run', kind: 'held', reason });
const byKey = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

type ProposedField = {
  clauses: Set<string>;
  values: Set<Scalar>;
  issues: Set<Issue['reason']>;
};

export function reviewPolicyDiff(current: PolicyReviewSnapshot, proposal: ReviewedPolicyProposal): ReviewResult {
  if (!validScope(current.scope) || !validScope(proposal.scope) || !validDate(current.effectiveOn)
    || !validDate(proposal.effectiveOn) || !id(current.settingsVersion) || !id(proposal.expectedSettingsVersion)
    || !id(proposal.documentId) || !id(proposal.documentVersion)) return held('invalid-evidence');
  if (current.scope.workspaceId !== proposal.scope.workspaceId || current.scope.level !== proposal.scope.level
    || current.scope.scopeId !== proposal.scope.scopeId || current.effectiveOn !== proposal.effectiveOn) {
    return held('different-target');
  }
  if (current.settingsVersion !== proposal.expectedSettingsVersion) return held('stale-settings');
  if (current.coverage !== 'complete') return held('snapshot-incomplete');
  const currentFields = new Map<string, CurrentField>();
  for (const field of current.fields) {
    if (!id(field.key) || currentFields.has(field.key) || !validType(field.type)
      || !validCurrent(field.type, field.current)) return held('invalid-evidence');
    currentFields.set(field.key, field);
  }

  const proposals = new Map<string, ProposedField>();
  const unknown = new Set<string | null>();
  for (const entry of proposal.entries) {
    const field = currentFields.get(entry.key);
    if (!field) {
      unknown.add(id(entry.key) ? entry.key : null);
      continue;
    }
    const accumulated: ProposedField = proposals.get(entry.key) ?? { clauses: new Set(), values: new Set(), issues: new Set() };
    proposals.set(entry.key, accumulated);
    if (id(entry.clause)) accumulated.clauses.add(entry.clause);
    else accumulated.issues.add('missing-clause');
    if (entry.kind !== 'reviewed') accumulated.issues.add('unresolved-proposal');
    else if (!validValue(field.type, entry.candidate)) accumulated.issues.add('invalid-value');
    else accumulated.values.add(entry.candidate);
  }

  const issues: Issue[] = [...unknown].map(key => ({ key, reason: 'unknown-setting' }));
  if (proposal.entries.length === 0) issues.push({ key: null, reason: 'no-proposal-evidence' });
  const rows: ReviewRow[] = [];
  for (const [key, field] of [...currentFields].sort(([a], [b]) => byKey(a, b))) {
    const row = {
      key, current: copyCurrent(field.current), valueKind: field.type.kind,
      ...(field.type.kind === 'number' ? { canonicalUnit: field.type.canonicalUnit } : {}),
    };
    const pending = proposals.get(key);
    if (!pending) {
      rows.push({ ...row, clauses: [], difference: { kind: 'not-proposed' } });
      continue;
    }
    const clauses = [...pending.clauses].sort(byKey);
    if (field.current.kind === 'unknown') pending.issues.add('current-unknown');
    if (pending.values.size > 1) pending.issues.add('conflicting-proposals');
    const [candidate] = pending.values;
    if (pending.issues.size || candidate === undefined) {
      for (const reason of pending.issues) issues.push({ key, reason });
      rows.push({ ...row, clauses, difference: { kind: 'unresolved' } });
      continue;
    }
    const kind = field.current.kind === 'set'
      ? field.current.value === candidate ? 'unchanged' : 'changed'
      : 'added';
    rows.push({ ...row, clauses, difference: { kind, candidate } });
  }
  return {
    purpose: 'dry-run',
    kind: issues.length ? 'needs-clarification' : 'preview',
    settingsVersion: current.settingsVersion,
    documentId: proposal.documentId,
    documentVersion: proposal.documentVersion,
    effectiveOn: current.effectiveOn,
    scope: { workspaceId: current.scope.workspaceId, level: current.scope.level, scopeId: current.scope.scopeId },
    rows,
    issues: issues.sort((a, b) => byKey(a.key ?? '', b.key ?? '') || byKey(a.reason, b.reason)),
  };
}
