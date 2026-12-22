import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readOwnVisitGapMonthComparison, type OwnVisitGapMonthRepository } from './readOwnVisitGapMonthComparison';
import type { VisitGapQueueSnapshot } from './readVisitGapExceptionQueue';

const admission = vi.hoisted(() => vi.fn());
vi.mock('../access/selfReadContext', () => ({ readAttendanceV2SelfContext: admission }));

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const scope = { tenantId: 'private-tenant', organizationId: uuid(1), employerId: 'private-employer', staffId: uuid(2) };
const actorId = uuid(3);
const request = { organizationId: scope.organizationId, monthJst: '2028-02' };
const currentAdmission = { status: 'available-context', organizationId: scope.organizationId, projection: 'comparison',
  mode: 'comparison', actorId, staffId: scope.staffId, modeVersion: 6, grantVersion: 9 };
const at = (time: string) => Date.parse(time + '+09:00') / 1_000;
const unavailable = { status: 'unavailable' };
type CurrentReader = OwnVisitGapMonthRepository['readCurrent'];
type Current = NonNullable<Awaited<ReturnType<CurrentReader>>>;
type SnapshotReader = OwnVisitGapMonthRepository['readScoped'];

const buildCurrent = (self: Parameters<CurrentReader>[0]): Current => ({
  self, scope, scopeKey: 'private-scope', exceptionScopeKey: 'private-month-queue',
  sourceRevision: 'private-source-r1', templateRevision: 'private-template-r2',
  queueRevision: 'private-queue-r3', resultVersion: 4,
});

const previousSeconds = at('2028-02-29T09:00:00');
function snapshot(...[self, expected]: Parameters<SnapshotReader>) {
  const startSecond = previousSeconds - 3600;
  const visit = { startSecond, endSecond: previousSeconds, scope,
    source: 'confirmed_visit_interval' as const, id: 'private-previous', revision: 'private-visit-r9' };
  const next = { ...visit, startSecond: previousSeconds + 1200, endSecond: previousSeconds + 4800, id: 'private-next' };
  const templates = { scope, revision: expected.templateRevision, categories: [{
    id: 'private-travel-template', revision: 'private-rule-r2', active: true, category: 'travel' as const,
  }], shortGapPolicy: { maxSeconds: 1200, travelTemplateId: 'private-travel-template' } };
  const data: VisitGapQueueSnapshot = {
    selection: expected.selection, sourceRevision: expected.sourceRevision,
    templateRevision: expected.templateRevision, queueRevision: expected.queueRevision,
    completeness: 'verified_current_scope', persisted: [], candidates: [{
      expected: { scope, exceptionScopeKey: expected.selection.exceptionScopeKey,
        readRevision: expected.sourceRevision, templateRevision: expected.templateRevision, previous: visit, next,
        observationRevision: 'private-observation', observationGeneration: 1, dueSecond: null, priority: 'routine' },
      observed: { scope, readRevision: expected.sourceRevision, previous: visit, next, gapEvidence: 'complete_unconfirmed' },
      templates,
    }],
  };
  return { self, snapshot: data };
}

function repository(overrides?: Partial<OwnVisitGapMonthRepository>) {
  const readCurrent = vi.fn<CurrentReader>(overrides?.readCurrent ?? (async self => buildCurrent(self)));
  const readScoped = vi.fn<SnapshotReader>(overrides?.readScoped ?? (async (...args) => snapshot(...args)));
  return { readCurrent, readScoped };
}

beforeEach(() => { admission.mockReset().mockResolvedValue(currentAdmission); });

