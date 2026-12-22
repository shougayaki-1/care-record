import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readOwnVisitGapMonthComparison, type OwnVisitGapMonthRepository } from './readOwnVisitGapMonthComparison';
import type { VisitGapQueueSnapshot } from './readVisitGapExceptionQueue';

const { admission, enabled } = vi.hoisted(() => ({ admission: vi.fn(), enabled: vi.fn() }));
vi.mock('../access/selfReadContext', () => ({ readAttendanceV2SelfContext: admission }));
vi.mock('../access/runtimeSwitch', () => ({ isAttendanceV2RuntimePermitted: enabled }));

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const scope = { tenantId: 'private-tenant', organizationId: uuid(1), employerId: uuid(4), staffId: uuid(2) };
const actorId = uuid(3);
const legacyStaffId = uuid(5);
const identity = { organizationId: scope.organizationId, employerId: scope.employerId, staffId: scope.staffId,
  actorId, legacyStaffId, employmentContractId: uuid(6), assignmentId: uuid(7), authorizationDate: '2028-03-01',
  effectiveFrom: '2028-02-01', effectiveUntilExclusive: '2028-03-01',
  employerVersion: 32, staffVersion: 33, employmentVersion: 38, assignmentVersion: 44,
  actorAccountVersion: 780, actorAuthorityVersion: 3, incidentVersion: null };
const request = { organizationId: scope.organizationId, monthJst: '2028-02' };
const currentAdmission = { status: 'available-context', organizationId: scope.organizationId, projection: 'comparison',
  mode: 'comparison', actorId, staffId: legacyStaffId, modeVersion: 6, grantVersion: 9 };
const at = (time: string) => Date.parse(time + '+09:00') / 1_000;
const unavailable = { status: 'unavailable' };
type CurrentReader = OwnVisitGapMonthRepository['readCurrent'];
type Current = NonNullable<Awaited<ReturnType<CurrentReader>>>;
type SnapshotReader = OwnVisitGapMonthRepository['readScoped'];

const buildCurrent = (self: Parameters<CurrentReader>[0]): Current => ({
  self, scope, identity, scopeKey: 'private-scope', exceptionScopeKey: 'private-month-queue',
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
  return { self, identity, snapshot: data };
}

function repository(overrides?: Partial<OwnVisitGapMonthRepository>) {
  const readCurrent = vi.fn<CurrentReader>(overrides?.readCurrent ?? (async self => buildCurrent(self)));
  const readScoped = vi.fn<SnapshotReader>(overrides?.readScoped ?? (async (...args) => snapshot(...args)));
  return { readCurrent, readScoped };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2028-02-29T15:00:00Z'));
  admission.mockReset().mockResolvedValue(currentAdmission);
  enabled.mockReset().mockReturnValue(true);
});
afterEach(() => vi.useRealTimers());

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
      ...request, actorId, legacyStaffId, modeVersion: 6, grantVersion: 9,
      fromSecond: at('2028-02-01T00:00:00'), untilSecond: at('2028-03-01T00:00:00'),
      fromDate: '2028-02-01', untilDateExclusive: '2028-03-01', authorizationDate: '2028-03-01',
    });
    expect(store.readScoped.mock.calls[0][1].selection.scope.staffId).toBe(scope.staffId);
    expect(scope.staffId).not.toBe(legacyStaffId);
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

  it('never grants a canonical self scope from a bare legacy ID, other mappings, or a partial effective window', async () => {
    for (const patch of [
      { legacyStaffId: scope.staffId }, { employerId: uuid(99) }, { staffId: uuid(88) },
      { effectiveFrom: '2028-02-02' }, { effectiveUntilExclusive: '2028-02-29' },
      { authorizationDate: '2028-02-29' }, { actorId: uuid(55) }, { actorAuthorityVersion: 0 },
      { personId: uuid(10) }, { payrollContractId: uuid(11) },
    ]) {
      const store = repository({ async readCurrent(self) { return { ...buildCurrent(self), identity: { ...identity, ...patch } }; } });
      await expect(readOwnVisitGapMonthComparison(request, store)).resolves.toStrictEqual(unavailable);
      expect(store.readScoped).not.toHaveBeenCalled();
    }
    const legacyAsCanonical = repository({ async readCurrent(self) {
      return { ...buildCurrent(self), scope: { ...scope, staffId: legacyStaffId } };
    } });
    await expect(readOwnVisitGapMonthComparison(request, legacyAsCanonical)).resolves.toStrictEqual(unavailable);
    expect(legacyAsCanonical.readScoped).not.toHaveBeenCalled();
  });

  it('requires independently observed canonical pins for both the snapshot and the final fresh read', async () => {
    for (const patch of [{ actorAuthorityVersion: 4 }, { actorAccountVersion: 781 }, { assignmentVersion: 46 },
      { employmentVersion: 55 }, { assignmentId: uuid(92) }, { effectiveUntilExclusive: null }, { incidentVersion: 57 }]) {
      const snapshotMismatch = repository({ async readScoped(...args) {
        const bundle = snapshot(...args);
        return { ...bundle, identity: { ...identity, ...patch } };
      } });
      await expect(readOwnVisitGapMonthComparison(request, snapshotMismatch)).resolves.toStrictEqual(unavailable);
      expect(snapshotMismatch.readCurrent).toHaveBeenCalledTimes(1);
      const latestMismatch = repository();
      latestMismatch.readCurrent.mockImplementationOnce(async self => buildCurrent(self))
        .mockImplementationOnce(async self => ({ ...buildCurrent(self), identity: { ...identity, ...patch } }));
      await expect(readOwnVisitGapMonthComparison(request, latestMismatch)).resolves.toStrictEqual(unavailable);
      expect(latestMismatch.readCurrent).toHaveBeenCalledTimes(2);
    }
  });

  it('stops before protected source reads when the runtime turns OFF during either admission or the current binding read', async () => {
    const first = repository();
    enabled.mockReturnValue(false);
    await expect(readOwnVisitGapMonthComparison(request, first)).resolves.toStrictEqual(unavailable);
    expect(admission).not.toHaveBeenCalled();
    enabled.mockReturnValue(true);
    admission.mockImplementationOnce(async () => {
      enabled.mockReturnValue(false);
      return currentAdmission;
    });
    await expect(readOwnVisitGapMonthComparison(request, first)).resolves.toStrictEqual(unavailable);
    expect(first.readCurrent).not.toHaveBeenCalled();
    enabled.mockReturnValue(true);
    const second = repository({ async readCurrent(self) {
      enabled.mockReturnValue(false);
      return buildCurrent(self);
    } });
    await expect(readOwnVisitGapMonthComparison(request, second)).resolves.toStrictEqual(unavailable);
    expect(second.readScoped).not.toHaveBeenCalled();
  });

  it('returns no previous output across runtime shutdown or a JST date rollover during a source read', async () => {
    const offSnapshot = repository({ async readScoped(...args) {
      enabled.mockReturnValue(false);
      return snapshot(...args);
    } });
    await expect(readOwnVisitGapMonthComparison(request, offSnapshot)).resolves.toStrictEqual(unavailable);
    expect(offSnapshot.readCurrent).toHaveBeenCalledTimes(1);
    enabled.mockReturnValue(true);
    const newDay = repository({ async readScoped(...args) {
      vi.setSystemTime(new Date('2028-03-01T15:00:00Z'));
      return snapshot(...args);
    } });
    await expect(readOwnVisitGapMonthComparison(request, newDay)).resolves.toStrictEqual(unavailable);
    expect(newDay.readCurrent).toHaveBeenCalledTimes(1);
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
