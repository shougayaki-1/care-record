import { describe, expect, it } from 'vitest';

import { applySyntheticException } from '../synthetic/exceptionReview';
import { planVisitGapReview, type VisitGapReviewInput } from './planVisitGapReview';

const at = (jst: string) => Date.parse(jst + ':00+09:00') / 1_000;
const scope = { tenantId: 'tenant-example', organizationId: 'office-example',
  employerId: 'employer-example', staffId: 'worker-example' };
const previous = { id: 'visit-prior', revision: 'p-r1', scope, source: 'confirmed_visit_interval' as const,
  startSecond: at('2028-01-03T08:00'), endSecond: at('2028-01-03T09:00') };
const next = { id: 'visit-next', revision: 'n-r1', scope, source: 'confirmed_visit_interval' as const,
  startSecond: at('2028-01-03T09:20'), endSecond: at('2028-01-03T10:20') };
const expected = { scope, exceptionScopeKey: 'exact-office-worker', readRevision: 'read-3', templateRevision: 'template-3',
  previous: { id: previous.id, revision: previous.revision }, next: { id: next.id, revision: next.revision },
  observationRevision: 'obs-1', observationGeneration: 1, dueSecond: null, priority: 'routine' as const };
const observed = { scope, readRevision: 'read-3', previous, next, gapEvidence: 'complete_unconfirmed' as const };
const templates = {
  scope, revision: 'template-3',
  categories: [
    { id: 'configured-travel', revision: 't1', category: 'travel' as const, active: true },
    { id: 'configured-standby', revision: 's1', category: 'standby' as const, active: true },
    { id: 'configured-break', revision: 'b1', category: 'break' as const, active: true },
  ],
  shortGapPolicy: { maxSeconds: 20 * 60, travelTemplateId: 'configured-travel' },
} satisfies NonNullable<VisitGapReviewInput['templates']>;
const input = { enabled: true, expected, observed, templates } satisfies VisitGapReviewInput;

