// Isolated synthetic example from fullDayLeave.test.ts. No database access.
import { projectFullDayLeave } from '../../src/features/attendance-v2/leave/fullDayLeave';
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
const r = projectFullDayLeave(at, scope, snap, day);
if (r.status !== 'projected') throw Error('held');
console.log(JSON.stringify([r.availableUnits, r.workedSeconds, r.schedule.coveredSeconds, r.payroll.paidSeconds]));
