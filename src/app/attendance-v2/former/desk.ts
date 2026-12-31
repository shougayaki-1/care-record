import 'server-only';
import { z } from 'zod';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { createSessionClient, getAuthedUser } from '@/utils/supabase/auth';
import { sanitizeDbError, withSafeError } from '@/utils/errors';

const session = z.object({ id: z.uuid(), sessionId: z.uuid() });
type Session = z.infer<typeof session>;
const admission = z.strictObject({
  correctionOpen: z.boolean(),
  readOnly: z.literal(true).optional(),
  statements: z.array(z.strictObject({
    from: z.iso.date(), through: z.iso.date(), lastDay: z.iso.date(),
    gross: z.int().positive(), rate: z.int().positive(), seconds: z.int().positive(),
  }).refine(r => r.from <= r.through && r.seconds * r.rate === r.gross * 3600)),
});
const receipt = z.strictObject({ receipt: z.uuid() });
const request = z.discriminatedUnion('purpose', [
  z.strictObject({ purpose: z.literal('correction'), day: z.iso.date() }),
  z.strictObject({ purpose: z.enum(['disclosure', 'inquiry']), day: z.null() }),
]);

async function current(pin: Session) {
  if (!isAttendanceV2RuntimePermitted()) return false;
  const user = await getAuthedUser();
  return pin.id === user.id && pin.sessionId === user.sessionId && isAttendanceV2RuntimePermitted();
}

async function call(action: string, desk?: string, day?: string) {
  const db = await createSessionClient();
  if (!isAttendanceV2RuntimePermitted()) return null;
  const { data, error } = await db.rpc('attendance_v2_former_desk', {
    p_action: action, ...(desk ? { p_desk: desk } : {}), ...(day ? { p_day: day } : {}),
  });
  if (error) throw sanitizeDbError(error, 'attendanceV2.former');
  return data;
}

// A former worker may no longer have a selected organization. Never derive
// the former desk from the current office or restore any business rights.
export async function readFormerDesks() {
  return withSafeError('readFormerDesks', async () => {
    if (!isAttendanceV2RuntimePermitted()) return null;
    const pin = session.parse(await getAuthedUser());
    const list = z.array(z.uuid()).safeParse(await call('list'));
    if (!list.success || !list.data.length) return null;
    const desks = [];
    for (const desk of list.data) {
      if (!await current(pin)) return null;
      const item = admission.safeParse(await call('view', desk));
      if (!item.success) return null;
      desks.push({ desk, ...item.data });
    }
    return await current(pin) ? { pin, desks } : null;
  });
}

export async function submitFormerContact(pin: Session, desk: string, form: FormData) {
  return withSafeError('submitFormerContact', async () => {
    if (!await current(pin) || !z.uuid().safeParse(desk).success) return null;
    if (form.getAll('purpose').length !== 1 || form.getAll('day').length > 1) return null;
    const input = request.safeParse({ purpose: form.get('purpose'), day: form.get('day') });
    if (!input.success) return null;
    const parsed = receipt.safeParse(await call(input.data.purpose, desk, input.data.day ?? undefined));
    return parsed.success && await current(pin) ? parsed.data.receipt : null;
  });
}
