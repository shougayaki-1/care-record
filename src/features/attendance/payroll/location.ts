import { z } from 'zod';
import { currentMonth, dateRange, rowKey, shiftDay, validMonth } from './presentation';
import { validRegisterStatus, type RegisterStatus } from './registerPresentation';
import type { Row } from './schema';

export type PayrollLocation = {
  month: string; staff: string; filter: string; page: number;
  status?: RegisterStatus;
  row?: string; statement?: string; day?: string;
};
type Params = Pick<URLSearchParams, 'get'> & Partial<Pick<URLSearchParams, 'getAll'>>;
type Selection = Pick<PayrollLocation, 'row' | 'statement' | 'day'>;
const id = z.uuid();
const date = z.iso.date();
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

// A position is never a batch selection or authority to read a detail. Match
// it against the freshly authorized register, including its statement version.
export function payrollRowMatches(scope: PayrollLocation, row: Row) {
  return scope.row === rowKey(row) && scope.statement === (row.statementId ?? undefined);
}

function selection({ month, staff, filter, row, statement, day }: PayrollLocation): Selection {
  if (!row) return {};
  const parts = row.split('/');
  const [person, contract, start, end] = parts;
  if (parts.length !== 4 || !id.safeParse(person).success || (staff !== 'all' && staff !== person)) return {};
  const missing = !contract && !start && !end;
  const period = missing ? 'missing' : start + '_' + end;
  if ((filter !== 'all' && period !== filter) || !validPeriod(period, month)
    || (!missing && !id.safeParse(contract).success)
    || (statement != null && (missing || !id.safeParse(statement).success))) return {};
  return {
    row, ...(statement && { statement }),
    ...(day && start <= day && day < end && date.safeParse(day).success && { day }),
  };
}

// A detail screen's staff and period are not necessarily the list filters.
export function payrollLocation(params: Params): PayrollLocation {
  const month = [params.get('payrollMonth'), params.get('month')].find(m => m && validMonth(m)) ?? currentMonth();
  const staff = params.get('payrollStaff') ?? params.get('staff') ?? 'all';
  const filter = params.get('payrollPeriod') ?? '';
  const page = params.get('payrollPage') ?? '';
  const status = params.get('payrollStatus');
  const scope = {
    month, staff: staffId.test(staff) ? staff.toLowerCase() : 'all',
    filter: validPeriod(filter, month) ? filter : 'all',
    ...(validRegisterStatus(status) && (params.getAll?.('payrollStatus').length ?? 1) === 1 && { status }),
    page: /^[1-9]\d{0,5}$/u.test(page) ? Number(page) - 1 : 0,
  };
  if (!validMonth(params.get('payrollMonth') ?? undefined)
    || ['payrollMonth', 'payrollStaff', 'payrollPeriod', 'payrollRow', 'payrollStatement', 'payrollDay']
      .some(key => (params.getAll?.(key).length ?? 0) > 1)) return scope;
  return { ...scope, ...selection({
    ...scope, row: params.get('payrollRow') ?? undefined, statement: params.get('payrollStatement') ?? undefined,
    day: params.get('payrollDay') ?? undefined,
  }) };
}

export function payrollReturnQuery(scope: PayrollLocation) {
  const { month, staff, filter, page } = scope;
  const query = new URLSearchParams({ payrollMonth: month, payrollStaff: staff, payrollPage: String(page + 1) });
  if (filter !== 'all') query.set('payrollPeriod', filter);
  if (validRegisterStatus(scope.status)) query.set('payrollStatus', scope.status);
  const { row, statement, day } = selection(scope);
  if (row) query.set('payrollRow', row);
  if (statement) query.set('payrollStatement', statement);
  if (day) query.set('payrollDay', day);
  return query.toString();
}

export function payrollHref(scope: PayrollLocation) {
  const query = new URLSearchParams(payrollReturnQuery(scope));
  query.set('month', scope.month);
  if (scope.staff !== 'all') query.set('staff', scope.staff);
  return '/app/attendance-v2/payroll?' + query.toString();
}

// Called only after a successful settings save. The caller supplies the
// contract from the re-read saved term, not from the URL or form. Only the
// unconfigured row may change identity on this explicitly completed path.
export function payrollSetupReturn(
  scope: PayrollLocation, personId: string, registeredContract?: string, rows: Row[] = [],
): PayrollLocation {
  if (!id.safeParse(personId).success || scope.row !== personId + '///'
    || scope.statement || (scope.staff !== 'all' && scope.staff !== personId)) return scope;
  // The old "missing" or preparation filter can exclude the new row. Keep
  // this employee and closing month, without restoring obsolete filters.
  const fallback: PayrollLocation = { month: scope.month, staff: personId, filter: 'all', page: 0 };
  if (!id.safeParse(registeredContract).success) return fallback;
  const candidates = rows.filter(row => row.staffId === personId && row.contractId === registeredContract
    && row.canManage && row.reason !== 'archive'
    && validPeriod(periodKey(row), scope.month) && periodKey(row) !== 'missing');
  if (candidates.length !== 1) return fallback;
  const selected = { ...fallback, filter: periodKey(candidates[0]), row: rowKey(candidates[0]),
    statement: candidates[0].statementId ?? undefined };
  return { ...fallback, filter: selected.filter, ...selection(selected) };
}
