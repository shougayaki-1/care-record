import { expect, it } from 'vitest';
import { forecastScheduledShift } from './forecastScheduledShift';

const base = Date.parse('2026-12-14T08:00:00+09:00') / 60000;
const shift = {
  shiftId: 'shift', revision: 'r1', publishedAtMinute: base - 1,
  source: { mode: 'individual', regime: 'ordinary', sourceRevision: 's1', settingsRevision: 'v1' },
  plan: { workerId: 'worker', startMinute: base + 300, endMinute: base + 600,
    breaks: [{ startMinute: base + 480, endMinute: base + 540 }] },
} as const;
const policy = { shiftId: 'shift', shiftRevision: 'r1', employer: 'e', targetRevision: 't1', mode: 'hold-over-target' } as const;
const monthly = { employer: 'e', worker: 'worker', month: '2026-12', targetRevision: 't1', targetSeconds: 36000,
  coverage: 'complete', actuals: [{ id: 'record', startSecond: base*60, endSecond: base*60+25200 }],
  outstandingPlans: [], thresholds: [80,90], notifiedKeys: [JSON.stringify(['e','worker','2026-12','t1',80])] } as const;

it('X08 considers only two outstanding hours, excludes the break and warns once at 90%', () => {
  const result = forecastScheduledShift(shift, monthly, policy);
  expect(result).toMatchObject({ status: 'finalized', actualEntry: 'allowed',
    projection: { actualSeconds: 25200, remainingPlanSeconds: 7200, projectedSeconds: 32400, notifications: [{ percent: 90 }] } });
  if (result.status !== 'finalized') throw Error();
  expect(forecastScheduledShift(shift, { ...monthly, notifiedKeys: [...monthly.notifiedKeys, result.projection.notifications[0].key] }, policy))
    .toMatchObject({ projection: { notifications: [] } });
});
it('X08 holds only the shift when over target and preserves the entire actual', () => {
  const excess = { ...monthly, actuals: [{ id: 'revision', startSecond: base*60, endSecond: base*60+39600 }] };
  const result = forecastScheduledShift(shift, excess, policy);
  expect(result).toMatchObject({ status: 'held', actualEntry: 'allowed', projection: { actualSeconds: 39600, remainingPlanSeconds: 0 } });
  expect(result).not.toHaveProperty('ledger');
  expect(forecastScheduledShift(shift, excess, { ...policy, mode: 'notify' })).toMatchObject({ status: 'finalized' });
});
it('holds a mismatched scope, target version, partial month or stale publication', () => {
  for (const change of [{ worker: 'other' }, { employer: 'other' }, { targetRevision: 'v2' },
    { month: '2027-01' }, { coverage: 'incomplete' }] as const) {
    expect(forecastScheduledShift(shift, { ...monthly, ...change }, policy)).toEqual({ status: 'held', actualEntry: 'allowed' });
  }
  expect(forecastScheduledShift(shift, monthly, { ...policy, shiftRevision: 'r2' }).status).toBe('held');
});
