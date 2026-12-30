// Run on the repository's Node 24 runtime; only pure modules and synthetic inputs.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { holidayClasses, matchesHolidayFilter, readHolidayFilter } from '../../src/app/app/attendance-v2/me/holiday-calendar/holidayDayFilters.ts';
import { calculateLeaveBalanceAt } from '../../src/features/attendance-v2/leave/leaveBalance.ts';
import { gapsBeforePlansOnDay, formatPlanGap } from '../../src/features/attendance-v2/schedule/visiblePlanGaps.ts';
import { projectOwnVisibleScheduleDays } from '../../src/features/attendance-v2/schedule/projectOwnVisibleScheduleDays.ts';

const flags = { scheduledHoliday: true, publicHoliday: true, officeHoliday: true, specialPremiumDay: false };
const display = (classes, adjustment = null) => ({ day: '2028-02-29', classes, adjustment, confirmation: null });
test('leave overlapping designated flags intact without turning them into statutory holidays', () => {
  const classes = holidayClasses(flags, false);
  assert.deepEqual(classes, ['scheduled', 'public', 'office']);
  for (const filter of [...classes, 'all']) assert.equal(matchesHolidayFilter(display(classes), filter), true);
  for (const filter of ['statutory', 'adjusted', 'premium', 'missing']) assert.equal(matchesHolidayFilter(display(classes), filter), false);
});
test('missing, explicitly unclassified, statutory, and substituted are different', () => {
  assert.equal(matchesHolidayFilter(display(null), 'missing'), true);
  assert.equal(matchesHolidayFilter(display([]), 'missing'), false);
  assert.equal(matchesHolidayFilter(display(holidayClasses(null, true)), 'statutory'), false);
  assert.equal(matchesHolidayFilter(display(holidayClasses(flags, true), '事前振替'), 'adjusted'), true);
  assert.equal(matchesHolidayFilter(display(holidayClasses(flags, false), '事後代休'), 'statutory'), false);
});
test('only the established filter keys are restored', () => {
  for (const key of ['all', 'premium', 'public', 'office', 'scheduled', 'missing', 'adjusted', 'statutory']) assert.equal(readHolidayFilter(key), key);
  for (const value of [undefined, '__proto__', 'constructor', ['public'], 'public&month=foo']) assert.equal(readHolidayFilter(value), 'all');
});

const plan = (startAt, endAt, status = 'current-plan') => ({ startAt, endAt, status });
const clock = (d, t) => '2028-02-' + d + 'T' + t + 'Z';
const spans = [
  plan(clock('28','13:00:00.000000'),clock('28','17:00:00.900000')),
  plan(clock('28','16:00:00.000000'),clock('28','17:00:00.000000')),
  plan(clock('28','16:40:00.000000'),clock('28','21:00:00.000000'),'cancelled'),
  plan(clock('28','23:00:01.000000'),clock('29','00:00:00.000000')),
  plan(clock('29','00:00:00.000000'),clock('29','01:00:00.000000')),
  plan(clock('29','00:30:00.000000'),clock('29','01:30:00.000000')),
  plan(clock('29','02:00:00.000000'),clock('29','03:00:00.000000')),
];
const current = segments => projectOwnVisibleScheduleDays({ status: 'visible-current-plan',
  window: { fromDateJst: '2028-02-01', untilDateJstExclusive: '2028-03-01' }, segments }).current;
test('joins touching, duplicate, overlapping and nested spans; excludes cancellations; maps overnight gaps to their later JST day', () => {
  const days = current([spans[1], ...[...spans].reverse()]);
  assert.deepEqual(gapsBeforePlansOnDay(days, '2028-02-29').map(g => [g.previousEnd, g.nextStart, formatPlanGap(g.microseconds)]), [
    [spans[0].endAt, spans[3].startAt, '6時間0.1秒'],
    [spans[5].endAt, spans[6].startAt, '30分'],
  ]);
  assert.deepEqual(gapsBeforePlansOnDay(days, '2028-02-28'), []);
});
test('month boundary, unavailable predecessor and cancelled-only do not yield an invented duration', () => {
  const start = '2028-01-31T15:00:00.000000Z';
  const first = plan(start, clock('01','00:00:00.000000'));
  assert.deepEqual(gapsBeforePlansOnDay(current([first]), '2028-02-01'), []);
  assert.deepEqual(gapsBeforePlansOnDay(current([spans[2]]), '2028-02-29'), []);
  assert.deepEqual(gapsBeforePlansOnDay([], '2028-02-29'), []);
});
test('one microsecond is not rounded down to a misleading zero', () => {
  const a = plan(clock('29','00:00:00.000000'), clock('29','00:00:00.999999'));
  const b = plan(clock('29','00:00:01.000000'), clock('29','01:00:00.000000'));
  const [g] = gapsBeforePlansOnDay(current([a,b]), '2028-02-29');
  assert.equal(g.microseconds, 1);
  assert.equal(formatPlanGap(g.microseconds), '0.000001秒');
});

