import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readActionResult } from '@/utils/actionResult';
import { ExpectedActionError } from '@/utils/errors';
import { toStatisticsSource } from '@/utils/statisticsSource';
import { buildShiftVarianceRows, buildStatisticsCsv, summarizeStatisticsRows } from '@/utils/statisticsAggregation';
import { summarizeKpiSource } from '@/utils/statisticsKpiSource';
import { aggregateStatisticsForDisplay } from '@/utils/overtimeReferenceDisplay';
import { compareStatisticsSnapshot } from '@/lib/statistics/statisticsSnapshotComparison';

const mocks = vi.hoisted(() => ({
  assertPermission: vi.fn(),
  select: vi.fn(),
  scope: vi.fn(),
  filter: vi.fn(),
  dataFor: vi.fn<(table: string) => unknown[]>(),
  countFor: vi.fn<(table: string, length: number) => number | null>(),
  missingBody: vi.fn<(table: string) => boolean>(),
  errorFor: vi.fn<(table: string) => { message: string } | null>(),
  from: vi.fn((table: string) => {
    let selected = '';
    let exact = false;
    const query = {
      select: (fields: string, options?: { count: string }) => {
        selected = fields;
        exact = options?.count === 'exact';
        mocks.select(table, fields);
        return query;
      },
      eq: (column: string, value: string) => { mocks.scope(table, column, value); return query; },
      neq: () => query,
      is: (name: string, value: unknown) => { mocks.filter(table, 'is', name, value); return query; },
      in: () => query,
      gte: (name: string, value: string) => { mocks.filter(table, 'gte', name, value); return query; },
      lte: (name: string, value: string) => { mocks.filter(table, 'lte', name, value); return query; },
      order: (name: string, options?: unknown) => { mocks.filter(table, 'order', name, options); return query; },
      then: (resolve: (data: { data: unknown[] | null; count: number | null; error: { message: string } | null }) => unknown) => {
        const data = mocks.dataFor(table);
        // Exercise the real internal-work Action and model its scalar/nested
        // projection; other fixtures model the database response directly.
        const columns = selected.split(',').map(key => key.trim().replace(/^staffs\(name\)$/, 'staffs'));
        return resolve({
          count: exact ? mocks.countFor(table, data.length) : null,
          data: mocks.missingBody(table) ? null : table === 'internal_work_records'
            ? data.map(row => Object.fromEntries(Object.entries(row as Record<string, unknown>).filter(([key]) => columns.includes(key))))
            : data,
          error: mocks.errorFor(table),
        });
      },
    };
    return query;
  }),
}));

vi.mock('@/utils/supabase/auth', () => ({
  assertOrgPermission: mocks.assertPermission,
  createSessionClient: async () => ({ from: mocks.from }),
}));

import { getStatisticsData } from './statistics';

const load = () => readActionResult(getStatisticsData('fixture-org', '2026-12-01T00:00:00Z', '2026-12-31T00:00:00Z'));
const selectedReports = () => mocks.select.mock.calls.find(([table]) => table === 'reports')?.[1];

beforeEach(() => {
  vi.clearAllMocks();
  mocks.dataFor.mockReturnValue([]);
  mocks.countFor.mockImplementation((_table, length) => length);
  mocks.missingBody.mockReturnValue(false);
  mocks.errorFor.mockReturnValue(null);
});
afterEach(() => { vi.unstubAllEnvs(); });

