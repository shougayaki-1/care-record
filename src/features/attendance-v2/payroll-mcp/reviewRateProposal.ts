import 'server-only';
import { reviewPolicyDiff, type PolicyReviewSnapshot, type ReviewedPolicyProposal } from '@/lib/attendance/policy-review/reviewPolicyDiff';
import { evaluateAttendanceAccess, type ResolvedAttendanceAccess } from '../access/accessPolicy';
import { isAttendanceV2RuntimePermitted } from '../access/runtimeSwitch';
import { evaluateAttendanceMcpConsent, type AttendanceMcpConsentInput } from './attendanceMcpConsent';

type Authority = Pick<ResolvedAttendanceAccess, 'actor' | 'target' | 'mode' | 'modeVersion' | 'resultVersion'>
  & Pick<AttendanceMcpConsentInput, 'requestedBinding' | 'consent' | 'capabilityEnabled'>
  & Readonly<{ workspace: string; documentId: string; documentVersion: string }>;

// One trusted read of the approved clause catalog and office settings. No
// model-supplied scope, command text or mutation callback is accepted here.
export function reviewRateProposal(authority: Authority, snapshot: PolicyReviewSnapshot,
  proposal: ReviewedPolicyProposal, syntheticHours: number) {
  const unavailable = { state: 'unavailable' } as const;
  if (!isAttendanceV2RuntimePermitted() || snapshot.scope.level !== 'office'
    || authority.requestedBinding.office !== snapshot.scope.scopeId || authority.workspace !== snapshot.scope.workspaceId
    || proposal.documentId !== authority.documentId || proposal.documentVersion !== authority.documentVersion
    || !Number.isSafeInteger(syntheticHours) || syntheticHours < 0) return unavailable;
  for (const operation of ['draft', 'simulate'] as const) {
    const gate = evaluateAttendanceAccess({ ...authority, channel: 'mcp',
      capability: operation === 'draft' ? 'configure' : 'simulate', stage: { phase: 'admit' } });
    if (gate.sharedGate !== 'passes' || !evaluateAttendanceMcpConsent({ ...authority,
      operation, disclosure: 'non-personal-settings', sharedGate: gate.sharedGate }).permittedByMcpConsent) return unavailable;
  }
  const fields = snapshot.fields.filter(f => f.key === 'hourly' && f.type.kind === 'number' && f.type.canonicalUnit === 'yen');
  if (fields.length !== 1 || proposal.entries.some(e => e.key !== 'hourly')) return unavailable;
  const current = { ...snapshot, fields };
  const initial = reviewPolicyDiff(current, proposal);
  const stale = initial.kind === 'held' && initial.reason === 'stale-settings';
  const review = stale ? reviewPolicyDiff(current, { ...proposal, expectedSettingsVersion: current.settingsVersion }) : initial;
  if (review.kind === 'held') return unavailable;
  const diff = review.rows[0]?.difference;
  if (review.kind === 'needs-clarification' || !diff || !('candidate' in diff))
    return { state: 'clarify', review, apply: false } as const;
  const rate = diff.candidate;
  if (typeof rate !== 'number' || !Number.isSafeInteger(rate) || rate < 0
    || !Number.isSafeInteger(rate * syntheticHours)) return unavailable;
  return { state: stale ? 'reconfirm' : 'preview', review, apply: false,
    trialYen: rate * syntheticHours } as const;
}
