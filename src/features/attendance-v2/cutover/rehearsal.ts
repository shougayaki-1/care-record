// #311, #281 §9 Q11/Q17–19. Unwired selection of immutable references for
// a cutover rehearsal only, not formal eligibility, auth, activation or state.
type Subject = Readonly<{ organizationId: string; employerId: string; staffId: string }>;
type DayRange = Readonly<{ fromJst: string; untilJstExclusive: string }>;
type Target = Readonly<{ key: string; subject: Subject; dutyDateJst: string }>;
type Bound<T> = Readonly<{ readSet: string; target: Target; value: T }>;
type Mode = 'off' | 'comparison' | 'formal' | 'normal-stop' | 'emergency-stop';
type ResultVersion = Readonly<{
  input: string;
  calculation: string;
  rule: string;
  ruleContext: string;
  output: string;
  epoch: string;
}>;
type Finalized = Readonly<{
  revision: string;
  version: ResultVersion;
  payment: 'not-paid' | 'paid' | 'unverified';
}>;
type History =
  | Readonly<{ status: 'unproved' }>
  | Readonly<{ status: 'none'; cursor: string }>
  | Readonly<{ status: 'finalized'; cursor: string; snapshot: Finalized }>;
type Purpose = 'comparison' | 'prospective-rehearsal';
type Candidate = Readonly<{
  revision: string;
  purpose: Purpose;
  version: ResultVersion;
  freshness: Readonly<{ status: 'unproved' }> | Readonly<{
    status: 'complete';
    dependencyManifest: string;
    coverage: DayRange;
  }>;
}>;
type ReadAnchor = Readonly<{
  featureEpoch: string;
  planRevision: string;
  historyCursor: string;
  // The trusted current-selection producer pins the immutable stored purpose,
  // independently of the operation's requested intent and candidate payload.
  expectedCandidate: Readonly<{
    revision: string;
    purpose: Purpose;
    version: ResultVersion;
    dependencyManifest: string;
  }> | null;
  // Week attribution and extra lookback/forward windows come from qualified
  // producers; this model is not the authority for work or payroll allocation.
  applicableWeek: DayRange;
  additionalWindows: readonly DayRange[];
}>;
type RehearsalInput = Readonly<{
  intent: 'comparison' | 'prospective';
  expected: Bound<ReadAnchor>;
  feature: Bound<Readonly<{ mode: Mode; epoch: string }>> | null;
  plan: Bound<Readonly<{ revision: string; effectiveFromJst: string; comparisonWindow: DayRange }>> | null;
  history: Bound<History> | null;
  candidate: Bound<Candidate> | null;
}>;
type HoldReason =
  | 'invalid-target'
  | 'missing-fact'
  | 'mixed-read-or-target'
  | 'state-blocked'
  | 'stale-state'
  | 'history-unproved'
  | 'stale-history'
  | 'plan-unproved'
  | 'stale-plan'
  | 'outside-comparison-window'
  | 'before-effective-date'
  | 'comparison-only-mode'
  | 'source-unproved'
  | 'stale-candidate'
  | 'output-not-separate'
  | 'dependency-unproved'
  | 'stale-dependency'
  | 'incomplete-window';
type Result =
  | Readonly<{ kind: 'held'; reason: HoldReason }>
  | Readonly<{
    kind: 'preserved-finalized';
    finalized: Finalized;
    followUp: 'read-only' | 'difference-review-only';
  }>
  | Readonly<{
    kind: 'comparison-revision' | 'prospective-rehearsal-revision';
    candidateRevision: string;
    version: ResultVersion;
    retainedFinalized: Finalized | null;
    // Deliberately no state authorizing a switch or official calculations.
    operationalCutover: 'not-assessed';
  }>;

const versionKeys = ['input', 'calculation', 'rule', 'ruleContext', 'output', 'epoch'] as const;
const millisPerDay = 86_400_000;
const jstOffset = 32_400_000;
const text = (x: unknown): x is string => typeof x === 'string' && x.trim().length > 0;
const held = (reason: HoldReason): Result => ({ kind: 'held', reason });

function jstDay(date: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date.startsWith('0000')) return null;
  const instant = Date.parse(date + 'T00:00:00+09:00');
  if (!Number.isFinite(instant) || new Date(instant + jstOffset).toISOString().slice(0, 10) !== date) return null;
  return (instant + jstOffset) / millisPerDay;
}

function dates(range: DayRange) {
  const from = jstDay(range.fromJst);
  const until = jstDay(range.untilJstExclusive);
  return from !== null && until !== null && from < until ? { from, until } : null;
}

function sameTarget(a: Target, b: Target): boolean {
  return a.key === b.key && a.dutyDateJst === b.dutyDateJst &&
    a.subject.organizationId === b.subject.organizationId && a.subject.employerId === b.subject.employerId &&
    a.subject.staffId === b.subject.staffId;
}

function matched<T>(fact: Bound<T>, anchor: Bound<ReadAnchor>): boolean {
  return fact.readSet === anchor.readSet && sameTarget(fact.target, anchor.target);
}