describe('monthly statistics completeness', () => {
  const tables = ['internal_work_records', 'labor_premium_types', 'reports', 'shifts'];
  const incomplete = {
    code: 'VALIDATION_ERROR',
    message: '統計の対象をすべて取得できませんでした。集計とCSVの出力を保留しています。',
  };

  it('accepts a verified empty result with four scoped reads and no additional count requests', async () => {
    expect(await load()).toMatchObject({ reports: [], shiftsWithLinks: [], internalWorkRecords: [], premiumTypes: [] });
    expect(mocks.from.mock.calls.map(([table]) => table).sort()).toEqual(tables);
    expect(mocks.countFor.mock.calls.map(([table]) => table).sort()).toEqual(tables);
  });

  it.each(tables)('withholds all results for an incomplete %s response', async table => {
    mocks.countFor.mockImplementation((name, length) => name === table ? length + 1 : length);
    await expect(load()).rejects.toMatchObject(incomplete);
    mocks.countFor.mockImplementation((name, length) => name === table ? null : length);
    await expect(load()).rejects.toMatchObject(incomplete);
    mocks.countFor.mockImplementation((_name, length) => length);
    mocks.missingBody.mockImplementation(name => name === table);
    await expect(load()).rejects.toMatchObject(incomplete);
  });

  it.each(tables)('prioritizes the sanitized %s error over a missing count', async table => {
    mocks.errorFor.mockImplementation(name => name === table ? { message: 'synthetic-private-detail' } : null);
    mocks.countFor.mockImplementation((name, length) => name === table ? null : length);
    await expect(load()).rejects.toMatchObject({
      code: 'UNEXPECTED_ERROR', message: expect.not.stringContaining('synthetic-private-detail'),
    });
  });

  it('distinguishes a complete result at the configured local cap from a truncated one', async () => {
    const work = Array.from({ length: 1000 }, (_, i) => ({
      id: 'work-' + i, title: '合成内勤', staff_id: 'staff', staffs: { name: '合成職員' },
      start_at: '2026-12-04T01:00:00Z', end_at: '2026-12-04T02:00:00Z', work_hours: 1, status: 'approved',
    }));
    mocks.dataFor.mockImplementation(table => table === 'internal_work_records' ? work : []);
    expect((await load()).internalWorkRecords).toEqual(work);
    for (const total of [1001, 999]) {
      mocks.countFor.mockImplementation((name, length) => name === 'internal_work_records' ? total : length);
      await expect(load()).rejects.toMatchObject(incomplete);
    }
  });
});

describe('staff ID statistics preview read boundary', () => {
  it.each([undefined, 'false', 'TRUE'])('preserves the legacy query/shape without an exact server opt-in (%s)', async value => {
    vi.stubEnv('CARE_STAFF_STATISTICS_ID_PREVIEW_ENABLED', value);
    const result = await load();
    expect(result).not.toHaveProperty('staffIdentityPreviewEnabled');
    expect(selectedReports()).toContain('report_actual_staffs(staff:staffs(name))');
    expect(toStatisticsSource(result).staffIdentityPreviewEnabled).toBe(false);
  });

  it('explicit server opt-in only adds a nested visible staff ID, preserving the org filter', async () => {
    vi.stubEnv('CARE_STAFF_STATISTICS_ID_PREVIEW_ENABLED', 'true');
    const result = await load();
    expect(toStatisticsSource(result).staffIdentityPreviewEnabled).toBe(true);
    expect(mocks.assertPermission).toHaveBeenCalledWith('fixture-org', 'reports');
    expect(mocks.scope).toHaveBeenCalledWith('reports', 'clients.organization_id', 'fixture-org');
    expect(selectedReports()).toContain('report_actual_staffs(staff:staffs(id, name))');
    expect(selectedReports()).not.toContain('report_actual_staffs(staff_id');
  });

  it('does not get data when the existing organization permission is denied even if enabled', async () => {
    vi.stubEnv('CARE_STAFF_STATISTICS_ID_PREVIEW_ENABLED', 'true');
    mocks.assertPermission.mockRejectedValueOnce(new ExpectedActionError('FORBIDDEN', 'この事業所へのアクセス権がありません'));
    await expect(load()).rejects.toThrow();
    expect(mocks.from).not.toHaveBeenCalled();
  });
});


