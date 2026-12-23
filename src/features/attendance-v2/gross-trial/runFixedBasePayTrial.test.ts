import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { makeFictionalPayrollTrial } from '../fixed-payroll-trial/__fixtures__/fictionalAuthority';
import type { FixedPayrollTrialReaders } from '../fixed-payroll-trial/runAuthorizedFixedPayrollTrial';
import { runFixedBasePayTrial } from './runFixedBasePayTrial';

const auth = vi.hoisted(() => vi.fn());
vi.mock('@/utils/supabase/auth', () => ({ getAuthedUser: auth }));

const values = { rows: [{ unit: 'hour', quantity: '1', rate: '1000' },
  { unit: 'day', quantity: '1', rate: '100' }, { unit: 'supplied', quantity: '', rate: '0' }], rounding: 'floor' };
const fixture = makeFictionalPayrollTrial('base-pay', values);
const readers = () => ({ readCurrentAuthority: vi.fn<FixedPayrollTrialReaders['readCurrentAuthority']>().mockResolvedValue(fixture.current),
  readFixedAssumption: vi.fn<FixedPayrollTrialReaders['readFixedAssumption']>().mockResolvedValue(fixture.fixed) });
beforeEach(() => {
  vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-21T15:00:01Z'));
  auth.mockReset().mockResolvedValue(fixture.session);
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

describe('#301 fixed fictional base pay', () => {
  it('discloses exact line fragments and an assumption-rounded total, not source rates or quantities', async () => {
    const port = readers();
    await expect(runFixedBasePayTrial(fixture.selected, port)).resolves.toStrictEqual({ state: 'trial',
      amounts: [{ unit: 'hour', exactYen: { numerator: '5', denominator: '18' } },
        { unit: 'day', exactYen: { numerator: '100', denominator: '1' } },
        { unit: 'supplied', exactYen: { numerator: '0', denominator: '1' } }],
      exactTotalYen: { numerator: '1805', denominator: '18' }, rounding: 'floor', roundedTotalYen: '100',
    });
    expect(port.readCurrentAuthority).toHaveBeenCalledTimes(3);
    expect(port.readFixedAssumption).toHaveBeenCalledOnce();
  });

  it('does not invoke the data sources when OFF and cannot authenticate through legacy admission', async () => {
    const port = readers();
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
    await expect(runFixedBasePayTrial(fixture.selected, port)).resolves.toEqual({ state: 'unavailable' });
    expect(auth).not.toHaveBeenCalled();
    expect(port.readCurrentAuthority).not.toHaveBeenCalled();
    expect(port.readFixedAssumption).not.toHaveBeenCalled();
  });

  it('rejects a scope-identical premium scenario before calculating even if its payload is valid', async () => {
    const port = readers();
    port.readFixedAssumption.mockResolvedValue({ ...fixture.fixed, trialKind: 'premium' });
    await expect(runFixedBasePayTrial(fixture.selected, port)).resolves.toEqual({ state: 'unavailable' });
  });

  it('holds a missing quantity rather than using known zero or an official default', async () => {
    const port = readers();
    port.readFixedAssumption.mockResolvedValue({ ...fixture.fixed, values: { ...values,
      rows: [{ unit: 'month', quantity: '', rate: '100' }] } });
    await expect(runFixedBasePayTrial(fixture.selected, port)).resolves.toEqual({ state: 'held', reason: 'incomplete' });
  });

  it('cannot disclose numbers if the independent disclosure grant is lost just before return', async () => {
    const port = readers();
    port.readCurrentAuthority.mockResolvedValueOnce(fixture.current).mockResolvedValueOnce(fixture.current)
      .mockResolvedValueOnce({ ...fixture.current, disclosure: { ...fixture.current.disclosure, simulation: undefined } });
    await expect(runFixedBasePayTrial(fixture.selected, port)).resolves.toEqual({ state: 'unavailable' });
  });
});
