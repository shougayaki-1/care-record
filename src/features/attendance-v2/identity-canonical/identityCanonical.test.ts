import { describe, expect, it, vi } from 'vitest';
import { classifyCanonicalSelf, sameCanonicalIdentity, validateCanonicalIdentityReceipt,
  type CanonicalIdentityReceipt } from './model';
import { decideFormerAttendancePublication, type FormerAttendanceAccess, type FormerAttendancePublication } from './formerAccess';
import { planIdentityReassignmentImpact, readCanonicalAttendanceIdentity } from './readCanonicalAttendanceIdentity';
import { readFormerAttendancePublication } from './readFormerAttendancePublication';

function id(n: number) { return `15100000-0000-4000-8000-${String(n).padStart(12, '0')}`; }
const registeredAt = '2026-08-17T00:00:00.000Z';
const approvedAt = '2026-08-18T00:00:00.000Z';
function fixture(): CanonicalIdentityReceipt {
  const stamp = (n: number) => ({ id: id(n), version: n, from: '2026-04-01', until: null, registeredAt, approvedAt });
  return {
    scope: { organizationId: id(1), employerId: id(2), staffId: id(3), employmentContractId: id(4),
      payrollContractId: id(5), assignmentId: id(6), date: '2026-10-01' },
    employer: stamp(2), staff: stamp(3), employment: stamp(4), payroll: stamp(5), assignment: stamp(6), account: stamp(7),
    personId: id(8), actorId: id(9), legacyStaffId: id(10), authorizationDate: '2026-10-01', actorAuthorityVersion: 27, incidentVersion: null,
  };
}
const clock = () => new Date('2026-09-30T16:00:00Z');
describe('canonical identity boundary', () => {
  it('keeps effective date, registration and approval distinct, validates each component', () => {
    const receipt = fixture();
    expect(validateCanonicalIdentityReceipt(receipt, receipt.scope, receipt.actorId, receipt.authorizationDate))
      .toMatchObject({ status: 'available', receipt });
    const badCutoff = { ...receipt, payroll: { ...receipt.payroll, until: receipt.scope.date } };
    const badApproval = { ...receipt, staff: { ...receipt.staff, approvedAt: '2026-08-16T00:00:00Z' } };
    for (const obj of [badCutoff, badApproval, { ...receipt, incidentVersion: 0 }, { ...receipt, extra: true }])
      expect(validateCanonicalIdentityReceipt(obj, receipt.scope, receipt.actorId, receipt.authorizationDate)).toEqual({ status: 'unavailable' });
  });
  it('rejects response from the same person in another employer or office', () => {
    const r = fixture();
    for (const scope of [{ ...r.scope, employerId: id(72) }, { ...r.scope, organizationId: id(75) }])
      expect(validateCanonicalIdentityReceipt(r, scope, r.actorId, r.authorizationDate)).toEqual({ status: 'unavailable' });
  });
  it('uses current account validity independently from historical employment dates', () => {
    const r = fixture();
    const lateActor = { ...r, account: { ...r.account, from: '2026-09-25' }, scope: { ...r.scope, date: '2026-07-01' } };
    expect(validateCanonicalIdentityReceipt(lateActor, lateActor.scope, lateActor.actorId, r.authorizationDate).status)
      .toBe('available');
    expect(validateCanonicalIdentityReceipt(lateActor, lateActor.scope, lateActor.actorId, '2026-09-24').status)
      .toBe('unavailable');
  });
  it('treats alternate verified accounts for the same person as self without account discovery', () => {
    const r = fixture();
    expect(classifyCanonicalSelf(r, { actorId: id(16), personId: r.personId })).toBe('self');
    expect(classifyCanonicalSelf(r, { personId: r.personId })).toBe('self');
    expect(classifyCanonicalSelf(r, { actorId: r.actorId, personId: id(22) })).toBe('unavailable');
    expect(classifyCanonicalSelf(r, { personId: id(22) })).toBe('different');
    expect(classifyCanonicalSelf(r, null)).toBe('unavailable');
  });
  it('rejects any changed component or later incident even when the actor and scope match', () => {
    const r = fixture();
    const changes = [
      { ...r, incidentVersion: 51 },
      { ...r, actorAuthorityVersion: 51 },
      { ...r, authorizationDate: '2026-10-02' },
      { ...r, assignment: { ...r.assignment, version: 51 } },
      { ...r, account: { ...r.account, version: 51 } },
      { ...r, employer: { ...r.employer, version: 51 } },
      { ...r, payroll: { ...r.payroll, version: 51 } },
    ];
    expect(sameCanonicalIdentity(r, structuredClone(r))).toBe(true);
    for (const changed of changes) expect(sameCanonicalIdentity(r, changed)).toBe(false);
  });
  it('A39 plans approval and output review for both proven assignments without changing old receipt', () => {
    const before = fixture();
    const proposed = { ...before, assignment: { ...before.assignment, id: id(86), version: 90 },
      scope: { ...before.scope, assignmentId: id(86), organizationId: id(20) } };
    const saved = structuredClone(before);
    const result = planIdentityReassignmentImpact(before, proposed, '2026-10-01', '2026-10-10');
    expect(result.map(x => x.scope.organizationId)).toEqual([id(1), id(20)]);
    expect(result.every(x => x.steps.includes('review-approval') && x.steps.includes('review-output'))).toBe(true);
    expect(before).toEqual(saved);
    expect(planIdentityReassignmentImpact(before, before, '2026-10-01', '2026-10-10')).toHaveLength(1);
  });
});

