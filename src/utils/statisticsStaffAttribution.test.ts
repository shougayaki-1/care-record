import { describe, expect, it } from 'vitest';
import { aggregateByTab, type ReportDataForAggregation, type ShiftDataForAggregation } from './statisticsAggregation';
import { attributeStatisticsStaff } from './statisticsStaffAttribution';

type Input = Parameters<typeof attributeStatisticsStaff>[0];
type Report = Input['rawReports'][number] & ReportDataForAggregation;
type StaffLink = Omit<NonNullable<Input['rawReports'][number]['report_actual_staffs']>[number], 'staff'> & {
  staff?: { name: string } | null;
};

const startAt = '2026-12-14T09:00:00+09:00';
const endAt = '2026-12-14T15:00:00+09:00';
const sameName = '合成職員';

function shift(id: string, staffId: string, name: string = sameName): ShiftDataForAggregation {
  return {
    id, start_at: startAt, end_at: endAt, status: 'scheduled', client_id: 'synthetic-client', clients: null,
    shift_staffs: [{ staff_id: staffId, staffs: { name } }],
  };
}

function report(id: string, links: StaffLink[] = []): Report {
  return {
    id, start_at: startAt, end_at: endAt, status: 'approved', client_id: 'synthetic-client', clients: null,
    report_actual_staffs: links, report_values: null,
  };
}

function link(staffId: string, name: string = sameName) {
  return { staff_id: staffId, staff: { name } };
}

function input(partial: Partial<Input>): Input {
  return { rawShifts: [], rawReports: [], internalWorkRecords: [], ...partial };
}

