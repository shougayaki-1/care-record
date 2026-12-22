import { describe, expect, it, vi } from 'vitest';

import { planVisitGapReview } from './planVisitGapReview';
import { readVisitGapExceptionQueue, type VisitGapQueueCurrent, type VisitGapQueueSelection,
  type VisitGapQueueSnapshot } from './readVisitGapExceptionQueue';

const scope = { tenantId: 'private-fixture-tenant', organizationId: 'private-fixture-office',
  employerId: 'private-fixture-employer', staffId: 'private-fixture-staff' };
const selection: VisitGapQueueSelection = {
  scope, exceptionScopeKey: 'private-fixture-queue',
  read: { actorKey: 'private-fixture-actor', scopeKey: 'private-fixture-scope', capability: 'view-own',
    projection: 'comparison', channel: 'web' },
};
const current: VisitGapQueueCurrent = {
  selection,
  access: { selection: selection.read, mode: 'comparison', modeVersion: 4, resultVersion: 5,
    actor: { active: true, officeMembership: true, grants: ['view-own'] },
    target: { tenantMatches: true, sameOffice: true, isSelf: true } },
  grantVersion: 8, sourceRevision: 'source-v5', templateRevision: 'template-v2', queueRevision: 'queue-v3',
};

const previous = { scope, id: 'private-fixture-previous', revision: 'p3', source: 'confirmed_visit_interval' as const,
  startSecond: Date.parse('2028-02-29T08:00:00+09:00') / 1_000,
  endSecond: Date.parse('2028-02-29T09:00:00+09:00') / 1_000 };
const next = { ...previous, id: 'private-fixture-next', revision: 'n4',
  startSecond: previous.endSecond + 1200, endSecond: previous.endSecond + 4800 };
const candidate: VisitGapQueueSnapshot['candidates'][number] = {
  expected: { scope, exceptionScopeKey: selection.exceptionScopeKey, previous, next,
    readRevision: current.sourceRevision, templateRevision: current.templateRevision,
    observationRevision: 'internal-v5', observationGeneration: 5, dueSecond: null, priority: 'routine' },
  observed: { scope, readRevision: current.sourceRevision, previous, next, gapEvidence: 'complete_unconfirmed' },
  templates: { scope, revision: current.templateRevision,
    categories: [{ id: 'private-fixture-travel', revision: 'private-fixture-rule', category: 'travel', active: true }],
    shortGapPolicy: { maxSeconds: 1200, travelTemplateId: 'private-fixture-travel' } },
};
const snapshot: VisitGapQueueSnapshot = {
  selection, sourceRevision: current.sourceRevision, templateRevision: current.templateRevision,
  queueRevision: current.queueRevision, completeness: 'verified_current_scope', persisted: [], candidates: [candidate, candidate],
};
const unavailable = { status: 'unavailable' };

describe('self comparison read entry for attendance gap exceptions', () => {
  it('rejects OFF, cross-scope and non-self access before reading any candidate', async () => {
    const readSnapshot = vi.fn().mockResolvedValue(snapshot);
    await expect(readVisitGapExceptionQueue(selection)).resolves.toStrictEqual(unavailable);
    for (const fact of [
      { ...current, grantVersion: 0 },
      { ...current, access: { ...current.access, mode: 'off' as const } },
      { ...current, access: { ...current.access, mode: 'formal' as const } },
      { ...current, access: { ...current.access, target: { ...current.access.target, isSelf: false } } },
      { ...current, selection: { ...selection, scope: { ...scope, staffId: 'another-staff' } } },
    ]) {
      await expect(readVisitGapExceptionQueue(selection, { readCurrent: async () => fact, readSnapshot }))
        .resolves.toStrictEqual(unavailable);
    }
    expect(readSnapshot).not.toHaveBeenCalled();
  });

  it('actually classifies and deduplicates the known gap, preserving seen independently of resolved', async () => {
    const planned = planVisitGapReview({ ...candidate, enabled: true });
    if (planned.status !== 'review-required') throw new Error('no candidate');
    const checked = await readVisitGapExceptionQueue(selection, {
      readCurrent: async () => current,
      readSnapshot: async () => ({ ...snapshot, persisted: [
        { ...planned.exception, seen: true, resolved: false, supersededRevisions: [] },
      ] }),
    });
    expect(checked).toStrictEqual({ status: 'available', items: [{ key: 'gap-0',
      startSecond: previous.endSecond, endSecond: next.startSecond,
      priority: 'routine', dueSecond: null, seen: true, resolved: false, proposal: 'travel-candidate' }] });
    expect(JSON.stringify(checked)).not.toMatch(/private-fixture|internal-v5|queue-v3/);
  });

  it('explicit verified empty alone becomes zero items; unknown, cross-staff or duplicate stale data is unavailable', async () => {
    const readCurrent = async () => current;
    await expect(readVisitGapExceptionQueue(selection, {
      readCurrent, readSnapshot: async () => ({ ...snapshot, candidates: [] }),
    })).resolves.toStrictEqual({ status: 'available', items: [] });
    for (const corrupt of [
      { ...snapshot, completeness: 'unknown' as const, candidates: [] },
      { ...snapshot, queueRevision: 'stale' },
      { ...snapshot, candidates: [candidate, { ...candidate, expected: {
        ...candidate.expected, observationRevision: 'other', observationGeneration: 6,
      } }] },
      { ...snapshot, candidates: [{ ...candidate, expected: {
        ...candidate.expected, scope: { ...scope, staffId: 'another-staff' },
      } }] },
    ]) {
      await expect(readVisitGapExceptionQueue(selection, { readCurrent, readSnapshot: async () => corrupt }))
        .resolves.toStrictEqual(unavailable);
    }
  });

  it('never treats an unreconciled still-open persisted cause as an empty comparison', async () => {
    const planned = planVisitGapReview({ ...candidate, enabled: true });
    if (planned.status !== 'review-required') throw new Error('no candidate');
    const existing = { ...planned.exception, seen: true, resolved: false, supersededRevisions: [] };
    const readCurrent = async () => current;
    await expect(readVisitGapExceptionQueue(selection, {
      readCurrent, readSnapshot: async () => ({ ...snapshot, persisted: [existing], candidates: [] }),
    })).resolves.toStrictEqual(unavailable);
    await expect(readVisitGapExceptionQueue(selection, {
      readCurrent, readSnapshot: async () => ({ ...snapshot, persisted: [{ ...existing, resolved: true }], candidates: [] }),
    })).resolves.toStrictEqual({ status: 'available', items: [] });
  });

  it('discards the queue after revocation, regrant ABA or changed candidate-generation pins', async () => {
    for (const latest of [
      { ...current, grantVersion: 9 },
      { ...current, queueRevision: 'advanced' },
      { ...current, access: { ...current.access, modeVersion: 20 } },
      { ...current, access: { ...current.access, actor: { ...current.access.actor, active: false } } },
    ]) {
      const readCurrent = vi.fn().mockResolvedValueOnce(current).mockResolvedValue(latest);
      await expect(readVisitGapExceptionQueue(selection, { readCurrent, readSnapshot: async () => snapshot }))
        .resolves.toStrictEqual(unavailable);
      expect(readCurrent).toHaveBeenCalledTimes(2);
    }
  });
});
