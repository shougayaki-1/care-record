import 'server-only';

import { z } from 'zod';
import { assertOrgRole, createSessionClient } from '@/utils/supabase/auth';
import { ExpectedActionError, sanitizeDbError } from '@/utils/errors';
import type { AttendanceAction } from '@/utils/permissions';
import { accessSchema } from './settings';

export function attendanceError(error: { code?: string }, organizationId: string): never {
  if (error.code === '42501') throw new ExpectedActionError('FORBIDDEN', 'この操作の権限がありません。所属と担当を確認してください。');
  if (error.code === '40001') throw new ExpectedActionError('VERSION_CONFLICT', '設定が更新されました。最新の内容を確認してください。');
  if (error.code === '22023' || error.code === '23514') {
    throw new ExpectedActionError('VALIDATION_ERROR', '対象と期間、入力内容を確認してください。');
  }
  throw sanitizeDbError(error, 'attendance.settings', { organizationId });
}

export async function readAttendanceAccess(organizationId: string, staffId: string | null = null) {
  await assertOrgRole(organizationId);
  if (!z.uuid().safeParse(organizationId).success || (staffId !== null && !z.uuid().safeParse(staffId).success)) {
    throw new ExpectedActionError('VALIDATION_ERROR', '事業所と職員を確認してください。');
  }
  const client = await createSessionClient();
  const { data, error } = await client.rpc('read_attendance_access', {
    p_org: organizationId, p_staff: staffId ?? undefined,
  });
  if (error) attendanceError(error, organizationId);
  return accessSchema.parse(data);
}

export async function assertAttendanceAccess(organizationId: string, staffId: string | null, action: AttendanceAction) {
  const permissions = await readAttendanceAccess(organizationId, staffId);
  if (!permissions[action]) throw new ExpectedActionError('FORBIDDEN', 'この対象を操作する権限がありません。');
}
