import { describe, expect, it } from 'vitest';

import type { FormItem } from './templateHelper';
import { buildReportsCsv, buildTravelSettlementCsv, getReportData, getReportHelperNames, type ReportForCsvExport } from './reportsExport';

const report: ReportForCsvExport = {
  id: 'report-1',
  start_at: '2026-07-01T09:00:00+09:00',
  end_at: '2026-07-01T10:30:00+09:00',
  created_at: '2026-07-01T00:00:00+09:00',
  updated_at: '2026-07-01T01:00:00+09:00',
  status: 'approved',
  approved_at: null,
  clients: { id: 'client-1', name: '利用者A' },
  helper: { name: '入力担当' },
  approved_by_user: { name: '承認担当' },
  report_values: {
    data: {
      _helpers: ['実施担当A', '実施担当B'],
      service_time: 1,
      travel_time: 0.5,
      care: ['食事'],
      completed: true,
      note: '声かけ"実施',
    },
  },
};

describe('report export helpers', () => {
  it('reads object and array report values and preserves helper precedence', () => {
    expect(getReportData(report)?.service_time).toBe(1);
    expect(getReportData({ ...report, report_values: [{ data: { service_time: 2 } }] })?.service_time)
      .toBe(2);
    expect(getReportHelperNames(report)).toBe('実施担当A, 実施担当B');
    expect(getReportHelperNames({
      ...report,
      report_values: { data: {} },
    })).toBe('入力担当');
  });

  it('expands template options, booleans, details, and escapes dynamic text', () => {
    const schema: FormItem[] = [{
      id: 'care',
      label: '介助',
      type: 'multicheckbox',
      options: '食事, 移動',
      required: false,
    }, {
      id: 'completed',
      label: '完了',
      type: 'checkbox',
      required: false,
    }, {
      id: 'note',
      label: '備考',
      type: 'text',
      required: false,
      hasDetail: true,
    }];

    const csv = buildReportsCsv([report], [{ client_id: report.clients.id, schema }]);
    const [header, row] = csv.slice(1).split('\n');

    expect(header).toContain('介助_食事,介助_移動,完了,備考,備考_詳細');
    expect(row).toContain('承認済,client-1,利用者A,"実施担当A, 実施担当B",入力担当');
    expect(row).toContain(',○,,○,"声かけ""実施",');
  });

  it('exports one settlement row per staff and flags legacy records without a breakdown', () => {
    const withExpenses: ReportForCsvExport = {
      ...report,
      report_values: { data: {
        travel_expenses: [
          { staff_id: 's1', staff_name: '職員A', method: 'car', amount_yen: 240 },
          { staff_id: 's2', staff_name: '=危険', method: 'public_transport', amount_yen: 460 },
        ],
      } as unknown as ReportForCsvExport['report_values'] extends { data: infer D } ? D : never },
    };
    const result = buildTravelSettlementCsv([withExpenses, report]);
    expect(result.itemCount).toBe(2);
    expect(result.missingCount).toBe(1);
    expect(result.csv).toContain('"車","240"');
    expect(result.csv).toContain('"\'=危険","公共交通機関","460"');
  });
});