describe('statistics server action payload', () => {
  it('keeps CSV bytes and linked/segmented rows while omitting the duplicate graph and unrelated JSON', async () => {
    vi.stubEnv('CARE_STAFF_STATISTICS_ID_PREVIEW_ENABLED', 'false');
    const note = 'SYNTHETIC_UNUSED_DETAIL_'.repeat(100);
    const actual = {
      id: 'report', start_at: '2026-12-04T01:00:00Z', end_at: '2026-12-04T03:00:00Z',
      status: 'pending', deleted_at: null, segment_id: null, actual_service_type_id: null,
      actual_service_type: null, report_actual_staffs: [],
    };
    const report = {
      ...actual, client_id: 'client', clients: { id: 'client', name: '利用者A', organization_id: 'fixture-org' },
      helper: { name: '旧担当者' }, report_shifts: [{ shift_id: 'shift' }],
      report_values: { _helpers: ['職員A'], service_time: 1, travel_time: '0.5', note },
    };
    const shift = {
      id: 'shift', start_at: actual.start_at, end_at: actual.end_at, status: 'published', client_id: 'client',
      clients: { name: '利用者A' }, shift_staffs: [{ staff_id: 'staff', staffs: { name: '職員A' } }],
      report_shifts: [{ is_primary: true, reports: report }, { is_primary: false, reports: null }],
      shift_segments: [{
        id: 'segment', start_at: actual.start_at, end_at: actual.end_at, sort_order: 0,
        service_type: null, shift_segment_staffs: [],
        reports: [{ ...actual, id: 'segment-report', segment_id: 'segment',
          report_values: [{ _helpers: ['職員A'], service_time: 1, travel_time: '0.5', note }] }],
      }],
    };
    mocks.dataFor.mockImplementation(table => table === 'shifts' ? [shift] : table === 'reports' ? [report] : []);

    const result = await load();
    const projections = mocks.select.mock.calls.flatMap(([, fields]) =>
      [...String(fields).matchAll(/report_values\s*\(([^)]+)\)/g)].map(match => match[1]));
    expect(projections).toEqual(Array(3).fill('_helpers:data->_helpers,service_time:data->service_time,travel_time:data->travel_time'));
    expect(result).not.toHaveProperty('shifts');
    expect(result.shiftsWithLinks[0].report_shifts[1].reports).toBeNull();
    expect(JSON.stringify(result)).not.toContain('SYNTHETIC_UNUSED_DETAIL_');
    expect(mocks.assertPermission).toHaveBeenCalledWith('fixture-org', 'reports');
    expect(mocks.from.mock.calls.map(([table]) => table).sort()).toEqual(['internal_work_records', 'labor_premium_types', 'reports', 'shifts']);
    const source = toStatisticsSource(result);
    expect(source.rawShifts[0]).not.toHaveProperty('shift_segments');
    expect(source.rawShiftsWithLinks[0].report_shifts[0].reports?.report_values?.[0].data.service_time).toBe(1);
    expect(buildShiftVarianceRows({ ...source, targetMonth: '2026-12' })).toEqual([
      expect.objectContaining({ segmentId: 'segment', reportId: 'segment-report', plannedH: 2, actualH: 1.5, actualStaffNames: '職員A' }),
      expect.objectContaining({ isUnplanned: true, reportId: 'report', plannedH: null, actualH: 1.5, actualStaffNames: '職員A' }),
    ]);
    const display = aggregateStatisticsForDisplay({ ...source, targetMonth: '2026-12' });
    for (const [tab, label, data] of [[0, '職員A', display.byStaff.data], [1, '利用者A', display.byClient.data]] as const) {
      expect(data.rows).toEqual([expect.objectContaining({ actualHours: 1.5, plannedHours: 2 })]);
      expect(buildStatisticsCsv(data.rows, data.premiumComparisonPerStaff, source.premiumTypes, tab)).toBe(
        '\uFEFF氏名,予定時間(h),実績時間(h),サービス(h),移動(h),内勤(h),差異(h),承認待ち件数,差戻し件数\n'
        + `"${label}",2.00,1.50,1.00,0.50,0.00,-0.50,1,0`,
      );
    }
  });
});


