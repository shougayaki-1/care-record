// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore Deno requires explicit TypeScript extensions
import { aggregatePremiumMinutes, type LaborPremiumType } from './labor-premium.ts';
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore Deno requires explicit TypeScript extensions
import { getReportStatusLabel } from './report-status.ts';

export type ReportValuesData = {
  _helpers?: string[];
  service_time?: string | number;
  travel_time?: string | number;
};

export type AggregatedRow = {
  name: string;
  staffKey?: string;
  staffIdentity?: 'resolved' | 'unresolved';
  sameNameIndex?: number;
  staffPlanHeld?: boolean;
  plannedHours: number;
  actualHours: number;
  serviceHours: number;
  travelHours: number;
  internalHours: number;
  statusCounts: { pending: number; remanded: number };
};

export const getStatisticsRowKey = (row: AggregatedRow) => row.staffKey ?? row.name;

export type PremiumComparison = Record<string, { planned: number; actual: number; diff: number }>;

export type StaffDetailItem = {
  id: string;
  kind: 'planned' | 'actual' | 'internal';
  clientName: string;
  clientId?: string;
  shiftId?: string | null;
  segmentId?: string;
  reportId?: string | null;
  startAt: string;
  endAt: string;
  hours: number;
  status?: string;
  isMonthClipped?: boolean;
  unresolvedStaffName?: string;
};

type NamedRelation = { name: string } | { name: string }[] | null;

export type ShiftDataForAggregation = {
  id: string;
  start_at: string;
  end_at: string;
  status: string;
  client_id: string;
  clients: NamedRelation;
  shift_staffs: Array<{ staff_id: string; staffs: NamedRelation }>;
  shift_segments?: Array<{
    id: string;
    start_at: string;
    end_at: string;
    shift_segment_staffs: Array<{ staff_id: string; staff?: NamedRelation }>;
  }>;
};

export type ReportDataForAggregation = {
  id: string;
  start_at: string;
  end_at: string;
  status: string;
  client_id: string;
  clients: NamedRelation;
  helper?: NamedRelation;
  report_values: Array<{ data: ReportValuesData }> | null;
  report_actual_staffs?: Array<{ staff?: { id?: string; name: string } | null }>;
  report_shifts?: Array<{ shift_id: string }> | null;
};

export type InternalWorkRecordForAggregation = {
  id: string;
  title: string;
  start_at: string;
  end_at: string;
  work_hours: number;
  status: string;
  staff_id?: string | null;
  staffs: { name: string } | null;
};

export type AggregatedData = {
  rows: AggregatedRow[];
  premiumComparisonPerStaff: Record<string, PremiumComparison>;
  detailItemsPerStaff: Record<string, StaffDetailItem[]>;
  heldPlannedShiftCount?: number;
};

/** Totals use the selected tab's rows, including its existing attribution rules. */
export function summarizeStatisticsRows(rows: AggregatedRow[]) {
  return rows.reduce(
    (total, row) => ({
      plannedHours: total.plannedHours + row.plannedHours,
      actualHours: total.actualHours + row.actualHours,
      serviceHours: total.serviceHours + row.serviceHours,
      travelHours: total.travelHours + row.travelHours,
      internalHours: total.internalHours + row.internalHours,
      pending: total.pending + row.statusCounts.pending,
      remanded: total.remanded + row.statusCounts.remanded,
    }),
    { plannedHours: 0, actualHours: 0, serviceHours: 0, travelHours: 0, internalHours: 0, pending: 0, remanded: 0 },
  );
}

export type ReportForVariance = {
  id: string;
  start_at: string;
  end_at: string;
  status: string;
  segment_id?: string | null;
  deleted_at?: string | null;
  report_values?: Array<{ data: ReportValuesData }> | null;
  actual_service_type?: { name: string } | null;
  report_actual_staffs?: Array<{ staff?: { id?: string; name: string } | null }>;
};

export type ShiftWithLinksForVariance = {
  id: string;
  start_at: string;
  end_at: string;
  client_id: string;
  clients: { name: string } | null;
  shift_staffs: Array<{ staff_id?: string; staffs: { name: string } | null }>;
  report_shifts: Array<{ is_primary: boolean; reports: ReportForVariance | null }>;
  shift_segments?: Array<{
    id: string;
    start_at: string;
    end_at: string;
    sort_order: number;
    service_type?: { name: string } | null;
    shift_segment_staffs?: Array<{ staff_id: string; staff?: { name: string } | null }>;
    reports?: ReportForVariance[];
  }>;
};

export type ReportForUnplannedVariance = ReportDataForAggregation & {
  segment_id?: string | null;
  actual_service_type?: { name: string } | null;
};

export type ShiftVarianceRow = {
  id: string;
  shiftId: string | null;
  clientId: string;
  clientName: string;
  staffNames: string;
  startAt: string;
  endAt: string | null;
  plannedH: number | null;
  actualH: number | null;
  diffH: number | null;
  reportId: string | null;
  segmentId: string | null;
  actualStaffNames: string;
  hasStaffMismatch: boolean;
  actualServiceTypeName: string | null;
  hasServiceTypeMismatch: boolean;
  isUnplanned: boolean;
  isLegacyReport: boolean;
  isMonthClipped: boolean;
};

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** Half-open calendar month bounds: [monthStart, monthEnd) in JST. */
export function getJstMonthBounds(targetMonth: string): { monthStart: Date; monthEnd: Date } {
  const [yearStr, monthStr] = targetMonth.split('-');
  const year = parseInt(yearStr, 10);
  const monthIndex = parseInt(monthStr, 10) - 1;

  return {
    monthStart: new Date(Date.UTC(year, monthIndex, 1) - JST_OFFSET_MS),
    monthEnd: new Date(Date.UTC(year, monthIndex + 1, 1) - JST_OFFSET_MS),
  };
}

