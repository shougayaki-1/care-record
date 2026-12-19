import { describe, expect, it } from 'vitest';
import type { LaborPremiumType } from './laborPremium';
import { aggregateByTab, buildStatisticsCsv, type ReportDataForAggregation, type ShiftDataForAggregation } from './statisticsAggregation';
import { aggregateStatisticsForDisplay } from './overtimeReferenceDisplay';

const dualType: LaborPremiumType = {
  id: 'standard-overtime',
  name: '時間外',
  is_enabled: true,
  rate: 0.25,
  calc_method: 'additive',
  builtin_type: 'overtime',
  night_start_hour: null,
  night_end_hour: null,
  overtime_daily_threshold_hours: 8,
  overtime_weekly_threshold_hours: 12,
};

function shift(id: string, start: string, end: string, staff = '職員A'): ShiftDataForAggregation {
  return {
    id, start_at: start, end_at: end, status: 'published',
    client_id: 'synthetic-client', clients: { name: '架空の利用者' },
    shift_staffs: [{ staff_id: staff, staffs: { name: staff } }],
  };
}

function report(id: string, start: string, end: string, serviceHours?: number): ReportDataForAggregation {
  return {
    id, start_at: start, end_at: end, status: 'pending',
    client_id: 'synthetic-client', clients: { name: '架空の利用者' },
    report_values: serviceHours == null ? null : [{ data: { service_time: serviceHours } }],
    report_actual_staffs: [{ staff: { name: '職員A' } }],
  };
}

const sharedWeek = {
  targetMonth: '2026-07',
  rawShifts: [
    shift('a1', '2026-07-08T09:00:00+09:00', '2026-07-08T14:00:00+09:00'),
    shift('a2', '2026-07-08T15:00:00+09:00', '2026-07-08T20:00:00+09:00'),
    shift('a3', '2026-07-09T09:00:00+09:00', '2026-07-09T14:00:00+09:00'),
    shift('b1', '2026-07-08T09:00:00+09:00', '2026-07-08T18:00:00+09:00', '職員B'),
  ],
  rawReports: [
    report('r1', '2026-07-08T09:00:00+09:00', '2026-07-08T13:00:00+09:00'),
    report('r2', '2026-07-08T15:00:00+09:00', '2026-07-08T20:00:00+09:00'),
    report('r3', '2026-07-09T09:00:00+09:00', '2026-07-09T14:00:00+09:00'),
  ],
  internalWorkRecords: [],
};

describe('display-only overtime reference amounts', () => {
  it('calculates each criterion independently and leaves the combined result and CSV byte-identical', () => {
    const input = { ...sharedWeek, premiumTypes: [dualType] };
    const original = aggregateByTab(input);
    const display = aggregateStatisticsForDisplay(input);
    const reference = display.byStaff.overtimeReference;
    expect(reference?.byStaff.get('職員A')?.get(dualType.id)).toEqual({
      daily: { planned: 120, actual: 60 },
      weekly: { planned: 180, actual: 120 },
    });
    expect(reference?.byStaff.get('職員B')?.get(dualType.id)).toEqual({
      daily: { planned: 60, actual: 0 },
      weekly: { planned: 0, actual: 0 },
    });
    expect(reference?.totals.get(dualType.id)).toEqual({
      daily: { planned: 180, actual: 60 },
      weekly: { planned: 180, actual: 120 },
    });
    expect(display.byStaff.data).toEqual(original.byStaff);
    expect(display.byClient.data).toEqual(original.byClient);
    expect(display.byClient.overtimeReference).toBeNull();
    expect(display.byStaff.data.premiumComparisonPerStaff['職員A'][dualType.id])
      .toEqual({ planned: 540, actual: 360, diff: -180 });
    expect(buildStatisticsCsv(display.byStaff.data.rows, display.byStaff.data.premiumComparisonPerStaff, input.premiumTypes, 0))
      .toBe(buildStatisticsCsv(original.byStaff.rows, original.byStaff.premiumComparisonPerStaff, input.premiumTypes, 0));
  });

  it('preserves month-clipped shift/report time slots and does not add internal work or out-of-month reported hours', () => {
    const type = { ...dualType, overtime_daily_threshold_hours: 1, overtime_weekly_threshold_hours: 1.5 };
    const input = {
      targetMonth: '2026-07',
      rawShifts: [shift('edge', '2026-06-30T23:00:00+09:00', '2026-07-01T02:00:00+09:00')],
      rawReports: [
        report('outside', '2026-06-30T13:00:00+09:00', '2026-06-30T14:00:00+09:00', 5),
        report('inside', '2026-07-01T01:00:00+09:00', '2026-07-01T03:00:00+09:00', 3),
      ],
      internalWorkRecords: [{
        id: 'internal', title: '架空の内勤', start_at: '2026-07-01T04:00:00+09:00',
        end_at: '2026-07-01T08:00:00+09:00', work_hours: 4, status: 'approved', staffs: { name: '職員A' },
      }],
      premiumTypes: [type],
    };
    const display = aggregateStatisticsForDisplay(input);
    expect(display.byStaff.overtimeReference?.totals.get(type.id)).toEqual({
      daily: { planned: 60, actual: 60 },
      weekly: { planned: 30, actual: 30 },
    });
    expect(display.byStaff.data).toEqual(aggregateByTab(input).byStaff);
  });

  it.each([
    ['a single daily threshold', { overtime_weekly_threshold_hours: null }],
    ['a single weekly threshold', { overtime_daily_threshold_hours: null }],
    ['a disabled type', { is_enabled: false }],
    ['a night type', { builtin_type: 'night' }],
    ['an active variable weekly rule', {
      variable_working_hours_enabled: true,
      variable_overtime_period: 'week',
      variable_overtime_threshold_hours: 16,
    }],
    ['an active variable monthly rule', {
      variable_working_hours_enabled: true,
      variable_overtime_period: 'month',
      variable_overtime_threshold_hours: 64,
    }],
  ] as const)('does not display separate reference amounts for %s', (_case, patch) => {
    const input = { ...sharedWeek, premiumTypes: [{ ...dualType, ...patch }] };
    const display = aggregateStatisticsForDisplay(input);
    expect(display.byStaff.overtimeReference).toBeNull();
    expect(display.byStaff.data).toEqual(aggregateByTab(input).byStaff);
  });

  it('uses ordinary thresholds if the variable rule is incomplete and keeps any original ID collision untouched', () => {
    const incompleteVariable = { ...dualType, variable_working_hours_enabled: true };
    const singleType = { ...dualType, id: 'overtime-reference-2', overtime_weekly_threshold_hours: null };
    const input = { ...sharedWeek, premiumTypes: [incompleteVariable, singleType] };
    const display = aggregateStatisticsForDisplay(input);
    expect(Array.from(display.byStaff.overtimeReference?.totals.keys() ?? [])).toEqual([dualType.id]);
    expect(display.byStaff.data).toEqual(aggregateByTab(input).byStaff);
  });
});
