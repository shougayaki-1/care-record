import 'server-only';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { isAttendanceV2CorrectionPermitted } from '@/features/attendance-v2/correction-review/correctionServer';
import { createSessionClient } from '@/utils/supabase/auth';
import { punchAdmission } from './punchWeb';

const milliseconds = z.number().int().safe().nonnegative();
const seconds = z.number().int().min(1).max(86400);
const result = z.strictObject({
  date: z.iso.date(),
  state: z.enum(['not-submitted', 'pending', 'approved', 'returned', 'source-changed']),
  originalMs: milliseconds.max(86400000),
  originalUntil: milliseconds,
  approvedSeconds: seconds.nullable(),
  applicationSeconds: seconds.nullable(),
  provisionalMs: milliseconds.max(86400000),
  reason: z.string().min(1).max(500).nullable(),
  requestedUntil: milliseconds.nullable(),
  editable: z.boolean(),
  pin: z.string().regex(/^[0-9a-f]{64}$/u),
});

export type ClockCorrection = z.infer<typeof result>;

export async function readClockCorrection(scope: string, date: unknown) {
  const day = z.iso.date().safeParse(date);
  if (!day.success || !isAttendanceV2CorrectionPermitted()) return null;
  const current = await punchAdmission();
  if (!current || current.scope !== scope) return null;
  const db = await createSessionClient();
  if (!isAttendanceV2CorrectionPermitted()) return null;
  const { data, error } = await db.rpc('read_attendance_v2_punch_correction', { ...current.args, p_day: day.data });
  const found = result.safeParse(data);
  if (error || !found.success || found.data.date !== day.data) return null;
  const v = found.data;
  if (v.state === 'pending' && (v.editable || v.applicationSeconds === null ||
      v.provisionalMs !== v.applicationSeconds * 1000 || !v.reason)) return null;
  if (v.state === 'approved' && (v.approvedSeconds === null || v.provisionalMs !== v.approvedSeconds * 1000)) return null;
  return (await punchAdmission())?.scope === scope && isAttendanceV2CorrectionPermitted() ? v : null;
}

export async function requestClockCorrection(scope: string, date: string, pin: string, form: FormData) {
  if (!isAttendanceV2CorrectionPermitted()) return false;
  const current = await punchAdmission();
  if (!current || current.scope !== scope || !z.iso.date().safeParse(date).success
    || !/^[a-f0-9]{64}$/u.test(pin) || form.getAll('end').length !== 1 || form.getAll('reason').length !== 1) return false;
  const end = form.get('end');
  const reason = z.string().trim().min(1).max(500).safeParse(form.get('reason'));
  if (typeof end !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/u.test(end) || !reason.success) return false;
  const [hours, minutes, secs = 0] = end.split(':').map(Number);
  const db = await createSessionClient();
  if (!isAttendanceV2CorrectionPermitted()) return false;
  const { data, error } = await db.rpc('request_attendance_v2_punch_correction', {
    ...current.args, p_day: date, p_until_second: hours * 3600 + minutes * 60 + secs,
    p_pin: pin, p_request: randomUUID(), p_reason: reason.data,
  });
  return !error && data === true && (await punchAdmission())?.scope === scope && isAttendanceV2CorrectionPermitted();
}
