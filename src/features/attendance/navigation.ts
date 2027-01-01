import type { AttendanceAccess } from './settings';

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
    { label: '公開された労働時間の集計を照会', href: destinations.released, show: a.publishedTotal },
    { label: '給与管理', href: destinations.payroll, show: payroll },
    { label: '勤怠・給与設定', href: destinations.settings, show: settings },
  ].filter(item => item.show);
  // People may withdraw an existing OAuth consent without a staff link.
  // The server lists only their own invitations in this workspace.
  const paths = new Set([home, destinations.connector, ...tabs.map(item => item.href)]);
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
export function listLocation(path: string, params: Pick<URLSearchParams, 'get'>) {
  if (path !== destinations.work && path !== destinations.payroll) return null;
  const saved = new URLSearchParams();
  for (const key of ['month', 'start', 'end', 'day', 'staff', 'group', 'status', 'view']) {
    const value = params.get(key);
    if (value && /^[a-z0-9_-]{1,40}$/i.test(value)) saved.set(key, value);
  }
  if (path === destinations.payroll) {
    const filters = {
      payrollMonth: /^\d{4}-(?:0[1-9]|1[0-2])$/,
      payrollPeriod: /^(?:missing|\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2})$/,
      payrollStaff: /^(?:all|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i,
      payrollPage: /^[1-9]\d{0,5}$/,
    };
    for (const [key, pattern] of Object.entries(filters)) {
      const value = params.get(key);
      if (value && pattern.test(value)) saved.set(key, value);
    }
  }
  return saved.size ? path + '?' + saved : path;
}
