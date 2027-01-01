import 'server-only';
import { z } from 'zod';
import { asNullableRpcArg } from '@/types/json';
import { createSessionClient, getAuthedUser } from '@/utils/supabase/auth';
import { sanitizeDbError, withSafeError } from '@/utils/errors';

const session = z.object({ id: z.uuid(), sessionId: z.uuid() });
type Session = z.infer<typeof session>;
const admission = z.strictObject({
  office: z.string().min(1), lastDay: z.iso.date().optional(), correctionOpen: z.boolean(),
  readOnly: z.literal(true).optional(),
  statements: z.array(z.strictObject({
    from: z.iso.date(), through: z.iso.date(), lastDay: z.iso.date(),
    gross: z.int().nonnegative(), rate: z.int().positive(), seconds: z.int().nonnegative(),
  }).refine(r => r.from <= r.through && BigInt(r.seconds) * BigInt(r.rate) === BigInt(r.gross) * BigInt(3600))),
});
const receipt = z.strictObject({ receipt: z.uuid() });
const request = z.discriminatedUnion('purpose', [
  z.strictObject({ purpose: z.literal('correction'), day: z.iso.date() }),
  z.strictObject({ purpose: z.enum(['disclosure', 'inquiry']), day: z.null() }),
]);

async function current(pin: Session) {
  const user = await getAuthedUser();
  return pin.id === user.id && pin.sessionId === user.sessionId;
}

async function call(action: string, desk?: string, day?: string) {
  const db = await createSessionClient();
  const { data, error } = await db.rpc('payroll_former_desk', {
    p_action: action, p_desk: asNullableRpcArg<string>(desk), p_day: asNullableRpcArg<string>(day),
    p_request: asNullableRpcArg<string>(action === 'list' || action === 'view' ? null : crypto.randomUUID()),
  });
  if (error) throw sanitizeDbError(error, 'payroll.former');
  return data;
}

// A former worker may no longer have a selected organization. Never derive
// the former desk from the current office or restore any business rights.
export async function readFormerDesks() {
  return withSafeError('readFormerDesks', async () => {
    const pin = session.parse(await getAuthedUser());
    const list = z.array(z.uuid()).safeParse(await call('list'));
    if (!list.success || !list.data.length) return null;
    const desks = [];
    for (const desk of list.data) {
      if (!await current(pin)) return null;
      const item = admission.safeParse(await call('view', desk).catch(() => null));
      if (!item.success) continue;
      desks.push({ desk, ...item.data });
    }
    return desks.length && await current(pin) ? { pin, desks } : null;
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
