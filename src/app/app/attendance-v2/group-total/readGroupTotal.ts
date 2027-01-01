import 'server-only';
import { z } from 'zod';
import { createSessionClient } from '@/utils/supabase/auth';
import { sanitizeDbError, withSafeError } from '@/utils/errors';
import { readSelfAttendanceActiveWorkspace } from '../me/readSelfAttendanceWorkspace';

const endpoint = z.strictObject({ release: z.uuid(), operation: z.enum(['web', 'api', 'cache', 'export']) });
const projection = z.strictObject({ totalSeconds: z.int().nonnegative() });

export async function canReadGroupTotal(): Promise<boolean> {
  try {
    const active = await readSelfAttendanceActiveWorkspace();
    if (!active) return false;
    const db = await createSessionClient();
    const { data, error } = await db.rpc('has_attendance_total_access', { p_org: active.organizationId });
    return !error && data === true;
  } catch { return false; }
}

export async function readGroupTotal(input: unknown) {
  return withSafeError('readGroupTotal', async () => {
    const active = await readSelfAttendanceActiveWorkspace();
    if (!active) return null;
    const query = endpoint.safeParse(input);
    if (!query.success) return null;
    const db = await createSessionClient();
    // Sole point of release and audit. No client-selected cohort or fallback.
    const { data, error } = await db.rpc('read_attendance_group_total', {
      p_org: active.organizationId, p_release: query.data.release, p_operation: query.data.operation,
    });
    if (error) throw sanitizeDbError(error, 'attendance.total');
    const value = projection.safeParse(data);
    return value.success ? value.data : null;
  });
}