export function getOverlappingHours(start: Date, end: Date, monthStart: Date, monthEnd: Date): number {
  const overlapStart = start > monthStart ? start : monthStart;
  const overlapEnd = end < monthEnd ? end : monthEnd;
  if (overlapStart >= overlapEnd) return 0;
  return (overlapEnd.getTime() - overlapStart.getTime()) / (1000 * 60 * 60);
}

export function clipSlotToMonth(
  startAt: string,
  endAt: string,
  monthStart: Date,
  monthEnd: Date,
): { start_at: string; end_at: string } | null {
  const start = new Date(startAt);
  const end = new Date(endAt);
  const overlapStart = start > monthStart ? start : monthStart;
  const overlapEnd = end < monthEnd ? end : monthEnd;
  if (overlapStart >= overlapEnd) return null;
  return { start_at: overlapStart.toISOString(), end_at: overlapEnd.toISOString() };
}

export function isSlotClipped(
  startAt: string,
  endAt: string,
  clipped: { start_at: string; end_at: string } | null,
): boolean {
  if (!clipped) return false;
  return clipped.start_at !== new Date(startAt).toISOString()
    || clipped.end_at !== new Date(endAt).toISOString();
}

// JS Date only carries milliseconds; preserve the remaining database precision
// for the label and ordering only, never feed it into the existing hour totals.
function submillisecondTail(value: string): string {
  return /\.\d{3}(\d{1,3})(?:Z|[+-]\d{2}:\d{2})$/i.exec(value)?.[1].replace(/0+$/, '') ?? '';
}

function statisticsDetailRange(
  start: string, end: string, clipped: ReturnType<typeof clipSlotToMonth>, monthStart: Date, monthEnd: Date,
) {
  if (!clipped) {
    // A declared record can have a real sub-ms slice in the selected month even
    // when the millisecond-based hours calculation has no representable slot.
    // Clamp its *display* endpoints, not its quantity or premium input.
    const startBoundary = monthStart.getTime();
    const startMs = Date.parse(start), endMs = Date.parse(end);
    if (startMs < startBoundary && endMs === startBoundary && submillisecondTail(end)) {
      return { startAt: new Date(startBoundary).toISOString(), endAt: end, isMonthClipped: true };
    }
    return { startAt: start, endAt: end, isMonthClipped: false };
  }
  const sameStartMs = clipped.start_at === new Date(start).toISOString();
  const sameEndMs = clipped.end_at === new Date(end).toISOString();
  // An end 1 µs *past* midnight shares the boundary's JS millisecond but was clipped.
  const endTail = sameEndMs ? submillisecondTail(end) : '';
  const cutEnd = Boolean(endTail && new Date(clipped.end_at).getTime() === monthEnd.getTime());
  const startTail = sameStartMs ? submillisecondTail(start) : '';
  return {
    startAt: startTail ? clipped.start_at.slice(0, -1) + startTail + 'Z' : clipped.start_at,
    endAt: endTail && !cutEnd ? clipped.end_at.slice(0, -1) + endTail + 'Z' : clipped.end_at,
    isMonthClipped: !sameStartMs || !sameEndMs || cutEnd,
  };
}

export function getReportHours(
  dataObj: ReportValuesData | null,
  startAt: string,
  endAt: string,
  monthStart?: Date,
  monthEnd?: Date,
) {
  const serviceHours = parseFloat(String(dataObj?.service_time || 0)) || 0;
  const travelHours = parseFloat(String(dataObj?.travel_time || 0)) || 0;
  const explicitTotal = serviceHours + travelHours;
  if (explicitTotal > 0) return { serviceHours, travelHours, totalHours: explicitTotal };
  const start = new Date(startAt);
  const end = new Date(endAt);
  const fallback = monthStart && monthEnd
    ? getOverlappingHours(start, end, monthStart, monthEnd)
    : (end.getTime() - start.getTime()) / 3600000;
  return { serviceHours: fallback, travelHours: 0, totalHours: fallback };
}

export function getReportHelperNames(
  dataObj: ReportValuesData | null,
  fallback?: string | null,
  actualStaffs?: Array<{ staff?: { name: string } | null }>,
): string[] {
  const actualStaffNames = (actualStaffs ?? [])
    .map((staff) => staff.staff?.name)
    .filter((name): name is string => Boolean(name));
  if (actualStaffNames.length > 0) return actualStaffNames;
  const helpers = Array.isArray(dataObj?._helpers)
    ? dataObj._helpers.map(String).filter(Boolean)
    : [];
  return helpers.length > 0 ? helpers : (fallback ? [fallback] : []);
}

export function namesDiffer(planned: string[], actual: string[]): boolean {
  if (actual.length === 0) return false;
  // Names are opaque display values. A delimiter can also occur in one name.
  const plannedSet = new Set(planned.filter(Boolean));
  const actualSet = new Set(actual.filter(Boolean));
  if (plannedSet.size !== actualSet.size) return true;
  for (const name of actualSet) if (!plannedSet.has(name)) return true;
  return false;
}

