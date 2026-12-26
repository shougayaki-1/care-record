// #310: one unwired consistency contract for extended regime evidence.
// It checks independently sourced pins, not authorization, legal applicability,
// schedules' authenticity, work classification, or formal overtime.
type Extended = 'annual-variable' | 'nonstandard-weekly' | 'flextime';
type Regime = Extended | 'ordinary' | 'one-month-variable' | 'unresolved';
type Subject = Readonly<{ officeId: string; employerId: string; staffId: string; employmentContractId: string }>;
type Range = Readonly<{ fromJst: string; untilJstExclusive: string }>;
type Period = Range & Readonly<{ id: string; revision: string }>;
type Rule = Readonly<{ revision: string; contextRevision: string; effective: Range }>;
type SelectionPin = Readonly<{
  readSet: string;
  subject: Subject;
  dutyDateJst: string;
  regime: Regime;
  assignmentRevision: string;
  period: Period;
  rule: Rule;
  calendarRevision: string;
}>;
type EvidenceKind =
  | 'annual-designation-terms' | 'annual-advance-schedule'
  | 'weekly-industry-and-scale' | 'weekly-advance-schedule'
  | 'flex-settlement-terms' | 'flex-designated-total-hours';
type Reference = Readonly<{ kind: EvidenceKind; documentId: string; revision: string }>;
type Duration = Readonly<{ value: number; unit: 'seconds' | 'minutes' | 'hours' }>;
type Expected = SelectionPin & Readonly<{ required: readonly Reference[]; flexTotal?: Duration }>;
type FlexTotalEvidence = Duration & Readonly<{
  period: Period;
  ruleRevision: string;
  ruleContextRevision: string;
}>;
type Assessment = Readonly<{
  pin: SelectionPin;
  applicability: 'qualified' | 'not-applicable' | 'unproved';
  calendarCoverage: Readonly<{ status: 'complete'; range: Range }> | Readonly<{ status: 'unproved' }>;
  evidence: readonly Readonly<{
    reference: Reference;
    status: 'verified' | 'unproved';
    flexTotal?: FlexTotalEvidence;
  }>[];
}>;
type HoldReason =
  | 'flex-total-unproved' | 'flex-total-mismatch'
  | 'regime-unproved' | 'regime-out-of-scope' | 'invalid-pin' | 'missing-assessment'
  | 'stale-or-mixed-assessment' | 'applicability-unproved' | 'outside-regime'
  | 'calendar-unproved' | 'invalid-manifest' | 'missing-evidence' | 'stale-evidence';
type Result =
  | Readonly<{ kind: 'held'; reason: HoldReason }>
  | Readonly<{
    kind: 'evidence-review-only';
    regime: Extended;
    period: Period;
    rule: Rule;
    calendarRevision: string;
    references: readonly Reference[];
    flexTotal?: Duration;
  }>;

const held = (reason: HoldReason): Result => ({ kind: 'held', reason });

function requiredKinds(regime: Extended): readonly EvidenceKind[] {
  switch (regime) {
    case 'annual-variable': return ['annual-designation-terms', 'annual-advance-schedule'];
    case 'nonstandard-weekly': return ['weekly-industry-and-scale', 'weekly-advance-schedule'];
    case 'flextime': return ['flex-settlement-terms', 'flex-designated-total-hours'];
  }
}

function token(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value === value.trim();
}

function civilDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  // A JST civil date label, not a UTC workday. Host zone never affects parsing.
  const date = new Date(value + 'T00:00:00.000Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function validRange(r: Range): boolean {
  return civilDay(r.fromJst) && civilDay(r.untilJstExclusive) && r.fromJst < r.untilJstExclusive;
}

function covers(r: Range, target: string): boolean {
  return r.fromJst <= target && target < r.untilJstExclusive;
}

function sameRange(l: Range, r: Range): boolean {
  return l.fromJst === r.fromJst && l.untilJstExclusive === r.untilJstExclusive;
}

function sameSubject(l: Subject, r: Subject): boolean {
  return l.officeId === r.officeId && l.employerId === r.employerId && l.staffId === r.staffId &&
    l.employmentContractId === r.employmentContractId;
}

function samePin(l: SelectionPin, r: SelectionPin): boolean {
  return l.readSet === r.readSet && sameSubject(l.subject, r.subject) && l.dutyDateJst === r.dutyDateJst &&
    l.regime === r.regime && l.assignmentRevision === r.assignmentRevision &&
    l.period.id === r.period.id && l.period.revision === r.period.revision && sameRange(l.period, r.period) &&
    l.rule.revision === r.rule.revision && l.rule.contextRevision === r.rule.contextRevision &&
    sameRange(l.rule.effective, r.rule.effective) && l.calendarRevision === r.calendarRevision;
}

