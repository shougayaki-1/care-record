/**
 * #281 §9 / #305 synthetic evidence model. It does not format a file, authorize a
 * user, operate a template or transmit data. Money/time use canonical fixture
 * units before any product-specific transformation. No application code imports it.
 */
type Scope = Readonly<{ office: string; period: string }>;
type EvidenceVersion = Readonly<Scope & { snapshot: string; rule: string; template: string }>;
type OutputRow = Readonly<{
  id: string;
  workedSeconds: number;
  grossYen: number;
  source: 'final' | 'estimate' | 'planned';
}>;

// Each fixture set comes with its own claimed provenance. Matching values alone
// are insufficient to compare a Web result with an export candidate.
type VersionedRows = Readonly<{ version: EvidenceVersion; rows: readonly OutputRow[] }>;

export type SyntheticFormalOutput = Readonly<{
  sharedGate?: 'passes' | 'denies';
  mode: 'off' | 'comparison' | 'formal' | 'normal-stop' | 'emergency-stop';
  formalUseApproval?: Readonly<Scope & { valid: boolean }>;
  requested: EvidenceVersion;
  latestFinal: EvidenceVersion;
  targetCompatibility: 'synthetic-verified' | 'unverified';
  // Both sets contain canonical fixtures only, not rendered CSV or Excel bytes.
  webFinal: VersionedRows;
  proposedOutput: VersionedRows;
}>;

type Result =
  | { syntheticEvidence: 'matches'; rows: number }
  | { syntheticEvidence: 'holds'; reason: 'shared-gate' | 'state' | 'approval' | 'version' | 'format' | 'rows' };

const hold = (reason: Extract<Result, { syntheticEvidence: 'holds' }>['reason']): Result =>
  ({ syntheticEvidence: 'holds', reason });

function sameScope(a: Scope, b: Scope): boolean {
  return a.office === b.office && a.period === b.period;
}

function completeVersion(version: EvidenceVersion | undefined): version is EvidenceVersion {
  return !!version && [version.office, version.period, version.snapshot, version.rule, version.template]
    .every(value => typeof value === 'string' && value.trim().length > 0);
}

function versionsMatch(a: EvidenceVersion | undefined, b: EvidenceVersion | undefined): boolean {
  return completeVersion(a) && completeVersion(b) && sameScope(a, b)
    && a.snapshot === b.snapshot && a.rule === b.rule && a.template === b.template;
}

function canonicalMap(rows: readonly OutputRow[]): Map<string, OutputRow> | undefined {
  if (!Array.isArray(rows)) return;
  const byId = new Map<string, OutputRow>();
  for (const row of rows) {
    if (!row || row.source !== 'final' || typeof row.id !== 'string' || row.id.trim().length === 0 || byId.has(row.id)
      || !Number.isSafeInteger(row.workedSeconds) || row.workedSeconds < 0 || !Number.isSafeInteger(row.grossYen)) return;
    // The fixture does not legislate how adjustments or monetary rounding are calculated.
    byId.set(row.id, row);
  }
  return byId;
}

export function evaluateSyntheticFormalOutput(input: SyntheticFormalOutput): Result {
  if (input.sharedGate !== 'passes') return hold('shared-gate');
  if (input.mode !== 'formal') return hold('state');
  if (!versionsMatch(input.requested, input.latestFinal)) return hold('version');
  if (!input.formalUseApproval?.valid || !sameScope(input.formalUseApproval, input.requested)) return hold('approval');
  if (!versionsMatch(input.webFinal?.version, input.latestFinal)
    || !versionsMatch(input.proposedOutput?.version, input.latestFinal)) return hold('version');
  if (input.targetCompatibility !== 'synthetic-verified') return hold('format');

  const expected = canonicalMap(input.webFinal.rows);
  const proposed = canonicalMap(input.proposedOutput.rows);
  if (!expected?.size || expected.size !== proposed?.size) return hold('rows');
  for (const [id, a] of expected) {
    const b = proposed.get(id);
    if (!b || a.workedSeconds !== b.workedSeconds || a.grossYen !== b.grossYen) return hold('rows');
  }
  return { syntheticEvidence: 'matches', rows: expected.size };
}
