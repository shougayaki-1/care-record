import { describe, expect, it } from 'vitest';

import { aggregateStatisticsForDisplay } from './overtimeReferenceDisplay';
import { aggregateByTab, buildStatisticsCsv, getStatisticsRowKey } from './statisticsAggregation';

type Input = Parameters<typeof aggregateByTab>[0];
const sixHours = { start_at: '2026-12-14T09:00:00+09:00', end_at: '2026-12-14T15:00:00+09:00' };
const nineHours = { start_at: '2026-12-15T09:00:00+09:00', end_at: '2026-12-15T18:00:00+09:00' };
const client = { client_id: 'client-a', clients: { name: '利用者A' } };
const premium: Input['premiumTypes'][number] = {
  id: 'overtime', name: '時間外', is_enabled: true, rate: 0.25, calc_method: 'additive',
  builtin_type: 'overtime', night_start_hour: null, night_end_hour: null,
  overtime_daily_threshold_hours: 8, overtime_weekly_threshold_hours: 40,
};
const emptyInput: Input = {
  rawShifts: [], rawReports: [], internalWorkRecords: [], targetMonth: '2026-12', premiumTypes: [premium],
};
const makeShift = (id: string, ...staffIds: string[]): Input['rawShifts'][number] => ({
  ...sixHours, ...client, id, status: 'scheduled',
  shift_staffs: staffIds.map(staff_id => ({ staff_id, staffs: { name: '同名' } })),
});
const makeReport = (id: string, ...staffIds: string[]): Input['rawReports'][number] => ({
  ...sixHours, ...client, id, status: 'pending', report_values: null,
  report_actual_staffs: staffIds.map(staffId => ({ staff: { id: staffId, name: '同名' } })),
});
const preview = (input: Input) => aggregateStatisticsForDisplay({ ...input, staffIdentityPreview: true });