function staffAssignmentsDiffer(
  plannedLinks: ReadonlyArray<{
    staff_id?: string;
    staffs?: { name: string } | null;
    staff?: { name: string } | null;
  }> | undefined,
  actualLinks: ReportForVariance['report_actual_staffs'],
  plannedNames: string[],
  actualNames: string[],
): boolean {
  const hasId = (id?: string): id is string => Boolean(id && id.trim() === id);
  const planned = new Set<string>();
  let plannedIdsComplete = Boolean(plannedLinks?.length);
  for (const link of plannedLinks ?? []) {
    const name = ('staffs' in link ? link.staffs : link.staff)?.name;
    // Withheld assignments cannot prove either an absent or an extra assignee.
    if (!hasVisibleStaffName(name)) return false;
    if (hasId(link.staff_id)) planned.add(link.staff_id);
    else plannedIdsComplete = false;
  }
  if (!actualLinks?.length) return namesDiffer(plannedNames, actualNames);

  const actual = new Set<string>();
  let withheld = false;
  let compareNames = false;
  for (const { staff } of actualLinks) {
    if (!staff || !hasVisibleStaffName(staff.name)) {
      withheld = true;
    } else if (plannedIdsComplete && hasId(staff.id)) {
      if (!planned.has(staff.id)) return true;
      actual.add(staff.id);
    } else {
      if (!plannedNames.includes(staff.name)) return true;
      compareNames = true;
    }
  }
  // A missing name may belong to any planned worker. Only positive evidence
  // of an extra assignee survives a partial read, never a shorter list alone.
  if (withheld) return false;
  return compareNames ? namesDiffer(plannedNames, actualNames) : planned.size !== actual.size;
}

type StatisticsGroup = { key: string; name: string; identity?: 'resolved' | 'unresolved' };
type StaffSource = 'planned' | 'actual' | 'internal';
const unresolvedLabels: Record<StaffSource, string> = {
  planned: '担当未解決（予定）', actual: '担当未解決（実績）', internal: '担当未解決（内勤）',
};

const byName = (name: string): StatisticsGroup => ({ key: name, name });
function hasVisibleStaffName(name: string | undefined): name is string {
  return typeof name === 'string' && name.trim().length > 0;
}
function byVerifiedStaff(source: StaffSource, staffId: string | null | undefined, visibleName: string | undefined) {
  // Visibility of the existing joined staff relation is required. Profile IDs,
  // handwritten names and hidden/raw foreign keys must never create an identity.
  if (hasVisibleStaffName(visibleName) && typeof staffId === 'string' && staffId.length > 0 && staffId.trim() === staffId) {
    return { key: `staff:${staffId}`, name: visibleName, identity: 'resolved' } satisfies StatisticsGroup;
  }
  return { key: `unresolved:${source}`, name: unresolvedLabels[source], identity: 'unresolved' } satisfies StatisticsGroup;
}

type PlannedSlot = {
  start_at: string;
  end_at: string;
  segmentId?: string;
  staffs: Array<{ staff_id: string; staffs?: NamedRelation }>;
};

function previewStaffName(relation: NamedRelation | undefined): string | undefined {
  return Array.isArray(relation) ? (relation.length === 1 ? relation[0]?.name : undefined) : relation?.name;
}