describe('statistics internal work projection', () => {
  it('reads only the eight aggregate fields while keeping the scoped request and the exact CSV of the full fixture', async () => {
    vi.stubEnv('CARE_STAFF_STATISTICS_ID_PREVIEW_ENABLED', 'false');
    const projected = {
      id: 'synthetic-work', staff_id: 'synthetic-staff', title: '合成内勤',
      start_at: '2026-12-04T01:00:00.000Z', end_at: '2026-12-04T02:15:00.000Z',
      work_hours: 1.25, status: 'pending', staffs: { name: '合成職員' },
    };
    const full = {
      ...projected,
      organization_id: 'fixture-org', work_type: 'meeting', note: '合成自由記入'.repeat(40),
    };
    mocks.dataFor.mockImplementation(table => table === 'internal_work_records' ? [full] : []);

    const result = await load();
    expect(mocks.select).toHaveBeenCalledWith(
      'internal_work_records', 'id, staff_id, title, start_at, end_at, work_hours, status, staffs(name)',
    );
    expect(mocks.assertPermission.mock.calls).toEqual([['fixture-org', 'reports'], ['fixture-org', 'reports']]);
    expect(mocks.from.mock.calls.filter(([table]) => table === 'internal_work_records')).toHaveLength(1);
    expect(mocks.scope).toHaveBeenCalledWith('internal_work_records', 'organization_id', 'fixture-org');
    expect(mocks.filter.mock.calls.filter(([table]) => table === 'internal_work_records')).toEqual([
      ['internal_work_records', 'is', 'deleted_at', null],
      ['internal_work_records', 'gte', 'end_at', '2026-12-01T00:00:00Z'],
      ['internal_work_records', 'lte', 'start_at', '2026-12-31T00:00:00Z'],
      ['internal_work_records', 'order', 'start_at', { ascending: true }],
    ]);
    expect(result.internalWorkRecords).toEqual([projected]);
    expect(Buffer.byteLength(JSON.stringify([full]))).toBe(1005);
    expect(Buffer.byteLength(JSON.stringify(result.internalWorkRecords))).toBe(221);
    expect(JSON.stringify(result)).not.toContain('合成自由記入');

    const source = toStatisticsSource(result);
    const sourceWithFullRecord = toStatisticsSource({ ...result, internalWorkRecords: [full] });
    const actual = aggregateStatisticsForDisplay({ ...source, targetMonth: '2026-12' }).byStaff.data;
    const before = aggregateStatisticsForDisplay({ ...sourceWithFullRecord, targetMonth: '2026-12' }).byStaff.data;
    expect(actual).toEqual(before);
    expect(actual.detailItemsPerStaff['合成職員']).toEqual([
      expect.objectContaining({ id: 'internal-synthetic-work', hours: 1.25, clientName: '合成内勤' }),
    ]);
    const exportCsv = (d: typeof actual) => buildStatisticsCsv(d.rows, d.premiumComparisonPerStaff, [], 0);
    expect(exportCsv(actual)).toBe(exportCsv(before));
    expect(exportCsv(actual)).toContain('"合成職員",0.00,1.25,0.00,0.00,1.25,1.25,1,0');
  });
});