describe('self-only server adapter for the separate visit-gap comparison', () => {
  it('takes no caller identities, pins a leap month in JST, projects a candidate and rechecks independently', async () => {
    const store = repository();
    const result = await readOwnVisitGapMonthComparison(request, store);
    expect(result).toStrictEqual({ status: 'available', items: [{
      key: 'gap-0', startSecond: previousSeconds, endSecond: previousSeconds + 1200,
      proposal: 'travel-candidate', priority: 'routine', dueSecond: null, seen: false, resolved: false,
    }] });
    expect(JSON.stringify(result)).not.toMatch(/private-|00000000/);
    expect(admission.mock.calls).toStrictEqual(Array.from({ length: 2 }, () => [{
      organizationId: request.organizationId, projection: 'comparison',
    }]));
    expect(store.readCurrent).toHaveBeenCalledTimes(2);
    expect(store.readScoped).toHaveBeenCalledTimes(1);
    expect(store.readScoped.mock.calls[0][0]).toStrictEqual({
      ...request, actorId, staffId: scope.staffId, modeVersion: 6, grantVersion: 9,
      fromSecond: at('2028-02-01T00:00:00'), untilSecond: at('2028-03-01T00:00:00'),
    });
  });

  it('rejects missing provider, injection, wrong permission and unmapped employer without reading source rows', async () => {
    const store = repository({ readCurrent: async self => ({ ...buildCurrent(self), scope: { ...scope, employerId: '' } }) });
    await expect(readOwnVisitGapMonthComparison(request)).resolves.toStrictEqual(unavailable);
    await expect(readOwnVisitGapMonthComparison({ ...request, monthJst: '2028-13' }, store)).resolves.toStrictEqual(unavailable);
    const extra = { ...request, staffId: uuid(7) };
    await expect(readOwnVisitGapMonthComparison(extra, store)).resolves.toStrictEqual(unavailable);
    expect(admission).not.toHaveBeenCalled();
    admission.mockResolvedValueOnce({ ...currentAdmission, mode: 'formal' }).mockResolvedValueOnce(unavailable);
    await expect(readOwnVisitGapMonthComparison(request, store)).resolves.toStrictEqual(unavailable);
    await expect(readOwnVisitGapMonthComparison(request, store)).resolves.toStrictEqual(unavailable);
    expect(store.readCurrent).not.toHaveBeenCalled();
    await expect(readOwnVisitGapMonthComparison(request, store)).resolves.toStrictEqual(unavailable);
    expect(store.readScoped).not.toHaveBeenCalled();
  });

  it('requires exact provider self/scope and rechecks the effective epoch; no private reason returns on revocation', async () => {
    const forged = repository({ readCurrent: async self => ({ ...buildCurrent(self),
      self: { ...self, monthJst: '2028-01' } }) });
    await expect(readOwnVisitGapMonthComparison(request, forged)).resolves.toStrictEqual(unavailable);
    expect(forged.readScoped).not.toHaveBeenCalled();
    const store = repository();
    for (const after of [unavailable, { ...currentAdmission, modeVersion: 7 }, { ...currentAdmission, grantVersion: 10 },
      { ...currentAdmission, staffId: uuid(7) }]) {
      admission.mockResolvedValueOnce(currentAdmission).mockResolvedValueOnce(after);
      await expect(readOwnVisitGapMonthComparison(request, store)).resolves.toStrictEqual(unavailable);
    }
    const changedQueue = repository();
    changedQueue.readCurrent.mockImplementationOnce(async self => buildCurrent(self))
      .mockImplementationOnce(async self => ({ ...buildCurrent(self), queueRevision: 'changed' }));
    await expect(readOwnVisitGapMonthComparison(request, changedQueue)).resolves.toStrictEqual(unavailable);
  });

  it('keeps unavailable distinct from complete empty and rejects a cross-month data read', async () => {
    const trustedEmpty = repository({ async readScoped(...args) {
      const bundle = snapshot(...args);
      return { ...bundle, snapshot: { ...bundle.snapshot, candidates: [] } };
    } });
    await expect(readOwnVisitGapMonthComparison(request, trustedEmpty)).resolves.toStrictEqual({ status: 'available', items: [] });
    const unknown = repository({ async readScoped(...args) {
      const bundle = snapshot(...args);
      return { ...bundle, snapshot: { ...bundle.snapshot, completeness: 'unknown', candidates: [] } };
    } });
    await expect(readOwnVisitGapMonthComparison(request, unknown)).resolves.toStrictEqual(unavailable);
    const crossMonth = repository({ async readScoped(...args) {
      const bundle = snapshot(...args);
      const candidate = bundle.snapshot.candidates[0];
      return { ...bundle, snapshot: { ...bundle.snapshot, candidates: [{
        ...candidate, observed: { ...candidate.observed!, next: {
          ...candidate.observed!.next, endSecond: at('2028-03-01T00:00:01'),
        } },
      }] } };
    } });
    await expect(readOwnVisitGapMonthComparison(request, crossMonth)).resolves.toStrictEqual(unavailable);
  });
});
