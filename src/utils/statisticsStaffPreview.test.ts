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
  ...sixHours, ...client, id, status: 'scheduled', shift_segments: [],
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

  it('keeps a five-hour visit and five internal hours on one ID despite a visually identical colleague', () => {
    const visit = makeReport('visit', 'staff-a');
    visit.end_at = '2026-12-14T14:00:00+09:00';
    visit.report_actual_staffs![0].staff!.name = '架空 ガ';
    const colleague = makeShift('other', 'staff-b');
    colleague.shift_staffs[0].staffs = { name: '架空 カ\u3099' };
    const { data, overtimeReference } = preview({
      ...emptyInput, rawReports: [visit], rawShifts: [colleague],
      internalWorkRecords: [{
        id: 'internal-a', title: '会議', work_hours: 5, status: 'pending',
        start_at: '2026-12-14T15:00:00+09:00', end_at: '2026-12-14T20:00:00+09:00',
        staff_id: 'staff-a', staffs: { name: '架空 ガ' },
      }],
    }).byStaff;
    const a = data.rows.find(row => getStatisticsRowKey(row) === 'staff:staff-a');
    const b = data.rows.find(row => getStatisticsRowKey(row) === 'staff:staff-b');
    expect(data.rows).toHaveLength(2);
    expect(a).toMatchObject({ serviceHours: 5, internalHours: 5, actualHours: 10, plannedHours: 0 });
    expect(b).toMatchObject({ actualHours: 0, plannedHours: 6 });
    expect(data.rows.map(row => row.sameNameIndex)).toEqual([1, 2]);
    expect(data.detailItemsPerStaff['staff:staff-a'].map(item => item.kind)).toEqual(['actual', 'internal']);
    // This reference covers visits only. It is not an all-work overtime determination.
    expect(overtimeReference?.byStaff.get('staff:staff-a')?.get('overtime')?.daily.actual).toBe(0);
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

  it('deduplicates links per segment and keeps missing or withheld links unresolved', () => {
    const segments = [
      ['segment-a', '09', '11', [{ staff_id: 'staff-a', staff: { name: '同名' } }, { staff_id: 'staff-a', staff: { name: '同名' } }]],
      ['segment-a2', '11', '12', [{ staff_id: 'staff-a', staff: { name: '同名' } }]],
      ['segment-hidden', '12', '13', [{ staff_id: 'hidden-segment-staff', staff: null }]],
      ['segment-unassigned', '13', '14', []],
      ['segment-b', '14', '18', [{ staff_id: 'staff-b', staff: { name: '同名' } }]],
    ] as const;
    const input: Input = {
      ...emptyInput,
      rawShifts: [{
        ...makeShift('segmented-shift', 'staff-a', 'staff-b'), ...nineHours,
        shift_segments: segments.map(([id, start, end, links]) => ({
          id, start_at: `2026-12-15T${start}:00:00+09:00`, end_at: `2026-12-15T${end}:00:00+09:00`,
          shift_segment_staffs: [...links],
        })),
      }],
    };
    const legacy = aggregateStatisticsForDisplay(input);
    const result = preview(input);
    const byStaff = result.byStaff.data;
    const find = (key: string) => byStaff.rows.find(row => getStatisticsRowKey(row) === key);
    expect(find('staff:staff-a')?.plannedHours).toBe(3);
    expect(find('staff:staff-b')?.plannedHours).toBe(4);
    expect(find('unresolved:planned')).toMatchObject({ plannedHours: 2, staffIdentity: 'unresolved' });
    expect(byStaff.detailItemsPerStaff['staff:staff-a']).toEqual([
      expect.objectContaining({ shiftId: 'segmented-shift', segmentId: 'segment-a', hours: 2 }),
      expect.objectContaining({ shiftId: 'segmented-shift', segmentId: 'segment-a2', hours: 1 }),
    ]);
    expect(new Set(byStaff.detailItemsPerStaff['staff:staff-a'].map(detail => detail.id)).size).toBe(2);
    expect(byStaff.premiumComparisonPerStaff['unresolved:planned']).toBeUndefined();
    expect(JSON.stringify(byStaff)).not.toContain('hidden-segment-staff');
    expect(legacy.byStaff.data.rows).toMatchObject([{ name: '同名', plannedHours: 18 }]);
    expect(result.byClient).toEqual(legacy.byClient);
  });

  it('clips a planned segment at the JST month boundary without changing its parent or segment ID', () => {
    const bounds = { start_at: '2026-12-31T22:30:00+09:00', end_at: '2027-01-01T02:00:00+09:00' };
    const input: Input = {
      ...emptyInput,
      rawShifts: [{
        ...makeShift('overnight-shift', 'staff-a'), ...bounds,
        shift_segments: [{
          ...bounds, id: 'overnight-segment',
          shift_segment_staffs: [{ staff_id: 'staff-a', staff: { name: '同名' } }],
        }],
      }],
    };
    expect(preview(input).byStaff.data.detailItemsPerStaff['staff:staff-a']).toEqual([
      expect.objectContaining({
        shiftId: 'overnight-shift', segmentId: 'overnight-segment', hours: 1.5, isMonthClipped: true,
        startAt: '2026-12-31T13:30:00.000Z', endAt: '2026-12-31T15:00:00.000Z',
      }),
    ]);
  });

  it.each(['missing segments', 'invalid date', 'outside parent', 'duplicate segment ID', 'overlap'] as const)(
    'holds only affected staff plans when there are %s', (failure) => {
      const one = {
        id: 'segment-one', start_at: '2026-12-14T09:00:00+09:00', end_at: '2026-12-14T13:00:00+09:00',
        shift_segment_staffs: [{ staff_id: 'staff-a', staff: { name: '同名' } }],
      };
      const two = { ...one, id: 'segment-two', start_at: '2026-12-14T12:00:00+09:00', end_at: sixHours.end_at };
      const bad = {
        'missing segments': undefined,
        'invalid date': [{ ...one, end_at: 'invalid-date' }],
        'outside parent': [{ ...one, end_at: '2026-12-14T16:00:00+09:00' }],
        'duplicate segment ID': [one, { ...two, id: one.id, start_at: one.end_at }],
        overlap: [one, two],
      }[failure];
      const input: Input = {
        ...emptyInput,
        rawShifts: [{ ...makeShift('affected', 'staff-a'), shift_segments: bad }, makeShift('unaffected', 'staff-b')],
        rawReports: [makeReport('actual-a', 'staff-a')],
      };
      const result = preview(input);
      const view = result.byStaff;
      const row = (key: string) => view.data.rows.find(item => getStatisticsRowKey(item) === key);
      expect(view.data.heldPlannedShiftCount).toBe(1);
      expect(row('staff:staff-a')).toMatchObject({ staffPlanHeld: true, actualHours: 6 });
      expect(view.data.detailItemsPerStaff['staff:staff-a'].map(item => item.kind)).toEqual(['actual']);
      expect(view.data.premiumComparisonPerStaff['staff:staff-a']).toBeUndefined();
      expect(view.overtimeReference?.byStaff.has('staff:staff-a')).toBe(false);
      expect(row('staff:staff-b')).toMatchObject({ plannedHours: 6 });
      expect(row('staff:staff-b')).not.toHaveProperty('staffPlanHeld');
      expect(result.byClient).toEqual(aggregateStatisticsForDisplay(input).byClient);
    },
  );

  it('does not hold different staff assigned concurrently, but holds the same staff across overlapping shifts', () => {
    const assigned = (staff_id: string) => ({ staff_id, staff: { name: '同名' } });
    const input: Input = {
      ...emptyInput,
      rawShifts: [{
        ...makeShift('segmented', 'staff-a', 'staff-b'),
        shift_segments: [
          { ...sixHours, id: 'segment-a', shift_segment_staffs: [assigned('staff-a')] },
          { ...sixHours, id: 'segment-b', shift_segment_staffs: [assigned('staff-b')] },
        ],
      }],
    };
    const normal = preview(input).byStaff.data;
    expect(normal).not.toHaveProperty('heldPlannedShiftCount');
    expect(normal.rows.map(row => row.plannedHours)).toEqual([6, 6]);

    const result = preview({ ...input, rawShifts: [...input.rawShifts, makeShift('overlapping', 'staff-a')] }).byStaff.data;
    expect(result.heldPlannedShiftCount).toBe(2);
    expect(result.rows.find(row => row.staffKey === 'staff:staff-a')).toMatchObject({ staffPlanHeld: true });
    expect(result.rows.find(row => row.staffKey === 'staff:staff-b')).toMatchObject({ plannedHours: 6 });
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

describe('#279 JST month padding in the staff ID preview', () => {
  const before = { start_at: '2026-11-30T14:00:00Z', end_at: '2026-11-30T15:00:00Z' };
  const after = { start_at: '2027-01-01T00:00:00+09:00', end_at: '2027-01-01T01:00:00+09:00' };
  const report = (id: string, range: typeof before) => ({
    ...makeReport(id, 'staff-a'), ...range, report_values: [{ data: { service_time: 0.75, travel_time: 0.25 } }],
  });
  const internal = (id: string, range: typeof before) => ({
    ...range, id, title: '合成の内勤', work_hours: 1, status: 'remanded', staff_id: 'staff-a', staffs: { name: '同名' },
  });

  it('excludes both adjacent days even for explicit hours, preserving legacy and client output', () => {
    const input = {
      ...emptyInput,
      rawReports: [report('previous-report', before), report('next-report', after)],
      internalWorkRecords: [internal('previous-internal', before), internal('next-internal', after)],
    };
    const legacy = aggregateStatisticsForDisplay(input);
    const trial = preview(input);
    expect(trial.byStaff.data).toEqual(preview(emptyInput).byStaff.data);
    expect(trial.byClient).toEqual(legacy.byClient);
    expect(legacy.byStaff.data.rows).toMatchObject([{ actualHours: 4, statusCounts: { pending: 2, remanded: 2 } }]);
    const { rows, premiumComparisonPerStaff } = legacy.byStaff.data;
    expect(buildStatisticsCsv(rows, premiumComparisonPerStaff, [], 0)).toContain('"同名",0.00,4.00,1.50,0.50,2.00,4.00,2,2');
  });

  it.each([
    ['month start minus one microsecond', '2026-11-30T14:59:59.999999Z', false, 'before'],
    ['month start exactly', '2026-12-01T00:00:00.000000+09:00', false, 'before'],
    ['month start plus one microsecond', '2026-11-30T15:00:00.000001Z', true, 'before'],
    ['month start plus one microsecond, offset', '2026-12-01T00:00:00.000001+09:00', true, 'before'],
    ['month end exactly, offset', '2027-01-01T00:00:00+09:00', false, 'after'],
    ['month end exactly', '2026-12-31T15:00:00.000000Z', false, 'after'],
    ['month end plus one microsecond', '2026-12-31T15:00:00.000001Z', false, 'after'],
    ['month end genuinely overlapping', '2026-12-31T14:59:59.999999Z', true, 'after'],
    ['unknown submicrosecond precision remains conservative', '2026-11-30T14:59:59.9999999Z', true, 'before'],
  ] as const)('handles %s without changing declared hours', (_title, instant, included, edge) => {
    const range = edge === 'before' ? { ...before, end_at: instant } : { ...after, start_at: instant };
    const input = {
      ...emptyInput,
      rawReports: [report('boundary', range)],
      internalWorkRecords: [internal('boundary', range)],
    };
    const trial = preview(input).byStaff.data;
    const legacy = aggregateStatisticsForDisplay(input);
    expect(preview(input).byClient).toEqual(legacy.byClient);
    expect(legacy.byStaff.data.rows).toMatchObject([{ actualHours: 2, statusCounts: { pending: 1, remanded: 1 } }]);
    if (included) {
      expect(trial.rows).toMatchObject([{ actualHours: 2, statusCounts: { pending: 1, remanded: 1 } }]);
      expect(trial.detailItemsPerStaff['staff:staff-a'].map(item => item.id)).toEqual(['actual-boundary-0', 'internal-boundary']);
    } else {
      expect(trial).toEqual(preview(emptyInput).byStaff.data);
    }
  });

  it.each([
    ['2026-11-30T14:59:59.999998Z', '2026-11-30T14:59:59.999999Z', false],
    ['2026-11-30T15:00:00.000000Z', '2026-11-30T15:00:00.000001Z', true],
    ['2026-12-31T15:00:00.000000Z', '2026-12-31T15:00:00.000001Z', false],
  ] as const)('compares intervals wholly within one millisecond (%s)', (start_at, end_at, included) => {
    const range = { start_at, end_at };
    const input = {
      ...emptyInput,
      rawReports: [report('micro-range', range)],
      internalWorkRecords: [internal('micro-range', range)],
    };
    const trial = preview(input).byStaff.data;
    if (included) {
      expect(trial.rows).toMatchObject([{ actualHours: 2, statusCounts: { pending: 1, remanded: 1 } }]);
    } else {
      expect(trial).toEqual(preview(emptyInput).byStaff.data);
    }
  });

  it('keeps overlapping explicit hours and counts only in-scope details and statuses', () => {
    const first = { ...before, end_at: '2026-12-01T00:00:01+09:00' };
    const last = { ...after, start_at: '2026-12-31T14:59:59Z' };
    const trial = preview({
      ...emptyInput,
      rawReports: [report('previous-report', before), report('first', first), report('last', last)],
      internalWorkRecords: [internal('first', first), internal('last', last), internal('next-internal', after)],
    }).byStaff.data;
    expect(trial.rows).toMatchObject([{
      actualHours: 4, internalHours: 2, serviceHours: 1.5, travelHours: 0.5, statusCounts: { pending: 2, remanded: 2 },
    }]);
    expect(trial.detailItemsPerStaff['staff:staff-a'].map(item => item.id))
      .toEqual(['actual-first-0', 'actual-last-0', 'internal-first', 'internal-last']);
  });
});