describe('visit-gap exception candidate planning', () => {
  it('defaults OFF, without inspecting sources, rule or proposed partitions', () => {
    expect(planVisitGapReview({
      get expected(): never { throw new Error('unexpected'); },
      get observed(): never { throw new Error('unexpected'); },
      get templates(): never { throw new Error('unexpected'); },
    })).toStrictEqual({ status: 'disabled' });
  });

  it('proposes travel for 20 minutes, keeps 90 minutes and missing policy unresolved', () => {
    const twenty = planVisitGapReview(input);
    expect(twenty).toMatchObject({
      status: 'review-required',
      gap: { startSecond: previous.endSecond, endSecond: next.startSecond },
      proposal: { kind: 'travel-candidate', segments: [{
        startSecond: previous.endSecond, endSecond: next.startSecond,
        templateId: 'configured-travel', category: 'travel',
      }] },
      exception: { kind: 'unconfirmed_interval', owner: 'reviewer' },
    });
    const ninety = planVisitGapReview({ ...input, observed: { ...observed, next: {
      ...next, startSecond: at('2028-01-03T10:30'), endSecond: at('2028-01-03T11:30'),
    } } });
    expect(ninety).toMatchObject({ status: 'review-required', proposal: { kind: 'unclassified', reason: 'outside-candidate-policy' } });
    expect(planVisitGapReview({ ...input, templates: { ...templates, shortGapPolicy: null } }))
      .toMatchObject({ status: 'review-required', proposal: { kind: 'unclassified', reason: 'no-candidate-policy' } });
  });

  it('does not auto-classify a gap spanning JST midnight even when the configured duration matches', () => {
    const result = planVisitGapReview({ ...input, observed: { ...observed,
      previous: { ...previous, startSecond: at('2028-01-03T22:30'), endSecond: at('2028-01-03T23:50') },
      next: { ...next, startSecond: at('2028-01-04T00:10'), endSecond: at('2028-01-04T01:00') },
    } });
    expect(result).toMatchObject({ status: 'review-required', proposal: { kind: 'unclassified', reason: 'outside-candidate-policy' } });
  });

  it('holds partial, unconfirmed, stale, wrong-scope and overlapping visits without inventing a gap', () => {
    for (const failed of [
      { ...observed, gapEvidence: 'incomplete' as const },
      { ...observed, previous: { ...previous, source: 'estimate' as const } },
      { ...observed, next: { ...next, revision: 'new-unsupported-revision' } },
      { ...observed, next: { ...next, startSecond: previous.endSecond - 1 } },
    ]) {
      expect(planVisitGapReview({ ...input, observed: failed })).toStrictEqual({ status: 'held', reason: 'source-unproved' });
    }
    expect(planVisitGapReview({ ...input, observed: {
      ...observed, previous: { ...previous, scope: { ...scope, staffId: 'another-worker' } },
    } })).toStrictEqual({ status: 'held', reason: 'scope-mismatch' });
  });

  it('requires exact current template version, active IDs and unambiguous policy', () => {
    for (const invalid of [
      { ...templates, revision: 'old' },
      { ...templates, categories: [...templates.categories, templates.categories[0]] },
      { ...templates, shortGapPolicy: { maxSeconds: 20 * 60, travelTemplateId: 'configured-break' } },
    ]) {
      expect(planVisitGapReview({ ...input, templates: invalid })).toStrictEqual({ status: 'held', reason: 'templates-unproved' });
    }
  });

  it('accepts only a review proposal for a complete version-bound travel/standby/break partition', () => {
    const startSecond = previous.endSecond, endSecond = next.startSecond;
    const segments = [
      { startSecond, endSecond: startSecond + 300, templateId: 'configured-travel', templateRevision: 't1' },
      { startSecond: startSecond + 300, endSecond: endSecond - 180, templateId: 'configured-standby', templateRevision: 's1' },
      { startSecond: endSecond - 180, endSecond, templateId: 'configured-break', templateRevision: 'b1' },
    ];
    const manualProposal = { observationRevision: 'obs-1', templateRevision: 'template-3', segments };
    expect(planVisitGapReview({ ...input, manualProposal })).toMatchObject({
      status: 'review-required',
      proposal: { kind: 'manual-candidate',
        segments: [{ category: 'travel' }, { category: 'standby' }, { category: 'break' }] },
    });
    for (const invalid of [
      { ...manualProposal, observationRevision: 'stale' },
      { ...manualProposal, segments: segments.slice(0, 2) },
      { ...manualProposal, segments: [segments[0], { ...segments[1], startSecond: startSecond + 299 }, segments[2]] },
      { ...manualProposal, segments: [segments[0], { ...segments[1], templateRevision: 'old' }, segments[2]] },
    ]) {
      expect(planVisitGapReview({ ...input, manualProposal: invalid })).toStrictEqual({ status: 'held', reason: 'proposal-invalid' });
    }
  });

  it('deduplicates the same cause through the existing exception reducer without marking it seen or resolved', () => {
    const plan = planVisitGapReview(input);
    if (plan.status !== 'review-required') throw new Error('expected a review candidate');
    const command = { action: 'observe', expectedPreviousRevision: null, observation: plan.exception } as const;
    const first = applySyntheticException([], command);
    expect(first).toMatchObject({ status: 'applied', entries: [{ seen: false, resolved: false }] });
    expect(applySyntheticException(first.entries, command)).toMatchObject({ status: 'unchanged', entries: first.entries });
    const later = planVisitGapReview({ ...input, expected: { ...expected,
      observationRevision: 'obs-2', observationGeneration: 2, priority: 'urgent' },
    });
    expect(later).toMatchObject({ status: 'review-required', exception: { cause: plan.exception.cause, priority: 'urgent' } });
  });

  it('does not reopen an already-classified or zero-length gap', () => {
    expect(planVisitGapReview({ ...input, observed: { ...observed, gapEvidence: 'already_classified' } }))
      .toStrictEqual({ status: 'not-an-unconfirmed-gap' });
    expect(planVisitGapReview({ ...input, observed: { ...observed, next: { ...next, startSecond: previous.endSecond } } }))
      .toStrictEqual({ status: 'not-an-unconfirmed-gap' });
  });
});
