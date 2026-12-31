import { expect, it } from 'vitest';
import { checkMonthlyLimits, forecastWork } from './workLimits';

const h = 3600;
const t = Date.parse('2026-12-14T08:00:00+09:00') / 1000;
const span = (id: string, from: number, to: number) => ({ id, startSecond: t + from*h, endSecond: t + to*h });
const input = { employer: 'e', worker: 'w', month: '2026-12', targetRevision: 'v1', targetSeconds: 10*h,
  coverage: 'complete' as const, actuals: [span('a',0,7)], outstandingPlans: [span('p',5,9)], thresholds: [90,90], notifiedKeys: [] };
it('X08 counts only uncovered plans and keeps actual entry open after crossing the goal', () => {
  const r = forecastWork(input);
  expect(r).toMatchObject({ actualSeconds: 7*h, remainingPlanSeconds: 2*h, projectedSeconds: 9*h, notifications: [{ percent: 90 }] });
  if (r.status !== 'forecast') throw Error();
  expect(forecastWork({ ...input, actuals: [span('a',0,11)], notifiedKeys: [r.notifications[0].key] }))
    .toMatchObject({ actualEntry: 'allowed', notifications: [], overTarget: true, projectedSeconds: 11*h });
  expect(forecastWork({ ...input, coverage: 'incomplete' })).toEqual({ status: 'held', actualEntry: 'allowed' });
  expect(forecastWork({ ...input, actuals: [span('a',0,1), span('a',0,2)] }).status).toBe('held');
});
it('R08 compares seconds before rounding and preserves each window independently', () => {
  const rows = ['2027-01','2026-12','2026-11','2026-10','2026-09','2026-08'].map((month,i) =>
    ({ month, overtimeSeconds: (i === 1 ? 60 : 80)*h, holidaySeconds: i ? 0 : 20*h }));
  expect(checkMonthlyLimits('2027-01', rows)).toMatchObject({ singleExceeded: true, current: { overtimeOnlySeconds: 80*h } });
  expect(checkMonthlyLimits('2027-01', rows)?.rolling.map(x => x.exceeded)).toEqual([false,false,false,false,false]);
  rows[1].overtimeSeconds += 60;
  expect(checkMonthlyLimits('2027-01', rows)?.rolling.map(x => x.exceeded)).toEqual([true,true,true,true,true]);
  expect(checkMonthlyLimits('2027-01', rows.slice(0,2))?.rolling.map(x => x.exceeded)).toEqual([true,null,null,null,null]);
  expect(checkMonthlyLimits('2027-01', [...rows,rows[0]])?.singleExceeded).toBeNull();
});