describe('server-internal receipt protection', () => {
  function deps() {
    const r = fixture();
    return { now: clock, isEnabled: vi.fn(() => true),
      currentSession: vi.fn(async () => ({ actorId: r.actorId, sessionVersion: 27, channel: 'web' as const })),
      readScopedIdentity: vi.fn<() => Promise<unknown>>(async () => r) };
  }
  it('does no session, validation or provider work while supplemental OFF', async () => {
    const d = deps(); d.isEnabled.mockReturnValue(false);
    const notReadable = new Proxy({}, { get: () => { throw new Error('OFF read'); } });
    expect(await readCanonicalAttendanceIdentity(notReadable, d)).toEqual({ status: 'unavailable' });
    expect(d.currentSession).not.toHaveBeenCalled(); expect(d.readScopedIdentity).not.toHaveBeenCalled();
  });
  it('holds on rebind/incident and active session replacement or expiry', async () => {
    const r = fixture();
    const d = deps();
    d.readScopedIdentity.mockResolvedValueOnce(r).mockResolvedValueOnce({ ...r, incidentVersion: 55 });
    expect((await readCanonicalAttendanceIdentity(r.scope, d)).status).toBe('unavailable');
    d.currentSession.mockResolvedValueOnce({ actorId: id(9), sessionVersion: 27, channel: 'web' })
      .mockResolvedValueOnce({ actorId: id(9), sessionVersion: 28, channel: 'web' });
    expect((await readCanonicalAttendanceIdentity(r.scope, d)).status).toBe('unavailable');
  });
  it('rechecks the session after the final provider completes', async () => {
    const r = fixture();
    const d = deps();
    d.readScopedIdentity.mockResolvedValueOnce(r).mockImplementationOnce(async () => {
      d.currentSession.mockResolvedValueOnce({ actorId: r.actorId, sessionVersion: 77, channel: 'web' });
      return r;
    });
    expect((await readCanonicalAttendanceIdentity(r.scope, d)).status).toBe('unavailable');
    expect(d.currentSession).toHaveBeenCalledTimes(3);
    expect(d.readScopedIdentity).toHaveBeenCalledTimes(2);
  });
  it('returns exact identity twice and suppresses midflight OFF', async () => {
    const r = fixture();
    const d = deps();
    expect((await readCanonicalAttendanceIdentity(r.scope, d)).status).toBe('available');
    expect(d.readScopedIdentity).toHaveBeenCalledTimes(2);
    d.readScopedIdentity.mockImplementationOnce(async () => { d.isEnabled.mockReturnValue(false); return r; });
    expect((await readCanonicalAttendanceIdentity(r.scope, d)).status).toBe('unavailable');
    expect(d.readScopedIdentity).toHaveBeenCalledTimes(3);
  });
});

describe('independent former worker access', () => {
  function former() {
    const scope = { actorId: id(8), organizationId: id(1), employerId: id(2), staffId: id(3) };
    const access: FormerAttendanceAccess = { ...scope, personId: id(4), grantVersion: 11, identityVersion: 15,
      modeVersion: 19, firstFormerDate: '2026-07-01', mode: 'formal', days: null, revokedAt: null,
      businessRevokedAt: '2026-07-01T00:00:00Z', extension: null };
    const publication: FormerAttendancePublication = { organizationId: scope.organizationId, employerId: scope.employerId,
      staffId: scope.staffId, personId: id(4), dataId: id(6),
      version: 55, identityVersion: 15, from: '2026-06-01', until: '2026-07-01', releasedAt: '2026-07-07T00:00:00Z',
      revokedAt: null, kind: 'attendance' };
    return { scope, access, publication };
  }
  it('A13 default 90 civil days with an exclusive JST midnight, not extra hours from server TZ', () => {
    const { scope, access, publication } = former();
    expect(decideFormerAttendancePublication(scope, id(6), new Date('2026-09-28T14:59:59Z'), access, publication))
      .toEqual({ status: 'available', untilExclusive: '2026-09-29' });
    expect(decideFormerAttendancePublication(scope, id(6), new Date('2026-09-28T15:00:00Z'), access, publication))
      .toEqual({ status: 'unavailable' });
  });
  it('A36 no disclosure before release and an approved, bounded extension may cover a late release', () => {
    const { scope, access, publication } = former();
    const late = { ...publication, releasedAt: '2026-10-01T00:00:00Z' };
    const withExtension = { ...access, extension: { until: '2026-10-11', approvedAt: '2026-09-25T00:00:00Z', basisId: id(77) } };
    for (const [at, grant] of [['2026-09-30T00:00:00Z', withExtension], ['2026-10-02T00:00:00Z', access]] as const)
      expect(decideFormerAttendancePublication(scope, id(6), new Date(at), grant, late).status).toBe('unavailable');
    expect(decideFormerAttendancePublication(scope, id(6), clockAfterRelease(), withExtension, late))
      .toEqual({ status: 'available', untilExclusive: '2026-10-11' });
    function clockAfterRelease() { return new Date('2026-10-02T00:00:00Z'); }
  });
  it('retains existing business denial and declines withdrawn, mismatched, unclassified or emergency data', () => {
    const { scope, access, publication } = former();
    const now = new Date('2026-07-18T00:00:00Z');
    expect(decideFormerAttendancePublication(scope, id(6), now, { ...access, days: 30, mode: 'normal-stop' }, publication).status)
      .toBe('available');
    for (const a of [
      { ...access, mode: 'emergency-stop' }, { ...access, actorId: id(31) }, { ...access, revokedAt: '2026-07-17T00:00:00Z' },
    ]) expect(decideFormerAttendancePublication(scope, id(6), now, a, publication).status).toBe('unavailable');
    for (const p of [
      { ...publication, identityVersion: 27 }, { ...publication, organizationId: id(32) },
      { ...publication, kind: 'provisional-summary' }, { ...publication, revokedAt: '2026-07-17T00:00:00Z' },
    ]) expect(decideFormerAttendancePublication(scope, id(6), now, access, p).status).toBe('unavailable');
  });
});