describe('unconnected atomic candidate against the four-source V1 Action', () => {
  it('holds on wrong scope or a mixed report revision; identical data gives the same display, variance and CSV bytes', async () => {
    vi.stubEnv('CARE_STAFF_STATISTICS_ID_PREVIEW_ENABLED', 'false');
    const dates = { start_at: '2026-12-04T01:00:00Z', end_at: '2026-12-04T03:00:00Z' };
    const staff = { name: '同一条件職員' };
    const client = { name: '同一条件利用者' };
    const values = { _helpers: [staff.name], service_time: 1.5, travel_time: 0.5 };
    const report = {
      id: 'synthetic-report', ...dates, segment_id: null, status: 'pending',
      actual_service_type_id: null, actual_service_type: null,
      report_values: values, report_actual_staffs: [{ staff }],
    };
    const shiftReport = {
      ...report, deleted_at: null, report_actual_staffs: [{ staff: { ...staff, id: 'staff' } }],
    };
    const rootReport = {
      ...report, client_id: 'client', clients: { ...client, id: 'client', organization_id: 'fixture-org' },
      helper: { name: '合成記録者' }, report_shifts: [{ shift_id: 'shift' }],
    };
    const shift = {
      id: 'shift', ...dates, status: 'published', client_id: 'client', clients: client,
      shift_staffs: [{ staff_id: 'staff', staffs: staff }], shift_segments: [],
      report_shifts: [{ is_primary: true, reports: shiftReport }],
    };
    const policy = {
      id: 'overtime', name: '時間外', organization_id: 'fixture-org', is_enabled: true, display_order: 1,
      rate: 0.25, calc_method: 'additive', builtin_type: 'overtime',
      created_at: dates.start_at, updated_at: dates.end_at,
      night_start_hour: null, night_end_hour: null,
      overtime_daily_threshold_hours: 8, overtime_weekly_threshold_hours: 40,
      variable_working_hours_enabled: false, variable_overtime_period: null, variable_overtime_threshold_hours: null,
    };
    const work = {
      id: 'work', start_at: '2026-12-04T04:00:00Z', end_at: '2026-12-04T05:00:00Z',
      staff_id: 'staff', title: '合成内勤', work_hours: 1, status: 'approved', staffs: staff,
    };
    const projections: Record<string, unknown[]> = {
      shifts: [shift], reports: [rootReport], labor_premium_types: [policy], internal_work_records: [work],
    };
    mocks.dataFor.mockImplementation(table => projections[table]);
    const current = await load();
    const scope = { organizationId: 'fixture-org', month: '2026-12' };
    const candidate: typeof current = {
      shiftsWithLinks: [{
        ...shift,
        report_shifts: [{ is_primary: true, reports: { ...shiftReport, report_values: { data: values } } }],
      }],
      reports: [{ ...rootReport, report_values: { data: values } }],
      premiumTypes: [policy],
      internalWorkRecords: [work],
    };
    const receipt = { status: 'comparison_only', version: 1, ...scope, data: candidate };
    expect(mocks.from.mock.calls.map(([table]) => table).sort())
      .toEqual(['internal_work_records', 'labor_premium_types', 'reports', 'shifts']);
    expect(compareStatisticsSnapshot(scope, current, receipt)).toEqual({ status: 'match' });

    const viewAndCsv = (input: typeof current) => {
      const source = toStatisticsSource(input);
      const result = aggregateStatisticsForDisplay({ ...source, targetMonth: scope.month });
      const csv = ([result.byStaff.data, result.byClient.data]).map((row, tab) =>
        buildStatisticsCsv(row.rows, row.premiumComparisonPerStaff, source.premiumTypes, tab));
      return { result, csv, variance: buildShiftVarianceRows({ ...source, targetMonth: scope.month }) };
    };
    const expected = viewAndCsv(current);
    expect(viewAndCsv(candidate)).toEqual(expected);
    expect(expected.result.byStaff.data.rows[0]).toMatchObject({ actualHours: 3, internalHours: 1 });
    expect(expected.result.byClient.data.rows[0]).toMatchObject({ actualHours: 2 });
    expect(expected.variance[0]).toMatchObject({ reportId: 'synthetic-report', plannedH: 2, actualH: 2 });
    expect(expected.csv[0]).toContain('時間外実績(h)');

    const altered = { ...candidate, reports: [{ ...candidate.reports[0], status: 'approved' }] };
    expect(compareStatisticsSnapshot(scope, current, { ...receipt, data: altered }))
      .toEqual({ status: 'held', reason: 'output_mismatch' });
    expect(compareStatisticsSnapshot(scope, current, { ...receipt, organizationId: 'other-org' }))
      .toEqual({ status: 'held', reason: 'scope_mismatch' });
    expect(compareStatisticsSnapshot(scope, current, { status: 'incomplete', reason: 'scope_unverified' }))
      .toEqual({ status: 'held', reason: 'scope_unverified' });
  });
});

