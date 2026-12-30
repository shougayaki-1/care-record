// Offline, in-memory checks only. All IDs, names and time records are invented.
// Usage: TZ=UTC node scripts/performance/statistics-consistency.mjs [BASELINE_STATISTICS_AGGREGATION_TS]
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as current from '../../supabase/functions/_shared/statistics-aggregation.ts';
import { formatDetailDateTime } from '../../src/components/statistics/formatDetailDateTime.ts';
import { splitJstBoundaries } from '../../src/features/attendance-v2/comparison-service/kernels/jstBoundaries.ts';

const empty = { targetMonth: '2026-12', rawReports: [], rawShifts: [], internalWorkRecords: [], premiumTypes: [] };
const premium = { id: 'test-type', name: '任意区分', is_enabled: true, calc_method: 'additive',
  rate: 0, builtin_type: 'overtime', overtime_daily_threshold_hours: 8, overtime_weekly_threshold_hours: null,
  night_start_hour: null, night_end_hour: null };
const client = { client_id: 'test-client', clients: { name: '合成利用者' } };
function shift(id, start_at, end_at, links = []) {
  return { ...client, id, start_at, end_at, status: 'scheduled', shift_staffs: links, shift_segments: [], report_shifts: [] };
}
function csv(byTab, premiumTypes, tab) {
  return current.buildStatisticsCsv(byTab.rows, byTab.premiumComparisonPerStaff, premiumTypes, tab);
}

// Use the same scoped, already-resolved shape supplied to the pure aggregation; no data access.
const start = '2026-12-14T09:00:00+09:00', end = '2026-12-14T15:00:00+09:00';
const people = ['test-b', 'test-a'].map(staff_id => ({ staff_id, staffs: { name: '合成同名' } }));
const planned = people.map(({ staff_id, staffs }) => shift('s-' + staff_id, start, end, [{ staff_id, staffs }]));
const actual = people.map(({ staff_id }) => ({ ...client, id: 'r-' + staff_id, start_at: start, end_at: end,
  status: 'approved', report_values: [], report_actual_staffs: [
    { staff: { id: staff_id, name: '合成同名' } },
  ] }));
const fixture = { ...empty, rawShifts: planned, rawReports: actual };
const compared = current.aggregateByTab({ ...fixture, staffIdentityPreview: true });
assert.deepEqual(compared.byStaff.rows.map(row => [row.staffKey, row.sameNameIndex, row.plannedHours * 60, row.actualHours * 60]),
  [['staff:test-a', 1, 360, 360], ['staff:test-b', 2, 360, 360]]);
for (const row of compared.byStaff.rows) {
  assert.deepEqual(compared.byStaff.detailItemsPerStaff[row.staffKey].map(item => item.shiftId || item.reportId),
    ['s-' + row.staffKey.slice(6), 'r-' + row.staffKey.slice(6)]);
}
const renamed = actual.map(row => ({ ...row, report_actual_staffs: [...row.report_actual_staffs,
  { staff: { ...row.report_actual_staffs[0].staff, name: '合成変更後' } }] }));
assert.deepEqual(current.aggregateByTab({ ...fixture, rawReports: renamed, staffIdentityPreview: true }).byStaff, compared.byStaff);
const legacy = current.aggregateByTab(fixture);
assert.deepEqual(compared.byClient, legacy.byClient);
assert.equal(legacy.byStaff.rows.length, 1);
const legacyBytes = csv(legacy.byStaff, [], 0);
assert.ok(legacyBytes.endsWith('"合成同名",12.00,12.00,12.00,0.00,0.00,0.00,0,0'));
assert.equal(csv(legacy.byStaff, [], 0), legacyBytes);
assert.equal(current.namesDiffer(['合成|A', 'B'], ['合成', 'A|B']), true);
assert.equal(current.namesDiffer(['B', '合成|A', 'B'], ['合成|A', 'B']), false);
assert.equal(current.namesDiffer(['合成'], []), false);

const labels = ['2026-12-31T14:59:59.000001Z', '2027-01-01T00:00:00.000000+09:00',
  '2026-12-31T19:00:00.123450-05:00', '2026-12-14T21:59:45+09:00', '2026-12-14T22:00:15+09:00',
  '2026-12-15T04:59:45+09:00', '2026-12-15T05:00:15+09:00', '', '2026-12-14T09:00:00'];
assert.deepEqual(labels.map(formatDetailDateTime), ['12/31 23:59:59.000001', '1/1 00:00', '1/1 09:00:00.12345',
  '12/14 21:59:45', '12/14 22:00:15', '12/15 04:59:45', '12/15 05:00:15', 'Invalid Date', 'Invalid Date']);
const nightSeconds = [[labels[3], labels[4]], [labels[5], labels[6]]].map(([a, b]) => {
  const parts = [...splitJstBoundaries({ startSecond: Date.parse(a) / 1000, endSecond: Date.parse(b) / 1000 },
    { weekStartsOn: 1, nightWindow: { startHour: 22, endHour: 5 } })];
  return parts.reduce((sum, part) => sum + (part.isNight ? part.endSecond - part.startSecond : 0), 0);
});
assert.deepEqual(nightSeconds, [15, 15]); // calendar split only, not official rates or amounts

const fine = [shift('late', '2026-12-01T00:00:00.000002+09:00', '2026-12-01T01:00:00+09:00'),
  shift('early', '2026-11-30T15:00:00.000001Z', '2026-12-01T01:00:00+09:00'),
  shift('tie', '2026-11-30T10:00:00.000001-05:00', '2026-12-01T01:00:00+09:00'),
  shift('prior', '2026-11-30T14:59:59.999999Z', '2026-11-30T15:05:00Z'),
  shift('edge', '2026-12-31T14:50:00Z', '2027-01-01T00:00:00.000001+09:00')];
