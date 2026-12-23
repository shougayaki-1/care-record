import {
  previewFinalization,
  type ClosingKind,
  type ExclusionReason,
  type FinalizationEvidenceRow,
} from './finalizationPreflight';

type PeriodSelection = Readonly<{ kind: ClosingKind; month: string }>;
type TargetForDisplay = Readonly<{
  // Only rows whose *details* may be read by the requesting user are admitted.
  // The inner actionPermitted concerns closing, not viewing this listing.
  label: string;
  evidence: FinalizationEvidenceRow;
}>;
type ReadableEvidence = Readonly<{
  selection: PeriodSelection;
  completeAuthorizedSelection: true;
  targets: readonly TargetForDisplay[];
}>;

type DisplayExclusion = ExclusionReason | 'closed_review_required' | 'paid_adjustment_required' | 'processed_billing_review_required';

export type ClosingPreflightView =
  | Readonly<{ state: 'unavailable' }>
  | Readonly<{
    state: 'ready';
    selection: PeriodSelection;
    ready: readonly Readonly<{ label: string }>[];
    excluded: readonly Readonly<{ label: string; reason: DisplayExclusion }>[];
  }>;

const unavailable = { state: 'unavailable' } as const;

/**
 * Presentation only. The eventual server reader must affirm the requesting
 * actor, scope, complete selection and current revisions before assembling it.
 * Candidate identifiers, input revisions and any amounts stay in the server.
 */
export function projectClosingPreflight(
  selection: PeriodSelection,
  source: ReadableEvidence | null,
): ClosingPreflightView {
  if (!source || source.completeAuthorizedSelection !== true
    || !/^[1-9]\d{3}-(?:0[1-9]|1[0-2])$/.test(selection.month)
    || !['attendance', 'payroll', 'billing'].includes(selection.kind)
    || source.selection.kind !== selection.kind || source.selection.month !== selection.month) return unavailable;

  const displayTargets = new Map<string, TargetForDisplay>();
  for (const row of source.targets) {
    if (!row.label.trim() || row.label.length > 160 || !row.evidence.target.trim()
      || row.evidence.kind !== selection.kind) return unavailable;
    // Multiple rows for the same target are never candidates (even if their
    // facts match). Conflicting display labels cannot identify a visible row.
    const previous = displayTargets.get(row.evidence.target);
    if (previous !== undefined && previous.label !== row.label) return unavailable;
    displayTargets.set(row.evidence.target, row);
  }

  const preview = previewFinalization(selection.kind, source.targets.map(entry => entry.evidence));
  const ready: { label: string }[] = [];
  const excluded: { label: string; reason: DisplayExclusion }[] = [];
  for (const row of preview.ready) {
    const label = displayTargets.get(row.target)?.label;
    if (!label) return unavailable;
    ready.push({ label });
  }
  for (const row of preview.excluded) {
    const display = displayTargets.get(row.target);
    if (!display) return unavailable;
    // An unavailable/duplicate row never exposes its processing phase. Only
    // specialize the already-admitted separate-review decision for display.
    let reason: DisplayExclusion = row.reason;
    if (reason === 'separate_review_required') {
      if (display.evidence.phase === 'closed') reason = 'closed_review_required';
      if (display.evidence.phase === 'paid' && selection.kind === 'payroll') reason = 'paid_adjustment_required';
      if (display.evidence.phase === 'paid' && selection.kind === 'billing') reason = 'processed_billing_review_required';
      // An attendance-only source cannot attest the separate payroll phase.
    }
    excluded.push({ label: display.label, reason });
  }
  return { state: 'ready', selection: { kind: selection.kind, month: selection.month }, ready, excluded };
}
