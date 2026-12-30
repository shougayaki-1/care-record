import type { SelfVerifiedDay } from '@/features/attendance-v2/self-actuals/selfVerifiedActuals';
import type { SelfAttendanceView } from '@/features/attendance-v2/self-service/SelfAttendanceDashboard';

/** Presentation only. Callers pass a date from an already admitted month/read.
 * A fragment never selects a record or carries a scope or return URL. */
export const ownDayLinks = (day: string) => {
  const month = day.slice(0, 7);
  const me = '/app/attendance-v2/me';
  const query = `?month=${month}&date=${day}`;
  return {
    actual: me + '/actuals' + query + '#verified-actuals-selected-title',
    confirmed: me + '/confirmed-schedule' + query + '#schedule-' + day,
    myDay: me + '?month=' + month + '&sourceDate=' + day + '#my-attendance-source-title',
  };
};

type Application = Extract<SelfAttendanceView, { state: 'ready' }>['applications'][number];
type LeaveInput = Pick<Application, 'kind' | 'status'> & { responseDueAt?: string | null };

/** The dashboard already has the admitted monthly applications. No separate read or ledger inference. */
export function summarizeOwnLeave(applications: readonly LeaveInput[], snapshotAt: string) {
  const at = Date.parse(snapshotAt);
  let total = 0, pending = 0, returned = 0, overdue = 0;
  for (const row of applications) {
    if (row.kind !== 'leave') continue;
    total++;
    if (row.status === 'pending') pending++;
    if (row.status !== 'returned') continue;
    returned++;
    if (row.responseDueAt && Date.parse(row.responseDueAt) < at) overdue++;
  }
  return { total, pending, returned, overdue };
}

/** A prior approved amount comes from the admitted observation, not the schedule.
 * Only compare two known amounts; remanded/recheck isn't a zero-hour revision. */
export function actualVersionComparison(day: SelfVerifiedDay) {
  if (!('previousApprovedSeconds' in day) || day.previousApprovedSeconds === undefined) return null;
  const previous = day.previousApprovedSeconds;
  const current = day.state === 'verified-work' || day.state === 'pending' ? day.seconds : null;
  return {
    previous,
    change: current !== null ? current - previous : null,
    kind: day.state === 'verified-work' ? 'approved' as const :
      day.state === 'pending' ? 'proposed' as const : 'unknown' as const,
  };
}