const scope = { employerId: 'employer-example', workerId: 'worker-example', leaveTypeId: 'example',
  leaveKind: 'custom', unit: 'minute', policyRevision: 'rule-2', ledgerRevision: 'ledger-4' };
const coverage = { state: 'complete', fromJst: '2028-01-01', throughJst: '2028-12-31' };
const grant = (id, units, from, until) => ({ id, units, evidenceRef: 'example-' + id, availableFromJst: from,
  expiry: until ? { kind: 'expires', unavailableFromJst: until } : { kind: 'no_expiry' } });
const grants = [
  grant('earlyA', 95, '2028-01-01', '2028-04-01'), grant('earlyB', 5, '2028-01-01', '2028-04-01'),
  grant('late', 70, '2028-01-01', '2028-06-02'), grant('none', 3, '2028-01-01', null),
  grant('future', 7, '2028-03-01', '2028-03-02'), grant('expired', 8, '2028-01-01', '2028-02-29'),
];
const usage = { id: 'take', kind: 'approved_usage', sequence: 1, effectiveDateJst: '2028-02-01',
  evidenceRef: 'decided', applicationId: 'app', approvalRevision: 'rev-1', allocations: [{ grantId: 'earlyA', units: 30 }] };
const run = (at, input = {}) => calculateLeaveBalanceAt(Date.parse(at), scope, { scope, coverage, grants, movements: [usage, usage], ...input });
test('summarizes the earliest unused, open, explicitly expiring lots, not a new expiry policy', () => {
  const val = run('2028-02-29T12:00:00+09:00');
  assert.equal(val.availableUnits, 143);
  assert.equal(val.expiredUnusedUnits, 8);
  assert.deepEqual(val.nextExpiry, { unavailableFromJst: '2028-04-01', remainingUnits: 70 });
  assert.equal(val.unit, 'minute');
  const reversed = { id: 'return', kind: 'cancel_usage', expectedApprovalRevision: 'rev-1', usageId: 'take',
    effectiveDateJst: '2028-02-29', evidenceRef: 'example-cancel', sequence: 2 };
  assert.deepEqual(run('2028-02-29T12:00:00+09:00', { movements: [usage, reversed] }).nextExpiry,
    { unavailableFromJst: '2028-04-01', remainingUnits: 100 });
});
test('at the exact first-unavailable JST midnight, move to the next active expiry; never include already spent or not yet available lots', () => {
  assert.deepEqual(run('2028-03-31T14:59:59.999Z').nextExpiry, { unavailableFromJst: '2028-04-01', remainingUnits: 70 });
  assert.deepEqual(run('2028-03-31T15:00:00.000Z').nextExpiry, { unavailableFromJst: '2028-06-02', remainingUnits: 70 });
  assert.equal(run('2028-06-02T12:00:00+09:00').nextExpiry, null);
  const used = { ...usage, allocations: [{ grantId: 'earlyA', units: 95 }, { grantId: 'earlyB', units: 5 }] };
  assert.deepEqual(run('2028-02-29T12:00:00+09:00', { movements: [used] }).nextExpiry,
    { unavailableFromJst: '2028-06-02', remainingUnits: 70 });
});
test('held or conflicting inputs emit no balance and no deadline; units are never guessed', () => {
  for (const changes of [{ coverage: { state: 'incomplete' } }, { scope: { ...scope, unit: 'half_day' } },
    { movements: [usage, { ...usage, approvalRevision: 'rev-2' }] }]) {
    const result = run('2028-02-29T00:00:00+09:00', changes);
    assert.equal(result.status, 'held');
    assert.equal(Object.hasOwn(result, 'nextExpiry'), false);
    assert.equal(Object.hasOwn(result, 'availableUnits'), false);
  }
});
