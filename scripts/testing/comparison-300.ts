// Isolated synthetic example from workLimits.test.ts. No database access.
import { forecastWork } from '../../src/features/attendance-v2/work-gap/workLimits';

const h = 3600;
const t = Date.parse('2026-12-14T08:00:00+09:00') / 1000;
const span = (id: string, from: number, to: number) => ({ id, startSecond: t + from*h, endSecond: t + to*h });
const input = { employer: 'e', worker: 'w', month: '2026-12', targetRevision: 'v1', targetSeconds: 10*h,
  coverage: 'complete' as const, actuals: [span('a',0,7)], outstandingPlans: [span('p',5,9)], thresholds: [90,90], notifiedKeys: [] };
const r = forecastWork(input);
if (r.status !== 'forecast' || r.notifications.length !== 1) throw Error('held');
console.log(JSON.stringify([r.actualSeconds, r.remainingPlanSeconds, r.projectedSeconds, input.targetSeconds, r.notifications[0].percent]));