describe('staff ID statistics preview', () => {
  it('separates same-name twelve-hour legacy totals into 360 minutes per confirmed person in the display entrypoint', () => {
    const input = {
      ...emptyInput,
      rawShifts: [makeShift('shift-one', 'staff-a'), makeShift('shift-two', 'staff-b')],
      rawReports: [makeReport('report-one', 'staff-a'), makeReport('report-two', 'staff-b')],
    };
    const legacy = aggregateStatisticsForDisplay(input);
    const view = preview(input);
    const rows = view.byStaff.data.rows;
    expect(rows).toMatchObject([
      { name: '同名', sameNameIndex: 1, plannedHours: 6, actualHours: 6, statusCounts: { pending: 1 } },
      { name: '同名', sameNameIndex: 2, plannedHours: 6, actualHours: 6, statusCounts: { pending: 1 } },
    ]);
    const [a, b] = rows.map(getStatisticsRowKey);
    expect(a).not.toBe(b);
    for (const key of [a, b]) {
      expect(view.byStaff.overtimeReference?.byStaff.get(key)?.get('overtime')?.daily)
        .toEqual({ planned: 0, actual: 0 });
    }
    expect(view.byStaff.data.detailItemsPerStaff[a].map(row => row.reportId).filter(Boolean)).toEqual(['report-one']);
    expect(view.byStaff.data.detailItemsPerStaff[b].map(row => row.reportId).filter(Boolean)).toEqual(['report-two']);
    expect(legacy.byStaff.data.rows).toMatchObject([{ name: '同名', plannedHours: 12, actualHours: 12 }]);
    expect(legacy.byStaff.data.rows[0].staffKey).toBeUndefined();
    expect(view.byClient).toEqual(legacy.byClient);
    const legacyCsv = buildStatisticsCsv(legacy.byStaff.data.rows, legacy.byStaff.data.premiumComparisonPerStaff, [premium], 0);
    expect(legacyCsv.split('\n')).toHaveLength(2);
    expect(legacyCsv).toContain('"同名",12.00,12.00');
  });

  it('merges visible confirmed ID across a rename and deduplicates a per-event verified link', () => {
    const renamed = makeReport('report-a', 'staff-a', 'staff-a', 'staff-b');
    renamed.report_actual_staffs![0].staff!.name = '変更後';
    const view = preview({
      ...emptyInput,
      rawShifts: [makeShift('shift-a', 'staff-a', 'staff-a', 'staff-b')],
      rawReports: [renamed],
      internalWorkRecords: [{
        ...sixHours, id: 'internal-a', title: '移行作業', work_hours: 2, status: 'pending',
        staff_id: 'staff-a', staffs: { name: '変更後' },
      }],
    }).byStaff.data;
    const a = view.rows.find(row => getStatisticsRowKey(row) === 'staff:staff-a');
    const b = view.rows.find(row => getStatisticsRowKey(row) === 'staff:staff-b');
    expect(view.rows).toHaveLength(2);
    expect(a).toMatchObject({ plannedHours: 6, actualHours: 8, internalHours: 2, statusCounts: { pending: 2 } });
    expect(b).toMatchObject({ plannedHours: 6, actualHours: 6, internalHours: 0, statusCounts: { pending: 1 } });
    expect(view.detailItemsPerStaff['staff:staff-a'].map(item => item.kind)).toEqual(['planned', 'actual', 'internal']);
    expect(view.detailItemsPerStaff['staff:staff-b'].map(item => item.kind)).toEqual(['planned', 'actual']);
  });

  it('preserves hours and legacy name hints without attaching them to the confirmed person or calculating unknown premiums', () => {
    const view = preview({
      ...emptyInput,
      rawShifts: [makeShift('shift-a', 'staff-a'), {
        ...makeShift('hidden', 'hidden-id'), shift_staffs: [{ staff_id: 'hidden-id', staffs: null }],
      }],
      rawReports: [
        { ...makeReport('names-only'), ...nineHours, report_values: [{ data: { _helpers: ['同名'] } }] },
        { ...makeReport('profile-only'), ...nineHours, helper: { name: '同名' } },
      ],
      internalWorkRecords: [{
        ...sixHours, id: 'hidden-i', title: '内勤', work_hours: 1, status: 'pending', staff_id: 'hidden-id', staffs: null,
      }],
    }).byStaff;
    const get = (key: string) => view.data.rows.find(row => getStatisticsRowKey(row) === key);
    expect(get('staff:staff-a')).toMatchObject({ plannedHours: 6, actualHours: 0 });
    expect(get('unresolved:planned')).toMatchObject({ staffIdentity: 'unresolved', plannedHours: 6 });
    expect(get('unresolved:actual')).toMatchObject({ staffIdentity: 'unresolved', actualHours: 18 });
    expect(get('unresolved:internal')).toMatchObject({ staffIdentity: 'unresolved', internalHours: 1 });
    expect(get('staff:hidden-id')).toBeUndefined();
    expect(view.data.detailItemsPerStaff['unresolved:actual'].map(item => item.unresolvedStaffName)).toEqual(['同名', '同名']);
    expect(view.data.premiumComparisonPerStaff['unresolved:actual']).toBeUndefined();
    expect(view.overtimeReference?.byStaff.has('unresolved:actual')).toBe(false);
  });
  it('keeps observed links with a withheld or nameless relation anonymous alongside visible work', () => {
    const report = makeReport('report-mixed', 'staff-a');
    report.report_actual_staffs!.push({ staff: null }, { staff: { id: 'withheld-id', name: '' } });
    report.report_values = [{ data: { _helpers: ['推測しない'] } }];
    const { data } = preview({ ...emptyInput, rawReports: [report] }).byStaff;
    expect(data.rows).toHaveLength(2);
    expect(data.rows.find(row => getStatisticsRowKey(row) === 'staff:staff-a')?.actualHours).toBe(6);
    expect(data.rows.find(row => getStatisticsRowKey(row) === 'unresolved:actual')?.actualHours).toBe(12);
    expect(data.detailItemsPerStaff['unresolved:actual']).toHaveLength(2);
    expect(data.detailItemsPerStaff['unresolved:actual'].every(item => item.unresolvedStaffName === undefined)).toBe(true);
    expect(data.premiumComparisonPerStaff['unresolved:actual']).toBeUndefined();
    expect(JSON.stringify(data)).not.toMatch(/withheld-id|推測しない/);
  });

  it('never treats whitespace-only joined names as confirmed, while preserving every source total', () => {
    const shifts = {
      ...makeShift('shift-whitespace', 'staff-a', 'blank-planned-id'),
      ...nineHours,
      shift_staffs: [{ staff_id: 'staff-a', staffs: { name: '職員A' } },
        { staff_id: 'blank-planned-id', staffs: { name: ' \u3000' } }],
    };
    const reports = {
      ...makeReport('report-whitespace', 'staff-a', 'blank-actual-id'),
      ...nineHours,
      report_actual_staffs: [{ staff: { id: 'staff-a', name: '職員A' } },
        { staff: { id: 'blank-actual-id', name: '\t ' } }],
    };
    const input: Input = {
      ...emptyInput,
      rawShifts: [shifts],
      rawReports: [reports, {
        ...makeReport('blank-manual-hint'),
        report_values: [{ data: { _helpers: ['\u3000'] } }],
      }],
      internalWorkRecords: [{
        ...sixHours, id: 'blank-internal', title: '合成内勤', work_hours: 2, status: 'pending',
        staff_id: 'blank-internal-id', staffs: { name: '\n ' },
      }],
    };
    const { data, overtimeReference } = preview(input).byStaff;
    const findRow = (key: string) => data.rows.find(row => getStatisticsRowKey(row) === key);
    expect(findRow('staff:staff-a')).toMatchObject({ plannedHours: 9, actualHours: 9, staffIdentity: 'resolved' });
    expect(findRow('unresolved:planned')).toMatchObject({ plannedHours: 9, staffIdentity: 'unresolved' });
    expect(findRow('unresolved:actual')).toMatchObject({ actualHours: 15, staffIdentity: 'unresolved' });
    expect(findRow('unresolved:internal')).toMatchObject({ internalHours: 2, staffIdentity: 'unresolved' });
    expect(data.rows).toHaveLength(4);
    for (const source of ['planned', 'actual', 'internal']) {
      const key = `unresolved:${source}`;
      expect(data.detailItemsPerStaff[key].every(item => item.unresolvedStaffName === undefined)).toBe(true);
      expect(data.premiumComparisonPerStaff[key]).toBeUndefined();
      expect(overtimeReference?.byStaff.has(key)).toBe(false);
    }
    expect(overtimeReference?.byStaff.get('staff:staff-a')?.get('overtime')?.daily)
      .toEqual({ planned: 60, actual: 60 });
    expect(JSON.stringify(data)).not.toMatch(/blank-(planned|actual|internal)-id/);
    const legacy = aggregateStatisticsForDisplay(input);
    expect(legacy.byStaff.data.rows.some(row => row.name === ' \u3000')).toBe(true);
    expect(preview(input).byClient).toEqual(legacy.byClient);
  });

});
