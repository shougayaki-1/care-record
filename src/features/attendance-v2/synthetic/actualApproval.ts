// #291 synthetic state machine only. A future adapter must do #285 authorization (also on replay),
// real concurrency control, notification and atomic audit before wiring an actual action.
type Candidate = Readonly<{
  revision: string;
  sourceRevisions: readonly string[];
  rulesRevision: string;
  confirmedSeconds: number;
  evidence: 'complete' | 'incomplete';
}>;
type CommandRef = Readonly<{ request: string; actor: string; expectedRevision: string }>;

export type SyntheticReviewCommand = CommandRef & (
  Readonly<{ action: 'propose_correction'; candidate: Candidate; reason: string }>
  | Readonly<{ action: 'reference_changed'; referenceRevision: string }>
  | Readonly<{ action: 'approve' }>
  | Readonly<{ action: 'remand'; reason: string }>
);

type EventRef = Readonly<{ request: string; actor: string; signature: string }>;
export type SyntheticApprovalEvent =
  | Readonly<{ kind: 'submitted'; candidate: Candidate; supersedes: null }>
  | (EventRef & Readonly<{ kind: 'submitted'; candidate: Candidate; supersedes: string; reason: string }>)
  | (EventRef & Readonly<{ kind: 'approved'; revision: string; rulesRevision: string }>)
  | (EventRef & Readonly<{ kind: 'remanded'; revision: string; reason: string }>)
  | (EventRef & Readonly<{ kind: 'reference_changed'; revision: string; referenceRevision: string }>);

type History = readonly SyntheticApprovalEvent[];
type Result = Readonly<{ status: 'applied' | 'replayed' | 'changed' | 'request_conflict' | 'invalid' | 'incomplete' | 'not_pending'; history: History }>;

function snapshot(candidate: Candidate): Candidate {
  return {
    revision: candidate.revision, sourceRevisions: [...candidate.sourceRevisions], rulesRevision: candidate.rulesRevision,
    confirmedSeconds: candidate.confirmedSeconds, evidence: candidate.evidence,
  };
}

function validCandidate(candidate: Candidate): boolean {
  return !!candidate.revision.trim() && !!candidate.rulesRevision.trim()
    && candidate.sourceRevisions.length > 0 && candidate.sourceRevisions.every(revision => !!revision.trim())
    && Number.isSafeInteger(candidate.confirmedSeconds) && candidate.confirmedSeconds >= 0
    && (candidate.evidence === 'complete' || candidate.evidence === 'incomplete');
}

function buildSignature(command: SyntheticReviewCommand): string {
  const payload = ('candidate' in command ? [snapshot(command.candidate), command.reason.trim()]
    : 'reason' in command ? [command.reason.trim()]
    : 'referenceRevision' in command ? [command.referenceRevision] : []);
  // This compares fixture values; it is not a signing or persistence format.
  return JSON.stringify([command.actor, command.expectedRevision, command.action, ...payload]);
}

export function createSyntheticApprovalHistory(candidate: Candidate): History {
  if (!validCandidate(candidate)) throw new Error('invalid synthetic candidate');
  return [{ kind: 'submitted', candidate: snapshot(candidate), supersedes: null }];
}

export function applySyntheticReview(history: History, command: SyntheticReviewCommand): Result {
  if (!command.request.trim() || !command.actor.trim() || !command.expectedRevision.trim()) return { status: 'invalid', history };
  const signature = buildSignature(command);
  const prior = history.find(event => 'request' in event && event.request === command.request);
  if (prior && 'signature' in prior) return { status: prior.signature === signature ? 'replayed' : 'request_conflict', history };

  const latestIndex = history.findLastIndex(event => event.kind === 'submitted');
  const latest = history[latestIndex];
  if (!latest || latest.kind !== 'submitted') return { status: 'invalid', history };
  const revision = latest.candidate.revision;
  if (command.expectedRevision !== revision) return { status: 'changed', history };
  const alreadyReviewed = history.slice(latestIndex + 1).some(event => event.kind === 'approved' || event.kind === 'remanded');
  const meta = { request: command.request, actor: command.actor, signature };
  let event: SyntheticApprovalEvent;
  switch (command.action) {
    case 'propose_correction':
      if (!validCandidate(command.candidate) || !command.reason.trim()
        || history.some(old => old.kind === 'submitted' && old.candidate.revision === command.candidate.revision)) {
        return { status: 'invalid', history };
      }
      event = { ...meta, kind: 'submitted', candidate: snapshot(command.candidate), supersedes: revision, reason: command.reason.trim() };
      break;
    case 'reference_changed':
      if (!command.referenceRevision.trim()) return { status: 'invalid', history };
      // The caller must establish that the change has no actual-work impact (#290).
      event = { ...meta, kind: 'reference_changed', revision, referenceRevision: command.referenceRevision };
      break;
    case 'approve':
      if (alreadyReviewed) return { status: 'not_pending', history };
      if (latest.candidate.evidence !== 'complete') return { status: 'incomplete', history };
      event = { ...meta, kind: 'approved', revision, rulesRevision: latest.candidate.rulesRevision };
      break;
    case 'remand':
      if (alreadyReviewed) return { status: 'not_pending', history };
      if (!command.reason.trim()) return { status: 'invalid', history };
      event = { ...meta, kind: 'remanded', revision, reason: command.reason.trim() };
      break;
    default:
      return { status: 'invalid', history };
  }
  return { status: 'applied', history: [...history, event] };
}
