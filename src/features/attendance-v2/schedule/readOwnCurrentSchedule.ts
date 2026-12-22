import 'server-only';

import { z } from 'zod';
import { createSessionClient, getAuthedUser } from '@/utils/supabase/auth';
import { readAttendanceV2SelfContext, type AttendanceV2SelfContext } from '../access/selfReadContext';
import { isAttendanceV2RuntimePermitted } from '../access/runtimeSwitch';

const inputSchema = z.strictObject({
  organizationId: z.uuid(),
  fromDateJst: z.iso.date(),
  untilDateJstExclusive: z.iso.date(),
});
const timestamp = z.iso.datetime({ offset: true }).refine(value =>
  Number.isFinite(Date.parse(value)) && !/\.\d{4,}/.test(value), 'Unusable timestamp precision');
const ownAssignment = z.strictObject({ staff_id: z.uuid() });
const segment = z.strictObject({
  id: z.uuid(),
  start_at: timestamp,
  end_at: timestamp,
  shift_segment_staffs: z.array(ownAssignment),
});
const shift = z.strictObject({
  id: z.uuid(),
  organization_id: z.uuid(),
  start_at: timestamp,
  end_at: timestamp,
  status: z.enum(['published', 'cancelled']),
  shift_staffs: z.array(ownAssignment),
  shift_segments: z.array(segment),
});

const DAY_MILLISECONDS = 86_400_000;
const MAX_WINDOW_DAYS = 31;
const MAX_SHIFT_ROWS = 400;
const MAX_OWN_SEGMENTS_PER_SHIFT = 40;

// No names, clients, reports, rates, notes, or colleagues. Both the materialized
// assignment and the nested source assignment are filtered to the admitted self.
const selectSelfSchedule = `id,organization_id,start_at,end_at,status,
  shift_staffs!inner(staff_id),
  shift_segments(id,start_at,end_at,shift_segment_staffs!inner(staff_id))`;

type CurrentSegment = Readonly<{ startAt: string; endAt: string }>;
type CurrentShift = Readonly<{
  key: string;
  status: 'current-plan' | 'cancelled';
  segments: readonly CurrentSegment[];
}>;
export type OwnCurrentScheduleWindow =
  | Readonly<{ status: 'unavailable' }>
  | Readonly<{
    status: 'visible-current-plan';
    window: Readonly<{ fromDateJst: string; untilDateJstExclusive: string }>;
    shifts: readonly CurrentShift[];
    // A mutable V1 calendar explicitly cannot supply these V2 facts, even
    // when V1 labels a row "published". Do not use them for calculation/close.
    originalPublished: 'unavailable';
    formalScheduledTime: 'unavailable';
    advanceDesignation: 'unavailable';
    completeness: 'visible-own-current-rows-only';
  }>;

const unavailable = { status: 'unavailable' } as const;
function sameCurrent(a: AttendanceV2SelfContext, b: AttendanceV2SelfContext) {
  return a.organizationId === b.organizationId && a.actorId === b.actorId && a.staffId === b.staffId
    && a.projection === b.projection && a.mode === b.mode && a.modeVersion === b.modeVersion
    && a.grantVersion === b.grantVersion;
}
function checkedWindow(selection: z.infer<typeof inputSchema>): { start: number; end: number } | null {
  const start = Date.parse(selection.fromDateJst + 'T00:00:00+09:00');
  const end = Date.parse(selection.untilDateJstExclusive + 'T00:00:00+09:00');
  return Number.isFinite(start) && Number.isFinite(end) && end > start
    && end - start <= MAX_WINDOW_DAYS * DAY_MILLISECONDS ? { start, end } : null;
}
function exactlySelf(rows: readonly { staff_id: string }[], staffId: string): boolean {
  return rows.length === 1 && rows[0].staff_id === staffId;
}

function project(rows: readonly z.infer<typeof shift>[], context: AttendanceV2SelfContext,
  window: { start: number; end: number }): readonly CurrentShift[] | null {
  const keys = new Set<string>();
  const segmentKeys = new Set<string>();
  const output: CurrentShift[] = [];
  for (const row of rows) {
    const rowStart = Date.parse(row.start_at), rowEnd = Date.parse(row.end_at);
    if (row.organization_id !== context.organizationId || !exactlySelf(row.shift_staffs, context.staffId)
      || keys.has(row.id) || rowStart >= rowEnd || rowStart >= window.end || rowEnd <= window.start
      || row.shift_segments.length === 0 || row.shift_segments.length > MAX_OWN_SEGMENTS_PER_SHIFT) return null;
    keys.add(row.id);
    const own: CurrentSegment[] = [];
    for (const section of row.shift_segments) {
      const start = Date.parse(section.start_at), end = Date.parse(section.end_at);
      if (!exactlySelf(section.shift_segment_staffs, context.staffId) || segmentKeys.has(section.id)
        || start < rowStart || end > rowEnd || start >= end) return null;
      segmentKeys.add(section.id);
      if (start < window.end && end > window.start) own.push({ startAt: section.start_at, endAt: section.end_at });
    }
    own.sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));
    if (own.some((s, i) => i > 0 && Date.parse(s.startAt) < Date.parse(own[i - 1].endAt))) return null;
    if (own.length > 0) output.push({ key: `schedule-${output.length}`,
      status: row.status === 'published' ? 'current-plan' : 'cancelled', segments: own });
  }
  return output;
}

