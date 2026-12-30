import { describe, expect, it } from 'vitest';

import type { LaborPremiumType } from './laborPremium';
import {
  aggregateByTab,
  buildShiftVarianceRows,
  buildStatisticsCsv,
  clipSlotToMonth,
  getOverlappingHours,
  getReportHelperNames,
  getReportHours,
  isSlotClipped,
  namesDiffer,
  summarizeStatisticsRows,
  summarizeMonthlyStatistics,
  type AggregatedRow,
} from './statisticsAggregation';

describe('aggregateByTab', () => {
  it('returns empty staff and client results for empty input', () => {
    expect(aggregateByTab({
      rawShifts: [],
      rawReports: [],
      internalWorkRecords: [],
      targetMonth: '2026-07',
      premiumTypes: [],
    })).toEqual({
      byStaff: { rows: [], premiumComparisonPerStaff: {}, detailItemsPerStaff: {} },
      byClient: { rows: [], premiumComparisonPerStaff: {}, detailItemsPerStaff: {} },
    });
  });

  it('shares the corrected planned and actual overtime totals with the staff CSV', () => {
    const premium: LaborPremiumType = {
      id: 'overtime', name: '時間外', is_enabled: true, rate: 0.25, calc_method: 'additive',
      builtin_type: 'overtime', night_start_hour: null, night_end_hour: null,
      overtime_daily_threshold_hours: 8, overtime_weekly_threshold_hours: null,
    };
    const periods = [
      { start_at: '2026-07-08T09:00:00+09:00', end_at: '2026-07-08T14:00:00+09:00' },
      { start_at: '2026-07-08T15:00:00+09:00', end_at: '2026-07-08T20:00:00+09:00' },
    ];
    const { byStaff } = aggregateByTab({
      rawShifts: periods.map((period, i) => ({
        ...period, id: `shift-${i}`, status: 'published', client_id: 'client',
        clients: null,
        shift_staffs: [{ staff_id: 'staff', staffs: { name: 'Synthetic staff' } }],
      })),
      rawReports: periods.map((period, i) => ({
        ...period,
        end_at: i === 0 ? '2026-07-08T13:00:00+09:00' : period.end_at,
        id: `report-${i}`, status: 'pending', client_id: 'client',
        clients: null,
        report_values: null,
        report_actual_staffs: [{ staff: { name: 'Synthetic staff' } }],
      })),
      internalWorkRecords: [],
      targetMonth: '2026-07',
      premiumTypes: [premium],
    });
    expect(byStaff.premiumComparisonPerStaff['Synthetic staff'].overtime)
      .toEqual({ planned: 120, actual: 60, diff: -60 });
    const csv = buildStatisticsCsv(byStaff.rows, byStaff.premiumComparisonPerStaff, [premium], 0);
    expect(csv.split('\n')[1].split(',').slice(-3)).toEqual(['2.00', '1.00', '-1.00']);
  });

  it('aggregates a month-crossing shift, report breakdown, and internal work without changing attribution', () => {
    const result = aggregateByTab({
      rawShifts: [{
        id: 'shift-1',
        start_at: '2026-06-30T23:00:00+09:00',
        end_at: '2026-07-01T02:00:00+09:00',
        status: 'scheduled',
        client_id: 'client-1',
        clients: { name: '利用者A' },
        shift_staffs: [{ staff_id: 'staff-1', staffs: { name: '佐藤' } }],
      }],
      rawReports: [{
        id: 'report-1',
        start_at: '2026-07-01T00:00:00+09:00',
        end_at: '2026-07-01T02:00:00+09:00',
        status: 'pending',
        client_id: 'client-1',
        clients: { name: '利用者A' },
        report_values: [{ data: { _helpers: ['佐藤'], service_time: 1, travel_time: 0.5 } }],
        report_shifts: [{ shift_id: 'shift-1' }],
      }],
      internalWorkRecords: [{
        id: 'internal-1',
        title: '会議',
        start_at: '2026-07-02T10:00:00+09:00',
        end_at: '2026-07-02T10:30:00+09:00',
        work_hours: 0.5,
        status: 'approved',
        staffs: { name: '佐藤' },
      }],
      targetMonth: '2026-07',
      premiumTypes: [],
    });

    expect(result.byStaff.rows).toEqual([{
      name: '佐藤',
      plannedHours: 2,
      actualHours: 2,
      serviceHours: 1,
      travelHours: 0.5,
      internalHours: 0.5,
      statusCounts: { pending: 1, remanded: 0 },
    }]);
    expect(result.byClient.rows).toEqual([{
      name: '利用者A',
      plannedHours: 2,
      actualHours: 1.5,
      serviceHours: 1,
      travelHours: 0.5,
      internalHours: 0,
      statusCounts: { pending: 1, remanded: 0 },
    }]);
    expect(result.byStaff.detailItemsPerStaff.佐藤).toHaveLength(3);
    expect(summarizeStatisticsRows(result.byStaff.rows)).toEqual({
      plannedHours: 2, actualHours: 2, serviceHours: 1, travelHours: 0.5,
      internalHours: 0.5, pending: 1, remanded: 0,
    });
    expect(summarizeStatisticsRows(result.byClient.rows)).toEqual({
      plannedHours: 2, actualHours: 1.5, serviceHours: 1, travelHours: 0.5,
      internalHours: 0, pending: 1, remanded: 0,
    });
  });

  it('counts a shared visit per staff but once per client, including month clipping and internal work', () => {
    const result = aggregateByTab({
      rawShifts: [{
        id: 'shift', start_at: '2026-06-30T23:00:00+09:00', end_at: '2026-07-01T02:00:00+09:00',
        status: 'published', client_id: 'client', clients: { name: 'Synthetic client' },
        shift_staffs: [{ staff_id: 'a', staffs: { name: 'A' } }, { staff_id: 'b', staffs: { name: 'B' } }],
      }],
      rawReports: [{
        id: 'report', start_at: '2026-07-01T00:00:00+09:00', end_at: '2026-07-01T02:00:00+09:00',
        status: 'pending', client_id: 'client', clients: { name: 'Synthetic client' },
        report_values: [{ data: { service_time: 1, travel_time: 0.5 } }],
        report_actual_staffs: [{ staff: { name: 'A' } }, { staff: { name: 'B' } }],
      }],
      internalWorkRecords: [{ id: 'internal', title: 'Synthetic', start_at: '2026-07-02T10:00:00+09:00',
        end_at: '2026-07-02T10:30:00+09:00', work_hours: 0.5, status: 'remanded', staffs: { name: 'A' } }],
      targetMonth: '2026-07', premiumTypes: [],
    });
    expect(summarizeStatisticsRows(result.byStaff.rows)).toEqual({ plannedHours: 4, actualHours: 3.5,
      serviceHours: 2, travelHours: 1, internalHours: 0.5, pending: 2, remanded: 1 });
    expect(summarizeStatisticsRows(result.byClient.rows)).toEqual({ plannedHours: 2, actualHours: 1.5,
      serviceHours: 1, travelHours: 0.5, internalHours: 0, pending: 1, remanded: 0 });
  });
});

