import { z } from 'zod';

const immutableReason = z.uuid();
const civilDate = z.iso.date();
const timestamp = z.iso.datetime();
const seq = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
export const DEFAULT_FORMER_ATTENDANCE_READ_DAYS = 90;

const accessSchema = z.strictObject({
  actorId: z.uuid(), personId: z.uuid(), organizationId: z.uuid(), employerId: z.uuid(),
  staffId: z.uuid(), grantVersion: seq, identityVersion: seq, modeVersion: seq,
  firstFormerDate: civilDate, days: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).nullable(),
  mode: z.enum(['formal', 'normal-stop']),
  businessRevokedAt: timestamp,
  revokedAt: timestamp.nullable(),
  extension: z.strictObject({ until: civilDate, approvedAt: timestamp, basisId: immutableReason }).nullable(),
});
export type FormerAttendanceAccess = z.infer<typeof accessSchema>;
export type FormerAttendanceScope = Readonly<Pick<FormerAttendanceAccess,
  'actorId' | 'organizationId' | 'employerId' | 'staffId'>>;

const publicationSchema = z.strictObject({
  organizationId: z.uuid(), employerId: z.uuid(), staffId: z.uuid(), personId: z.uuid(),
  dataId: z.uuid(), version: seq, identityVersion: seq,
  from: civilDate, until: civilDate, releasedAt: timestamp, revokedAt: timestamp.nullable(),
  kind: z.enum(['attendance', 'payroll-statement']),
});
export type FormerAttendancePublication = z.infer<typeof publicationSchema>;
export type FormerAccessDecision = { status: 'available'; untilExclusive: string } | { status: 'unavailable' };
const unavailable = { status: 'unavailable' } as const;

// Adding civil days in UTC is only a calendar operation. The date used to evaluate
// access itself is taken from JST and the authoritative server clock.
function addCivilDays(from: string, n: number): string | null {
  const dt = new Date(`${from}T00:00:00.000Z`);
  dt.setUTCDate(dt.getUTCDate() + n);
  if (!Number.isFinite(dt.getTime())) return null;
  const result = dt.toISOString().slice(0, 10);
  return civilDate.safeParse(result).success ? result : null;
}

export function jstCivilDate(at: Date): string | null {
  if (!Number.isFinite(at.getTime())) return null;
  const jst = new Date(at.getTime() + 9 * 3600 * 1000);
  if (!Number.isFinite(jst.getTime())) return null;
  const result = jst.toISOString().slice(0, 10);
  return civilDate.safeParse(result).success ? result : null;
}

/** Former-self admission is distinct from the employer's business membership and retention. */
export function decideFormerAttendancePublication(
  scope: FormerAttendanceScope, dataId: string, now: Date,
  accessValue: unknown, publicationValue: unknown,
): FormerAccessDecision {
  const access = accessSchema.safeParse(accessValue);
  const publication = publicationSchema.safeParse(publicationValue);
  const today = jstCivilDate(now);
  if (!today || !access.success || !publication.success) return unavailable;
  const a = access.data;
  const p = publication.data;
  const at = now.getTime();
  if (a.actorId !== scope.actorId || a.organizationId !== scope.organizationId ||
    a.employerId !== scope.employerId || a.staffId !== scope.staffId ||
    a.revokedAt !== null || today < a.firstFormerDate ||
    Date.parse(a.businessRevokedAt) > at ||
    p.dataId !== dataId || p.organizationId !== a.organizationId || p.employerId !== a.employerId ||
    p.staffId !== a.staffId || p.personId !== a.personId || p.identityVersion !== a.identityVersion ||
    p.revokedAt !== null || p.from >= p.until || p.until > a.firstFormerDate ||
    Date.parse(p.releasedAt) > at) return unavailable;
  const baseUntil = addCivilDays(a.firstFormerDate, a.days ?? DEFAULT_FORMER_ATTENDANCE_READ_DAYS);
  if (baseUntil === null) return unavailable;
  const untilExclusive = a.extension !== null && Date.parse(a.extension.approvedAt) <= at &&
    a.extension.until > baseUntil ? a.extension.until : baseUntil;
  return today < untilExclusive ? { status: 'available', untilExclusive } : unavailable;
}
