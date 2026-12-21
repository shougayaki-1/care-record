import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database.generated';
import { ExpectedActionError } from '@/utils/errors';
import { assertOrgPermission, createSessionClient } from '@/utils/supabase/auth';

const DAY_SECONDS = 86_400;
const JST_OFFSET_SECONDS = 9 * 3_600;
const PAGE_SIZE = 200; // Below the existing Supabase 1,000-row response ceiling.
const MAX_ROWS_PER_SOURCE = 2_000;
const MAX_PAGE_READS = MAX_ROWS_PER_SOURCE / PAGE_SIZE + 1;
const READ_TIMEOUT_MS = 15_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const REPORT_STATUSES = ['pending', 'approved', 'remanded'];

export type ComparisonWindow = Readonly<{ startSecond: number; endSecond: number }>;
type CursorPage = Readonly<{ requestedAfter: string | null; nextCursor: string | null }>;
type SourceInputFailure = 'input-interval' | 'unresolved-staff';
type TimedRow = { start_at: string | null; end_at: string | null };
type StaffLink = { staff_id: string | null; staff: { id: string } | null };
type SourceInputState = 'incomplete' | 'needs-normalization';
type Page<Row> = { data: Row[] | null; count: number | null; error: { code: string } | null; status: number };
type SourceRows<Row> =
  | Readonly<{ status: 'failed'; reason: 'read' | 'pagination' | 'row-limit' | SourceInputFailure }>
  | Readonly<{ status: 'forbidden' }>
  | Readonly<{ status: 'fetched'; window: ComparisonWindow; pages: readonly CursorPage[]; rows: readonly Row[] }>;

function weeklyWindow(targetMonth: string, weekStartsOn: number) {
  // Modern JST only. Avoid local Date constructors and unsupported calendar input.
  if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(targetMonth)
    || !Number.isInteger(weekStartsOn) || weekStartsOn < 0 || weekStartsOn > 6) return null;
  const [year, month] = targetMonth.split('-').map(Number);
  const startJst = Date.UTC(year, month - 1, 1) / 1_000;
  const endJst = Date.UTC(year, month, 1) / 1_000;
  const daysFromWeekStart = (midnight: number) => (new Date(midnight * 1_000).getUTCDay() - weekStartsOn + 7) % 7;
  const display = { startSecond: startJst - JST_OFFSET_SECONDS, endSecond: endJst - JST_OFFSET_SECONDS };
  return {
    display,
    required: {
      startSecond: display.startSecond - daysFromWeekStart(startJst) * DAY_SECONDS,
      endSecond: display.endSecond + ((7 - daysFromWeekStart(endJst)) % 7) * DAY_SECONDS,
    },
  };
}

function absoluteSecond(value: string | null) {
  // PostgREST returns timestamptz with an explicit offset. Do not interpret a
  // time without one using the execution environment's timezone.
  return typeof value === 'string' && /(?:Z|[+-]\d{2}:\d{2})$/.test(value)
    ? Date.parse(value) / 1_000 : NaN;
}

function readInterval(row: TimedRow) {
  const startSecond = absoluteSecond(row?.start_at);
  const endSecond = absoluteSecond(row?.end_at);
  return Number.isFinite(startSecond) && Number.isFinite(endSecond) && startSecond < endSecond
    ? { startSecond, endSecond } : null;
}

function overlaps(interval: ComparisonWindow, window: ComparisonWindow) {
  return interval.endSecond > window.startSecond && interval.startSecond < window.endSecond;
}

function hasVisibleStaff(link: StaffLink) {
  const staffId = link?.staff_id;
  return typeof staffId === 'string' && UUID.test(staffId) && link.staff?.id === staffId;
}

function hasVisibleStaffLinks(links: StaffLink[]) {
  return Array.isArray(links) && links.length > 0 && links.every(hasVisibleStaff);
}

function plannedInputFailure(
  row: TimedRow & { shift_staffs: StaffLink[]; shift_segments: (TimedRow & { shift_segment_staffs: StaffLink[] })[] },
  window: ComparisonWindow,
): SourceInputFailure | null {
  if (!Array.isArray(row.shift_segments)) return 'unresolved-staff';
  if (row.shift_segments.length === 0) return hasVisibleStaffLinks(row.shift_staffs) ? null : 'unresolved-staff';
  // A shift rollup cannot prove attribution to a visible segment.
  for (const segment of row.shift_segments) {
    const interval = readInterval(segment);
    if (!interval) return 'input-interval';
    if (overlaps(interval, window) && !hasVisibleStaffLinks(segment.shift_segment_staffs)) return 'unresolved-staff';
  }
  return null;
}