describe('offline statistics staff identity attribution (#278)', () => {
  it('keeps same-name people separate in both six-hour plans and six-hour reports without changing V1', () => {
    const rawShifts = [shift('shift-1', 'staff-1'), shift('shift-2', 'staff-2')];
    const rawReports = [report('report-1', [link('staff-1')]), report('report-2', [link('staff-2')])];
    const result = attributeStatisticsStaff(input({ rawShifts, rawReports }));
    const records = new Map([...rawShifts, ...rawReports].map(record => [record.id, record]));
    const minutesOf = (recordId: string) => {
      const record = records.get(recordId)!;
      return (Date.parse(record.end_at) - Date.parse(record.start_at)) / 60_000;
    };
    expect(result.resolved.map(person => ({
      id: person.staffId,
      name: person.observedNames,
      minutes: person.references.map(reference => [reference.source, minutesOf(reference.recordId)]),
    }))).toEqual([
      { id: 'staff-1', name: [sameName], minutes: [['shift-assignment', 360], ['report-actual-staff', 360]] },
      { id: 'staff-2', name: [sameName], minutes: [['shift-assignment', 360], ['report-actual-staff', 360]] },
    ]);
    expect(result.unresolved).toEqual([]);

    const v1 = aggregateByTab({ rawShifts, rawReports, targetMonth: '2026-12', internalWorkRecords: [], premiumTypes: [] });
    expect(v1.byStaff.rows).toEqual([expect.objectContaining({ name: sameName, plannedHours: 12, actualHours: 12 })]);
  });

  it('uses each segment assignment once and does not infer missing staff from the shift rollup', () => {
    const result = attributeStatisticsStaff(input({
      rawShifts: [{
        ...shift('shift', 'rollup-only'),
        shift_segments: [
          { id: 'segment-1', shift_segment_staffs: [link('staff-1'), link('staff-1')] },
          { id: 'segment-2', shift_segment_staffs: [link('staff-2')] },
          { id: 'segment-3' },
        ],
      }],
    }));
    expect(result.resolved.map(({ staffId, references }) => [staffId, references])).toEqual([
      ['staff-1', [{ source: 'shift-segment-assignment', recordId: 'segment-1' }]],
      ['staff-2', [{ source: 'shift-segment-assignment', recordId: 'segment-2' }]],
    ]);
    expect(result.unresolved).toEqual([{
      source: 'shift-segment-assignment', recordId: 'segment-3',
      reason: 'missing-assignment', displayName: null,
    }]);
  });

  it('keeps a renamed staff ID in one group across planned, reported, and internal work', () => {
    const result = attributeStatisticsStaff(input({
      rawShifts: [shift('shift', 'staff-1', '旧名')],
      rawReports: [report('report', [link('staff-1', '新名')])],
      internalWorkRecords: [{ id: 'internal', staff_id: 'staff-1', staffs: { name: '新名' } }],
    }));
    expect(result.resolved).toEqual([{
      staffId: 'staff-1', observedNames: ['旧名', '新名'],
      references: [
        { source: 'shift-assignment', recordId: 'shift' },
        { source: 'report-actual-staff', recordId: 'report' },
        { source: 'internal-work-staff', recordId: 'internal' },
      ],
    }]);
  });

  it('retains distinct people on the same report and counts duplicate links only once per report and person', () => {
    const result = attributeStatisticsStaff(input({
      rawReports: [
        report('report-1', [link('staff-1'), link('staff-2'), link('staff-1')]),
        report('report-2', [link('staff-1')]),
      ],
    }));
    expect(result.resolved.map(person => [person.staffId, person.references.map(reference => reference.recordId)])).toEqual([
      ['staff-1', ['report-1', 'report-2']],
      ['staff-2', ['report-1']],
    ]);
    expect(result.unresolved).toEqual([]);
  });

  it('does not promote helper profiles or equal legacy names into a confirmed staff identity', () => {
    const profile = { id: 'staff-1', name: sameName };
    const rawReports = [{
      ...report('legacy'),
      helper: profile,
      report_values: [{ data: { _helpers: [sameName, ' 手入力 ', sameName, ''] } }],
    }];
    const result = attributeStatisticsStaff(input({ rawShifts: [shift('shift', 'staff-1')], rawReports }));
    expect(result.resolved[0].references).toEqual([{ source: 'shift-assignment', recordId: 'shift' }]);
    expect(result.unresolved).toEqual([
      { source: 'report-actual-staff', recordId: 'legacy', reason: 'missing-assignment', displayName: null },
    ]);
    expect(result.legacyReportHints).toEqual([
      { source: 'report-helper-profile', reportId: 'legacy', displayName: sameName },
      { source: 'report-helper-name', reportId: 'legacy', displayName: sameName },
      { source: 'report-helper-name', reportId: 'legacy', displayName: '手入力' },
    ]);
  });

  it('ignores malformed legacy values without throwing or inventing a staff ID', () => {
    const valueFixtures = [
      ['null-data', [{ data: null }]],
      ['string-helpers', [{ data: { _helpers: sameName } }]],
      ['object-helpers', [{ data: { _helpers: { name: sameName } } }]],
      ['mixed-helpers', [{ data: { _helpers: [42, null, sameName] } }]],
    ] as const;

    const result = attributeStatisticsStaff(input({
      rawReports: valueFixtures.map(([id, values]) => ({
        ...report(id),
        // Exercise persisted legacy content outside the normalized type.
        report_values: values as unknown as Report['report_values'],
      })),
    }));
    expect(result.resolved).toEqual([]);
    expect(result.unresolved.map(reference => [reference.recordId, reference.reason])).toEqual(
      valueFixtures.map(([id]) => [id, 'missing-assignment']),
    );
    expect(result.legacyReportHints).toEqual([
      { source: 'report-helper-name', reportId: 'mixed-helpers', displayName: sameName },
    ]);
  });

  it('keeps a partial actual assignment unresolved without dropping confirmed people or promoting hidden IDs', () => {
    const result = attributeStatisticsStaff(input({
      rawReports: [{
        ...report('report', [link('staff-1'), { staff_id: 'not-visible', staff: null }, { staff: { name: '名前のみ' } }]),
        helper: { name: '旧情報' },
        report_values: [{ data: { _helpers: ['旧情報'] } }],
      }],
    }));
    expect(result.resolved).toEqual([{
      staffId: 'staff-1', observedNames: [sameName],
      references: [{ source: 'report-actual-staff', recordId: 'report' }],
    }]);
    expect(result.unresolved).toEqual([
      { source: 'report-actual-staff', recordId: 'report', reason: 'unconfirmed-staff-link', displayName: null },
      { source: 'report-actual-staff', recordId: 'report', reason: 'unconfirmed-staff-link', displayName: '名前のみ' },
    ]);
    expect(result.legacyReportHints).toHaveLength(2);
    expect(JSON.stringify(result)).not.toContain('not-visible');
  });

  it('reports unassigned plans and name-only internal work instead of merging them into a different person', () => {
    const result = attributeStatisticsStaff(input({
      rawShifts: [{ id: 'no-staff', shift_staffs: [] }],
      internalWorkRecords: [{ id: 'no-id', staffs: { name: sameName } }],
    }));
    expect(result.resolved).toEqual([]);
    expect(result.unresolved).toEqual([
      { source: 'shift-assignment', recordId: 'no-staff', reason: 'missing-assignment', displayName: null },
      { source: 'internal-work-staff', recordId: 'no-id', reason: 'unconfirmed-staff-link', displayName: sameName },
    ]);
  });

  it('separates record kinds even if row identifiers happen to match', () => {
    const result = attributeStatisticsStaff(input({
      rawShifts: [shift('same', 'staff-1')],
      rawReports: [report('same', [link('staff-1')])],
      internalWorkRecords: [{ id: 'same', staff_id: 'staff-1', staffs: { name: sameName } }],
    }));
    expect(result.resolved[0].references.map(reference => reference.source)).toEqual([
      'shift-assignment',
      'report-actual-staff',
      'internal-work-staff',
    ]);
  });
});
