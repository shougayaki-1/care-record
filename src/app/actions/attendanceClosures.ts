'use server';

import { z } from 'zod';
import { assertAttendanceAccess, attendanceError } from '@/features/attendance/access';
import { ExpectedActionError, withActionResult } from '@/utils/errors';
import { createSessionClient } from '@/utils/supabase/auth';

const ownClosureHistory = z.strictObject({
  before: z.iso.date().nullable(),
  entries: z.union([
    z.strictObject({ month: z.iso.date(), reopened: z.boolean() }),
    z.strictObject({
      start: z.iso.date(), end: z.iso.date(), revision: z.number().int().positive(),
      sealedAt: z.iso.datetime({ offset: true }), workedSeconds: z.number().int().nonnegative(),
    }),
  ]).array(),
});

export type ClosureHistory = z.infer<typeof ownClosureHistory>;

export async function getOwnClosureHistory(organizationId: string, before: string | null) {
  return withActionResult('getOwnClosureHistory', async () => {
    await assertAttendanceAccess(organizationId, null, 'own');
    if (!z.iso.date().nullable().safeParse(before).success) {
      throw new ExpectedActionError('VALIDATION_ERROR', '対象期間を確認してください。');
    }
    const client = await createSessionClient();
    const { data, error } = await client.rpc('read_attendance_own_closes', {
      p_org: organizationId, p_before: before ?? undefined,
    });
    if (error) attendanceError(error, organizationId);
    return ownClosureHistory.parse(data);
  });
}