function staffPreviewPlannedSlots(shifts: ShiftDataForAggregation[], monthStart: Date, monthEnd: Date) {
  const heldShapes = new Set<ShiftDataForAggregation>();
  const affectedShifts = new Set<ShiftDataForAggregation>();
  const heldStaff = new Map<string, StatisticsGroup>();
  const byShift = new Map<ShiftDataForAggregation, PlannedSlot[]>();
  const segmentOwners = new Map<string, ShiftDataForAggregation>();
  const byStaff = new Map<string, Array<{ shift: ShiftDataForAggregation; group: StatisticsGroup; start: number; end: number }>>();
  const holdStaff = (group: StatisticsGroup) => {
    if (group.identity === 'resolved') heldStaff.set(group.key, group);
  };

  for (const shift of shifts) {
    const start = Date.parse(shift.start_at);
    const end = Date.parse(shift.end_at);
    // An explicit empty relationship has the same non-segmented meaning as
    // the scoped comparison source. Missing relationship data does not.
    if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end
      || !Array.isArray(shift.shift_segments) || !Array.isArray(shift.shift_staffs)) {
      heldShapes.add(shift);
      continue;
    }
    const slots: PlannedSlot[] = [];
    if (shift.shift_segments.length === 0) {
      slots.push({ start_at: shift.start_at, end_at: shift.end_at, staffs: shift.shift_staffs });
    }
    for (const segment of shift.shift_segments) {
      if (!segment || typeof segment.id !== 'string' || !segment.id.trim()) {
        heldShapes.add(shift);
        continue;
      }
      const previousOwner = segmentOwners.get(segment.id);
      if (previousOwner) {
        heldShapes.add(previousOwner);
        heldShapes.add(shift);
      }
      segmentOwners.set(segment.id, shift);
      const segmentStart = Date.parse(segment.start_at);
      const segmentEnd = Date.parse(segment.end_at);
      if (!Number.isFinite(segmentStart) || !Number.isFinite(segmentEnd)
        || segmentStart >= segmentEnd || segmentStart < start || segmentEnd > end
        || !Array.isArray(segment.shift_segment_staffs)) {
        heldShapes.add(shift);
        continue;
      }
      slots.push({
        start_at: segment.start_at, end_at: segment.end_at, segmentId: segment.id,
        staffs: segment.shift_segment_staffs.map(link => ({ staff_id: link.staff_id, staffs: link.staff })),
      });
    }
    byShift.set(shift, slots);
    for (const slot of slots) {
      const from = Math.max(Date.parse(slot.start_at), monthStart.getTime());
      const until = Math.min(Date.parse(slot.end_at), monthEnd.getTime());
      if (from >= until) continue;
      const seen = new Set<string>();
      for (const link of slot.staffs) {
        const group = byVerifiedStaff('planned', link.staff_id, previewStaffName(link.staffs));
        if (group.identity !== 'resolved' || seen.has(group.key)) continue;
        seen.add(group.key);
        const intervals = byStaff.get(group.key) ?? [];
        intervals.push({ shift, group, start: from, end: until });
        byStaff.set(group.key, intervals);
      }
    }
  }

  for (const shift of heldShapes) {
    affectedShifts.add(shift);
    for (const link of Array.isArray(shift.shift_staffs) ? shift.shift_staffs : []) {
      holdStaff(byVerifiedStaff('planned', link?.staff_id, previewStaffName(link?.staffs)));
    }
    for (const segment of Array.isArray(shift.shift_segments) ? shift.shift_segments : []) {
      for (const link of Array.isArray(segment?.shift_segment_staffs) ? segment.shift_segment_staffs : []) {
        holdStaff(byVerifiedStaff('planned', link?.staff_id, previewStaffName(link?.staff)));
      }
    }
  }

  for (const intervals of byStaff.values()) {
    let latestEnd: typeof intervals[number] | undefined;
    intervals.sort((a, b) => a.start - b.start);
    for (const interval of intervals) {
      if (latestEnd && interval.start < latestEnd.end) {
        affectedShifts.add(latestEnd.shift);
        affectedShifts.add(interval.shift);
        holdStaff(interval.group);
      }
      if (!latestEnd || interval.end > latestEnd.end) latestEnd = interval;
    }
  }

  return { byShift, heldShapes, affectedShifts, heldStaff };
}