describe('mail merge CSV cells', () => {
  const field = (id: string, label: string): FormItem => ({ id, label, type: 'text', required: false });
  const template = (client_id: string, ...schema: FormItem[]) => ({ client_id, schema });
  const entry = (id: string, data: Record<string, string | number | boolean | string[]>) => ({
    ...report, id, clients: { id, name: '同名' }, report_values: { data },
  });

  it('keeps names, quoted text, line breaks and headings in single cells', () => {
    const csv = buildReportsCsv([{
      ...entry('a', { x: '一\r二\n"三"', _helpers: ['甲', '乙'] }),
      clients: { id: 'a', name: '甲,"乙"' }, helper: { name: '入\r力' }, approved_by_user: { name: '承,認' },
    }], [template('a', field('x', '備,考'))]);
    expect(csv.startsWith('\uFEFF記録ID,ステータス,')).toBe(true);
    expect(csv).toContain('更新日時,"備,考"\na,承認済,a,"甲,""乙""","甲, 乙","入\r力",');
    expect(csv).toContain(',"承,認",,');
    expect(csv.endsWith(',"一\r二\n""三"""')).toBe(true);
  });

  it.each(['=', '+', '-', '@', '＝', '＋', '－', '＠', '\t', '\r', '\n', ' \u200b='])('protects text with prefix %j', prefix => {
    const value = prefix + '1';
    const csv = buildReportsCsv([{
      ...entry('a', { x: value, _helpers: [value], service_time: -1 }),
      clients: { id: 'a', name: value }, helper: { name: value }, approved_by_user: { name: value },
    }], [template('a', field('x', value))]);
    expect(csv.split(`"'${value}"`)).toHaveLength(7);
    expect(csv).toContain(',-1,0,0,0,');
  });

  it('uses each client’s keys for the same headings, including options, details and booleans', () => {
    const item = (id: string): FormItem => ({
      ...field(id, '介助'), type: 'select', options: '食事, 移動', hasDetail: true,
    });
    const done = (id: string): FormItem => ({ ...field(id, '完了'), type: 'checkbox' });
    const csv = buildReportsCsv([
      entry('a', { x: '食事', x_detail: '甲', p: true }),
      entry('b', { y: '移動', y_detail: '乙', q: true }),
      entry('c', { x: '食事', x_detail: '不可', p: true }),
    ], [template('b', item('y'), done('q')), template('a', item('x'), done('p'))]);
    expect(csv.split('\n').map(line => line.split(',').slice(-4))).toEqual([
      ['介助_食事', '介助_移動', '介助_詳細', '完了'],
      ['○', '', '"甲"', '○'], ['', '○', '"乙"', '○'], ['', '', '', ''],
    ]);
  });

  it('does not repeat an answer in a different client’s column even if IDs match', () => {
    const [, a, b] = buildReportsCsv([entry('a', { x: 'A' }), entry('b', { x: 'B' })],
      [template('a', field('x', '備考')), template('b', field('x', '食事'))]).split('\n');
    expect(a.endsWith(',"A",')).toBe(true);
    expect(b.endsWith(',,"B"')).toBe(true);
  });

  it('keeps repeated labels distinct from literal suffixes and fixed headings', () => {
    const [head, row] = buildReportsCsv([entry('a', { x: 'X', y: 'Y', z: 'Z', note: 'N' })], [
      template('a', field('x', '備考'), field('y', '備考'), field('z', '備考_2'), field('note', '記録ID')),
    ]).split('\n');
    expect(head.endsWith(',備考,備考_3,備考_2,記録ID_2')).toBe(true);
    expect(row.endsWith(',"X","Y","Z","N"')).toBe(true);
  });

  it('appends only populated default columns for absent and null forms, never for a custom or empty form', () => {
    const csv = buildReportsCsv([
      entry('a', { special_note: '既定', meal_help: ['朝'], meal_help_detail: '詳細', excretion: 'false' }),
      entry('b', { special_note: '既定2', water_supply: 'true' }),
      entry('c', { special_note: '独自', water_supply: 'true' }),
      entry('d', { special_note: '未使用' }),
    ], [{ client_id: 'b', schema: null }, template('c', field('special_note', '独自欄')), template('d')]);
    expect(csv.split('\n').map(line => line.split(',').slice(-5))).toEqual([
      ['独自欄', '食事介助_朝', '食事介助_詳細', '水分補給', '《特記事項》'],
      ['', '○', '"詳細"', '', '"既定"'], ['', '', '', '○', '"既定2"'],
      ['"独自"', '', '', '', ''], ['', '', '', '', ''],
    ]);
    expect(csv.split('\n')[0].split(',')).toHaveLength(23);
    expect(buildReportsCsv([entry('a', { special_note: '', meal_help: [] })], []).split('\n')[0].split(',')).toHaveLength(18);
  });

  it('combines a default answer with a matching custom heading using each form’s own key', () => {
    const csv = buildReportsCsv([entry('a', { special_note: '既定' }), entry('b', { custom: '固有' })],
      [template('b', field('custom', '《特記事項》'))]);
    expect(csv.split('\n').map(line => line.split(',').at(-1))).toEqual(['《特記事項》', '"既定"', '"固有"']);
  });

  it('only marks checked answers and refuses malformed helper names instead of assigning the inputter', () => {
    const check = { ...field('x', '確認'), type: 'checkbox' as const };
    const csv = buildReportsCsv([true, 'true', false, 'false'].map(x => entry('a', { x })), [template('a', check)]);
    expect(csv.split('\n').map(line => line.split(',').at(-1))).toEqual(['確認', '○', '○', '', '']);
    expect(() => buildReportsCsv([entry('a', { _helpers: '担当者' })], [])).toThrow('Invalid CSV helpers');
  });

  it('omits blank options instead of marking an empty selection', () => {
    const select = { ...field('x', '方法'), type: 'select' as const, options: ' 車, , 車, ' };
    const [head, row] = buildReportsCsv([entry('a', { x: '' })], [template('a', select)]).split('\n');
    expect(head.endsWith('更新日時,方法_車')).toBe(true);
    expect(row.endsWith(',')).toBe(true);
  });

  it.each([[], 'text', false, 1].map(data => ({ data })))('rejects a non-object body %#', ({ data }) => {
    const invalid = { ...report, report_values: { data } } as unknown as ReportForCsvExport;
    expect(() => buildReportsCsv([invalid], [])).toThrow('Invalid CSV report body');
  });

  it('refuses duplicate templates, unexpected clients and ambiguous answer keys', () => {
    const target = entry('a', { x: 'A' });
    const one = template('a', field('x', '備考'));
    for (const templates of [
      [one, one], [template('b')], [template('a', field('x', '甲'), field('x', '乙'))],
      [template('a', field('x', '=1'), field('y', "'=1"))],
      [template('a', { ...field('x', '介助'), hasDetail: true }, field('x_detail', '詳細'))],
    ]) {
      expect(() => buildReportsCsv([target], templates)).toThrow();
    }
  });
});
