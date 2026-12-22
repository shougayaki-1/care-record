import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AttendanceUseGrant, EmployerDesignation } from '../privileged-delegation/privilegeLifecycle';
import type { AttendancePrivilegeActor, AttendancePrivilegeScope } from '../privileged-delegation/privilegeScope';
import { runFixedAllocationTrial, type FixedAllocationTrialReaders } from './runFixedAllocationTrial';

const auth = vi.hoisted(() => vi.fn());
vi.mock('@/utils/supabase/auth', () => ({ getAuthedUser: auth }));

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const site = { organizationId: id(1), employerId: id(2), officeId: id(3) };
const period = { from: '2026-12-01', until: '2027-01-01' };
const worker = { ...site, period, kind: 'worker', groupId: id(4), staffId: id(5), personId: id(6),
  employmentContractId: id(7), payrollContractId: id(8), assignmentId: id(9) } as const satisfies AttendancePrivilegeScope;
const targetCanonical = { employer: 21, staff: 22, employment: 23, payroll: 24, assignment: 25, account: null, incident: null, binding: 30 };
const actor = (n: number): AttendancePrivilegeActor => ({ ...site, actorId: id(n), personId: id(n + 1), identityVersion: n,
  canonical: { ...targetCanonical, account: n, binding: n }, active: true, officeMembership: true });
const reviewer = actor(51);
const holder = actor(60);
const session = { id: reviewer.actorId, sessionId: id(70) };
const designation: EmployerDesignation = { ...site, id: id(80), version: 81, active: true, holder, validity: period, employerDecisionId: id(82) };
const basis = { designation };
const calculationGrant: AttendanceUseGrant = {
  id: id(91), version: 92, active: true, validity: period, grantee: reviewer, scope: worker,
  operation: 'payroll-simulate', relation: 'other', issuedByPersonId: holder.personId, issuedAtJst: '2026-12-15',
  issuanceDecisionId: id(93), basis: { kind: 'direct', id: designation.id, version: designation.version },
};
const disclosureGrant: AttendanceUseGrant = { ...calculationGrant, id: id(94), version: 95,
  issuanceDecisionId: id(96), operation: 'payroll-view-simulation' };
const target = { scope: worker, identityVersion: 101, canonical: targetCanonical, authoritativePeriod: period };
const use = { mode: 'comparison', modeVersion: 102, resultVersion: 103, actor: reviewer, target, basis } as const;
const proof = { internalGrantId: calculationGrant.id, internalGrantVersion: calculationGrant.version,
  currentGrant: calculationGrant, currentGrantBasis: basis, actorId: reviewer.actorId, actorIdentityVersion: reviewer.identityVersion,
  scope: worker, resultVersion: use.resultVersion, inputMode: 'fixed-comparison', approvedSelection: 'individual-exact',
  usesUnauthorisedEvidence: false, adjustableParameters: false } as const;
const selected = { scope: worker, scenarioId: id(110) };
const pin = { scenarioId: selected.scenarioId, scenarioVersion: 111, approvalVersion: 112, trialKind: 'allocation' } as const;
const subjectAccountActorId = id(120);
const stamp = (stampId: string, version: number) => ({ id: stampId, version, ...period, registeredAt: '2026-11-21T03:00:00Z', approvedAt: '2026-11-21T03:01:00Z' });
const identity = { scope: { organizationId: worker.organizationId, employerId: worker.employerId, staffId: worker.staffId,
  employmentContractId: worker.employmentContractId, payrollContractId: worker.payrollContractId, assignmentId: worker.assignmentId,
  date: period.from }, authorizationDate: '2026-12-22', personId: worker.personId, actorId: subjectAccountActorId,
incidentVersion: null, legacyStaffId: id(121), employer: stamp(worker.employerId, targetCanonical.employer),
staff: stamp(worker.staffId, targetCanonical.staff), employment: stamp(worker.employmentContractId, targetCanonical.employment),
payroll: stamp(worker.payrollContractId, targetCanonical.payroll), assignment: stamp(worker.assignmentId, targetCanonical.assignment),
account: stamp(id(122), 26) };
type Authority = NonNullable<Awaited<ReturnType<FixedAllocationTrialReaders['readCurrentAuthority']>>>;
const current: Authority = { browserSession: session, interactiveBrowser: true, subjectIdentity: identity, subjectAccountActorId,
  calculation: { ...use, grant: calculationGrant }, disclosure: { ...use, grant: disclosureGrant, simulation: proof }, scenario: pin };