export function aggregateByTab({
  rawShifts,
  rawReports,
  internalWorkRecords,
  targetMonth,
  premiumTypes,
  staffIdentityPreview = false,
}: {
  rawShifts: ShiftDataForAggregation[];
  rawReports: ReportDataForAggregation[];
  internalWorkRecords: InternalWorkRecordForAggregation[];
  targetMonth: string;
  premiumTypes: LaborPremiumType[];
  staffIdentityPreview?: boolean;
}): { byStaff: AggregatedData; byClient: AggregatedData } {
  const computeAggregatedData = (targetTabIndex: 0 | 1): AggregatedData => {
    if (!targetMonth) {
      return {
        rows: [],
        premiumComparisonPerStaff: {},
        detailItemsPerStaff: {},
      };
    }

    const { monthStart, monthEnd } = getJstMonthBounds(targetMonth);
    const previewPlan = targetTabIndex === 0 && staffIdentityPreview
      ? staffPreviewPlannedSlots(rawShifts, monthStart, monthEnd)
      : null;

    const statsMap = new Map<string, AggregatedRow>();
    // Unconfigured/disabled types still retain their zero-valued output columns.
    // Do not build staff time-slot indexes that have no enabled consumer.
    const hasEnabledPremium = targetTabIndex === 0 && premiumTypes.some(type => type.is_enabled);
    const staffShiftsMap: Record<string, Array<{ start_at: string; end_at: string }>> = {};
    const staffReportsMap: Record<string, Array<{ start_at: string; end_at: string }>> = {};
    const detailItemsPerStaff: Record<string, StaffDetailItem[]> = {};

    const addHours = (
      group: StatisticsGroup,
      type: 'planned' | 'actual',
      hours: number,
      breakdown?: Partial<Pick<AggregatedRow, 'serviceHours' | 'travelHours' | 'internalHours'>>,
    ) => {
      if (!group.name) return;
      let row = statsMap.get(group.key);
      if (!row) {
        row = {
          name: group.name,
          ...(group.identity && { staffKey: group.key, staffIdentity: group.identity }),
          plannedHours: 0,
          actualHours: 0,
          serviceHours: 0,
          travelHours: 0,
          internalHours: 0,
          statusCounts: { pending: 0, remanded: 0 },
        };
        statsMap.set(group.key, row);
      }
      if (type === 'planned') row.plannedHours += hours;
      else {
        row.actualHours += hours;
        row.serviceHours += breakdown?.serviceHours ?? 0;
        row.travelHours += breakdown?.travelHours ?? 0;
        row.internalHours += breakdown?.internalHours ?? 0;
      }
    };
    const addStatusCount = (key: string, status?: string) => {
      const row = statsMap.get(key);
      if (!row) return;
      if (status === 'pending') row.statusCounts.pending += 1;
      if (status === 'remanded') row.statusCounts.remanded += 1;
    };
    const addStaffSlot = (
      map: Record<string, Array<{ start_at: string; end_at: string }>>,
      name: string,
      start_at: string,
      end_at: string,
    ) => {
      if (!hasEnabledPremium || !name) return;
      (map[name] ??= []).push({ start_at, end_at });
    };
    const addDetailItem = (name: string, item: StaffDetailItem) => {
      if (!name) return;
      (detailItemsPerStaff[name] ??= []).push(item);
    };

    rawShifts.forEach((shift) => {
      const clientName = Array.isArray(shift.clients) ? shift.clients[0]?.name : shift.clients?.name;
      // The parent assignment is a union, not evidence of each segment's staff.
      if (previewPlan?.heldShapes.has(shift)) return;
      const slots: PlannedSlot[] = previewPlan
        ? previewPlan.byShift.get(shift) ?? []
        : [{ start_at: shift.start_at, end_at: shift.end_at, staffs: shift.shift_staffs }];

      for (const slot of slots) {
        const start = new Date(slot.start_at);
        const end = new Date(slot.end_at);
        const hours = getOverlappingHours(start, end, monthStart, monthEnd);
        if (hours <= 0) continue;
        if (targetTabIndex === 1) {
          if (clientName) addHours(byName(clientName), 'planned', hours);
          continue;
        }
        const clipped = clipSlotToMonth(slot.start_at, slot.end_at, monthStart, monthEnd);
        const detail = {
          kind: 'planned' as const,
          clientName: clientName ?? '—',
          clientId: shift.client_id,
          shiftId: shift.id,
          ...(slot.segmentId && { segmentId: slot.segmentId }),
          ...statisticsDetailRange(slot.start_at, slot.end_at, clipped, monthStart, monthEnd),
          hours,
          status: shift.status,
        };
        const detailPrefix = `planned-${shift.id}${slot.segmentId ? `-segment-${slot.segmentId}` : ''}`;

        if (slot.staffs && slot.staffs.length > 0) {
          const seen = new Set<string>();
          slot.staffs.forEach((staff, index) => {
            const staffName = Array.isArray(staff.staffs) ? staff.staffs[0]?.name : staff.staffs?.name;
            const previewName = previewStaffName(staff.staffs);
            const group = staffIdentityPreview
              ? byVerifiedStaff('planned', staff.staff_id, previewName)
              : byName(staffName || '未設定(スタッフ名なし)');
            if (group.identity === 'resolved') {
              if (seen.has(group.key) || previewPlan?.heldStaff.has(group.key)) return;
              seen.add(group.key);
            }
            addHours(group, 'planned', hours);
            if (clipped) addStaffSlot(staffShiftsMap, group.key, clipped.start_at, clipped.end_at);
            addDetailItem(group.key, {
              ...detail,
              id: `${detailPrefix}-${staffIdentityPreview ? index : group.key}`,
              ...(group.identity === 'unresolved' && hasVisibleStaffName(previewName) && { unresolvedStaffName: previewName }),
            });
          });
        } else {
          // A visible segment without confirmed staff stays unassigned; do not
          // borrow names or IDs from its parent shift.
          const group = staffIdentityPreview ? byVerifiedStaff('planned', null, undefined) : byName('未設定(シフト担当者なし)');
          addHours(group, 'planned', hours);
          if (clipped) addStaffSlot(staffShiftsMap, group.key, clipped.start_at, clipped.end_at);
          addDetailItem(group.key, { ...detail, id: `${detailPrefix}-unassigned` });
        }
      }
    });

    // Fetches include a day on both sides. Explicit hours bypass duration
    // clipping, so exclude disjoint ranges before creating preview staff rows.
    // Do not prorate declared quantities or change the legacy/CSV aggregates.
    const outsidePreviewMonth = (record: { start_at: string; end_at: string }) => {
      if (!staffIdentityPreview || targetTabIndex !== 0) return false;
      // Postgres timestamptz can carry microseconds, which Date.parse truncates.
      // Compare valid ISO instants at their full precision; keep unknown formats.
      const precise = (value: string) => {
        const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}:\d{2})$/.exec(value);
        if (!match) return null;
        const fraction = (match[2] ?? '').padEnd(6, '0');
        const ms = Date.parse(`${match[1]}.${fraction.slice(0, 3)}${match[3]}`);
        return Number.isFinite(ms) ? { ms, subMs: Number(fraction.slice(3)) } : null;
      };
      const start = precise(record.start_at);
      const end = precise(record.end_at);
      if (!start || !end) return false;
      const valid = start.ms < end.ms || (start.ms === end.ms && start.subMs < end.subMs);
      const endsBeforeMonth = end.ms < monthStart.getTime() || (end.ms === monthStart.getTime() && end.subMs === 0);
      return valid && (endsBeforeMonth || start.ms >= monthEnd.getTime());
    };

    rawReports.forEach((report) => {
      if (outsidePreviewMonth(report)) return;
      const dataObj = report.report_values?.[0]?.data ?? null;
      const { serviceHours, travelHours, totalHours: actualHours } = getReportHours(
        dataObj,
        report.start_at,
        report.end_at,
        monthStart,
        monthEnd,
      );
      if (actualHours <= 0) return;

      const clientName = Array.isArray(report.clients) ? report.clients[0]?.name : report.clients?.name;
      if (targetTabIndex === 1 && clientName) {
        addHours(byName(clientName), 'actual', actualHours, { serviceHours, travelHours });
        addStatusCount(clientName, report.status);
      }
      if (targetTabIndex !== 0) return;

      const clipped = clipSlotToMonth(report.start_at, report.end_at, monthStart, monthEnd);
      const linkedShiftId = report.report_shifts?.[0]?.shift_id ?? null;
      const addActualForStaff = (
        group: StatisticsGroup, detailSuffix: string, includeBreakdown: boolean, unresolvedStaffName?: string,
      ) => {
        addHours(group, 'actual', actualHours, includeBreakdown ? { serviceHours, travelHours } : undefined);
        addStatusCount(group.key, report.status);
        if (clipped) addStaffSlot(staffReportsMap, group.key, clipped.start_at, clipped.end_at);
        addDetailItem(group.key, {
          id: `actual-${report.id}-${detailSuffix}`,
          ...(hasVisibleStaffName(unresolvedStaffName) && { unresolvedStaffName }),
          kind: 'actual',
          clientName: clientName ?? '—',
          clientId: report.client_id,
          shiftId: linkedShiftId,
          reportId: report.id,
          ...statisticsDetailRange(report.start_at, report.end_at, clipped, monthStart, monthEnd),
          hours: actualHours,
          status: report.status,
        });
      };
      const fallbackName = Array.isArray(report.helper) ? report.helper[0]?.name : report.helper?.name;
      if (staffIdentityPreview) {
        const reportedLinks = report.report_actual_staffs ?? [];
        const seen = new Set<string>();
        if (reportedLinks.length > 0) {
          // An observed link with a withheld join contributes an anonymous
          // unresolved row. Rows absent from the scoped response are unknown.
          reportedLinks.forEach(({ staff }, index) => {
            const group = byVerifiedStaff('actual', staff?.id, staff?.name);
            if (group.identity === 'resolved') {
              if (seen.has(group.key)) return;
              seen.add(group.key);
            }
            addActualForStaff(group, String(index), true, group.identity === 'unresolved' ? staff?.name : undefined);
          });
        } else {
          // Preserve the reported time in a separate unresolved bucket. Legacy
          // profile/helper names are only display hints, never used as keys.
          const hints = getReportHelperNames(dataObj, fallbackName);
          const group = byVerifiedStaff('actual', null, undefined);
          if (hints.length === 0) addActualForStaff(group, 'unknown', false);
          else hints.forEach((hint, index) => addActualForStaff(group, String(index), true, hint));
        }
        return;
      }

      const actualHelpers = getReportHelperNames(dataObj, fallbackName, report.report_actual_staffs);
      if (actualHelpers.length > 0) {
        actualHelpers.forEach(helperName => addActualForStaff(byName(helperName), helperName, true));
      } else {
        addActualForStaff(byName('未設定(担当者不明)'), 'unknown', false);
      }
    });

    if (targetTabIndex === 0) {
      internalWorkRecords.forEach((record) => {
        if (outsidePreviewMonth(record)) return;
        const group = staffIdentityPreview
          ? byVerifiedStaff('internal', record.staff_id, record.staffs?.name)
          : byName(record.staffs?.name || '未設定(スタッフ名なし)');
        const hours = Number(record.work_hours) || 0;
        if (hours <= 0) return;
        addHours(group, 'actual', hours, { internalHours: hours });
        addStatusCount(group.key, record.status);
        const staffName = record.staffs?.name;
        addDetailItem(group.key, {
          id: `internal-${record.id}`,
          ...(group.identity === 'unresolved' && hasVisibleStaffName(staffName) && { unresolvedStaffName: staffName }),
          kind: 'internal',
          clientName: record.title,
          startAt: record.start_at,
          endAt: record.end_at,
          hours,
          status: record.status,
        });
      });
    }

    for (const group of previewPlan?.heldStaff.values() ?? []) {
      addHours(group, 'planned', 0);
      const row = statsMap.get(group.key);
      if (row) row.staffPlanHeld = true;
    }
    const rows = [...statsMap.values()].sort((a, b) => a.name.localeCompare(b.name)
      || getStatisticsRowKey(a).localeCompare(getStatisticsRowKey(b)));
    if (targetTabIndex === 0 && staffIdentityPreview) {
      // The ordinal is a display-only aid for this result, not a staff code.
      const byDisplayName = new Map<string, AggregatedRow[]>();
      for (const row of rows) {
        if (row.staffIdentity !== 'resolved') continue;
        const sameName = byDisplayName.get(row.name) ?? [];
        sameName.push(row);
        byDisplayName.set(row.name, sameName);
      }
      for (const sameName of byDisplayName.values()) {
        if (sameName.length > 1) sameName.forEach((row, index) => { row.sameNameIndex = index + 1; });
      }
    }
    const premiumComparisonPerStaff: Record<string, PremiumComparison> = {};
    if (targetTabIndex === 0) {
      for (const [staffName, row] of statsMap) {
        if (row.staffIdentity === 'unresolved' || row.staffPlanHeld) continue;
        const planned = hasEnabledPremium ? aggregatePremiumMinutes(premiumTypes, staffShiftsMap[staffName] ?? []) : {};
        const actual = hasEnabledPremium ? aggregatePremiumMinutes(premiumTypes, staffReportsMap[staffName] ?? []) : {};
        premiumComparisonPerStaff[staffName] = {};
        for (const type of premiumTypes) {
          const plannedMinutes = planned[type.id] ?? 0;
          const actualMinutes = actual[type.id] ?? 0;
          premiumComparisonPerStaff[staffName][type.id] = {
            planned: plannedMinutes,
            actual: actualMinutes,
            diff: actualMinutes - plannedMinutes,
          };
        }
      }
    }

    return {
      rows, premiumComparisonPerStaff, detailItemsPerStaff,
      ...(previewPlan?.affectedShifts.size && { heldPlannedShiftCount: previewPlan.affectedShifts.size }),
    };
  };

  return {
    byStaff: computeAggregatedData(0),
    byClient: computeAggregatedData(1),
  };
}

