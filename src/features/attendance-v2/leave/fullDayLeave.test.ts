import { expect, it } from 'vitest';
import { projectFullDayLeave } from './fullDayLeave';
const scope = { employerId: 'e', workerId: 'w', leaveTypeId: 'annual', leaveKind: 'statutory',
  unit: 'half_day', policyRevision: 'r', ledgerRevision: 'l' } as const;
const day = { ...scope, applicationId: 'a', approvalRevision: 'v', workDate: '2027-02-01', scheduleRevision: 's',
  payrollRevision: 'p', plannedSeconds: 28800, actualSeconds: 0, paidSeconds: 28800 };
const use = { kind: 'approved_usage', id: 'u', applicationId: 'a', approvalRevision: 'v', evidenceRef: 'e1',
  sequence: 1, effectiveDateJst: day.workDate, allocations: [{ grantId: 'g', units: 2 }] } as const;
const snap = { scope, coverage: { state: 'complete', fromJst: '2027-01-01', throughJst: '2027-12-31' },
  grants: [{ id: 'g', evidenceRef: 'grant', availableFromJst: '2027-01-01', units: 10,
    expiry: { kind: 'expires', unavailableFromJst: '2027-04-01' } }], movements: [use, use] } as const;
const at = Date.parse('2027-02-10T00:00:00+09:00');
it('X07 derives one schedule and pay effect even on replay and reverses by the original key', () => {
  const result = projectFullDayLeave(at, scope, snap, day);
  expect(result).toMatchObject({ status: 'projected', workedSeconds: 0, availableUnits: 8,
    schedule: { coveredSeconds: 28800 }, payroll: { paidSeconds: 28800 } });
  expect(projectFullDayLeave(at, scope, { ...snap, movements: [use] }, day)).toEqual(result);
  const cancel = { kind: 'cancel_usage', id: 'c', evidenceRef: 'e2', sequence: 2, effectiveDateJst: '2027-02-02',
    usageId: 'u', expectedApprovalRevision: 'v' } as const;
  if (result.status !== 'projected') throw Error();
  expect(projectFullDayLeave(at, scope, { ...snap, movements: [use,cancel] }, day))
    .toMatchObject({ status: 'withdrawn', key: result.key, availableUnits: 10 });
});
it('holds for actual work, unknown work, mismatched identity and superseded approvals', () => {
  for (const patch of [{ actualSeconds: 60 }, { actualSeconds: null }, { workerId: 'other' }, { approvalRevision: 'old' }])
    expect(projectFullDayLeave(at, scope, snap, { ...day, ...patch })).toEqual({ status: 'held' });
});