async function collect<Row extends TimedRow & { id: string }>(
  window: ComparisonWindow,
  read: (after: string | null) => PromiseLike<Page<Row>>,
  inputFailure: (row: Row, window: ComparisonWindow) => SourceInputFailure | null,
): Promise<SourceRows<Row>> {
  const pages: CursorPage[] = [];
  const rows: Row[] = [];
  let after: string | null = null;
  let expectedRemaining: number | null = null;
  try {
    for (let page = 0; page < MAX_PAGE_READS; page++) {
      const { data, count, error, status } = await read(after);
      if (status === 401 || status === 403 || error?.code === '42501') return { status: 'forbidden' };
      if (error) return { status: 'failed', reason: 'read' };
      if (count === null || !Number.isSafeInteger(count) || count < 0 || !Array.isArray(data)
        || (expectedRemaining !== null && count !== expectedRemaining)
        || data.length !== Math.min(count, PAGE_SIZE)) return { status: 'failed', reason: 'pagination' };
      if (rows.length + count > MAX_ROWS_PER_SOURCE) return { status: 'failed', reason: 'row-limit' };
      let last: string | null = after;
      for (const row of data) {
        if (typeof row?.id !== 'string' || !UUID.test(row.id) || (last !== null && row.id <= last)) {
          return { status: 'failed', reason: 'pagination' };
        }
        last = row.id;
      }
      rows.push(...data);
      const terminal = data.length < PAGE_SIZE;
      pages.push({ requestedAfter: after, nextCursor: terminal ? null : last });
      if (terminal) {
        // Confirm the full receipt before using the shape of any fetched row.
        // An observable gap affects only its feed and never becomes an empty result.
        for (const row of rows) {
          const interval = readInterval(row);
          if (!interval || !overlaps(interval, window)) return { status: 'failed', reason: 'input-interval' };
          const reason = inputFailure(row, window);
          if (reason) return { status: 'failed', reason };
        }
        return { status: 'fetched', window, pages, rows };
      }
      expectedRemaining = count - data.length;
      after = last;
    }
    return { status: 'failed', reason: 'pagination' };
  } catch {
    // No error details or partial records escape this adapter.
    return { status: 'failed', reason: 'read' };
  }
}

function readers(session: SupabaseClient<Database>, organizationId: string, window: ComparisonWindow) {
  const start = new Date(window.startSecond * 1_000).toISOString();
  const end = new Date(window.endSecond * 1_000).toISOString();
  const signal = AbortSignal.timeout(READ_TIMEOUT_MS);

  return {
    shifts: (after: string | null) => {
      const query = session.from('shifts').select(`
        id,start_at,end_at,
        shift_staffs(staff_id,staff:staffs(id)),
        shift_segments(id,start_at,end_at,shift_segment_staffs(staff_id,staff:staffs(id)))
      `, { count: 'exact' }).eq('organization_id', organizationId).neq('status', 'cancelled').is('deleted_at', null)
        .gt('end_at', start).lt('start_at', end).order('id').limit(PAGE_SIZE).abortSignal(signal);
      return after === null ? query : query.gt('id', after);
    },
    reports: (after: string | null) => {
      const query = session.from('reports').select(`
        id,start_at,end_at,segment_id,clients!inner(organization_id),report_actual_staffs(staff_id,staff:staffs(id))
      `, { count: 'exact' }).eq('clients.organization_id', organizationId).is('deleted_at', null)
        .in('status', REPORT_STATUSES).gt('end_at', start).lt('start_at', end).order('id').limit(PAGE_SIZE).abortSignal(signal);
      return after === null ? query : query.gt('id', after);
    },
    internalWork: (after: string | null) => {
      const query = session.from('internal_work_records').select('id,start_at,end_at,work_hours,status,staff_id,staff:staffs(id)', { count: 'exact' })
        .eq('organization_id', organizationId).is('deleted_at', null)
        .gt('end_at', start).lt('start_at', end).order('id').limit(PAGE_SIZE).abortSignal(signal);
      return after === null ? query : query.gt('id', after);
    },
  };
}

/**
 * Server-only comparison input. Not a Server Action and not called by the current Web, CSV, or API paths.
 * A fetched receipt attests only ordered, RLS-visible root rows, overlapping timestamps and the
 * checks on their visible staff links. It does not establish a common snapshot, complete nested
 * identities, historical rows with missing
 * timestamps, payroll eligibility, or an official figure. Use only with synthetic staging data.
 */
export async function readWeeklyComparisonSources(input: Readonly<{
  organizationId: string; targetMonth: string; weekStartsOn: number;
}>) {
  if (process.env.APP_ENV !== 'staging' || process.env.WEEKLY_COMPARISON_SOURCE_ENABLED !== 'true') {
    return { status: 'disabled' } as const;
  }
  const windows = weeklyWindow(input.targetMonth, input.weekStartsOn);
  if (!UUID.test(input.organizationId) || !windows) return { status: 'invalid-input' } as const;

  let session: SupabaseClient<Database>;
  try {
    const { isOwner } = await assertOrgPermission(input.organizationId, 'reports');
    // Member-level management permission does not prove organization-wide visibility.
    if (!isOwner) return { status: 'forbidden' } as const;
    session = await createSessionClient();
  } catch (error) {
    if (error instanceof ExpectedActionError && ['FORBIDDEN', 'UNAUTHENTICATED', 'SESSION_EXPIRED'].includes(error.code)) {
      return { status: 'forbidden' } as const;
    }
    return { status: 'unavailable' } as const;
  }

  const source = readers(session, input.organizationId, windows.required);
  const [plan, reports, internalWork] = await Promise.all([
    collect(windows.required, source.shifts, plannedInputFailure),
    collect(windows.required, source.reports, row => hasVisibleStaffLinks(row.report_actual_staffs) ? null : 'unresolved-staff'),
    collect(windows.required, source.internalWork, row => hasVisibleStaff(row) ? null : 'unresolved-staff'),
  ]);
  const inputState: Readonly<{ plan: SourceInputState; actual: SourceInputState }> = {
    plan: plan.status === 'fetched' ? 'needs-normalization' : 'incomplete',
    actual: reports.status === 'fetched' && internalWork.status === 'fetched' ? 'needs-normalization' : 'incomplete',
  };
  return { status: 'shadow-only', ...windows, plan, actual: { reports, internalWork }, inputState } as const;
}
