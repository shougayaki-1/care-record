import { currentMonth, dateRange, shiftDay, validMonth } from './presentation';
import type { Row } from './schema';

export type PayrollLocation = { month: string; staff: string; filter: string; page: number };
const staffId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function periodKey(row: Pick<Row, 'periodStart' | 'periodEnd'>) {
  return row.periodStart && row.periodEnd ? row.periodStart + '_' + row.periodEnd : 'missing';
}

export function periodLabel(key: string) {
  if (key === 'missing') return '期間未設定';
  const [start, end] = key.split('_');
  return dateRange(start, end);
}

function validPeriod(key: string, month: string) {
  if (key === 'missing') return true;
  if (!/^\d{4}-\d\d-\d\d_\d{4}-\d\d-\d\d$/u.test(key)) return false;
  const [start, end] = key.split('_');
  return start < end && [start, end].every(day => Number.isFinite(Date.parse(day)) && shiftDay(day, 0) === day)
    && shiftDay(end, -1).slice(0, 7) === month;
}

// A detail screen's staff and period are not necessarily the filters that
// produced it. Carry only dates, the selected roster ID and a page number.
export function payrollLocation(params: Pick<URLSearchParams, 'get'>): PayrollLocation {
  const month = [params.get('payrollMonth'), params.get('month')].find(m => m && validMonth(m)) ?? currentMonth();
  const staff = params.get('payrollStaff') ?? params.get('staff') ?? 'all';
  const filter = params.get('payrollPeriod') ?? '';
  const page = params.get('payrollPage') ?? '';
  return {
    month, staff: staffId.test(staff) ? staff.toLowerCase() : 'all',
    filter: validPeriod(filter, month) ? filter : 'all',
    page: /^[1-9]\d{0,5}$/u.test(page) ? Number(page) - 1 : 0,
  };
}

export function payrollReturnQuery({ month, staff, filter, page }: PayrollLocation) {
  const query = new URLSearchParams({ payrollMonth: month, payrollStaff: staff, payrollPage: String(page + 1) });
  if (filter !== 'all') query.set('payrollPeriod', filter);
  return query.toString();
}

export function payrollHref(scope: PayrollLocation) {
  const query = new URLSearchParams(payrollReturnQuery(scope));
  query.set('month', scope.month);
  if (scope.staff !== 'all') query.set('staff', scope.staff);
  return '/app/attendance-v2/payroll?' + query.toString();
}
