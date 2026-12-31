import type { DirectoryQuery } from '@/features/attendance-v2/ordinary-payroll-candidate/payrollVerificationInbox';

export const ORDINARY_PAYROLL_CANDIDATE_PATH = '/app/attendance-v2/admin/ordinary-payroll-candidate';

// Only carry a validated source and page. A stale-link notice is for the
// destination page only, never part of an assignment or a return URL.
export function directorySearch(q: DirectoryQuery) {
  const params = new URLSearchParams();
  if (q.verification) params.set('verification', q.verification);
  if (q.periods) params.set('periods', q.periods);
  if (q.after) params.set('after', q.after);
  if (q.before) params.set('before', q.before);
  return params.size ? '?' + params.toString() : '';
}
