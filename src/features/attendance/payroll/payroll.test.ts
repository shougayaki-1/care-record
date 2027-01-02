import { createHash, randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { statementDetail } from '@/features/attendance-v2/ordinary-payroll-candidate/statement';
import { decodePayrollFile } from './verifiedCsv';
import { approvedForMonth, contractRange, dateRange, difference, periodOf, personLabel, rowKey, shiftDay, validMonth, yen } from './presentation';
import { register, settings, target } from './schema';
import { payrollHref, payrollLocation, payrollReturnQuery, payrollRowMatches, payrollSetupReturn, periodKey, periodLabel } from './location';

vi.mock('server-only', () => ({}));

const pin = '8'.repeat(64);
const staffId = randomUUID();
const contractId = randomUUID();
const statementId = randomUUID();
const recordId = randomUUID();
const period = { staffId, contractId, periodStart: '2026-12-16', periodEnd: '2027-01-16' };
const detail = {
  start: period.periodStart, end: period.periodEnd, seal: 2, calculation: 'multirate', rounding: 'none',
  worked: 36_000, leave: 0, daily: 7200, weekly: 0, over60: 0, gross: 16800, lines: [
    { label: '内勤', kind: 'base-pay', day: period.periodStart, unit: 'hour', quantity: 36000,
      rate: '1600', supplied: false, units: '57600000000000000000000000' },
    { label: '時間外', kind: 'statutory-premium', day: period.periodStart, unit: 'hour', quantity: 7200,
      rate: '400', supplied: false, units: '2880000000000000000000000' },
    { label: '旅費', kind: 'expense', day: period.periodStart, unit: 'metre', quantity: 1500,
      rate: '0.02', supplied: false, units: '108000000000000000000000' },
  ],
};

describe('normal payroll readback', () => {
  it('keeps the register filters distinct from the detail staff and the actual attendance dates', () => {
    const scope = { month: '2027-01', staff: 'all', filter: periodKey(period), page: 2 };
    const detail = new URLSearchParams('staff=' + staffId + '&month=2026-12&start=2026-12-30&' + payrollReturnQuery(scope));
    expect(payrollLocation(detail)).toEqual(scope);
    expect(periodLabel(scope.filter)).toBe('2026-12-16 ～ 2027-01-15');
    const back = new URL(payrollHref(scope), 'https://example.invalid');
    expect(payrollLocation(back.searchParams)).toEqual(scope);
    expect(back.searchParams.has('staff')).toBe(false);
    const missing = { ...scope, staff: staffId, filter: 'missing', page: 0 };
    expect(payrollLocation(new URLSearchParams(payrollReturnQuery(missing)))).toEqual(missing);
    expect(periodLabel('missing')).toBe('期間未設定');
  });

  it('keeps roster names and malformed dates out of the return URL', () => {
    const params = new URLSearchParams('month=2027-01&staff=担当者&payrollPage=-5&payrollPeriod=2026-12-32_2027-01-16');
    const scope = payrollLocation(params);
    expect(scope).toEqual({ month: '2027-01', staff: 'all', filter: 'all', page: 0 });
    expect(decodeURIComponent(payrollHref(scope))).not.toContain('担当者');
  });

  it('keeps only a single known status and leaves the period and list page independent', () => {
    const list = { month: '2027-01', staff: 'all', filter: 'all', page: 2 };
    for (const status of ['missing', 'held', 'pending', 'candidate', 'reviewed', 'finalized', 'published', 'attention', 'closing', 'inspect', 'wait', 'future', 'archive', 'all', 'prepare', 'done', 'waiting'] as const) {
      const scope = { ...list, status };
      const params = new URLSearchParams(payrollReturnQuery(scope));
      expect(params.get('payrollStatus')).toBe(status);
      expect(payrollLocation(params)).toEqual(scope);
      params.append('payrollStatus', status);
      expect(payrollLocation(params)).toEqual(list);
    }
    for (const invalid of ['constructor', '', '任意の検索語']) {
      const params = new URLSearchParams(payrollReturnQuery(list));
      params.set('payrollStatus', invalid);
      expect(payrollLocation(params)).toEqual(list);
      expect(payrollHref(payrollLocation(params))).not.toContain('payrollStatus');
    }
  });

  it('restores the exact contract and version, not another visible row for the same person', () => {
    const missing = { staffId, name: '合成職員', groupName: null, state: 'held', reason: 'terms', canManage: true, canOpenWork: true };
    const chosen = { ...missing, ...period, state: 'finalized', confirmed: 2400, statementId };
    const { rows } = register.parse({ enabled: true, rows: [
      missing, { ...chosen, contractId: randomUUID() }, chosen,
    ] });
    const list = { month: '2027-01', staff: 'all', filter: 'all', page: 1 };
    const scope = { ...list, row: rowKey(rows[2]), statement: statementId, day: '2027-01-05' };
    const settings = new URLSearchParams('staff=' + staffId + '&contract=' + contractId + '&' + payrollReturnQuery(scope));
    const back = new URL(payrollHref(payrollLocation(settings)), 'https://example.invalid');
    expect([...back.searchParams.keys()].sort()).toEqual([
      'month', 'payrollDay', 'payrollMonth', 'payrollPage', 'payrollRow', 'payrollStaff', 'payrollStatement',
    ]);
    const restored = payrollLocation(back.searchParams);
    expect(restored).toEqual(scope);
    expect(rows.filter(row => payrollRowMatches(restored, row))).toEqual([rows[2]]);
    expect(payrollRowMatches(restored, { ...rows[2], statementId: randomUUID() })).toBe(false);
    expect(payrollRowMatches(restored, { ...rows[2], periodStart: '2026-12-17' })).toBe(false);
    const unconfigured = { ...list, row: rowKey(rows[0]), filter: 'missing' };
    expect(payrollLocation(new URLSearchParams(payrollReturnQuery(unconfigured)))).toEqual(unconfigured);
    expect(payrollRowMatches(unconfigured, rows[2])).toBe(false);
  });

  it('drops ambiguous, inconsistent and expired position hints without losing list filters', () => {
    const list = { month: '2027-01', staff: staffId, filter: periodKey(period), page: 2 };
    const row = [staffId, contractId, period.periodStart, period.periodEnd].join('/');
    const valid = new URLSearchParams(payrollReturnQuery({ ...list, row, statement: statementId, day: period.periodEnd }));
    expect(valid.has('payrollDay')).toBe(false);
    for (const bad of [row + '/', row.replace(contractId, '氏名'), row.replace(staffId, randomUUID()),
      row.replace(period.periodStart, '2026-12-30'), row.replace(period.periodEnd, '2027-02-30'), staffId + '///']) {
      const params = new URLSearchParams(valid);
      params.set('payrollRow', bad);
      expect(payrollLocation(params)).toEqual(list);
    }
    valid.append('payrollStatement', randomUUID());
    expect(payrollLocation(valid)).toEqual(list);
  });

  it('returns to the newly registered contract only from the unconfigured same-person row', () => {
    const missing = { staffId, name: '合成職員', groupName: null, state: 'held', reason: 'terms', canManage: true, canOpenWork: true };
    const chosen = { ...missing, ...period, state: 'pending' as const, reason: null };
    const { rows } = register.parse({ enabled: true, rows: [missing, { ...chosen, contractId: randomUUID() }, chosen] });
    const scope = { month: '2027-01', staff: 'all', filter: 'missing', page: 2, row: staffId + '///', status: 'missing' as const };
    const fallback = { month: '2027-01', staff: staffId, filter: 'all', page: 0 };
    const returned = payrollSetupReturn(scope, staffId, contractId, rows);
    expect(payrollLocation(new URL(payrollHref(returned), 'https://example.invalid').searchParams)).toEqual({
      ...fallback, filter: periodKey(chosen), row: rowKey(chosen),
    });
    expect(payrollSetupReturn(scope, staffId)).toEqual(fallback);
    expect(payrollSetupReturn(scope, staffId, contractId, [...rows, rows[2]])).toEqual(fallback);
    expect(payrollSetupReturn(scope, staffId, contractId, [{ ...rows[2], canManage: false }])).toEqual(fallback);
    expect(payrollSetupReturn(scope, staffId, contractId, [{ ...rows[2], staffId: randomUUID() }])).toEqual(fallback);
    expect(payrollSetupReturn(scope, staffId, contractId, [{ ...rows[2], reason: 'archive' }])).toEqual(fallback);
    const changedMonth = { ...rows[2], periodStart: '2027-01-16', periodEnd: '2027-02-16' };
    expect(payrollSetupReturn(scope, staffId, contractId, [changedMonth])).toEqual(fallback);
    const explicit = { ...scope, filter: periodKey(chosen), row: rowKey(chosen), statement: statementId };
    expect(payrollSetupReturn(explicit, staffId, contractId, rows)).toBe(explicit);
    expect(payrollSetupReturn(scope, randomUUID(), contractId, rows)).toBe(scope);
  });

  it('checks the original integer units and keeps expense out of gross pay', () => {
    expect(statementDetail.parse(detail)).toEqual(detail);
    expect(statementDetail.safeParse({ ...detail, gross: 16830 }).success).toBe(false);
    const segment = { ...detail.lines[0], until: '2026-12-31' };
    expect(statementDetail.safeParse({ ...detail, lines: [segment, ...detail.lines.slice(1)] }).success).toBe(true);
    expect(statementDetail.safeParse({ ...detail, lines: [{ ...segment, until: '2027-01-17' }, ...detail.lines.slice(1)] }).success).toBe(false);
    const tampered = structuredClone(detail);
    tampered.lines[2].units = '108000000000000000000001';
    expect(statementDetail.safeParse(tampered).success).toBe(false);
    expect(target.parse({ state: 'candidate', reason: null, history: [], pin, detail }).detail).toEqual(detail);
  });

  it('carries forward only an unambiguous approved period, never a verification hourly rate as monthly pay', () => {
    const verified = { covered: false, from: '2026-12-16', until: '2027-01-16', source: 'internal', closingDay: 15,
      unit: 'month', baseYen: null, premiumBasisYen: '1500' };
    const staff = { staffId, name: 'テスト', groupName: null, employerKnown: true, archived: false,
      from: null, until: null, terms: [], known: [verified] };
    const inputs = settings.parse({ enabled: true, staff: [staff] }).staff[0].known!;
    expect(approvedForMonth(inputs, '2027-01')).toEqual(verified);
    expect(approvedForMonth(inputs, '2026-12')).toBeUndefined();
    expect(approvedForMonth([{ ...inputs[0], covered: true }], '2027-01')).toBeUndefined();
    expect(approvedForMonth([...inputs, ...inputs], '2027-01')).toBeUndefined();
    expect(settings.safeParse({ enabled: true, staff: [{ ...staff, known: [{ ...verified, baseYen: '1500' }] }] }).success).toBe(false);
  });

  it('keeps a confirmed zero separate from a missing contract, including homonyms', () => {
    const first = { staffId, name: 'テスト', groupName: null, state: 'held', reason: 'terms', canManage: true, canOpenWork: false };
    const second = { ...first, ...period, staffId: randomUUID(), state: 'finalized', reason: null, confirmed: 0 };
    const { rows } = register.parse({ enabled: true, rows: [first, second] });
    expect(periodOf(rows[0])).toBeNull();
    expect(contractRange(rows[0])).toBe('');
    expect(contractRange({ ...rows[1], contractStart: '2026-12-28', contractEnd: '2027-01-16' }))
      .toBe('契約の適用　2026-12-28 ～ 2027-01-15');
    expect(rows[0].confirmed).toBeUndefined();
    expect(rows[1].confirmed).toBe(0);
    expect(yen(rows[1].confirmed!)).toBe('0円');
    expect(rowKey(rows[0])).not.toBe(rowKey(rows[1]));
    expect(personLabel(rows[0], rows)).not.toBe(personLabel(rows[1], rows));
    expect(personLabel(rows[1], [rows[1]])).toBe('テスト');
  });

  it('labels actual inclusive payroll days for cross-year and leap-year periods', () => {
    expect(dateRange(period.periodStart, period.periodEnd)).toBe('2026-12-16 ～ 2027-01-15');
    expect(shiftDay('2028-03-01', -1)).toBe('2028-02-29');
    expect(validMonth('2026-13')).toBe(false);
    expect(difference(400)).toBe('+400円');
    expect(difference(-1200)).toBe('-1,200円');
  });
});

const digest = (row: string) => createHash('sha256').update(row).digest('hex');
const initial = {
  status: 'download', pin, statementId, recordId, sealVersion: 2,
  amount: { grossYen: 16800, workedSeconds: 36000, dailySeconds: 7200, additionalWeeklySeconds: 0, over60Seconds: 0 },
};
const initialRow = ['ordinary-calculation-nonpayment-v2', recordId, 2, 36000, 7200, 16800].join(',');
const download = { ...initial, outputPin: digest(initialRow), document: {
  documentKind: 'ordinary-calculation-nonpayment-v2', recordId, sealVersion: 2,
  workedSeconds: 36000, overtimeSeconds: 7200, grossYen: 16800,
} };

describe('immutable CSV download', () => {
  it('only renders the exact bound document, preserving id and byte order', () => {
    const first = decodePayrollFile(statementId, download);
    expect(first).toEqual({ status: 'download', recordId,
      csv: 'document_kind,record_id,seal_version,worked_seconds,overtime_seconds,gross_yen\r\n' + initialRow + '\r\n' });
    expect(decodePayrollFile(statementId, { ...download, pin: 'f'.repeat(64) })).toEqual(first);
    expect(decodePayrollFile(randomUUID(), download)).toBeNull();
    expect(decodePayrollFile(statementId, { ...download, outputPin: pin })).toBeNull();
    expect(decodePayrollFile(statementId, { ...download, recordId: randomUUID() })).toBeNull();
    expect(decodePayrollFile(statementId, { ...download, sealVersion: 3 })).toBeNull();
    expect(decodePayrollFile(statementId, { ...download, document: { ...download.document, worker: 'NG' } })).toBeNull();
  });

  it('retains both record ids and signed differences without an extra gross row', () => {
    const previous = randomUUID();
    const row = ['ordinary-adjustment-nonpayment-v1', previous, recordId, -900, -300].join(',');
    const raw = { ...initial, outputPin: digest(row), document: {
      documentKind: 'ordinary-adjustment-nonpayment-v1', priorRecordId: previous, revisedRecordId: recordId,
      workedSecondsDifference: -900, grossYenDifference: -300,
    } };
    expect(decodePayrollFile(statementId, raw)?.csv)
      .toBe('document_kind,prior_record_id,revised_record_id,worked_seconds_difference,gross_yen_difference\r\n' + row + '\r\n');
    expect(decodePayrollFile(statementId, { ...raw, document: { ...raw.document, grossYenDifference: 300 } })).toBeNull();
  });
});