type WorkspaceSelector = Readonly<{ actorId: string; organizationId: string }>;
type BoundWorkspace = WorkspaceSelector & Readonly<{ readCurrent: () => Promise<WorkspaceSelector | null> }>;

/**
 * Existing RLS-backed calendar read for an admitted V2 self-view. No query
 * on OFF. Before and after checks prevent returning rows under a stale scope
 * or after grant/mode changes. The actual shift read itself still uses the
 * browser session's V1 RLS. In particular this is NOT a certified result RPC,
 * a complete roster/absence snapshot, or evidence of approved original hours.
 */
export async function readOwnAttendanceV2CurrentSchedule(input: Readonly<{
  organizationId: string;
  fromDateJst: string;
  untilDateJstExclusive: string;
}>, selectedWorkspace: BoundWorkspace): Promise<OwnCurrentScheduleWindow> {
  try {
    if (!isAttendanceV2RuntimePermitted()) return unavailable;
    const parsed = inputSchema.safeParse(input);
    if (!parsed.success) return unavailable;
    const selection = parsed.data;
    if (!selectedWorkspace || typeof selectedWorkspace.readCurrent !== 'function'
      || selectedWorkspace.organizationId !== selection.organizationId) return unavailable;
    const { actorId: selectedActorId, organizationId: selectedOrganizationId, readCurrent } = selectedWorkspace;
    const window = checkedWindow(selection);
    if (!window) return unavailable;

    const request = { organizationId: selection.organizationId, projection: 'current' } as const;
    const before = await readAttendanceV2SelfContext(request);
    if (before.status !== 'available-context' || before.organizationId !== request.organizationId
      || before.projection !== 'current' || before.mode !== 'formal'
      || before.actorId !== selectedActorId || before.organizationId !== selectedOrganizationId
      || !isAttendanceV2RuntimePermitted()) return unavailable;
    const actor = await getAuthedUser();
    if (actor.id !== before.actorId || !isAttendanceV2RuntimePermitted()) return unavailable;
    const db = await createSessionClient();
    if (!isAttendanceV2RuntimePermitted()) return unavailable;

    const { data, error, count } = await db.from('shifts')
      .select(selectSelfSchedule, { count: 'exact' })
      .eq('organization_id', before.organizationId)
      .eq('shift_staffs.staff_id', before.staffId)
      .eq('shift_segments.shift_segment_staffs.staff_id', before.staffId)
      .in('status', ['published', 'cancelled'])
      .is('deleted_at', null)
      .lt('start_at', new Date(window.end).toISOString())
      .gt('end_at', new Date(window.start).toISOString())
      .order('start_at', { ascending: true })
      .order('id', { ascending: true })
      .limit(MAX_SHIFT_ROWS + 1)
      .limit(MAX_OWN_SEGMENTS_PER_SHIFT + 1, { referencedTable: 'shift_segments' });
    if (error || typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0 || count > MAX_SHIFT_ROWS) return unavailable;
    const rows = z.array(shift).safeParse(data);
    if (!rows.success || rows.data.length !== count) return unavailable;
    const shifts = project(rows.data, before, window);
    if (!shifts) return unavailable;
    const latest = await readAttendanceV2SelfContext(request);
    if (latest.status !== 'available-context' || !sameCurrent(before, latest)) return unavailable;
    // A person can be authorized in both workspaces. This is a distinct
    // selection check, not a replacement for the current grant check above.
    const refreshed = await readCurrent();
    if (!refreshed || refreshed.actorId !== selectedActorId
      || refreshed.organizationId !== selectedOrganizationId || !isAttendanceV2RuntimePermitted()) return unavailable;
    return {
      status: 'visible-current-plan', shifts,
      window: { fromDateJst: selection.fromDateJst, untilDateJstExclusive: selection.untilDateJstExclusive },
      originalPublished: 'unavailable', formalScheduledTime: 'unavailable', advanceDesignation: 'unavailable',
      completeness: 'visible-own-current-rows-only',
    };
  } catch {
    return unavailable;
  }
}