const fixed = { kind: 'approved-fixed-synthetic-payroll', ...pin, scope: worker, adjustableParameters: false,
  usesActualWagesOrHours: false, values: { qualificationYen: '0', visitCount: '2', visitRateYen: '100',
    distanceKm: '0.5', distanceRateYen: '35', parkingYen: '0' } };
const unavailable = { state: 'unavailable' };
const readers = () => ({ readCurrentAuthority: vi.fn<FixedAllocationTrialReaders['readCurrentAuthority']>().mockResolvedValue(current),
  readFixedAssumption: vi.fn<FixedAllocationTrialReaders['readFixedAssumption']>().mockResolvedValue(fixed) });

beforeEach(() => {
  vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-21T15:00:01Z'));
  auth.mockReset().mockResolvedValue(session);
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

describe('fixed fictional #303 allocation preview', () => {
  it('never reads session or source when OFF or no authorized readers exist', async () => {
    const port = readers();
    await expect(runFixedAllocationTrial(selected)).resolves.toEqual(unavailable);
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
    await expect(runFixedAllocationTrial(selected, port)).resolves.toEqual(unavailable);
    expect(auth).not.toHaveBeenCalled();
    expect(port.readCurrentAuthority).not.toHaveBeenCalled();
    expect(port.readFixedAssumption).not.toHaveBeenCalled();
  });

  it('runs approved immutable values, preserving exact fractions and explicit zero, and projects no authority', async () => {
    const port = readers();
    await expect(runFixedAllocationTrial(selected, port)).resolves.toStrictEqual({ state: 'trial',
      wages: [{ kind: 'qualification', yen: '0' }, { kind: 'visit', yen: '200' }], wageTotalYen: '200',
      expenses: [{ kind: 'distance', yen: '17.5' }, { kind: 'parking', yen: '0' }], expenseTotalYen: '17.5',
    });
    expect(port.readFixedAssumption).toHaveBeenCalledExactlyOnceWith({ ...selected, trialKind: 'allocation' }, pin, session);
    expect(port.readCurrentAuthority).toHaveBeenCalledTimes(3);
    expect(auth).toHaveBeenCalledTimes(3);
  });

  it.each([
    { calculation: { ...current.calculation, grant: disclosureGrant } },
    { disclosure: { ...current.disclosure, grant: calculationGrant } },
    { disclosure: { ...current.disclosure, simulation: undefined } },
    { disclosure: { ...current.disclosure, simulation: { ...proof, scope: { ...worker, officeId: id(130) } } } },
    { disclosure: { ...current.disclosure, target: { ...target, canonical: { ...targetCanonical, binding: 31 } } } },
    { disclosure: { ...current.disclosure, resultVersion: 104, simulation: { ...proof, resultVersion: 104 } } },
    { subjectIdentity: { ...identity, payroll: { ...identity.payroll, version: 27 } } },
    { subjectIdentity: { ...identity, assignment: { ...identity.assignment, until: '2026-12-31' } } },
    { subjectIdentity: { ...identity, authorizationDate: '2026-12-21' } },
    { subjectIdentity: { ...identity, payroll: { ...identity.payroll, approvedAt: '2026-12-21T15:00:02Z' } } },
    { scenario: { ...pin, trialKind: 'base-pay' } },
    { browserSession: { ...session, sessionId: id(71) } },
  ] as Partial<Authority>[])('holds incorrect or insufficient independent evidence before reading the scenario %#', async patch => {
    const port = readers();
    port.readCurrentAuthority.mockResolvedValue({ ...current, ...patch });
    await expect(runFixedAllocationTrial(selected, port)).resolves.toEqual(unavailable);
    expect(port.readFixedAssumption).not.toHaveBeenCalled();
  });

  it.each([{ employerId: id(131) }, { officeId: id(132) }, { groupId: null }, { staffId: id(134) }, { personId: id(135) },
    { employmentContractId: id(136) }, { payrollContractId: id(137) }, { assignmentId: id(138) },
    { period: { ...period, until: '2027-01-02' } },
  ])('does not attach independently issued assumptions to another scope %#', async patch => {
    const port = readers();
    port.readFixedAssumption.mockResolvedValue({ ...fixed, scope: { ...fixed.scope, ...patch } });
    await expect(runFixedAllocationTrial(selected, port)).resolves.toEqual(unavailable);
    expect(port.readCurrentAuthority).toHaveBeenCalledTimes(1);
  });

  it.each([
    { approvalVersion: 113 }, { scenarioVersion: 112 }, { scenarioId: id(114) }, { adjustableParameters: true },
    { usesActualWagesOrHours: true }, { trialKind: 'premium' },
  ])('denies wrong evidence version, selectable parameters, real data or extra shape %#', async patch => {
    const port = readers();
    port.readFixedAssumption.mockResolvedValue({ ...fixed, ...patch });
    await expect(runFixedAllocationTrial(selected, port)).resolves.toEqual(unavailable);
  });

  it('holds rather than interpreting extra or incomplete allowance inputs under an otherwise valid issued scenario', async () => {
    const port = readers();
    port.readFixedAssumption.mockResolvedValueOnce({ ...fixed, values: { ...fixed.values, unrelated: 'fixture' } });
    await expect(runFixedAllocationTrial(selected, port)).resolves.toEqual({ state: 'held', reason: 'invalid' });
    port.readFixedAssumption.mockResolvedValueOnce({ ...fixed, values: { ...fixed.values, visitCount: '' } });
    await expect(runFixedAllocationTrial(selected, port)).resolves.toEqual({ state: 'held', reason: 'partial-pair' });
  });

  it('returns nothing when the separate disclosure grant changes before return, even after successful calculation admission', async () => {
    const port = readers();
    port.readCurrentAuthority.mockResolvedValueOnce(current).mockResolvedValueOnce(current).mockResolvedValueOnce({
      ...current, disclosure: { ...current.disclosure, grant: { ...disclosureGrant, version: 195 } },
    });
    await expect(runFixedAllocationTrial(selected, port)).resolves.toEqual(unavailable);
    expect(port.readCurrentAuthority).toHaveBeenCalledTimes(3);
  });

  it('returns nothing when a re-grant replaces the old calculation generation, even when new disclosure refers to it', async () => {
    const port = readers();
    const replacement = { ...calculationGrant, version: 192 };
    port.readCurrentAuthority.mockResolvedValueOnce(current).mockResolvedValueOnce({ ...current,
      calculation: { ...current.calculation, grant: replacement },
      disclosure: { ...current.disclosure, simulation: { ...proof, currentGrant: replacement, internalGrantVersion: replacement.version } },
    });
    await expect(runFixedAllocationTrial(selected, port)).resolves.toEqual(unavailable);
    expect(port.readCurrentAuthority).toHaveBeenCalledTimes(2);
  });

  it('denies a changed browser session without rereading authority, preserving one observation for the initial admission', async () => {
    const port = readers();
    auth.mockResolvedValueOnce(session).mockResolvedValueOnce({ ...session, sessionId: id(199) });
    await expect(runFixedAllocationTrial(selected, port)).resolves.toEqual(unavailable);
    expect(port.readCurrentAuthority).toHaveBeenCalledTimes(1);
  });

  it('holds for OFF transitions while reading assumptions and for a source exception without distinguishing causes', async () => {
    const port = readers();
    port.readFixedAssumption.mockImplementationOnce(async () => { vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false'); return fixed; });
    await expect(runFixedAllocationTrial(selected, port)).resolves.toEqual(unavailable);
    expect(port.readCurrentAuthority).toHaveBeenCalledTimes(1);
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
    port.readFixedAssumption.mockRejectedValueOnce(new Error('fixture failure'));
    await expect(runFixedAllocationTrial(selected, port)).resolves.toEqual(unavailable);
  });
});