const variance = current.buildShiftVarianceRows({ rawShiftsWithLinks: fine, rawReports: [], targetMonth: empty.targetMonth });
assert.deepEqual(variance.map(r => [r.shiftId, r.startAt, r.isMonthClipped]), [
  ['prior', '2026-11-30T15:00:00.000Z', true], ['early', '2026-11-30T15:00:00.000001Z', false],
  ['tie', '2026-11-30T15:00:00.000001Z', false], ['late', '2026-11-30T15:00:00.000002Z', false],
  ['edge', '2026-12-31T14:50:00.000Z', true]]);
assert.equal(variance.at(-1).endAt, '2026-12-31T15:00:00.000Z');
const preciseSnapshot = current.aggregateByTab({ ...empty, rawShifts: fine });
const details = Object.values(preciseSnapshot.byStaff.detailItemsPerStaff).flat();
for (const r of variance) {
  const item = details.find(i => i.shiftId === r.shiftId);
  assert.deepEqual([item.startAt, item.endAt, Boolean(item.isMonthClipped)], [r.startAt, r.endAt, r.isMonthClipped]);
}
const microReport = { ...actual[0], id: 'r-boundary', start_at: '2026-11-30T14:59:59.999999Z',
  end_at: '2026-12-01T00:00:00.000001+09:00', report_values: [{ data: { service_time: 1 } }] };
const microRows = current.buildShiftVarianceRows({ rawShiftsWithLinks: [], rawReports: [microReport], targetMonth: empty.targetMonth });
const microDetails = Object.values(current.aggregateByTab({ ...empty, rawReports: [microReport] }).byStaff.detailItemsPerStaff).flat();
for (const row of [microRows[0], microDetails[0]]) {
  assert.equal(formatDetailDateTime(row.startAt), '12/1 00:00');
  assert.equal(formatDetailDateTime(row.endAt), '12/1 00:00:00.000001');
  assert.equal(row.isMonthClipped, true);
}
assert.deepEqual([microRows[0].actualH, microDetails[0].hours], [1, 1]); // declared quantity not prorated
const specialName = '架空,"A"\r\nB', specialType = { ...premium, name: '区,"分"\nC' };
const specialRow = { ...legacy.byStaff.rows[0], name: specialName };
const specialCsv = current.buildStatisticsCsv([specialRow], { [specialName]: { [premium.id]: { planned: 60, actual: 30, diff: -30 } } },
  [specialType], 0);
assert.equal(specialCsv, '\uFEFF氏名,予定時間(h),実績時間(h),サービス(h),移動(h),内勤(h),差異(h),承認待ち件数,差戻し件数,'
  + '"区,""分""\nC予定(h)","区,""分""\nC実績(h)","区,""分""\nC差異(h)"\n'
  + '"架空,""A""\r\nB",12.00,12.00,12.00,0.00,0.00,0.00,0,0,1.00,0.50,-0.50');
const clientsCsv = current.buildStatisticsCsv([specialRow], {}, [specialType], 1);
assert.ok(!clientsCsv.includes('区,') && clientsCsv.includes('"架空,""A""\r\nB"'));
console.log(JSON.stringify({ timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  offset: new Date(start).getTimezoneOffset(), identity: 'pass', csv: 'pass', detailPrecision: 'pass', nightSeconds }));

if (process.argv[2]) {
  const baseline = await import(pathToFileURL(resolve(process.argv[2])).href);
  // Warm up both, interleave execution order, compare the full return value AND CSV bytes outside timing.
  const summarize = values => {
    const sorted = values.sort((a, b) => a - b);
    return [0.5, 0.95].map(q => +sorted[Math.ceil(q * sorted.length) - 1].toFixed(3));
  };
  for (const n of [0, 1, 1000, 5000]) {
    const rawShifts = Array.from({ length: n }, (_, i) => {
      const h = Date.UTC(2026, 11, 1) + (i % 600) * 3600000;
      return shift('s' + i, new Date(h).toISOString(), new Date(h + 3600000).toISOString(),
        [{ staff_id: 'id' + i % 50, staffs: { name: '合成職員' + i % 50 } }]);
    });
    for (const mode of ['none', 'disabled', 'enabled']) {
      const input = { ...empty, rawShifts, premiumTypes: mode === 'none' ? [] : [{ ...premium, is_enabled: mode === 'enabled' }] };
      const nodes = [baseline, current], samples = [[], []];
      for (let pair = -3; pair < 30; pair++) {
        const results = [];
        for (const k of pair % 2 ? [1, 0] : [0, 1]) {
          const now = performance.now();
          results[k] = nodes[k].aggregateByTab(input);
          if (pair >= 0) samples[k].push(performance.now() - now);
        }
        assert.deepEqual(results[1], results[0]);
        for (const [tab, key] of [[0, 'byStaff'], [1, 'byClient']]) {
          const { rows, premiumComparisonPerStaff } = results[0][key];
          assert.equal(csv(results[1][key], input.premiumTypes, tab),
            baseline.buildStatisticsCsv(rows, premiumComparisonPerStaff, input.premiumTypes, tab));
        }
      }
      console.log(JSON.stringify({ n, mode, pairs: 30, baseline_p50_p95: summarize(samples[0]), current_p50_p95: summarize(samples[1]) }));
    }
  }
}