describe('former viewer server projection', () => {
  function fixtureRead() {
    const scope = { organizationId: id(1), employerId: id(7), staffId: id(3), releaseId: id(9), resultVersion: 101 };
    const evidence = { grantVersion: 5, releaseVersion: 8, basisVersion: 15, accountVersion: 19,
      actorAuthorityVersion: 23, authorizationDate: '2026-10-01', incidentVersion: null, untilExclusive: '2026-10-02' };
    const session = { actorId: id(17), sessionVersion: 6 };
    const mode = { organizationId: scope.organizationId, name: 'formal' as const, version: 31 };
    const d = {
      isEnabled: vi.fn(() => true), now: clock, readLiveWebSession: vi.fn(async () => session),
      readScopedMode: vi.fn<() => Promise<typeof mode | (Omit<typeof mode, 'name'> & { name: 'emergency-stop' })>>(async () => mode),
      readEntitlement: vi.fn<() => Promise<unknown>>(async () => evidence),
    };
    return { d, evidence, mode, scope };
  }
  it('uses independent receipt and does not expose authorization pins or values', async () => {
    const { d, scope } = fixtureRead();
    expect(await readFormerAttendancePublication(scope, d)).toEqual({ status: 'available', viewUntilExclusive: '2026-10-02' });
    expect(d.readLiveWebSession).toHaveBeenCalledTimes(3);
    expect(d.readEntitlement).toHaveBeenCalledTimes(2);
  });
  it('denies session loss occurring during the final scoped-mode check', async () => {
    const { d, mode, scope } = fixtureRead();
    d.readScopedMode.mockResolvedValueOnce(mode).mockImplementationOnce(async () => {
      d.readLiveWebSession.mockResolvedValueOnce({ actorId: id(17), sessionVersion: 7 });
      return mode;
    });
    expect(await readFormerAttendancePublication(scope, d)).toEqual({ status: 'unavailable' });
    expect(d.readLiveWebSession).toHaveBeenCalledTimes(3);
  });
  it('rejects receipt reuse after differing authority generation or a crossed JST date', async () => {
    const { d, evidence, scope } = fixtureRead();
    d.readEntitlement.mockResolvedValueOnce(evidence)
      .mockResolvedValueOnce({ ...evidence, actorAuthorityVersion: evidence.actorAuthorityVersion + 100 });
    expect((await readFormerAttendancePublication(scope, d)).status).toBe('unavailable');
    d.now = () => new Date('2026-09-29T15:00:00Z');
    expect((await readFormerAttendancePublication(scope, d)).status).toBe('unavailable');
  });
  it('denies OFF/expired/disabling and loss of receipt before projection', async () => {
    const { d, evidence, mode, scope } = fixtureRead();
    d.isEnabled.mockReturnValueOnce(false);
    expect(await readFormerAttendancePublication(scope, d)).toEqual({ status: 'unavailable' });
    expect(d.readLiveWebSession).not.toHaveBeenCalled();
    d.readEntitlement.mockResolvedValueOnce(evidence).mockResolvedValueOnce({ ...evidence, grantVersion: 7 });
    expect((await readFormerAttendancePublication(scope, d)).status).toBe('unavailable');
    d.readScopedMode.mockResolvedValueOnce(mode).mockResolvedValueOnce({ ...mode, name: 'emergency-stop' });
    expect((await readFormerAttendancePublication(scope, d)).status).toBe('unavailable');
    d.now = () => new Date('2026-10-01T15:00:00Z');
    expect((await readFormerAttendancePublication(scope, d)).status).toBe('unavailable');
  });
});