function validVersion(version: ResultVersion): boolean {
  return versionKeys.every(k => text(version[k]));
}

function copyVersion(version: ResultVersion): ResultVersion {
  const { input, calculation, rule, ruleContext, output, epoch } = version;
  return { input, calculation, rule, ruleContext, output, epoch };
}

function copyFinalized(snapshot: Finalized): Finalized {
  return { revision: snapshot.revision, version: copyVersion(snapshot.version), payment: snapshot.payment };
}

function preserves(snapshot: Finalized, mode: Mode): Result {
  return {
    kind: 'preserved-finalized',
    finalized: copyFinalized(snapshot),
    followUp: snapshot.payment === 'paid' && mode !== 'normal-stop' ? 'difference-review-only' : 'read-only',
  };
}

export function selectRehearsalRevision(input: RehearsalInput): Result {
  const { expected, feature, history, plan, candidate, intent } = input;
  const { target, readSet, value: anchor } = expected;
  const day = jstDay(target.dutyDateJst);
  if (day === null || ![target.key, readSet, target.subject.organizationId, target.subject.employerId, target.subject.staffId].every(text)) {
    return held('invalid-target');
  }
  if (intent !== 'comparison' && intent !== 'prospective') return held('invalid-target');
  if (!feature) return held('missing-fact');
  if (!matched(feature, expected)) return held('mixed-read-or-target');
  const { mode, epoch } = feature.value;
  if (!text(epoch) || epoch !== anchor.featureEpoch) return held('stale-state');
  if (mode !== 'comparison' && mode !== 'formal' && mode !== 'normal-stop') return held('state-blocked');
  if (history?.value?.status !== 'none' && history?.value?.status !== 'finalized') return held('history-unproved');
  if (!matched(history, expected)) return held('mixed-read-or-target');
  if (!text(anchor.historyCursor) || history.value.cursor !== anchor.historyCursor) return held('stale-history');

  const historical = history.value.status === 'finalized' ? history.value.snapshot : null;
  if (history.value.status === 'none' && 'snapshot' in history.value) return held('history-unproved');
  if (history.value.status === 'finalized' && (!historical || !text(historical.revision) ||
      !historical.version || !validVersion(historical.version) ||
      !['not-paid', 'paid', 'unverified'].includes(historical.payment))) return held('history-unproved');

  if (mode === 'normal-stop') return historical ? preserves(historical, mode) : held('state-blocked');
  if (intent === 'prospective' && mode !== 'formal') return held('comparison-only-mode');
  if (intent === 'prospective' && historical) return preserves(historical, mode);

  if (!plan) return held('plan-unproved');
  if (!matched(plan, expected)) return held('mixed-read-or-target');
  if (!text(anchor.planRevision) || plan.value.revision !== anchor.planRevision) return held('stale-plan');
  const effective = jstDay(plan.value.effectiveFromJst);
  if (effective === null) return held('plan-unproved');
  if (intent === 'prospective') {
    if (day < effective) return held('before-effective-date');
  } else {
    const window = dates(plan.value.comparisonWindow);
    if (!window) return held('plan-unproved');
    if (day < window.from || day >= window.until) return held('outside-comparison-window');
  }

  if (!candidate || !anchor.expectedCandidate) return held('source-unproved');
  if (!matched(candidate, expected)) return held('mixed-read-or-target');
  const now = candidate.value;
  const expectedCandidate = anchor.expectedCandidate;
  const expectedPurpose = intent === 'comparison' ? 'comparison' : 'prospective-rehearsal';
  if (!text(now.revision) || now.revision !== expectedCandidate.revision ||
      expectedCandidate.purpose !== expectedPurpose || now.purpose !== expectedCandidate.purpose ||
      !validVersion(now.version) || now.version.epoch !== epoch ||
      !versionKeys.every(k => now.version[k] === expectedCandidate.version[k])) return held('stale-candidate');
  // Different candidate IDs alone cannot protect a published output from replacement.
  if (historical && (now.revision === historical.revision || now.version.output === historical.version.output)) {
    return held('output-not-separate');
  }
  if (now.freshness.status !== 'complete') return held('dependency-unproved');
  if (!text(expectedCandidate.dependencyManifest) ||
      now.freshness.dependencyManifest !== expectedCandidate.dependencyManifest) return held('stale-dependency');

  const coverage = dates(now.freshness.coverage);
  const week = dates(anchor.applicableWeek);
  if (!coverage || !week || week.until - week.from !== 7 || day < week.from || day >= week.until ||
      coverage.from > week.from || coverage.until < week.until ||
      anchor.additionalWindows.some(window => {
        const required = dates(window);
        return !required || coverage.from > required.from || coverage.until < required.until;
      })) return held('incomplete-window');

  return {
    kind: intent === 'comparison' ? 'comparison-revision' : 'prospective-rehearsal-revision',
    candidateRevision: now.revision,
    version: copyVersion(now.version),
    retainedFinalized: historical ? copyFinalized(historical) : null,
    operationalCutover: 'not-assessed',
  };
}
