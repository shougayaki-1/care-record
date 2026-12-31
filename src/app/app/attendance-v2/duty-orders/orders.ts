import 'server-only';
import { randomUUID } from 'node:crypto';
import { asNullableRpcArg } from '@/types/json';
import { z } from 'zod';
import { firstReviewPage, parseReviewPage, type ReviewPosition } from '../reviewPage';
import { createSessionClient } from '@/utils/supabase/auth';
import { sanitizeDbError, withSafeError } from '@/utils/errors';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { readSelfAttendanceActiveWorkspace } from '../me/readSelfAttendanceWorkspace';
import { isManualWorkDate, maxManualDayIntervals } from '../me/manual/manualIntervalInput';
import { verifiedIntervals } from '../initial-reviews/manualInitialReviewWeb';

const pin = z.int().positive();
const day = z.string().refine(isManualWorkDate);
const schema = z.strictObject({
  orderId: z.uuid(),
  card: z.strictObject({
    status: z.literal('ready'), workDate: day,
    strategy: z.enum(['on-submit', 'exceptions', 'two-person', 'self-first']),
    worker: z.string().min(1).max(120), sourceRevision: pin.nullable(),
    intervals: z.strictObject({
      kind: z.enum(['work', 'break']), startSecond: z.int(), endSecond: z.int(),
    }).array().min(1).max(maxManualDayIntervals),
    workedSeconds: pin.max(86400), signed: z.boolean(),
    policyVersion: pin, basis: z.uuid(), expiresAt: z.iso.datetime({ offset: true }),
  }),
});
type Scope = NonNullable<Awaited<ReturnType<typeof readSelfAttendanceActiveWorkspace>>>;
const same = (a: Scope, b: Scope | null) => b && a.actorId === b.actorId
  && a.organizationId === b.organizationId && a.sessionId === b.sessionId;

export function parseDutyOrders(raw: unknown, workDate: string) {
  const orders = schema.array().max(20).safeParse(raw);
  if (!orders.success) return null;
  const cards = [];
  const ids = new Set<string>();
  for (const { orderId, card } of orders.data) {
    const intervals = verifiedIntervals(card);
    if (ids.has(orderId) || !intervals || card.workDate !== workDate ||
      (card.sourceRevision !== null) !== ['two-person', 'self-first'].includes(card.strategy)) return null;
    ids.add(orderId);
    cards.push({ ...card, orderId, intervals });
  }
  return cards;
}

export async function readDutyOrders(workDate: string, position: ReviewPosition = firstReviewPage) {
  const afterId = position.id;
  if (!isAttendanceV2RuntimePermitted() || !day.safeParse(workDate).success ||
    (afterId !== null && !z.uuid().safeParse(afterId).success)) return null;
  const selected = await readSelfAttendanceActiveWorkspace();
  if (!selected) return null;
  const scope: Scope = selected;
  const client = await createSessionClient();
  const { data, error } = await client.rpc('list_attendance_v2_duty_orders_page', {
    p_org: scope.organizationId, p_day: workDate, p_reverse: position.reverse, ...(afterId ? { p_after: afterId } : {}),
  });
  const page = error ? null : parseReviewPage(data, 20, position, raw => parseDutyOrders(raw, workDate), row => row.orderId);
  if (!page || !isAttendanceV2RuntimePermitted() || !same(scope, await readSelfAttendanceActiveWorkspace())) return null;
  const tasks = page.rows.map(row => {
    const { orderId, sourceRevision } = row;
    const requestId = randomUUID();
    async function sign() {
      'use server';
      return withSafeError('signAttendanceDutyOrder', async () => {
        if (!isAttendanceV2RuntimePermitted() || !same(scope, await readSelfAttendanceActiveWorkspace())) return false;
        const db = await createSessionClient();
        const result = await db.rpc('review_attendance_v2_duty_order', {
          p_org: scope.organizationId, p_order: orderId, p_action: 'sign',
          p_expected_revision: asNullableRpcArg<number>(sourceRevision), p_request: requestId,
        });
        if (result.error) throw sanitizeDbError(result.error, 'attendance.duty.sign');
        return z.strictObject({ status: z.literal('signed') }).safeParse(result.data).success
          && isAttendanceV2RuntimePermitted() && !!same(scope, await readSelfAttendanceActiveWorkspace());
      }).catch(() => false);
    }
    return { row, sign };
  });
  return { tasks, next: page.next, previous: page.previous };
}
