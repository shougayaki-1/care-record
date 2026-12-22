import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { makeFictionalPayrollTrial } from '../fixed-payroll-trial/__fixtures__/fictionalAuthority';
import { runFixedAllocationTrial, type FixedAllocationTrialReaders } from './runFixedAllocationTrial';

const auth = vi.hoisted(() => vi.fn());
vi.mock('@/utils/supabase/auth', () => ({ getAuthedUser: auth }));

type Authority = NonNullable<Awaited<ReturnType<FixedAllocationTrialReaders['readCurrentAuthority']>>>;
const { id, period, worker, selected, pin, session, current, identity, target, targetCanonical, proof,
  fixed, calculationGrant, disclosureGrant } = makeFictionalPayrollTrial('allocation', {
  qualificationYen: '0', visitCount: '2', visitRateYen: '100', distanceKm: '0.5', distanceRateYen: '35', parkingYen: '0',
});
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

  it('withholds the old result after the actor authority ledger advances, even with the same session and account version', async () => {
    const port = readers();
    const actor = { ...current.calculation.actor, canonical: { ...current.calculation.actor.canonical, accountAuthority: 800 } };
    const calculation = { ...current.calculation, actor, grant: { ...calculationGrant, grantee: actor } };
    const disclosure = { ...current.disclosure, actor, grant: { ...disclosureGrant, grantee: actor },
      simulation: { ...proof, currentGrant: calculation.grant } };
    port.readCurrentAuthority.mockResolvedValueOnce(current).mockResolvedValueOnce(current)
      .mockResolvedValueOnce({ ...current, calculation, disclosure });
    await expect(runFixedAllocationTrial(selected, port)).resolves.toEqual(unavailable);
    expect(port.readCurrentAuthority).toHaveBeenCalledTimes(3);
  });

  it('withholds the old result after a new subject account-authority epoch even with the same employee and binding', async () => {
    const port = readers();
    port.readCurrentAuthority.mockResolvedValueOnce(current).mockResolvedValueOnce(current)
      .mockResolvedValueOnce({ ...current, subjectIdentity: { ...identity, actorAuthorityVersion: 380 } });
    await expect(runFixedAllocationTrial(selected, port)).resolves.toEqual(unavailable);
    expect(port.readCurrentAuthority).toHaveBeenCalledTimes(3);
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
