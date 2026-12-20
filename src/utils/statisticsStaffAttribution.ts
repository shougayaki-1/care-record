import type {
  InternalWorkRecordForAggregation,
  ReportDataForAggregation,
  ShiftDataForAggregation,
} from './statisticsAggregation';

type StaffRelation = ShiftDataForAggregation['shift_staffs'][number]['staffs'];
type StaffLink = { staff_id?: string | null; staff?: StaffRelation };

type StatisticsStaffInput = {
  rawShifts: ReadonlyArray<Pick<ShiftDataForAggregation, 'id' | 'shift_staffs'> & {
    shift_segments?: ReadonlyArray<{ id: string; shift_segment_staffs?: ReadonlyArray<StaffLink> | null }> | null;
  }>;
  rawReports: ReadonlyArray<Pick<ReportDataForAggregation, 'id' | 'helper' | 'report_values'> & {
    report_actual_staffs?: ReadonlyArray<StaffLink> | null;
  }>;
  internalWorkRecords: ReadonlyArray<Pick<InternalWorkRecordForAggregation, 'id' | 'staffs'> & {
    staff_id?: string | null;
  }>;
};

type AssignedSource = 'shift-assignment' | 'shift-segment-assignment' | 'report-actual-staff' | 'internal-work-staff';
type AttributionReference = { source: AssignedSource; recordId: string };

type UnresolvedReference = AttributionReference & {
  reason: 'missing-assignment' | 'unconfirmed-staff-link';
  displayName: string | null;
};

type LegacyReportHint = {
  source: 'report-helper-profile' | 'report-helper-name';
  reportId: string;
  displayName: string;
};

type ResolvedStaff = {
  staffId: string;
  observedNames: string[];
  references: AttributionReference[];
};

/**
 * Attribute already-authorized statistics source rows by immutable staff ID.
 *
 * The caller must scope source rows to one organization before calling. A staff
 * link is confirmed only when its joined staff relation is visible. A name or
 * profile is never a staff ID, even when it matches a confirmed staff member.
 * Keep legacy hints separate from attribution; they never create work entries.
 * This helper does not select records, calculate time, or alter the V1 outputs.
 */
export function attributeStatisticsStaff({
  rawShifts,
  rawReports,
  internalWorkRecords,
}: StatisticsStaffInput): {
  resolved: ResolvedStaff[];
  unresolved: UnresolvedReference[];
  legacyReportHints: LegacyReportHint[];
} {
  const byId = new Map<string, {
    names: Set<string>;
    references: Map<string, AttributionReference>;
  }>();
  const unresolved: UnresolvedReference[] = [];
  const legacyReportHints: LegacyReportHint[] = [];

  function joinedStaff(relation: StaffRelation | undefined) {
    return Array.isArray(relation)
      ? (relation.length === 1 ? relation[0] : null)
      : relation;
  }

  function name(value: string | undefined): string | null {
    return typeof value === 'string' ? value.trim() || null : null;
  }

  function resolve(
    source: AssignedSource,
    recordId: string,
    link: StaffLink | undefined,
  ) {
    const reference = { source, recordId };
    const joined = joinedStaff(link?.staff);
    const displayName = name(joined?.name);
    const staffId = link?.staff_id;
    if (!joined || typeof staffId !== 'string' || !staffId || staffId.trim() !== staffId) {
      unresolved.push({
        ...reference,
        reason: link ? 'unconfirmed-staff-link' : 'missing-assignment',
        displayName,
      });
      return;
    }
    let person = byId.get(staffId);
    if (!person) {
      person = { names: new Set(), references: new Map() };
      byId.set(staffId, person);
    }
    if (displayName) person.names.add(displayName);
    person.references.set(`${source}:${recordId}`, reference);
  }

  for (const shift of rawShifts) {
    const segments = shift.shift_segments ?? [];
    if (segments.length > 0) {
      // A shift-level link may be a rollup of several segments; it cannot
      // confirm which segment a staff member worked. Do not attribute both.
      for (const segment of segments) {
        const links = segment.shift_segment_staffs ?? [];
        if (links.length === 0) resolve('shift-segment-assignment', segment.id, undefined);
        for (const link of links) resolve('shift-segment-assignment', segment.id, link);
      }
      continue;
    }
    if (shift.shift_staffs.length === 0) resolve('shift-assignment', shift.id, undefined);
    for (const link of shift.shift_staffs) {
      resolve('shift-assignment', shift.id, { staff_id: link.staff_id, staff: link.staffs });
    }
  }

  for (const report of rawReports) {
    const links = report.report_actual_staffs ?? [];
    if (links.length === 0) resolve('report-actual-staff', report.id, undefined);
    for (const link of links) resolve('report-actual-staff', report.id, link);

    const profileName = name(joinedStaff(report.helper)?.name);
    if (profileName) {
      legacyReportHints.push({ source: 'report-helper-profile', reportId: report.id, displayName: profileName });
    }
    // Match the existing statistics boundary: use the first values row, not an
    // inferred union of older values. These names remain contextual hints only.
    const rawHelperNames = report.report_values?.[0]?.data?._helpers;
    const helperNames = Array.isArray(rawHelperNames) ? rawHelperNames : [];
    for (const helperName of new Set(helperNames.map(name))) {
      if (helperName) {
        legacyReportHints.push({ source: 'report-helper-name', reportId: report.id, displayName: helperName });
      }
    }
  }

  for (const record of internalWorkRecords) {
    resolve('internal-work-staff', record.id, { staff_id: record.staff_id, staff: record.staffs });
  }

  return {
    resolved: [...byId].map(([staffId, person]) => ({
      staffId,
      observedNames: [...person.names],
      references: [...person.references.values()],
    })),
    unresolved,
    legacyReportHints,
  };
}
