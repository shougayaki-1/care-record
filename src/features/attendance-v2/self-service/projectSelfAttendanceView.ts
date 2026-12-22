import type { SelfAttendanceView } from './SelfAttendanceDashboard';

type ReadyView = Extract<SelfAttendanceView, { state: 'ready' }>;
type Period = ReadyView['period'];
type Scope = Readonly<{ tenantId: string; organizationId: string; staffId: string }>;
type Request = Readonly<{ scope: Scope; period: Period }>;
type SourceRevisions = Readonly<{ attendance: string; shifts: string; applications: string }>;

type AuthorizedRead = Request & Readonly<{
  state: 'authorized_self_read';
  // Resolved from the authenticated actor by the caller, never from a route parameter.
  actorScope: Scope;
  // Rechecked by the caller against the current source heads for this scope and period.
  currentRevisions: SourceRevisions;
}>;

type SourceRow = Readonly<{ sourceKey: string; scope: Scope }>;
type SourceShift = SourceRow & Omit<ReadyView['upcoming'][number], 'key'>;
type SourceApplication = SourceRow & Readonly<{
  kind: ReadyView['applications'][number]['kind'];
  submittedAt: string;
}> & (
  | Readonly<{ status: 'pending' | 'rejected' }>
  | Readonly<{ status: 'returned'; responseDueAt: string | null }>
  | Readonly<{ status: 'approved'; attendanceEffect?: Readonly<
    { state: 'pending' } | { state: 'included'; revision: string }
  > }>
);

type AttendanceState =
  | Readonly<{ state: 'current'; workedSeconds: number | null; overtimeSeconds: number | null }>
  | Readonly<{ state: 'updating' | 'unavailable' }>;

export type SelfAttendanceSourceSnapshot = Request & Readonly<{
  complete: boolean;
  capturedAt: string;
  attendance: Readonly<{ revision: string; summary: AttendanceState }>;
  shifts: Readonly<{ revision: string; rows: readonly SourceShift[] }>;
  applications: Readonly<{ revision: string; rows: readonly SourceApplication[] }>;
}>;

export type SelfAttendanceProjectionInput = Readonly<{
  currentReadEnabled?: boolean;
  request: Request;
  decision?: AuthorizedRead | Readonly<{ state: 'denied' }>;
  snapshot?: SelfAttendanceSourceSnapshot;
}>;

const unavailable = { state: 'unavailable' } as const;
// Response-local markers for the existing component. Never serialize source revisions.
const displayedRevision = 'displayed';
const otherRevision = 'not-displayed';

function isKey(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value === value.trim();
}

function exactScope(expected: Scope | undefined, actual: Scope | undefined): boolean {
  return Boolean(expected && actual &&
    isKey(expected.tenantId) && expected.tenantId === actual.tenantId &&
    isKey(expected.organizationId) && expected.organizationId === actual.organizationId &&
    isKey(expected.staffId) && expected.staffId === actual.staffId);
}

function isCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function exactPeriod(expected: Period | undefined, actual: Period | undefined): boolean {
  return Boolean(expected && actual &&
    isCalendarDate(expected.startDate) && isCalendarDate(expected.endDate) &&
    expected.startDate <= expected.endDate &&
    expected.startDate === actual.startDate && expected.endDate === actual.endDate);
}

function timestamp(value: unknown): number | null {
  if (typeof value !== 'string' || value !== value.trim() ||
      !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(value) ||
      !isCalendarDate(value.slice(0, 10))) return null;
  const instant = Date.parse(value);
  return Number.isFinite(instant) ? instant : null;
}

function isDuration(value: unknown) {
  return value === null || (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0);
}

function projectAttendance(summary: AttendanceState | undefined): ReadyView['attendance'] | null {
  if (summary?.state === 'current' && isDuration(summary.workedSeconds) && isDuration(summary.overtimeSeconds)) {
    return {
      state: 'current', revision: displayedRevision,
      workedSeconds: summary.workedSeconds, overtimeSeconds: summary.overtimeSeconds,
    };
  }
  if (summary?.state === 'updating' || summary?.state === 'unavailable') return { state: summary.state };
  return null;
}

