import { z } from 'zod';
import { validMonth } from '@/features/attendance/payroll/presentation';

const staffIdSchema = z.uuid();
type Params = Pick<URLSearchParams, 'get'> & Partial<Pick<URLSearchParams, 'getAll'>>;

// Display navigation only: the caller verifies the current staff permission
// and matches the origin against its own freshly authorized results.
export function staffRelatedQuery(staffId: string, month: string) {
  return new URLSearchParams({ from: 'staff', originStaff: staffId, originMonth: month });
}

// Transport coordinates only when they match the current selected staff.
// This carries display context; it is not proof of permission to open staff.
export function staffOriginQuery(params: Params, expectedStaffId: string | undefined): URLSearchParams | null {
  if (['from', 'originStaff', 'originMonth'].some(key => params.getAll?.(key).length !== 1) || params.get('from') !== 'staff') return null;
  const id = params.get('originStaff');
  const month = params.get('originMonth');
  if (!id || !staffIdSchema.safeParse(id).success || id !== expectedStaffId || !month || !validMonth(month)) return null;
  return staffRelatedQuery(id, month);
}

export function staffReturnHref(params: Params, authorizedStaffId: string | undefined): string | null {
  const origin = staffOriginQuery(params, authorizedStaffId);
  return origin && '/app/staff?' + new URLSearchParams({ staff: origin.get('originStaff')!, pane: 'basic', month: origin.get('originMonth')! });
}
