import { z } from 'zod';
import { payrollHref, payrollLocation, payrollReturnQuery } from './payroll/location';
import { validMonth } from './payroll/presentation';
import type { AttendanceAccess } from './settings';
import { staffOriginQuery } from '@/features/people/staffLocation';

export const home = '/app/attendance-v2';
export const destinations = {
  self: home + '/me',
  connector: home + '/me/connector',
  personal: home + '/me/work',
  statements: home + '/me/statements',
  work: home + '/work',
  released: home + '/group-total',
  payroll: home + '/payroll',
  settings: home + '/settings',
  workSettings: home + '/settings/work',
  payrollSettings: home + '/settings/payroll',
  recalculation: home + '/recalculation',
} as const;

export function attendanceNavigation(a: AttendanceAccess & { publishedTotal?: boolean }) {
  const work = a.attendance || a.any_attendance || a.internal_approve || a.any_internal_approve;
  const managePayroll = a.payroll_manage || a.any_payroll_manage;
  const payroll = managePayroll || a.payroll_read || a.any_payroll_read;
  const settings = a.owner || a.work_settings || a.payroll_settings || managePayroll;
  const self = Boolean(a.own && a.staffId);
  const tabs = [
    { label: 'マイ勤怠', href: destinations.self, show: self },
    { label: '勤怠管理', href: destinations.work, show: work },
    { label: '給与管理', href: destinations.payroll, show: payroll },
    { label: '勤怠・給与設定', href: destinations.settings, show: settings },
  ].filter(item => item.show);
  // People may withdraw an existing OAuth consent without a staff link.
  // The server lists only their own invitations in this workspace.
  const paths = new Set([home, destinations.connector, ...tabs.map(item => item.href)]);
  // The grant is for a direct recipient link. Do not advertise it in ordinary menus.
  if (a.publishedTotal) paths.add(destinations.released);
  if (self) {
    paths.add(destinations.personal);
    paths.add(destinations.statements);
  }
  if (a.work_settings) paths.add(destinations.workSettings);
  if (managePayroll) paths.add(destinations.payrollSettings);
  if (a.attendance || a.any_attendance || managePayroll) paths.add(destinations.recalculation);
  // A menu grant can allow a list, never an individual subject. All business
  // reads and writes still enforce the current actor, target and operation.
  const landing = work ? destinations.work : payroll ? destinations.payroll : self ? destinations.self : a.publishedTotal ? destinations.released : null;
  return { landing, paths, tabs };
}

// Keep only known list filters while navigating within the selected workspace.
// Never store free-text searches, recipient names, amounts or return URLs.
export function listLocation(path: string, params: Pick<URLSearchParams, 'get'> & Partial<Pick<URLSearchParams, 'getAll'>>) {
  if (path === destinations.payroll) return payrollHref(payrollLocation(params));
  const personal = path === destinations.self || path === destinations.personal;
  if (!personal && path !== destinations.work) return null;
  const saved = new URLSearchParams();
  for (const key of personal ? ['start', 'end', 'day'] : ['start', 'end', 'day', 'staff', 'group']) {
    const value = params.get(key);
    const schema = key === 'staff' || key === 'group' ? z.uuid() : z.iso.date();
    if (value && schema.safeParse(value).success) saved.set(key, value);
  }
  if (params.get('view') === 'list') saved.set('view', 'list');
  if (personal) {
    const closingMonth = personalStatementMonth(params);
    if (closingMonth !== undefined) saved.set('statementMonth', closingMonth);
    return saved.size ? path + '?' + saved : path;
  }
  const status = params.get('workStatus');
  if (status && ['attention', 'pending', 'ready'].includes(status) && (params.getAll?.('workStatus').length ?? 1) === 1) {
    saved.set('workStatus', status);
  }
  // Display coordinates only: a mode and the exact period to return to
  // after visiting a dependency date. They confer no read or close authority.
  const mode = params.get('workMode');
  if (mode && ['daily', 'closing', 'actuals'].includes(mode) && (params.getAll?.('workMode').length ?? 1) === 1) {
    saved.set('workMode', mode);
  }
  const closeStart = params.get('closeStart');
  const closeEnd = params.get('closeEnd');
  if (saved.has('staff') && saved.has('workMode') && closeStart && closeEnd
    && (params.getAll?.('closeStart').length ?? 1) === 1 && (params.getAll?.('closeEnd').length ?? 1) === 1
    && z.iso.date().safeParse(closeStart).success && z.iso.date().safeParse(closeEnd).success
    && closeStart < closeEnd && Date.parse(closeEnd) - Date.parse(closeStart) <= 62 * 86_400_000) {
    saved.set('closeStart', closeStart);
    saved.set('closeEnd', closeEnd);
  }
  const page = params.get('page');
  if (page && /^[1-9]\d{0,5}$/u.test(page) && Number(page) <= 100_000) saved.set('page', page);
  if (saved.has('staff') && validMonth(params.get('payrollMonth') ?? undefined)) {
    for (const [key, value] of new URLSearchParams(payrollReturnQuery(payrollLocation(params)))) saved.set(key, value);
  }
  // The originating staff detail remains a display hint through a visit to
  // an original or settings. WorkExplorer rechecks staff permission and
  // matches the freshly authorised staff before offering the return link.
  if (params.getAll?.('staff').length === 1) {
    const origin = staffOriginQuery(params, saved.get('staff') ?? undefined);
    if (origin) for (const [key, value] of origin) saved.set(key, value);
  }
  return saved.size ? path + '?' + saved : path;
}

// The statement closing month is a separate display filter, never a work period.
export function personalStatementMonth(params: Pick<URLSearchParams, 'get'> &
  Partial<Pick<URLSearchParams, 'getAll'>>, statements = false) {
  const key = statements ? 'month' : 'statementMonth';
  if ((params.getAll?.(key).length ?? 1) > 1) return undefined;
  const value = params.get(key);
  if (value === 'all' || (statements && (value === null || value === ''))) return 'all';
  return value !== null && validMonth(value) ? value : undefined;
}