function projectRows<T extends SourceRow, U>(
  rows: readonly T[],
  scope: Scope,
  project: (row: T, index: number) => U | null,
): U[] | null {
  if (!Array.isArray(rows)) return null;
  const seen = new Set<string>();
  const result: U[] = [];
  for (const row of rows) {
    if (!row || !exactScope(scope, row.scope) || !isKey(row.sourceKey) || seen.has(row.sourceKey)) return null;
    const view = project(row, result.length);
    if (view === null) return null;
    seen.add(row.sourceKey);
    result.push(view);
  }
  return result;
}

function projectShift(row: SourceShift, index: number): ReadyView['upcoming'][number] | null {
  const { startAt, endAt, state } = row;
  const start = timestamp(startAt);
  const end = timestamp(endAt);
  if (start === null || end === null || start >= end ||
      (state !== 'scheduled' && state !== 'changed' && state !== 'cancelled')) return null;
  return { key: `shift-${index}`, startAt, endAt, state };
}

function projectApplication(
  row: SourceApplication,
  index: number,
  currentAttendanceRevision: string | null,
): ReadyView['applications'][number] | null {
  const { kind, submittedAt, status } = row;
  if ((kind !== 'correction' && kind !== 'leave' && kind !== 'expense') || timestamp(submittedAt) === null) return null;
  const application = { key: `application-${index}`, kind, submittedAt };
  if (status === 'pending' || status === 'rejected') return { ...application, status };
  if (status === 'returned') {
    if (row.responseDueAt !== null && timestamp(row.responseDueAt) === null) return null;
    return { ...application, status, responseDueAt: row.responseDueAt };
  }
  if (status !== 'approved') return null;
  if (kind === 'expense' || row.attendanceEffect === undefined) return { ...application, status };
  if (row.attendanceEffect?.state === 'pending') {
    return { ...application, status, attendanceEffect: { state: 'pending' } };
  }
  if (row.attendanceEffect?.state !== 'included' || !isKey(row.attendanceEffect.revision)) return null;
  return {
    ...application, status,
    attendanceEffect: {
      state: 'included',
      revision: row.attendanceEffect.revision === currentAttendanceRevision ? displayedRevision : otherRevision,
    },
  };
}

/**
 * Projects server-resolved read evidence into the existing display model. Not an
 * authorization check, DB query, feature flag, or cache freshness mechanism:
 * its caller must make a fresh authoritative self-read decision before fetching
 * and recheck access, feature state and source heads before returning a view.
 */
export function projectSelfAttendanceView(input: SelfAttendanceProjectionInput): SelfAttendanceView {
  if (input.currentReadEnabled !== true) return unavailable;
  const { decision, request } = input;
  if (decision?.state !== 'authorized_self_read' || !request ||
      !exactScope(request.scope, decision.scope) || !exactScope(request.scope, decision.actorScope) ||
      !exactPeriod(request.period, decision.period)) return unavailable;
  const { snapshot } = input;
  if (snapshot?.complete !== true || !exactScope(request.scope, snapshot.scope) ||
      !exactPeriod(request.period, snapshot.period) || timestamp(snapshot.capturedAt) === null) return unavailable;

  const { currentRevisions } = decision;
  if (!currentRevisions ||
      !isKey(currentRevisions.attendance) || currentRevisions.attendance !== snapshot.attendance?.revision ||
      !isKey(currentRevisions.shifts) || currentRevisions.shifts !== snapshot.shifts?.revision ||
      !isKey(currentRevisions.applications) || currentRevisions.applications !== snapshot.applications?.revision) return unavailable;

  const attendance = projectAttendance(snapshot.attendance.summary);
  if (!attendance) return unavailable;
  const upcoming = projectRows(snapshot.shifts.rows, request.scope, projectShift);
  const currentAttendanceRevision = attendance.state === 'current' ? snapshot.attendance.revision : null;
  const applications = projectRows(snapshot.applications.rows, request.scope, (row, index) =>
    projectApplication(row, index, currentAttendanceRevision));
  if (upcoming === null || applications === null) return unavailable;

  return {
    state: 'ready',
    period: { startDate: request.period.startDate, endDate: request.period.endDate },
    snapshotAt: snapshot.capturedAt,
    attendance, upcoming, applications,
  };
}
