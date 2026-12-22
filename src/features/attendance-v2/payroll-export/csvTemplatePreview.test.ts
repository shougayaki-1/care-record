import { describe, expect, it } from 'vitest';

import { formatCanonicalPayrollCsvPreview as preview, inspectCanonicalPayrollCsvTemplate as inspect } from './csvTemplatePreview';

const payroll = { source: 'gross_yen', heading: '支給額（円）' };
const identity = { source: 'record_id', heading: '職員番号' };
const worked = { source: 'worked_time', heading: '確定実働（分）', unit: 'minutes', decimalPlaces: 1 };
const template = {
  schemaVersion: 1, templateId: 'fixture-format', revision: 'template-2',
  format: 'csv', encoding: 'utf-8-bom', columns: [payroll, identity, worked],
};
const fixture = { id: '0007', workedSeconds: 90, grossYen: 12345 };

describe('#305 canonical CSV layout + exact preview cells', () => {
  it('respects explicit order, custom headings, version and encoding while preserving identifier spelling', () => {
    expect(preview(template, fixture)).toEqual({
      status: 'preview_only', templateId: 'fixture-format', revision: 'template-2', encoding: 'utf-8-bom',
      headings: ['支給額（円）', '職員番号', '確定実働（分）'], cells: ['12345', '0007', '1.5'],
    });
    expect(preview({ ...template, encoding: 'utf-8', columns: [worked, identity, payroll] }, fixture))
      .toMatchObject({ status: 'preview_only', encoding: 'utf-8', cells: ['1.5', '0007', '12345'] });
  });

  it('keeps known zero and T11 precision without changing the canonical row', () => {
    expect(preview(template, { ...fixture, workedSeconds: 0, grossYen: 0 }))
      .toMatchObject({ status: 'preview_only', cells: ['0', '0007', '0.0'] });
    const seconds = { ...worked, heading: '秒', unit: 'seconds', decimalPlaces: 0 };
    const input = Object.freeze({ ...fixture, workedSeconds: 30, grossYen: 0 });
    expect(preview({ ...template, columns: [seconds, identity, payroll] }, input))
      .toMatchObject({ status: 'preview_only', cells: ['30', '0007', '0'] });
    expect(input.workedSeconds).toBe(30);
  });

  it('withholds partial cells when input cannot be rendered exactly at configured precision', () => {
    const atWholeMinutes = { ...template, columns: [payroll, { ...worked, decimalPlaces: 0 }, identity] };
    expect(preview(atWholeMinutes, fixture)).toEqual({ status: 'held', reason: 'inexact_time', columnIndex: 1 });
    const hour = { ...worked, heading: 'Hours', unit: 'hours', decimalPlaces: 2 };
    const hoursTemplate = { ...template, columns: [identity, hour, payroll] };
    expect(preview(hoursTemplate, { ...fixture, workedSeconds: 30 }))
      .toEqual({ status: 'held', reason: 'inexact_time', columnIndex: 1 });
    expect(preview(hoursTemplate, { ...fixture, workedSeconds: 7200 }))
      .toMatchObject({ status: 'preview_only', cells: ['0007', '2.00', '12345'] });
    expect(preview(hoursTemplate, { ...fixture, workedSeconds: 9000 }))
      .toMatchObject({ status: 'preview_only', cells: ['0007', '2.50', '12345'] });
  });

  it('preserves signed yen and full safe integer precision without exponent or binary rounding', () => {
    const seconds = { ...worked, heading: '秒', unit: 'seconds', decimalPlaces: 9 };
    expect(preview({ ...template, columns: [seconds, payroll, identity] }, {
      ...fixture, workedSeconds: Number.MAX_SAFE_INTEGER, grossYen: -Number.MAX_SAFE_INTEGER,
    })).toMatchObject({
      status: 'preview_only', cells: ['9007199254740991.000000000', '-9007199254740991', '0007'],
    });
  });

  it('holds unsupported formats/encodings and missing or unknown template metadata rather than defaulting', () => {
    expect(inspect({ ...template, format: 'xlsx' })).toEqual({ status: 'held', reason: 'unsupported_format' });
    for (const encoding of ['shift_jis', undefined]) {
      expect(inspect({ ...template, encoding })).toEqual({ status: 'held', reason: 'unsupported_encoding' });
    }
    for (const invalid of [null, { ...template, revision: '' }, { ...template, schemaVersion: 3 }, { ...template, delimiter: ';' }]) {
      expect(inspect(invalid)).toEqual({ status: 'held', reason: 'invalid_template' });
    }
  });

  it('identifies an unsupported column position and holds duplicate or incomplete column mappings', () => {
    expect(inspect({ ...template, columns: [identity, { source: 'unknown_field', heading: '未対応' }, worked] }))
      .toEqual({ status: 'held', reason: 'unsupported_column', columnIndex: 1 });
    expect(inspect({ ...template, columns: [identity, worked] })).toEqual({ status: 'held', reason: 'incomplete_columns' });
    expect(inspect({ ...template, columns: [payroll, identity, { ...identity, heading: '別名' }, worked] }))
      .toEqual({ status: 'held', reason: 'duplicate_column', columnIndex: 2 });
    expect(inspect({ ...template, columns: [{ ...payroll, heading: 'É' }, { ...identity, heading: 'e\u0301' }, worked] }))
      .toEqual({ status: 'held', reason: 'duplicate_column', columnIndex: 1 });
  });

  it('requires time unit and precision explicitly, and does not guess at replacement rules', () => {
    for (const column of [
      { ...worked, unit: undefined }, { ...worked, decimalPlaces: undefined }, { ...worked, unit: 'days' },
      { ...worked, decimalPlaces: 10 }, { ...worked, decimalPlaces: -1 }, { ...worked, decimalPlaces: 0.5 },
      { ...worked, rounding: 'floor' }, { ...identity, decimalPlaces: 1 },
    ]) {
      expect(inspect({ ...template, columns: [payroll, identity, column] }))
        .toEqual({ status: 'held', reason: 'invalid_column', columnIndex: 2 });
    }
  });

  it('holds unsupported text without returning it or silently changing the original ID', () => {
    for (const value of ['=fixture', '＋fixture', ' @fixture', '\u200b=fixture', 'alpha\nsecond', 'alpha\u0000']) {
      expect(inspect({ ...template, columns: [{ ...identity, heading: value }, worked, payroll] }))
        .toEqual({ status: 'held', reason: 'invalid_column', columnIndex: 0 });
      expect(preview(template, { ...fixture, id: value }))
        .toEqual({ status: 'held', reason: 'invalid_preview_row' });
    }
    const punctuation = 'fixture,"id"';
    expect(preview(template, { ...fixture, id: punctuation }))
      .toMatchObject({ status: 'preview_only', cells: ['12345', punctuation, '1.5'] });
  });

  it('holds lone UTF-16 surrogates without returning partial fields or replacing the text', () => {
    for (const value of ['氏\uD800名', '氏\uDC00名', '\uD83Dbroken', 'broken\uDE00']) {
      expect(preview(template, { ...fixture, id: value })).toEqual({ status: 'held', reason: 'invalid_preview_row' });
      expect(preview({ ...template, columns: [payroll, { ...identity, heading: value }, worked] }, fixture))
        .toEqual({ status: 'held', reason: 'invalid_column', columnIndex: 1 });
      for (const key of ['templateId', 'revision'] as const) {
        expect(preview({ ...template, [key]: value }, fixture)).toEqual({ status: 'held', reason: 'invalid_template' });
      }
    }
  });

  it('keeps valid Japanese and astral characters exact in the UTF-8 preview text', () => {
    const valid = { ...template, templateId: '給与🚀', revision: '版😀2',
      columns: [payroll, { ...identity, heading: '職員の識別子🧾' }, worked] };
    expect(preview(valid, { ...fixture, id: '合成🐢0007' })).toMatchObject({
      status: 'preview_only', templateId: '給与🚀', revision: '版😀2',
      headings: ['支給額（円）', '職員の識別子🧾', '確定実働（分）'], cells: ['12345', '合成🐢0007', '1.5'],
    });
  });

  it('does not re-label partial, estimated or unsafe data as the canonical preview fixture', () => {
    for (const invalid of [
      { ...fixture, source: 'estimate' }, { ...fixture, grossYen: undefined }, { ...fixture, grossYen: 10.25 },
      { ...fixture, workedSeconds: -1 }, { ...fixture, workedSeconds: Number.MAX_SAFE_INTEGER + 1 }, { ...fixture, id: '' },
    ]) expect(preview(template, invalid)).toEqual({ status: 'held', reason: 'invalid_preview_row' });
  });
});
