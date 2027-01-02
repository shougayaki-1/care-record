'use server';

import { z } from 'zod';
import { asJson, asNullableRpcArg } from '@/types/json';
import { ExpectedActionError, withActionResult } from '@/utils/errors';
import { assertOwner, createSessionClient } from '@/utils/supabase/auth';
import { attendanceError, readAttendanceAccess } from '@/features/attendance/access';
import { attendanceSettings, settingChange, type SettingChange } from '@/features/attendance/settings';

export async function getAttendanceAccess(organizationId: string, staffId: string | null = null) {
  return withActionResult('getAttendanceAccess', async () => {
    const access = await readAttendanceAccess(organizationId, staffId);
    // A selected person's management controls need only the scoped result.
    // The published-total menu hint is unrelated to that subject.
    if (staffId !== null) return { ...access, publishedTotal: false };
    // A published aggregate can have a different audience from the roster.
    // An unavailable historical release never disables ordinary attendance.
    const client = await createSessionClient();
    const publishedTotal = await Promise.resolve(client.rpc('has_attendance_total_access', { p_org: organizationId }))
      .then(({ data, error }) => !error && data === true, () => false);
    return { ...access, publishedTotal };
  });
}

async function loadSettings(organizationId: string) {
  const client = await createSessionClient();
  const { data, error } = await client.rpc('read_attendance_settings', { p_org: organizationId });
  if (error) attendanceError(error, organizationId);
  return attendanceSettings.parse(data);
}

export async function getAttendanceSettings(organizationId: string) {
  return withActionResult('getAttendanceSettings', async () => {
    await assertOwner(organizationId);
    if (!z.uuid().safeParse(organizationId).success) throw new ExpectedActionError('VALIDATION_ERROR', '事業所を確認してください。');
    return loadSettings(organizationId);
  });
}

// The session RPC checks current ownership, locks the target, appends the
// version and records its audit event in the same database transaction.
export async function saveAttendanceSetting(organizationId: string, input: SettingChange) {
  return withActionResult('saveAttendanceSetting', async () => {
    await assertOwner(organizationId);
    const change = settingChange.safeParse(input);
    if (!change.success || !z.uuid().safeParse(organizationId).success) {
      throw new ExpectedActionError('VALIDATION_ERROR', '入力した内容を確認してください。');
    }
    const client = await createSessionClient();
    const item = change.data;
    const org = { p_org: organizationId };
    const result = await (async () => {
      switch (item.kind) {
        case 'member':
          return client.rpc('set_attendance_permissions', {
            ...org, p_member: item.id, p_permissions: asJson(item.permissions), p_version: item.version,
          });
        case 'office':
          return client.rpc('set_attendance_office', {
            ...org, p_version: item.version, p_enabled: item.enabled,
            p_manual_approval: item.manualApproval, p_confirm_employer: item.employerConfirmed,
          });
        case 'staff':
          return client.rpc('set_attendance_staff', {
            ...org, p_staff: item.id, p_version: item.version, p_binding_version: item.bindingVersion,
            p_confirm_binding: item.confirmBinding, p_starts_on: asNullableRpcArg(item.startsOn),
            p_ends_before: asNullableRpcArg(item.endsBefore), p_group: asNullableRpcArg(item.groupId),
            p_excluded: item.excluded, p_payroll_excluded: item.payrollExcluded, p_rehire: item.rehire,
          });
        case 'group':
          return client.rpc('create_attendance_group', { ...org, p_name: item.name });
      }
    })();
    if (result.error) attendanceError(result.error, organizationId);
    // Never reflect the submitted model. Read the latest authorized state.
    return loadSettings(organizationId);
  });
}
