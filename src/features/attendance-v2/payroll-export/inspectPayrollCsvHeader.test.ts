import { describe, expect, it } from 'vitest';

import { inspectPayrollCsvHeader } from './inspectPayrollCsvHeader';

const encode = (header: string) => new TextEncoder().encode(header);
const standard = 'record_id,worked_time,gross_yen';

describe('#305 fictional template header preflight', () => {
  it('keeps column order and identifies a single leading UTF-8 BOM without returning header text', () => {
    expect(inspectPayrollCsvHeader(encode('\uFEFF"gross_yen",識別子,確定実働\r\n'), { unit: 'seconds', decimalPlaces: 0 })).toEqual({
      status: 'synthetic_header_check', encoding: 'utf-8-bom',
      proposals: [{ index: 0, candidate: 'gross_yen' }, { index: 1, candidate: 'record_id' }, { index: 2, candidate: 'worked_time' }],
      examples: [0, 1, 60, 3600].map(exampleSeconds => ({ exampleSeconds, exact: true })),
    });
  });

  it('reports the exact-time precision limitation using the existing conversion, with zero distinct from inexact', () => {
    expect(inspectPayrollCsvHeader(encode(standard), { unit: 'minutes', decimalPlaces: 2 })).toMatchObject({
      status: 'synthetic_header_check', encoding: 'utf-8',
      examples: [{ exampleSeconds: 0, exact: true }, { exampleSeconds: 1, exact: false },
        { exampleSeconds: 60, exact: true }, { exampleSeconds: 3600, exact: true }],
    });
    expect(inspectPayrollCsvHeader(encode(`${standard}\n`), { unit: 'hours', decimalPlaces: 2 })).toMatchObject({
      examples: [{ exampleSeconds: 0, exact: true }, { exampleSeconds: 1, exact: false },
        { exampleSeconds: 60, exact: false }, { exampleSeconds: 3600, exact: true }],
    });
  });

  it('makes even a fully recognized header wait for explicit time-unit and precision, without coercion', () => {
    expect(inspectPayrollCsvHeader(encode(standard))).toMatchObject({ status: 'needs_review', reason: 'missing_time_format' });
    for (const rejectedTime of [{ unit: 'minutes', decimalPlaces: 10 }, { unit: 'seconds', decimalPlaces: '0' },
      { unit: 'seconds', decimalPlaces: 0, rounding: 'floor' }, { unit: 'days', decimalPlaces: 0 }]) {
      expect(inspectPayrollCsvHeader(encode(standard), rejectedTime)).toMatchObject({ status: 'needs_review', reason: 'invalid_time_format' });
    }
  });

  it('parses quoted commas and escaped quotes but leaves unverified or product labels unmapped and undisclosed', () => {
    const result = inspectPayrollCsvHeader(encode('record_id,"架空,手掛かり""あり"",注記",確定額,勤務時間'));
    expect(result).toEqual({ status: 'needs_review', reason: 'unmapped_column', encoding: 'utf-8', proposals: [
      { index: 0, candidate: 'record_id' }, { index: 1, candidate: null }, { index: 2, candidate: null }, { index: 3, candidate: null },
    ] });
    expect(JSON.stringify(result)).not.toMatch(/架空|確定額|勤務時間/);
  });

  it('does not infer roles on variation, case or genuinely missing fields', () => {
    expect(inspectPayrollCsvHeader(encode('record_id,勤務時間,gross_yen'))).toMatchObject({ reason: 'unmapped_column' });
    expect(inspectPayrollCsvHeader(encode('RECORD_ID,worked_time,gross_yen'))).toMatchObject({ reason: 'unmapped_column' });
    expect(inspectPayrollCsvHeader(encode('record_id,worked_time'))).toMatchObject({ reason: 'missing_column' });
  });

  it.each([
    ['record_id,RECORD_ID,gross_yen', 'duplicate_heading'],
    ['record_id,識別子,gross_yen', 'duplicate_candidate'],
    ['é,e\u0301,gross_yen', 'duplicate_heading'],
    ['record_id,=1,gross_yen', 'unsafe_heading'],
    ['record_id,＠fixture,gross_yen', 'unsafe_heading'],
    ['record_id,"\u202E安全でない制御",gross_yen', 'unsafe_heading'],
    ['record_id,\uFEFFworked_time,gross_yen', 'unsafe_heading'],
    ['record_id,worked_time,', 'unsafe_heading'],
    ['record_id,"worked_time"x,gross_yen', 'malformed_csv'],
    ['record_id,worked"time,gross_yen', 'malformed_csv'],
    ['record_id,"worked_time,gross_yen', 'malformed_csv'],
  ])('rejects ambiguous, unsafe or malformed layout %# without reproducing input', (header, reason) => {
    expect(inspectPayrollCsvHeader(encode(header))).toEqual({ status: 'held', reason, columnIndex: expect.any(Number) });
  });

  it.each(['\nsynthetic-record,1,0', '\n\n', '\r', '\r\nsynthetic-record,1,0'])(
    'does not read or project any data row or recover unsupported line structure %#', tail => {
      expect(inspectPayrollCsvHeader(encode(standard + tail))).toEqual({ status: 'held', reason: 'multiple_lines' });
    });

  it('refuses multiline quoted headers, invalid UTF-8, non-bytes and oversized input', () => {
    expect(inspectPayrollCsvHeader(encode('record_id,"worked\ntime",gross_yen'))).toEqual({ status: 'held', reason: 'multiple_lines' });
    expect(inspectPayrollCsvHeader(Uint8Array.of(0xc3, 0x28))).toEqual({ status: 'held', reason: 'invalid_encoding' });
    expect(inspectPayrollCsvHeader(standard)).toEqual({ status: 'held', reason: 'invalid_header' });
    expect(inspectPayrollCsvHeader(encode('\uFEFF\r\n'))).toEqual({ status: 'held', reason: 'invalid_header' });
    expect(inspectPayrollCsvHeader(new Uint8Array(4_097))).toEqual({ status: 'held', reason: 'too_large' });
    expect(inspectPayrollCsvHeader(encode(Array.from({ length: 33 }, (_, i) => `fixture-${i}`).join(','))))
      .toEqual({ status: 'held', reason: 'too_many_columns' });
  });
});
