import { describe, expect, it } from 'vitest';
import {
  applySyntheticReview, createSyntheticApprovalHistory, type SyntheticApprovalEvent, type SyntheticReviewCommand,
} from './actualApproval';

const original = { revision: 'actual-v1', sourceRevisions: ['clock-v1'], rulesRevision: 'rules-v1',
  confirmedSeconds: 30_600, evidence: 'complete' } as const;
const initial = () => createSyntheticApprovalHistory(original);
const approve = { request: 'approve-1', actor: 'synthetic-reviewer', expectedRevision: 'actual-v1', action: 'approve' } as const;
const candidate = { ...original, revision: 'actual-v2', confirmedSeconds: 32_400, sourceRevisions: ['clock-v1', 'correction-v1'] } as const;
const propose = { request: 'edit-1', actor: 'synthetic-worker', expectedRevision: 'actual-v1', action: 'propose_correction',
  reason: 'confirmed shift end', candidate } as const;

function accepted(previous: ReturnType<typeof initial>, command: SyntheticReviewCommand) {
  const next = applySyntheticReview(previous, command);
  expect(next.status).toBe('applied');
  return next.history;
}

const current = (history: readonly SyntheticApprovalEvent[]) => history.filter(event => event.kind === 'submitted').at(-1);

describe('synthetic attendance corrections and review (#291)', () => {
  it.each([32_400, 25_200])('reflects an increase or decrease in the newest provisional version %s', confirmedSeconds => {
    const before = initial();
    const approved = accepted(before, approve);
    const amended = accepted(approved, { ...propose, candidate: { ...candidate, confirmedSeconds } });
    expect(current(amended)).toMatchObject({ candidate: { revision: 'actual-v2', confirmedSeconds }, supersedes: 'actual-v1' });
    expect(amended).toContainEqual(expect.objectContaining({ kind: 'approved', revision: 'actual-v1' }));
    expect(approved).toHaveLength(2);
    expect(before).toHaveLength(1);
    expect(current(before)).toMatchObject({ candidate: original });
  });

  it('approves only the exact current complete candidate and does not add a new duration', () => {
    const amended = accepted(initial(), propose);
    expect(applySyntheticReview(amended, approve).status).toBe('changed');
    const reviewed = accepted(amended, { ...approve, expectedRevision: 'actual-v2' });
    expect(current(reviewed)).toMatchObject({ candidate });
    expect(reviewed.at(-1)).toMatchObject({ kind: 'approved', revision: 'actual-v2', rulesRevision: 'rules-v1' });
    const incomplete = createSyntheticApprovalHistory({ ...original, evidence: 'incomplete' });
    expect(applySyntheticReview(incomplete, approve).status).toBe('incomplete');
  });

  it('requires a reason for correction and remand and a new revision for resubmission', () => {
    const before = initial();
    expect(applySyntheticReview(before, { ...propose, reason: ' ' }).status).toBe('invalid');
    const remand = { ...approve, request: 'remand-1', action: 'remand', reason: ' please check timing ' } as const;
    const remanded = accepted(before, remand);
    expect(remanded.at(-1)).toMatchObject({ kind: 'remanded', reason: 'please check timing' });
    expect(applySyntheticReview(remanded, approve).status).toBe('not_pending');
    expect(applySyntheticReview(remanded, { ...propose, candidate: original }).status).toBe('invalid');
    const resubmitted = accepted(remanded, propose);
    expect(accepted(resubmitted, { ...approve, expectedRevision: 'actual-v2' }).at(-1)).toMatchObject({ kind: 'approved' });
  });

  it('leaves approval in place on a known reference-only change, but equal duration is not evidence of no impact', () => {
    const reviewed = accepted(initial(), approve);
    const reference = accepted(reviewed, { ...approve, action: 'reference_changed', request: 'ref-1', referenceRevision: 'note-v2' });
    expect(current(reference)).toMatchObject({ candidate: original });
    expect(reference.at(-1)).toMatchObject({ kind: 'reference_changed', revision: 'actual-v1', referenceRevision: 'note-v2' });
    const sameQuantityNewSource = accepted(reference, { ...propose, candidate: { ...candidate, confirmedSeconds: original.confirmedSeconds } });
    expect(applySyntheticReview(sameQuantityNewSource, { ...approve, request: 'approve-2' }).status).toBe('changed');
    expect(current(sameQuantityNewSource)).toMatchObject({ candidate: { revision: 'actual-v2' } });
  });

  it('replays the same request without new events and refuses reuse for a different actor or patch', () => {
    const completed = accepted(initial(), approve);
    expect(applySyntheticReview(completed, approve)).toEqual({ status: 'replayed', history: completed });
    expect(applySyntheticReview(completed, { ...approve, actor: 'other-reviewer' }).status).toBe('request_conflict');
    const amended = accepted(completed, propose);
    expect(applySyntheticReview(amended, { ...propose, candidate: { ...candidate, confirmedSeconds: 1 } }).status).toBe('request_conflict');
    expect(applySyntheticReview(amended, approve).status).toBe('replayed');
  });

  it('snapshots supplied source revision arrays without sharing mutable input and rejects empty evidence', () => {
    const sourceRevisions = ['q1'];
    const history = createSyntheticApprovalHistory({ ...original, sourceRevisions });
    sourceRevisions.push('q2');
    expect(current(history)).toMatchObject({ candidate: { sourceRevisions: ['q1'] } });
    expect(() => createSyntheticApprovalHistory({ ...original, sourceRevisions: [] })).toThrow('invalid synthetic candidate');
  });
});
