import 'server-only';

import { z } from 'zod';
import { createSessionClient, getAuthedUser } from '@/utils/supabase/auth';
import { isAttendanceV2RuntimePermitted } from '../access/runtimeSwitch';
import type { AttendanceV2SelfContext } from '../access/selfReadContext';
import type { SelfAttendanceSourceSnapshot } from '../self-service/projectSelfAttendanceView';

const uuid = z.uuid();
const version = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const isoDate = z.iso.date().refine(date => Number(date.slice(0, 4)) >= 1);
const periodSchema = z.strictObject({ startDate: isoDate, endDate: isoDate });
const scopeSchema = z.strictObject({ tenantId: uuid, organizationId: uuid, staffId: uuid });
const bindingSchema = z.object({
  organizationId: uuid, actorId: uuid, staffId: uuid,
  mode: z.literal('formal'), projection: z.literal('current'), modeVersion: version, grantVersion: version,
});
const revisionSchema = z.strictObject({ attendance: uuid, shifts: uuid, applications: uuid });
const factsSchema = z.strictObject({
  actorId: uuid, scope: scopeSchema, mode: z.literal('formal'), projection: z.literal('current'),
  modeVersion: version, grantVersion: version, period: periodSchema,
  snapshotVersion: version, headVersion: version, currentRevisions: revisionSchema,
});
const timestamp = z.iso.datetime();
const duration = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).nullable();
const attendanceSummary = z.discriminatedUnion('state', [
  z.strictObject({ state: z.literal('current'), workedSeconds: duration, overtimeSeconds: duration }),
  z.strictObject({ state: z.literal('updating') }),
  z.strictObject({ state: z.literal('unavailable') }),
]);
const shiftRow = z.strictObject({
  sourceKey: uuid, scope: scopeSchema, state: z.enum(['scheduled', 'changed', 'cancelled']),
  startAt: timestamp, endAt: timestamp,
});
const applicationBase = {
  sourceKey: uuid, scope: scopeSchema, kind: z.enum(['correction', 'leave', 'expense']), submittedAt: timestamp,
};
const applicationRow = z.discriminatedUnion('status', [
  z.strictObject({ ...applicationBase, status: z.literal('pending') }),
  z.strictObject({ ...applicationBase, status: z.literal('rejected') }),
  z.strictObject({ ...applicationBase, status: z.literal('returned'), responseDueAt: timestamp.nullable() }),
  z.strictObject({
    ...applicationBase,
    status: z.literal('approved'),
    attendanceEffect: z.discriminatedUnion('state', [
      z.strictObject({ state: z.literal('pending') }),
      z.strictObject({ state: z.literal('included'), revision: uuid }),
    ]).optional(),
  }),
]);
const snapshotSchema = z.strictObject({
  scope: scopeSchema, period: periodSchema, complete: z.literal(true), capturedAt: timestamp,
  attendance: z.strictObject({ revision: uuid, summary: attendanceSummary }),
  shifts: z.strictObject({ revision: uuid, rows: z.array(shiftRow).max(500) }),
  applications: z.strictObject({ revision: uuid, rows: z.array(applicationRow).max(500) }),
});
const currentSnapshotSchema = z.strictObject({ facts: factsSchema, snapshot: snapshotSchema });

export type AttendanceV2SelfMonthPeriod = Readonly<z.infer<typeof periodSchema>>;
export type AttendanceV2SelfMonthFacts = Readonly<z.infer<typeof factsSchema>>;
type Unavailable = Readonly<{ status: 'unavailable' }>;

export type AttendanceV2SelfMonthHeadsResult = Unavailable | Readonly<{
  status: 'available';
  facts: AttendanceV2SelfMonthFacts;
}>;
export type AttendanceV2SelfMonthSnapshotResult = Unavailable | Readonly<{
  status: 'available';
  facts: AttendanceV2SelfMonthFacts;
  snapshot: SelfAttendanceSourceSnapshot;
}>;

const unavailable = { status: 'unavailable' } as const;

function fullJstCalendarMonth(p: AttendanceV2SelfMonthPeriod): boolean {
  if (!p.startDate.endsWith('-01')) return false;
  const lastDay = new Date(`${p.startDate}T00:00:00Z`);
  // Civil dates are independent of the host's time zone.
  lastDay.setUTCMonth(lastDay.getUTCMonth() + 1, 0);
  return lastDay.toISOString().slice(0, 10) === p.endDate;
}

function sameScope(a: z.infer<typeof scopeSchema>, b: z.infer<typeof scopeSchema>): boolean {
  return a.tenantId === b.tenantId && a.organizationId === b.organizationId && a.staffId === b.staffId;
}

function samePeriod(a: AttendanceV2SelfMonthPeriod, b: AttendanceV2SelfMonthPeriod): boolean {
  return a.startDate === b.startDate && a.endDate === b.endDate;
}