describe('summarizeMonthlyStatistics', () => {
  it('returns only aggregate values, without names or detail rows', () => {
    const result = summarizeMonthlyStatistics({
      rawShifts: [{ id: 'shift', start_at: '2026-07-01T09:00:00+09:00', end_at: '2026-07-01T10:00:00+09:00',
        status: 'published', client_id: 'client', clients: { name: 'Synthetic client' },
        shift_staffs: [{ staff_id: 'staff', staffs: { name: 'Synthetic staff' } }] }],
      rawReports: [], internalWorkRecords: [], targetMonth: '2026-07', premiumTypes: [],
    });
    expect(result).toMatchObject({ month: '2026-07', byStaff: { plannedHours: 1 }, byClient: { plannedHours: 1 } });
    expect(JSON.stringify(result)).not.toMatch(/Synthetic|staff_id|client_id|detailItems/);
  });
});

describe('buildShiftVarianceRows', () => {
  it('orders by instant and preserves insertion order for ties across row types and explicit offsets (#330)', () => {
    const report = (id: string, start_at: string, end_at: string) => ({
      id, start_at, end_at, status: 'approved', client_id: 'c', clients: null,
      report_values: [{ data: { service_time: 1 } }],
    });
    // Unplanned reports with explicit hours can retain their original offset
    // when outside the selected month. String order alone would misorder them.
    const before = report('before', '2026-06-30T21:00:00+09:00', '2026-06-30T22:00:00+09:00');
    const after = report('after', '2026-06-30T13:00:00Z', '2026-06-30T14:00:00Z');
    const tie = report('same', '2026-07-01T00:00:00+09:00', '2026-07-01T01:00:00+09:00');
    const shifts = ['b', 'a'].map(id => ({
      id, start_at: '2026-06-30T14:00:00Z', end_at: '2026-06-30T16:00:00Z',
      client_id: 'c', clients: null, shift_staffs: [], report_shifts: [],
    }));
    const rows = buildShiftVarianceRows({
      targetMonth: '2026-07', rawShiftsWithLinks: shifts, rawReports: [after, tie, before],
    });
    expect(rows.map(({ id }) => id)).toEqual([
      'unplanned-report-before', 'unplanned-report-after', 'shift-b', 'shift-a', 'unplanned-report-same',
    ]);
    expect(rows.map(({ startAt }) => startAt)).toEqual([
      before.start_at, after.start_at, ...Array(3).fill('2026-06-30T15:00:00.000Z'),
    ]);
    expect(shifts.map(({ id }) => id)).toEqual(['b', 'a']);
  });
  it.each([
    [false, 'staff-2', '同名', true],
    [true, 'staff-2', '同名', true],
    [false, 'staff-1', '改名前', false],
    [true, 'staff-1', '改名前', false],
    [true, undefined, '別名', true],
  ] as const)('compares scoped staff IDs before legacy names (segment=%s, id=%s)', (segment, actualId, actualName, expected) => {
    const times = { start_at: '2026-07-01T10:00:00+09:00', end_at: '2026-07-01T11:00:00+09:00' };
    const report = { ...times, id: 'report', status: 'approved', segment_id: segment ? 'segment' : null,
      report_actual_staffs: [{ staff: { id: actualId, name: actualName } }] };
    const rows = buildShiftVarianceRows({
      targetMonth: '2026-07', rawReports: [],
      rawShiftsWithLinks: [{
        ...times, id: 'shift', client_id: 'client', clients: null,
        shift_staffs: [{ staff_id: segment ? 'rollup-only' : 'staff-1', staffs: { name: '同名' } }],
        report_shifts: segment ? [] : [{ is_primary: true, reports: report }],
        shift_segments: segment ? [{
          ...times, id: 'segment', sort_order: 0,
          shift_segment_staffs: [{ staff_id: 'staff-1', staff: { name: '同名' } }],
          reports: [report],
        }] : [],
      }],
    });
    expect(rows[0]).toMatchObject({ hasStaffMismatch: expected, staffNames: '同名', actualStaffNames: actualName });
  });

  it.each([false, true])('uses only visible staff to prove a partial mismatch (segment=%s)', segment => {
    const times = { start_at: '2026-07-01T10:00:00+09:00', end_at: '2026-07-01T11:00:00+09:00' };
    const named = (id: string) => ({ id, name: '同名' });
    type Staff = { id?: string; name: string } | null;
    const compare = (actual: Staff[], planned: Staff[] = [named('a')]) => {
      const report = { ...times, id: 'report', status: 'approved', segment_id: segment ? 'segment' : null,
        report_actual_staffs: actual.map(staff => ({ staff })) };
      const [row] = buildShiftVarianceRows({
        targetMonth: '2026-07', rawReports: [],
        rawShiftsWithLinks: [{
          ...times, id: 'shift', client_id: 'client', clients: null,
          shift_staffs: planned.map(staffs => ({ staff_id: staffs?.id ?? 'hidden', staffs })),
          report_shifts: segment ? [] : [{ is_primary: true, reports: report }],
          shift_segments: segment ? [{
            ...times, id: 'segment', sort_order: 0,
            shift_segment_staffs: planned.map(staff => ({ staff_id: staff?.id ?? 'hidden', staff })),
            reports: [report],
          }] : [],
        }],
      });
      return row.hasStaffMismatch;
    };

    expect(compare([named('b'), null])).toBe(true);
    expect(compare([{ name: '同名' }, named('b')])).toBe(true);
    expect(compare([named('a'), null])).toBe(false);
    expect(compare([named('a'), named('a')])).toBe(false);
    expect(compare([named('a'), null], [named('a'), named('b')])).toBe(false);
    expect(compare([named('a')], [named('a'), named('b')])).toBe(true);
    expect(compare([named('a'), { id: 'hidden', name: '' }])).toBe(false);
    expect(compare([named('b'), null], [named('a'), null])).toBe(false);
    expect(compare([named('b')], [named('a'), null])).toBe(false);
    expect(compare([{ name: '別名' }, null])).toBe(true);

    const a = { id: 'a', name: '甲' };
    const b = { id: 'b', name: '乙' };
    expect(compare([a, null], [a, b])).toBe(false);
    expect(compare([a, { id: 'b', name: '' }], [a, b])).toBe(false);
    expect(compare([a, b], [a, null])).toBe(false);
    expect(compare([a, b], [a, { id: 'b', name: ' ' }])).toBe(false);
    expect(compare([{ ...a, name: '改名前' }, null], [a, b])).toBe(false);
    expect(compare([b, null], [a])).toBe(true);
    expect(compare([{ name: '乙' }], [a])).toBe(true);
    expect(compare([{ name: '甲' }], [a])).toBe(false);
  });

  it('uses the same eligible whole-shift reports for hours and actual display', () => {
    const times = { start_at: '2026-07-01T10:00:00+09:00', end_at: '2026-07-01T11:00:00+09:00' };
    const excluded = {
      ...times, id: 'excluded', status: 'approved', report_values: [{ data: { service_time: 3 } }],
      actual_service_type: { name: 'Excluded' }, report_actual_staffs: [{ staff: { id: 'staff-2', name: '同名' } }],
    };
    const reports = [
      { ...excluded, deleted_at: times.end_at },
      { ...excluded, id: 'draft', status: 'draft' },
      { ...excluded, id: 'segment-report', segment_id: 'segment' },
      { ...excluded, id: 'eligible', report_values: [{ data: { service_time: 1 } }],
        actual_service_type: { name: 'Eligible' }, report_actual_staffs: [{ staff: { id: 'staff-1', name: '同名' } }] },
    ];
    const rows = buildShiftVarianceRows({ targetMonth: '2026-07', rawReports: [], rawShiftsWithLinks: [{
      ...times, id: 'shift', client_id: 'client', clients: null,
      shift_staffs: [{ staff_id: 'staff-1', staffs: { name: '同名' } }],
      report_shifts: reports.map(report => ({ is_primary: false, reports: report })),
    }] });
    expect(rows[0]).toMatchObject({ reportId: 'eligible', actualH: 1, actualServiceTypeName: 'Eligible', hasStaffMismatch: false });
  });

  it('builds segment variance, detects mismatches, and emits only truly unplanned reports', () => {
    const linkedReport = {
      id: 'report-linked',
      start_at: '2026-07-01T10:00:00+09:00',
      end_at: '2026-07-01T11:30:00+09:00',
      status: 'approved',
      segment_id: 'segment-1',
      report_values: [{ data: { service_time: 1.5 } }],
      actual_service_type: { name: '身体介護' },
      report_actual_staffs: [{ staff: { name: '鈴木' } }],
    };
    const rows = buildShiftVarianceRows({
      rawShiftsWithLinks: [{
        id: 'shift-1',
        start_at: '2026-07-01T10:00:00+09:00',
        end_at: '2026-07-01T11:00:00+09:00',
        client_id: 'client-1',
        clients: { name: '利用者A' },
        shift_staffs: [{ staffs: { name: '佐藤' } }],
        report_shifts: [],
        shift_segments: [{
          id: 'segment-1',
          start_at: '2026-07-01T10:00:00+09:00',
          end_at: '2026-07-01T11:00:00+09:00',
          sort_order: 0,
          service_type: { name: '生活援助' },
          shift_segment_staffs: [{ staff_id: 'staff-1', staff: { name: '佐藤' } }],
          reports: [linkedReport],
        }],
      }],
      rawReports: [{
        ...linkedReport,
        client_id: 'client-1',
        clients: { name: '利用者A' },
        helper: null,
        report_shifts: [{ shift_id: 'shift-1' }],
      }, {
        id: 'report-unplanned',
        start_at: '2026-07-02T09:00:00+09:00',
        end_at: '2026-07-02T10:00:00+09:00',
        status: 'pending',
        segment_id: null,
        client_id: 'client-2',
        clients: { name: '利用者B' },
        helper: { name: '田中' },
        report_values: null,
        report_shifts: [],
      }],
      targetMonth: '2026-07',
    });

    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      id: 'segment-segment-1',
      plannedH: 1,
      actualH: 1.5,
      diffH: 0.5,
      staffNames: '佐藤',
      actualStaffNames: '鈴木',
      hasStaffMismatch: true,
      actualServiceTypeName: '身体介護',
      hasServiceTypeMismatch: true,
      isUnplanned: false,
    });
    expect(rows[1]).toMatchObject({
      id: 'unplanned-report-report-unplanned',
      plannedH: null,
      actualH: 1,
      diffH: 1,
      staffNames: '田中',
      isUnplanned: true,
    });
  });
});