/** Aggregate-only response for callers that do not need names or detail rows. */
export function summarizeMonthlyStatistics(input: Parameters<typeof aggregateByTab>[0]) {
  const result = aggregateByTab(input);
  return {
    month: input.targetMonth,
    byStaff: summarizeStatisticsRows(result.byStaff.rows),
    byClient: summarizeStatisticsRows(result.byClient.rows),
  };
}

export function buildShiftVarianceRows({
  rawShiftsWithLinks,
  rawReports,
  targetMonth,
}: {
  rawShiftsWithLinks: ShiftWithLinksForVariance[];
  rawReports: ReportForUnplannedVariance[];
  targetMonth: string;
}): ShiftVarianceRow[] {
  if (!targetMonth) return [];
  const { monthStart, monthEnd } = getJstMonthBounds(targetMonth);
  const linkedReportIds = new Set<string>();
  const rows = rawShiftsWithLinks.flatMap<ShiftVarianceRow>((shift) => {
    const fallbackStaffNames = (shift.shift_staffs ?? [])
      .map((staff) => staff.staffs?.name)
      .filter((name): name is string => Boolean(name));
    const segments = (shift.shift_segments ?? [])
      .slice()
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));

    if (segments.length > 0) {
      return segments.flatMap((segment, index) => {
        const clippedSegment = clipSlotToMonth(segment.start_at, segment.end_at, monthStart, monthEnd);
        if (!clippedSegment) return [];
        const plannedH = getOverlappingHours(
          new Date(segment.start_at),
          new Date(segment.end_at),
          monthStart,
          monthEnd,
        );
        const linkedReports = (segment.reports ?? []).filter((report) => (
          report
          && !report.deleted_at
          && ['pending', 'approved', 'remanded'].includes(report.status)
        ));
        const actualMs = linkedReports.reduce((sum, report) => {
          linkedReportIds.add(report.id);
          const dataObj = report.report_values?.[0]?.data ?? null;
          return sum + getReportHours(
            dataObj,
            report.start_at,
            report.end_at,
            monthStart,
            monthEnd,
          ).totalHours * 3600000;
        }, 0);
        const actualH = actualMs > 0 ? actualMs / 3600000 : null;
        const diffH = actualH != null ? actualH - plannedH : null;
        const plannedStaffNames = (segment.shift_segment_staffs ?? [])
          .map((staff) => staff.staff?.name)
          .filter((name): name is string => Boolean(name));
        const effectivePlannedStaffs = plannedStaffNames.length > 0
          ? plannedStaffNames
          : fallbackStaffNames;
        const firstReport = linkedReports[0] ?? null;
        const firstReportData = firstReport?.report_values?.[0]?.data ?? null;
        const actualStaffNames = firstReport
          ? getReportHelperNames(firstReportData, undefined, firstReport.report_actual_staffs)
          : [];
        const plannedServiceTypeName = segment.service_type?.name ?? null;
        const actualServiceTypeName = firstReport?.actual_service_type?.name ?? null;

        return [{
          id: `segment-${segment.id}`,
          shiftId: shift.id,
          segmentId: segment.id,
          clientId: shift.client_id,
          clientName: `${shift.clients?.name ?? '—'}${plannedServiceTypeName ? ` / ${plannedServiceTypeName}` : ` / 区間${index + 1}`}`,
          staffNames: effectivePlannedStaffs.join('、') || '—',
          actualStaffNames: actualStaffNames.join('、') || '—',
          hasStaffMismatch: staffAssignmentsDiffer(segment.shift_segment_staffs, firstReport?.report_actual_staffs, effectivePlannedStaffs, actualStaffNames),
          actualServiceTypeName,
          hasServiceTypeMismatch: Boolean(
            actualServiceTypeName
            && plannedServiceTypeName
            && actualServiceTypeName !== plannedServiceTypeName
          ),
          ...statisticsDetailRange(segment.start_at, segment.end_at, clippedSegment, monthStart, monthEnd),
          plannedH,
          actualH,
          diffH,
          reportId: firstReport?.id ?? null,
          isUnplanned: false,
          isLegacyReport: false,
        }];
      });
    }

    const clippedShift = clipSlotToMonth(shift.start_at, shift.end_at, monthStart, monthEnd);
    if (!clippedShift) return [];
    const plannedH = getOverlappingHours(
      new Date(shift.start_at),
      new Date(shift.end_at),
      monthStart,
      monthEnd,
    );
    const linkedReports = (shift.report_shifts ?? [])
      .map(link => link.reports)
      .filter((report): report is ReportForVariance => Boolean(
        report && !report.deleted_at && !report.segment_id
        && ['pending', 'approved', 'remanded'].includes(report.status),
      ));
    const actualMs = linkedReports.reduce((sum, report) => {
      linkedReportIds.add(report.id);
      const dataObj = report.report_values?.[0]?.data ?? null;
      return sum + getReportHours(
        dataObj,
        report.start_at,
        report.end_at,
        monthStart,
        monthEnd,
      ).totalHours * 3600000;
    }, 0);
    const actualH = actualMs > 0 ? actualMs / 3600000 : null;
    const diffH = actualH != null ? actualH - plannedH : null;
    const firstReport = linkedReports[0] ?? null;
    const actualStaffNames = firstReport
      ? getReportHelperNames(
        firstReport.report_values?.[0]?.data ?? null,
        undefined,
        firstReport.report_actual_staffs,
      )
      : [];

    return [{
      id: `shift-${shift.id}`,
      shiftId: shift.id,
      segmentId: null,
      clientId: shift.client_id,
      clientName: shift.clients?.name ?? '—',
      staffNames: fallbackStaffNames.join('、') || '—',
      actualStaffNames: actualStaffNames.join('、') || '—',
      hasStaffMismatch: staffAssignmentsDiffer(shift.shift_staffs, firstReport?.report_actual_staffs, fallbackStaffNames, actualStaffNames),
      actualServiceTypeName: firstReport?.actual_service_type?.name ?? null,
      hasServiceTypeMismatch: false,
      ...statisticsDetailRange(shift.start_at, shift.end_at, clippedShift, monthStart, monthEnd),
      plannedH,
      actualH,
      diffH,
      reportId: firstReport?.id ?? null,
      isUnplanned: false,
      isLegacyReport: false,
    }];
  });

  rawReports.forEach((report) => {
    const hasLink = Boolean(report.segment_id) || linkedReportIds.has(report.id);
    if (hasLink) return;

    const dataObj = report.report_values?.[0]?.data;
    const clippedReport = clipSlotToMonth(report.start_at, report.end_at, monthStart, monthEnd);
    const actualH = getReportHours(
      dataObj ?? null,
      report.start_at,
      report.end_at,
      monthStart,
      monthEnd,
    ).totalHours;
    if (actualH <= 0) return;

    const helpers = Array.isArray(dataObj?._helpers)
      ? dataObj._helpers.map(String).filter(Boolean)
      : [];
    const actualStaffNames = getReportHelperNames(dataObj ?? null, undefined, report.report_actual_staffs);
    const fallbackHelper = Array.isArray(report.helper) ? report.helper[0]?.name : report.helper?.name;
    const displayStaffNames = actualStaffNames.length > 0
      ? actualStaffNames.join('、')
      : helpers.length > 0
        ? helpers.join('、')
        : fallbackHelper || '未設定(担当者不明)';

    rows.push({
      id: `unplanned-report-${report.id}`,
      shiftId: null,
      segmentId: null,
      clientId: report.client_id,
      clientName: Array.isArray(report.clients) ? report.clients[0]?.name ?? '—' : report.clients?.name ?? '—',
      staffNames: displayStaffNames,
      actualStaffNames: displayStaffNames,
      hasStaffMismatch: false,
      actualServiceTypeName: report.actual_service_type?.name ?? null,
      hasServiceTypeMismatch: false,
      ...statisticsDetailRange(report.start_at, report.end_at, clippedReport, monthStart, monthEnd),
      plannedH: null,
      actualH,
      diffH: actualH,
      reportId: report.id,
      isUnplanned: true,
      isLegacyReport: (report.report_shifts ?? []).length > 0,
    });
  });

  if (rows.length < 2) return rows;
  // Keep stable instant order (including unplanned rows with explicit offsets)
  // without reparsing two timestamps on every sort comparison.
  return rows
    .map(row => ({ row, start: Date.parse(row.startAt), tail: Number(submillisecondTail(row.startAt).padEnd(3, '0')) }))
    .sort((a, b) => a.start === b.start ? a.tail - b.tail : a.start - b.start)
    .map(({ row }) => row);
}