function exactFacts(facts: AttendanceV2SelfMonthFacts, binding: z.infer<typeof bindingSchema>,
  period: AttendanceV2SelfMonthPeriod): boolean {
  return facts.actorId === binding.actorId &&
    facts.scope.organizationId === binding.organizationId &&
    facts.scope.tenantId === binding.organizationId && facts.scope.staffId === binding.staffId &&
    facts.modeVersion === binding.modeVersion && facts.grantVersion === binding.grantVersion &&
    samePeriod(facts.period, period);
}

function uniqueRows(rows: readonly { sourceKey: string; scope: z.infer<typeof scopeSchema> }[],
  scope: z.infer<typeof scopeSchema>): boolean {
  const seen = new Set<string>();
  for (const row of rows) {
    if (!sameScope(scope, row.scope) || seen.has(row.sourceKey)) return false;
    seen.add(row.sourceKey);
  }
  return true;
}

function exactSnapshot(snapshot: z.infer<typeof snapshotSchema>, facts: AttendanceV2SelfMonthFacts): boolean {
  const revisions = facts.currentRevisions;
  const first = Date.parse(`${facts.period.startDate}T00:00:00+09:00`);
  const lastExclusive = Date.parse(`${facts.period.endDate}T00:00:00+09:00`) + 86_400_000;
  return sameScope(snapshot.scope, facts.scope) && samePeriod(snapshot.period, facts.period) &&
    snapshot.attendance.revision === revisions.attendance && snapshot.shifts.revision === revisions.shifts &&
    snapshot.applications.revision === revisions.applications && uniqueRows(snapshot.shifts.rows, facts.scope) &&
    uniqueRows(snapshot.applications.rows, facts.scope) && snapshot.shifts.rows.every(shift => {
      const starts = Date.parse(shift.startAt), ends = Date.parse(shift.endAt);
      return starts < ends && starts < lastExclusive && ends > first;
    }) && snapshot.applications.rows.every(app =>
      app.status !== 'approved' || app.kind !== 'expense' || app.attendanceEffect === undefined);
}

async function readMonth(
  rpc: 'read_attendance_v2_self_month_heads' | 'read_attendance_v2_self_month_snapshot',
  currentContext: AttendanceV2SelfContext,
  requestedPeriod: AttendanceV2SelfMonthPeriod,
) {
  if (!isAttendanceV2RuntimePermitted()) return null;
  try {
    const bound = bindingSchema.safeParse(currentContext);
    const period = periodSchema.safeParse(requestedPeriod);
    if (!bound.success || !period.success || !fullJstCalendarMonth(period.data)) return null;
    // Own exact binding inputs before either asynchronous call.
    const binding = bound.data;
    const selection = period.data;
    const authenticated = await getAuthedUser();
    if (authenticated.id !== binding.actorId) return null;
    const db = await createSessionClient();
    const { data, error } = await db.rpc(rpc, {
      p_organization_id: binding.organizationId,
      p_start_date: selection.startDate,
      p_end_date: selection.endDate,
      p_mode_version: binding.modeVersion,
      p_grant_version: binding.grantVersion,
    });
    return error ? null : { data, binding, selection };
  } catch {
    return null;
  }
}

/** Re-read a current head, never a cached or copied snapshot receipt. */
export async function readAttendanceV2SelfMonthHeads(
  context: AttendanceV2SelfContext,
  period: AttendanceV2SelfMonthPeriod,
): Promise<AttendanceV2SelfMonthHeadsResult> {
  const evidence = await readMonth('read_attendance_v2_self_month_heads', context, period);
  if (!evidence) return unavailable;
  const facts = factsSchema.safeParse(evidence.data);
  return facts.success && exactFacts(facts.data, evidence.binding, evidence.selection)
    ? { status: 'available', facts: facts.data } : unavailable;
}

/**
 * One same-snapshot, self-scoped select only. Server display callers must
 * independently read the heads again and compare all immutable versions and
 * scope before returning a projected view. Internal IDs never go to clients.
 */
export async function readAttendanceV2SelfMonthSnapshot(
  context: AttendanceV2SelfContext,
  period: AttendanceV2SelfMonthPeriod,
): Promise<AttendanceV2SelfMonthSnapshotResult> {
  const evidence = await readMonth('read_attendance_v2_self_month_snapshot', context, period);
  if (!evidence) return unavailable;
  const result = currentSnapshotSchema.safeParse(evidence.data);
  if (!result.success) return unavailable;
  const { facts, snapshot } = result.data;
  return exactFacts(facts, evidence.binding, evidence.selection) && exactSnapshot(snapshot, facts)
    ? { status: 'available', facts, snapshot } : unavailable;
}