describe('T49 legacy statistics contract across the V2 process switch (#311)', () => {
  it('preserves both CSV files, the full T03 Server Action response and aggregate-only MCP totals', async () => {
    vi.stubEnv('CARE_STAFF_STATISTICS_ID_PREVIEW_ENABLED', 'false');
    const premium = {
      id: 'standard-overtime', name: '時間外', is_enabled: true, rate: 0.25, calc_method: 'additive',
      builtin_type: 'overtime', night_start_hour: null, night_end_hour: null,
      overtime_daily_threshold_hours: 8, overtime_weekly_threshold_hours: 40,
      variable_working_hours_enabled: false, variable_overtime_period: null, variable_overtime_threshold_hours: null,
    };
    const reports = [9, 15].map((hour, i) => ({
      id: 'report-' + i, start_at: '2026-12-14T' + String(hour).padStart(2, '0') + ':00:00+09:00',
      end_at: '2026-12-14T' + (hour + 5) + ':00:00+09:00', status: 'approved', deleted_at: null,
      segment_id: null, actual_service_type: null, actual_service_type_id: null, report_shifts: [],
      client_id: 'client', clients: { id: 'client', name: '利用者A', organization_id: 'fixture-org' },
      helper: { name: '職員A' }, report_actual_staffs: [{ staff: { name: '職員A' } }],
      report_values: { _helpers: ['職員A'], service_time: 5, travel_time: 0 },
    }));
    mocks.dataFor.mockImplementation(table => table === 'reports' ? reports : table === 'labor_premium_types' ? [premium] : []);
    const header = '\uFEFF氏名,予定時間(h),実績時間(h),サービス(h),移動(h),内勤(h),差異(h),承認待ち件数,差戻し件数';
    const expected = [
      header + ',時間外予定(h),時間外実績(h),時間外差異(h)\n"職員A",0.00,10.00,10.00,0.00,0.00,10.00,0,0,0.00,4.00,4.00',
      header + '\n"利用者A",0.00,10.00,10.00,0.00,0.00,10.00,0,0',
    ];
    const results: string[] = [];
    for (const enabled of ['false', 'true', 'false']) {
      vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', enabled);
      const value = await load();
      results.push(JSON.stringify(value));
      expect(Object.keys(value).sort()).toEqual(['internalWorkRecords', 'premiumTypes', 'reports', 'shiftsWithLinks']);
      const source = toStatisticsSource(value);
      const display = aggregateStatisticsForDisplay({ ...source, targetMonth: '2026-12' });
      const byStaff = display.byStaff;
      // MCP receives the authorized row projection, never a staff premium or payroll result.
      const summary = summarizeKpiSource('2026-12', {
        shifts: [], internal_work: [],
        reports: reports.map(({ start_at, end_at, status, report_actual_staffs, report_values }) => ({
          start_at, end_at, status, staff_count: report_actual_staffs.length, client_visible: true,
          service_time: report_values.service_time, travel_time: report_values.travel_time,
        })),
      });
      const hours = { plannedHours: 0, actualHours: 10, serviceHours: 10, travelHours: 0, internalHours: 0, pending: 0, remanded: 0 };
      expect(summary).toStrictEqual({ month: '2026-12', byStaff: hours, byClient: hours });
      expect(summary.byStaff).toStrictEqual(summarizeStatisticsRows(byStaff.data.rows));
      expect(summary.byClient).toStrictEqual(summarizeStatisticsRows(display.byClient.data.rows));
      expect(byStaff.overtimeReference?.totals.get(premium.id)).toEqual({
        daily: { actual: 120, planned: 0 }, weekly: { actual: 0, planned: 0 },
      });
      expect(byStaff.data.premiumComparisonPerStaff['職員A'][premium.id].actual).toBe(240);
      for (const [tab, data] of [[0, byStaff.data], [1, display.byClient.data]] as const) {
        const csv = buildStatisticsCsv(data.rows, data.premiumComparisonPerStaff, source.premiumTypes, tab);
        expect(Buffer.from(csv).equals(Buffer.from(expected[tab]))).toBe(true);
      }
    }
    expect(new Set(results).size).toBe(1);
    // Both the statistics action and its internal-work read check reports.
    expect(mocks.assertPermission.mock.calls).toEqual(Array(6).fill(['fixture-org', 'reports']));
    expect(mocks.from).toHaveBeenCalledTimes(12);
  });
});
