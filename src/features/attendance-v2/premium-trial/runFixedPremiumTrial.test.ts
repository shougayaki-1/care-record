import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { makeFictionalPayrollTrial } from '../fixed-payroll-trial/__fixtures__/fictionalAuthority';
import type { FixedPayrollTrialReaders } from '../fixed-payroll-trial/runAuthorizedFixedPayrollTrial';
import { runFixedPremiumTrial } from './runFixedPremiumTrial';

const auth = vi.hoisted(() => vi.fn());
vi.mock('@/utils/supabase/auth', () => ({ getAuthedUser: auth }));

const values = { choice: 'max-ab', a: '10', b: '20', c: '0' };
const fixture = makeFictionalPayrollTrial('premium', values);
const readers = () => ({ readCurrentAuthority: vi.fn<FixedPayrollTrialReaders['readCurrentAuthority']>().mockResolvedValue(fixture.current),
  readFixedAssumption: vi.fn<FixedPayrollTrialReaders['readFixedAssumption']>().mockResolvedValue(fixture.fixed) });
beforeEach(() => {
  vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-21T15:00:01Z'));
  auth.mockReset().mockResolvedValue(fixture.session);
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

describe('#302 fixed fictional premium assumptions', () => {
  it('chooses only the higher A/B when the issued scenario says so, retaining known C=0', async () => {
    const port = readers();
    await expect(runFixedPremiumTrial(fixture.selected, port)).resolves.toStrictEqual({
      state: 'trial', choice: 'max-ab', totalYen: 20,
      entries: [{ item: 'a', yen: 10, included: false }, { item: 'b', yen: 20, included: true }, { item: 'c', yen: 0, included: true }],
    });
    expect(port.readCurrentAuthority).toHaveBeenCalledTimes(3);
  });

  it('only adds all components when the approved fixed scenario expressly says so', async () => {
    const port = readers();
    port.readFixedAssumption.mockResolvedValue({ ...fixture.fixed, values: { ...values, choice: 'all' } });
    await expect(runFixedPremiumTrial(fixture.selected, port)).resolves.toMatchObject({ state: 'trial', choice: 'all', totalYen: 30 });
  });

  it('holds a tie and rejects unspecified overlap rather than guessing a legal rule', async () => {
    const port = readers();
    port.readFixedAssumption.mockResolvedValueOnce({ ...fixture.fixed, values: { ...values, a: '20' } })
      .mockResolvedValueOnce({ ...fixture.fixed, values: { ...values, choice: '' } });
    await expect(runFixedPremiumTrial(fixture.selected, port)).resolves.toEqual({ state: 'held', reason: 'tie' });
    await expect(runFixedPremiumTrial(fixture.selected, port)).resolves.toEqual({ state: 'held', reason: 'invalid' });
  });

  it('rejects the other kind or a new approval for the same scenario and scope', async () => {
    const port = readers();
    port.readFixedAssumption.mockResolvedValueOnce({ ...fixture.fixed, trialKind: 'allocation' })
      .mockResolvedValueOnce({ ...fixture.fixed, approvalVersion: fixture.pin.approvalVersion + 1 });
    await expect(runFixedPremiumTrial(fixture.selected, port)).resolves.toEqual({ state: 'unavailable' });
    await expect(runFixedPremiumTrial(fixture.selected, port)).resolves.toEqual({ state: 'unavailable' });
  });

  it('rejects a newer mode version after calculation, withholding the old result', async () => {
    const port = readers();
    port.readCurrentAuthority.mockResolvedValueOnce(fixture.current).mockResolvedValueOnce(fixture.current)
      .mockResolvedValueOnce({
        ...fixture.current,
        calculation: { ...fixture.current.calculation, modeVersion: fixture.current.calculation.modeVersion + 1 },
        disclosure: { ...fixture.current.disclosure, modeVersion: fixture.current.disclosure.modeVersion + 1 },
      });
    await expect(runFixedPremiumTrial(fixture.selected, port)).resolves.toEqual({ state: 'unavailable' });
  });
});