// Exact supplied units only. No rounding, legal limits or inferred monthly values.
function exactDuration(total: Duration | undefined): total is Duration {
  return !!total && Number.isSafeInteger(total.value) && total.value >= 0
    && (total.unit === 'seconds' || total.unit === 'minutes' || total.unit === 'hours');
}

function ownReference(r: Reference): Reference {
  return { kind: r.kind, documentId: r.documentId, revision: r.revision };
}

// expected must come from an independently verified current-selection reader
// scoped to the assigned duty date, not UI input, a comparison result, or a
// copy of assessment.pin. A common read ID is not proof of coherent reading.
export function selectExtendedRegimeEvidence(expected: Expected, assessment: Assessment | null): Result {
  const { regime, subject, dutyDateJst, period, rule } = expected;
  if (regime === 'ordinary' || regime === 'one-month-variable') return held('regime-out-of-scope');
  if (regime !== 'annual-variable' && regime !== 'nonstandard-weekly' && regime !== 'flextime') {
    return held('regime-unproved');
  }

  if (![expected.readSet, subject.officeId, subject.employerId, subject.staffId, subject.employmentContractId,
    expected.assignmentRevision, expected.calendarRevision, period.id, period.revision, rule.revision, rule.contextRevision,
  ].every(token) || !civilDay(dutyDateJst) || !validRange(period) || !validRange(rule.effective) ||
    !covers(period, dutyDateJst) || !covers(rule.effective, dutyDateJst)) return held('invalid-pin');

  if (!assessment) return held('missing-assessment');
  if (!samePin(assessment.pin, expected)) return held('stale-or-mixed-assessment');
  if (assessment.applicability === 'not-applicable') return held('outside-regime');
  if (assessment.applicability !== 'qualified') return held('applicability-unproved');
  const calendar = assessment.calendarCoverage;
  if (calendar.status !== 'complete' || !validRange(calendar.range) || calendar.range.fromJst > period.fromJst ||
      calendar.range.untilJstExclusive < period.untilJstExclusive) return held('calendar-unproved');

  const keys = requiredKinds(regime);
  const manifest = new Map<EvidenceKind, Reference>();
  for (const reference of expected.required) {
    if (!keys.includes(reference.kind) || manifest.has(reference.kind) ||
        !token(reference.documentId) || !token(reference.revision)) return held('invalid-manifest');
    manifest.set(reference.kind, reference);
  }
  if (manifest.size !== keys.length) return held('invalid-manifest');

  const supplied = new Set<EvidenceKind>();
  let observedTotal: FlexTotalEvidence | undefined;
  for (const { reference, status, flexTotal } of assessment.evidence) {
    const required = manifest.get(reference.kind);
    if (!required || supplied.has(reference.kind) || required.documentId !== reference.documentId ||
        required.revision !== reference.revision) return held('stale-evidence');
    if (status !== 'verified') return held('missing-evidence');
    if (reference.kind === 'flex-designated-total-hours') observedTotal = flexTotal;
    else if (flexTotal !== undefined) return held('stale-evidence');
    supplied.add(reference.kind);
  }
  if (supplied.size !== manifest.size) return held('missing-evidence');

  let flexTotal: Duration | undefined;
  if (regime === 'flextime') {
    const designated = expected.flexTotal;
    if (!exactDuration(designated) || !exactDuration(observedTotal)) return held('flex-total-unproved');
    if (observedTotal.period?.id !== period.id || observedTotal.period.revision !== period.revision
      || !sameRange(observedTotal.period, period) || observedTotal.ruleRevision !== rule.revision
      || observedTotal.ruleContextRevision !== rule.contextRevision
      || designated.value !== observedTotal.value || designated.unit !== observedTotal.unit) {
      return held('flex-total-mismatch');
    }
    flexTotal = { value: designated.value, unit: designated.unit };
  } else if (expected.flexTotal !== undefined) return held('invalid-manifest');

  return {
    kind: 'evidence-review-only',
    regime,
    period: { id: period.id, revision: period.revision, fromJst: period.fromJst, untilJstExclusive: period.untilJstExclusive },
    rule: { revision: rule.revision, contextRevision: rule.contextRevision, effective: {
      fromJst: rule.effective.fromJst, untilJstExclusive: rule.effective.untilJstExclusive,
    } },
    calendarRevision: expected.calendarRevision,
    references: [...manifest.values()].map(ownReference),
    ...(flexTotal ? { flexTotal } : {}),
  };
}