describe('statistics month boundaries', () => {
  const monthStart = new Date('2026-07-01T00:00:00.000Z');
  const monthEnd = new Date('2026-08-01T00:00:00.000Z');

  it('counts only the portion overlapping the target month', () => {
    const start = new Date('2026-06-30T23:00:00.000Z');
    const end = new Date('2026-07-01T02:00:00.000Z');

    expect(getOverlappingHours(start, end, monthStart, monthEnd)).toBe(2);
    const clipped = clipSlotToMonth(start.toISOString(), end.toISOString(), monthStart, monthEnd);
    expect(clipped).toEqual({
      start_at: '2026-07-01T00:00:00.000Z',
      end_at: '2026-07-01T02:00:00.000Z',
    });
    expect(isSlotClipped(start.toISOString(), end.toISOString(), clipped)).toBe(true);
  });

  it('returns no overlap for a slot outside the target month', () => {
    expect(clipSlotToMonth(
      '2026-06-01T00:00:00.000Z',
      '2026-06-01T01:00:00.000Z',
      monthStart,
      monthEnd,
    )).toBeNull();
  });
});

describe('report aggregation helpers', () => {
  it('prefers explicit service and travel hours over timestamps', () => {
    expect(getReportHours(
      { service_time: '1.5', travel_time: 0.5 },
      '2026-07-01T00:00:00.000Z',
      '2026-07-01T08:00:00.000Z',
    )).toEqual({ serviceHours: 1.5, travelHours: 0.5, totalHours: 2 });
  });

  it('falls back to the timestamp duration when explicit hours are absent', () => {
    expect(getReportHours(
      null,
      '2026-07-01T00:00:00.000Z',
      '2026-07-01T02:30:00.000Z',
    )).toEqual({ serviceHours: 2.5, travelHours: 0, totalHours: 2.5 });
  });

  it('uses actual staff rows before legacy helper names and fallback', () => {
    expect(getReportHelperNames(
      { _helpers: ['旧担当'] },
      '予備担当',
      [{ staff: { name: '実績担当' } }],
    )).toEqual(['実績担当']);
    expect(getReportHelperNames({ _helpers: ['旧担当'] }, '予備担当')).toEqual(['旧担当']);
    expect(getReportHelperNames(null, '予備担当')).toEqual(['予備担当']);
  });

  it('compares normalized staff sets while treating missing actual staff as no mismatch', () => {
    expect(namesDiffer(['佐藤', '鈴木', '佐藤'], ['鈴木', '佐藤'])).toBe(false);
    expect(namesDiffer(['佐藤'], ['鈴木'])).toBe(true);
    expect(namesDiffer(['佐藤'], [])).toBe(false);
  });
});

