import 'server-only';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { readSelfAttendanceActiveWorkspace } from '@/app/app/attendance-v2/me/readSelfAttendanceWorkspace';
import { pinWorkspace } from '@/app/app/attendance-v2/admin/identity/additional/additionalIdentityWeb';
import { createSessionClient } from '@/utils/supabase/auth';
import { sanitizeDbError, withSafeError } from '@/utils/errors';
import type { Json } from '@/types/database.generated';
import { extensionReason, visitDutyDate, visitDutyPin, visitDutyVersion } from './visitDutyContract';
import { visitDutyEnabled } from './visitDutyPorts';
import type { VisitDutyOwnPin } from './visitDutyWeb';

const seconds = z.int().min(0).max(86400);
const note = z.string().trim().min(1).max(240).regex(/^[^\p{Cc}\p{Cf}\p{Cs}]+$/u);
const span = { pin: visitDutyPin, startSecond: seconds, endSecond: seconds };
const correction = z.strictObject({
  ...span, pin: visitDutyPin.nullable(), reason: extensionReason, proposedEnd: seconds,
}).refine(x => x.startSecond < x.endSecond && x.endSecond < x.proposedEnd);
const comparison = z.strictObject({
  ...span, worker: z.string().min(1).max(120), grant: visitDutyVersion,
  state: z.enum(['unlinked', 'pending', 'conflict', 'stale', 'excluded', 'matched']),
  work: seconds.nullable(), extra: seconds.nullable(), billed: seconds.nullable(), burden: seconds.nullable(),
  reason: note.nullable(), change: extensionReason.nullable(), proposedEnd: seconds.nullable(),
}).refine(x => x.startSecond < x.endSecond && !!x.change === !!x.proposedEnd);
export type VisitComparison = Omit<z.infer<typeof comparison>, 'pin' | 'grant'>;
export type VisitCorrection = Omit<z.infer<typeof correction>, 'pin'>;

const decision = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('return') }),
  z.strictObject({ action: z.literal('pending') }),
  z.strictObject({ action: z.literal('claim'), billed: seconds, burden: seconds, reason: note.nullable() }),
]).refine(x => x.action !== 'claim' || !!x.burden === !!x.reason);

async function call(day: string, owner: string, own: boolean, action: string, input: Json) {
  if (!visitDutyEnabled() || !visitDutyDate.safeParse(day).success) return null;
  const w = await readSelfAttendanceActiveWorkspace();
  if (!w || pinWorkspace(w) !== owner) return null;
  const db = await createSessionClient();
  if (!visitDutyEnabled()) return null;
  const { data, error } = await db.rpc(own ? 'attendance_v2_visit_correction' : 'attendance_v2_visit_reconciliation',
    { p_org: w.organizationId, p_day: day, p_action: action, p_input: input });
  if (error) throw sanitizeDbError(error, 'attendance.visit-reconciliation');
  const after = await readSelfAttendanceActiveWorkspace();
  return after && pinWorkspace(after) === owner && visitDutyEnabled() ? data : null;
}
const saved = z.strictObject({ status: z.literal('saved') });

export async function readVisitComparisons(day: string) {
  if (!visitDutyEnabled()) return [];
  const w = await readSelfAttendanceActiveWorkspace();
  if (!w) return [];
  const owner = pinWorkspace(w);
  const result = z.array(comparison).safeParse(await call(day, owner, false, 'list', {}));
  if (!result.success) return [];
  return result.data.map(({ pin, grant, ...view }) => {
    async function save(raw: unknown) {
      'use server';
      return withSafeError('recordVisitComparison', async () => {
        const command = decision.safeParse(raw);
        if (!command.success) return false;
        const { action, ...params } = command.data;
        return saved.safeParse(await call(day, owner, false, action, { ...params, pin, grant, request: randomUUID() })).success;
      }).catch(() => false);
    }
    return { view, save };
  });
}
export async function readVisitCorrections({ workDate, workspace }: VisitDutyOwnPin) {
  const result = z.array(correction).max(32).safeParse(await call(workDate, workspace, true, 'list', {}));
  if (!result.success) return [];
  return result.data.map(({ pin, ...view }) => {
    async function submit() {
      'use server';
      return withSafeError('submitVisitCorrection', async () =>
        saved.safeParse(await call(workDate, workspace, true, 'submit', { pin, request: randomUUID() })).success
      ).catch(() => false);
    }
    return { view, submit: pin ? submit : undefined };
  });
}