// Preserve the existing quoting for ordinary names and plain column headings.
function statisticsCsvText(value: string, alwaysQuote = false): string {
  return alwaysQuote || /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

export function buildStatisticsCsv(
  rows: AggregatedRow[],
  premiumComparisonPerStaff: Record<string, PremiumComparison>,
  premiumTypes: LaborPremiumType[],
  tabIndex: number,
): string {
  const premiumHeaders = tabIndex === 0
    ? premiumTypes.flatMap((type) => [`${type.name}予定(h)`, `${type.name}実績(h)`, `${type.name}差異(h)`])
    : [];
  const header = [
    '氏名',
    '予定時間(h)',
    '実績時間(h)',
    'サービス(h)',
    '移動(h)',
    '内勤(h)',
    '差異(h)',
    `${getReportStatusLabel('pending')}件数`,
    `${getReportStatusLabel('remanded')}件数`,
    ...premiumHeaders.map(heading => statisticsCsvText(heading)),
  ];
  const csvLines = rows.map((row) => {
    const premiumCells = tabIndex === 0
      ? premiumTypes.flatMap((type) => {
        const premium = premiumComparisonPerStaff[row.name]?.[type.id]
          ?? { planned: 0, actual: 0, diff: 0 };
        return [
          (premium.planned / 60).toFixed(2),
          (premium.actual / 60).toFixed(2),
          (premium.diff / 60).toFixed(2),
        ];
      })
      : [];
    return [
      statisticsCsvText(row.name, true),
      row.plannedHours.toFixed(2),
      row.actualHours.toFixed(2),
      row.serviceHours.toFixed(2),
      row.travelHours.toFixed(2),
      row.internalHours.toFixed(2),
      (row.actualHours - row.plannedHours).toFixed(2),
      row.statusCounts.pending,
      row.statusCounts.remanded,
      ...premiumCells,
    ].join(',');
  });

  return '\uFEFF' + [header.join(','), ...csvLines].join('\n');
}