describe('buildStatisticsCsv', () => {
  const row: AggregatedRow = {
    name: '佐藤',
    plannedHours: 2,
    actualHours: 2.5,
    serviceHours: 2,
    travelHours: 0.5,
    internalHours: 0,
    statusCounts: { pending: 1, remanded: 0 },
  };
  const premiumType: LaborPremiumType = {
    id: 'night',
    name: '深夜',
    is_enabled: true,
    rate: 0.25,
    calc_method: 'additive',
    builtin_type: 'night',
    night_start_hour: 22,
    night_end_hour: 5,
    overtime_daily_threshold_hours: null,
    overtime_weekly_threshold_hours: null,
  };

  it('preserves the staff CSV columns, BOM, status labels, and premium conversion', () => {
    const csv = buildStatisticsCsv(
      [row],
      { 佐藤: { night: { planned: 60, actual: 90, diff: 30 } } },
      [premiumType],
      0,
    );

    expect(csv).toBe(
      '\uFEFF氏名,予定時間(h),実績時間(h),サービス(h),移動(h),内勤(h),差異(h),承認待ち件数,差戻し件数,深夜予定(h),深夜実績(h),深夜差異(h)\n'
      + '"佐藤",2.00,2.50,2.00,0.50,0.00,0.50,1,0,1.00,1.50,0.50',
    );
  });

  it('omits premium columns for client aggregation', () => {
    const [header] = buildStatisticsCsv([row], {}, [premiumType], 1).slice(1).split('\n');
    expect(header).not.toContain('深夜');
  });
});
