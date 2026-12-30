import { calculateLeaveBalanceAt } from './leaveBalance';

type Args = Parameters<typeof calculateLeaveBalanceAt>;
type FullDay = {
  employerId: string; workerId: string; workDate: string; applicationId: string; approvalRevision: string;
  scheduleRevision: string; payrollRevision: string; plannedSeconds: number; actualSeconds: number | null;
  paidSeconds: number; policyRevision: string;
};

// Rebuild the whole day projection for the current ledger instead of incrementing
// schedule/payroll counters. Payment time is supplied by approved policy.
export function projectFullDayLeave(at: number, expected: Args[1], snapshot: Args[2], day: FullDay) {
  const held = { status: 'held' } as const;
  const balance = calculateLeaveBalanceAt(at, expected, snapshot);
  if (balance.status !== 'calculated' || balance.unit !== 'half_day' || day.employerId !== expected.employerId
    || day.workerId !== expected.workerId || day.policyRevision !== expected.policyRevision
    || day.workDate > balance.asOfDateJst || ![day.scheduleRevision,day.payrollRevision,day.approvalRevision,day.applicationId].every(x => x.trim())
    || !Number.isInteger(day.plannedSeconds) || day.plannedSeconds <= 0 || day.plannedSeconds > 86400
    || !Number.isInteger(day.paidSeconds) || day.paidSeconds < 0 || day.paidSeconds > 86400) return held;
  const applied = new Set(balance.appliedMovementIds);
  const movements = snapshot.movements.filter(m => applied.has(m.id));
  const cancelled = new Set(movements.flatMap(m => m.kind === 'cancel_usage' ? [m.usageId] : []));
  const usages = new Map(movements.flatMap(m => m.kind === 'approved_usage' && m.effectiveDateJst === day.workDate
    ? [[m.id, m] as const] : []));
  const usage = [...usages.values()].find(m => m.applicationId === day.applicationId && m.approvalRevision === day.approvalRevision);
  if (!usage || usage.allocations.reduce((n, v) => n + v.units, 0) !== 2) return held;
  const key = JSON.stringify([expected.employerId, expected.workerId, expected.leaveTypeId, day.workDate, day.applicationId, day.approvalRevision]);
  const basis = { key, ledgerRevision: balance.ledgerRevision, availableUnits: balance.availableUnits };
  if (cancelled.has(usage.id)) return { ...basis, status: 'withdrawn' } as const;
  if (day.actualSeconds !== 0 || [...usages.keys()].some(id => id !== usage.id && !cancelled.has(id))) return held;
  return { ...basis, status: 'projected', workedSeconds: 0,
    schedule: { revision: day.scheduleRevision, coveredSeconds: day.plannedSeconds },
    payroll: { revision: day.payrollRevision, paidSeconds: day.paidSeconds, policyRevision: day.policyRevision } } as const;
}
