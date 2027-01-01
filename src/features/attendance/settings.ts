import { z } from 'zod';
import { ATTENDANCE_PERMISSIONS, type AttendancePermission } from '@/utils/permissions';

const version = z.int().nonnegative();
const identifier = z.uuid();
const named = z.object({ id: identifier, name: z.string() });
const grant = z.discriminatedUnion('scope', [
  z.strictObject({ permission: z.enum(ATTENDANCE_PERMISSIONS), scope: z.literal('all'), targetId: z.null() }),
  z.strictObject({ permission: z.enum(ATTENDANCE_PERMISSIONS), scope: z.enum(['staff', 'group']), targetId: identifier }),
]);
const office = z.object({
  version, enabled: z.boolean(), manualApproval: z.boolean(), employerConfirmed: z.boolean(),
});
const employment = z.object({
  id: identifier, version, bindingVersion: version, groupId: identifier.nullable(),
  startsOn: z.iso.date().nullable(), endsBefore: z.iso.date().nullable(),
  excluded: z.boolean(), payrollExcluded: z.boolean(),
});

const period = employment.omit({ id: true, bindingVersion: true }).extend({
  employmentId: identifier.nullable(), needsConfirmation: z.boolean(), formerBinding: z.boolean(),
});

export const attendanceSettings = z.object({
  office,
  groups: named.array(),
  staff: employment.extend({
    name: z.string(), archived: z.boolean(), linked: z.boolean(), memberId: identifier.nullable(), needsConfirmation: z.boolean(),
    periods: period.array().min(1),
  }).array(),
  members: named.extend({
    owner: z.boolean(), available: z.boolean(), version, permissions: grant.array(),
  }).array(),
});

export const settingChange = z.discriminatedUnion('kind', [
  office.extend({ kind: z.literal('office') }).strict(),
  employment.extend({
    kind: z.literal('staff'), confirmBinding: z.boolean(), rehire: z.boolean(),
  }).strict().refine(row => !row.startsOn || !row.endsBefore || row.startsOn < row.endsBefore),
  z.strictObject({ kind: z.literal('group'), name: z.string().trim().min(1).max(60) }),
  z.strictObject({ kind: z.literal('member'), id: identifier, version, permissions: grant.array().max(500) }),
]);

export type AttendanceSettings = z.infer<typeof attendanceSettings>;
export type SettingChange = z.infer<typeof settingChange>;
export type AttendanceGrant = z.infer<typeof grant>;

export const accessSchema = z.object({
  staffId: identifier.nullable(), enabled: z.boolean(), manualApproval: z.boolean(),
  owner: z.boolean(), own: z.boolean(), attendance: z.boolean(), internal_approve: z.boolean(),
  payroll_read: z.boolean(), payroll_manage: z.boolean(), work_settings: z.boolean(), payroll_settings: z.boolean(),
  any_attendance: z.boolean().default(false), any_internal_approve: z.boolean().default(false),
  any_payroll_read: z.boolean().default(false), any_payroll_manage: z.boolean().default(false),
});
export type AttendanceAccess = z.infer<typeof accessSchema>;

export const permissionNames: Record<AttendancePermission, string> = {
  attendance: '勤怠管理', internal_approve: '内勤の承認・差戻し',
  payroll_read: '給与閲覧', payroll_manage: '給与管理',
};

export function distinctLabel(row: { id: string; name: string }, rows: { id: string; name: string }[]) {
  return rows.some(other => other.id !== row.id && other.name === row.name)
    ? row.name + '（' + row.id.slice(-8) + '）' : row.name;
}

export type Audience = { scope: 'all' | 'staff' | 'group'; targetId: string | null; label: string };

export function changePermissions(
  current: AttendanceGrant[], permission: AttendancePermission, selected: Audience[],
): AttendanceGrant[] {
  // The last added choice wins when switching between a subset and the
  // whole office. Removing one capability leaves all other audiences alone.
  const grants = current.filter(item => item.permission !== permission);
  if (selected.at(-1)?.scope === 'all') return [...grants, { permission, scope: 'all', targetId: null }];
  for (const item of selected) {
    if (item.scope !== 'all' && item.targetId) grants.push({ permission, scope: item.scope, targetId: item.targetId });
  }
  return grants;
}

export function offsetDate(day: string | null, offset: -1 | 1) {
  if (!day || !z.iso.date().safeParse(day).success) return '';
  const date = new Date(day + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}
