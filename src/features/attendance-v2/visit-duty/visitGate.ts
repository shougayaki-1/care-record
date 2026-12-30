import 'server-only';
import { asNullableRpcArg } from '@/types/json';
import { z } from 'zod';
import { readSelfAttendanceActiveWorkspace } from '@/app/app/attendance-v2/me/readSelfAttendanceWorkspace';
import { pinWorkspace } from '@/app/app/attendance-v2/admin/identity/additional/additionalIdentityWeb';
import { createSessionClient } from '@/utils/supabase/auth';
import { sanitizeDbError, withSafeError } from '@/utils/errors';
import type { Json } from '@/types/database.generated';
import { visitDutyEnabled, visitDutyReader } from './visitDutyPorts';
import {
  visitDutyDate, visitDutyDeclaration, visitDutyId, visitDutyPin, visitDutySubmitCommand, visitDutyVersion,
} from './visitDutyContract';
import type { VisitDutyOwnPin } from './visitDutyWeb';

const gate = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('restrict'), gate: visitDutyVersion, source: visitDutyPin, previous: visitDutyId.nullable() }),
  z.strictObject({ status: z.literal('exception'), gate: visitDutyVersion, requestId: visitDutyId,
    ...visitDutyDeclaration.shape }),
]);
const card = z.strictObject({
  id: visitDutyId, worker: z.string().min(1).max(120),
  state: z.enum(['standard', 'pending', 'restrict', 'exception', 'resolved']),
  version: visitDutyVersion.nullable(), head: visitDutyId.nullable(), source: visitDutyPin,
  canResolve: z.boolean(), canExcept: z.boolean(), request: visitDutyId.nullable(), draft: visitDutyDeclaration.nullable(),
}).refine(x => !!x.request === !!x.draft && (!x.canExcept || (x.state === 'restrict' && !!x.request)));
export type GateCard = Pick<z.infer<typeof card>, 'state' | 'worker' | 'canResolve' | 'canExcept' | 'draft'>;

async function call(day: string, owner: string, action: string, input: Json, ticket?: string | null) {
  if (!visitDutyEnabled() || !visitDutyDate.safeParse(day).success) return null;
  const w = await readSelfAttendanceActiveWorkspace();
  if (!w || pinWorkspace(w) !== owner) return null;
  const db = await createSessionClient();
  if (!visitDutyEnabled()) return null;
  const args = { p_org: w.organizationId, p_day: day, p_action: action, p_input: input };
  const result = ticket === undefined ? await db.rpc('attendance_v2_visit_exception', args) :
    await db.rpc('review_attendance_v2_visit_gate', { ...args, p_ticket: asNullableRpcArg<string>(ticket) });
  if (result.error) throw sanitizeDbError(result.error, 'attendance.visit-gate');
  const after = await readSelfAttendanceActiveWorkspace();
  return after && pinWorkspace(after) === owner && visitDutyEnabled() ? result.data : null;
}

export async function readGateForWorker(pin: VisitDutyOwnPin) {
  const value = gate.safeParse(await call(pin.workDate, pin.workspace, 'read', {}));
  if (!value.success) return null;
  const row = value.data;
  if (row.status === 'restrict') {
    async function request(raw: unknown) {
      'use server';
      return withSafeError('requestVisitException', async () => {
        if (!visitDutyEnabled() || row.status !== 'restrict') return false;
        const fresh = await visitDutyReader.readOwn(pin.workDate);
        if (!fresh?.pin || fresh.pin.recordHash !== pin.recordHash || fresh.pin.workspace !== pin.workspace) return false;
        const command = visitDutySubmitCommand.safeParse(raw);
        if (!command.success) return false;
        const out = await call(pin.workDate, pin.workspace, 'appeal', {
          ...command.data, gate: row.gate, source: row.source, previous: row.previous,
        });
        return z.strictObject({ status: z.literal('requested') }).safeParse(out).success;
      }).catch(() => false);
    }
    return { request };
  }
  const { kind, intervals, complete, requestId } = row;
  if (!visitDutySubmitCommand.safeParse({ kind, intervals, complete, requestId }).success) return null;
  async function apply() {
    'use server';
    return withSafeError('submitVisitException', async () => {
      if (!visitDutyEnabled()) return false;
      const out = await call(pin.workDate, pin.workspace, 'submit', { gate: row.gate, requestId });
      return z.strictObject({ status: z.literal('submitted'), id: visitDutyId, workDate: z.literal(pin.workDate) })
        .safeParse(out).success;
    }).catch(() => false);
  }
  return { permit: { draft: { kind, intervals, complete }, apply } };
}

const decision = z.strictObject({
  action: z.enum(['pending', 'restrict', 'exception', 'resolved']),
  reason: z.string().trim().min(1).max(240).regex(/^[^\p{Cc}\p{Cf}\p{Cs}]+$/u),
});
export async function readGatesForReview(day: string) {
  if (!visitDutyEnabled()) return [];
  const w = await readSelfAttendanceActiveWorkspace();
  if (!w) return [];
  const owner = pinWorkspace(w);
  const result = z.array(card).max(20).safeParse(await call(day, owner, 'list', {}, null));
  if (!result.success) return [];
  return result.data.map(({ id, version, source, head, request, ...view }) => {
    async function save(raw: unknown) {
      'use server';
      return withSafeError('reviewVisitGate', async () => {
        if (!visitDutyEnabled()) return false;
        const command = decision.safeParse(raw);
        if (!command.success) return false;
        const { action, reason } = command.data;
        const out = await call(day, owner, action, { reason, version, source, head, request }, id);
        return z.strictObject({ status: z.literal('saved'), version: visitDutyVersion }).safeParse(out).success;
      }).catch(() => false);
    }
    return { view, save };
  });
}

const revision = z.strictObject({
  state: z.enum(['current', 'equivalent', 'review']),
  approved: z.int().min(0).max(86400), provisional: z.int().min(0).max(86400).nullable(),
}).refine(row => row.state === 'review' || row.approved === row.provisional);

export async function readVisitRevision(pin: VisitDutyOwnPin) {
  if (!visitDutyEnabled() || !visitDutyDate.safeParse(pin.workDate).success) return null;
  const w = await readSelfAttendanceActiveWorkspace();
  if (!w || pinWorkspace(w) !== pin.workspace) return null;
  const db = await createSessionClient();
  if (!visitDutyEnabled()) return null;
  const { data, error } = await db.rpc('read_attendance_v2_visit_revision', {
    p_org: w.organizationId, p_day: pin.workDate,
  });
  if (error) throw sanitizeDbError(error, 'attendance.visit-revision');
  const result = revision.safeParse(data);
  const after = await readSelfAttendanceActiveWorkspace();
  return result.success && after && pinWorkspace(after) === pin.workspace && visitDutyEnabled() ? result.data : null;
}
