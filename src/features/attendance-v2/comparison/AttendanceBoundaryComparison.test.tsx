// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AttendanceBoundaryComparison, type AttendanceBoundaryComparisonResult } from './AttendanceBoundaryComparison';
import { syntheticComparisonFixture, syntheticV1V2Fixture } from './syntheticComparisonFixture';

afterEach(cleanup);

describe('AttendanceBoundaryComparison', () => {
  it('shows both candidates while keeping D, U, W, intersection, union and D＋U separate', () => {
    render(<AttendanceBoundaryComparison result={syntheticComparisonFixture('crossing')} />);
    expect(screen.getByText(/正式な勤怠・給与計算には使えません/)).toBeTruthy();
    expect(screen.getByText(/従来集計との照合は含みません/)).toBeTruthy();
    const main = screen.getByRole('table', { name: '時間外の比較候補' });
    const reference = screen.getByRole('table', { name: '重複確認のための参考値' });
    expect(within(main).getByRole('columnheader', { name: '候補A：始業週' })).toBeTruthy();
    expect(within(main).getByRole('columnheader', { name: '候補B：暦週分割' })).toBeTruthy();
    const check = (table: HTMLElement, header: string, cells: string[]) => {
      const row = within(table).getByRole('rowheader', { name: header }).closest('tr')!;
      expect(within(row).getAllByRole('cell').map((cell) => cell.textContent)).toEqual(cells);
    };
    check(main, '日次超過（D）', ['2時間', '2時間']);
    check(main, '日次超過を除いた追加週次（U）', ['6時間', '2時間']);
    check(main, '比較用の時間外候補（D＋U）', ['8時間', '4時間']);
    check(reference, '独立週次（W）', ['8時間', '2時間']);
    check(reference, '日次と独立週次の重複（D ∩ W）', ['2時間', '0分']);
    check(reference, '日次と独立週次の和集合（D ∪ W）', ['8時間', '4時間']);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('shows physical JST intervals, actual month and why the week differs without showing source IDs', () => {
    render(<AttendanceBoundaryComparison result={syntheticComparisonFixture('crossing')} />);
    const assignment = screen.getByRole('table', { name: '異なる週帰属の根拠' });
    const row = within(assignment).getByRole('row', { name: /2029\/01\/01 00:00:00.*01:00:00/ });
    expect(within(row).getAllByRole('cell').map((cell) => cell.textContent))
      .toEqual(['2028/12/25 00:00:00', '2029/01/01 00:00:00']);
    expect(within(assignment).queryByText('2029/01/01 01:00:00 〜 2029/01/01 02:00:00')).toBeNull();
    expect(screen.getByText('2028年12月')).toBeTruthy();
    expect(screen.getByText('2029年1月')).toBeTruthy();
    expect(screen.getByText('追加週次（U）：A 4時間 ／ B 0分')).toBeTruthy();
    expect(screen.getByText('実際に区間が発生した暦月の内訳です。給与期間への配賦ではありません。')).toBeTruthy();
    expect(screen.getByText('日次・週次の対象区間を確認（日本時間）').tagName).toBe('SUMMARY');
    expect(screen.queryByText(/synthetic-crossing/)).toBeNull();
  });

  it('shows real zero in a complete empty synthetic comparison but no amounts when held', () => {
    const { rerender } = render(<AttendanceBoundaryComparison result={syntheticComparisonFixture('empty')} />);
    expect(screen.getByText(/合成入力の対象期間内で0分/)).toBeTruthy();
    expect(within(screen.getByRole('table', { name: '時間外の比較候補' })).getAllByText('0分')).toHaveLength(6);
    rerender(<AttendanceBoundaryComparison result={syntheticComparisonFixture('held')} />);
    expect(screen.getByRole('status').textContent).toContain('比較に必要な週の記録が不足しています。');
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByText('0分')).toBeNull();
  });

  it.each(['window', 'thresholds', 'work-intervals', 'duty', 'calendar'] as const)(
    'leaves %s comparisons held without fabricated metrics',
    (reason) => {
      const result: AttendanceBoundaryComparisonResult = { status: 'incomplete', reason };
      render(<AttendanceBoundaryComparison result={result} />);
      expect(screen.getByRole('status').textContent).toContain('比較値は表示しません。');
      expect(screen.queryByRole('table')).toBeNull();
    },
  );
});

// The V1 reference is a total only, even where its value equals a V2 candidate.
describe('AttendanceBoundaryComparison synthetic V1/V2 examples', () => {
  it.each([
    ['T02', '2時間', '同じ合計（0分差）', '2時間', '2時間'],
    ['T03', '4時間', '−2時間', '2時間', '2時間'],
    ['T15', '44時間', '−40時間', '4時間', '6時間'],
    ['T16', '44時間', '−40時間', '4時間', '4時間'],
    ['zero', '0分', '同じ合計（0分差）', '0分', '0分'],
  ] as const)('shows %s on the same synthetic input without claiming matching V1 time intervals', (kind, legacy, difference, ordinary, union) => {
    render(<AttendanceBoundaryComparison {...syntheticV1V2Fixture(kind)} />);
    const section = within(screen.getByRole('region', { name: '従来集計と候補の合計差' }));
    expect(section.getByText(`従来集計の観測合計（分単位）：${legacy}`)).toBeTruthy();
    expect(section.getAllByText(difference)).toHaveLength(2);
    expect(section.getByText(/従来集計の対象区間は未照合です/)).toBeTruthy();
    expect(section.getByText(/合計が一致しても対象区間の一致や正式切替を意味しません/)).toBeTruthy();
    const withinRow = (table: HTMLElement, label: string) => within(within(table).getByRole('rowheader', { name: label }).closest('tr')!);
    const primary = screen.getByRole('table', { name: '時間外の比較候補' });
    expect(withinRow(primary, '比較用の時間外候補（D＋U）').getAllByText(ordinary)).toHaveLength(2);
    const reference = screen.getByRole('table', { name: '重複確認のための参考値' });
    expect(withinRow(reference, '日次と独立週次の和集合（D ∪ W）').getAllByText(union)).toHaveLength(2);
  });

  it('keeps the two-hour candidate intervals available separately from the observed total', () => {
    render(<AttendanceBoundaryComparison {...syntheticV1V2Fixture('T03')} />);
    const summary = screen.getByText('日次・週次の対象区間を確認（日本時間）');
    const details = summary.closest('details')!;
    expect(details.open).toBe(false);
    details.open = true;
    for (const label of ['候補A：始業週', '候補B：暦週分割']) {
      const region = within(screen.getByRole('region', { name: label }));
      expect(region.getByText('比較用の時間外候補（D＋U）')).toBeTruthy();
      expect(region.getAllByText('2026/12/14 18:00:00 〜 2026/12/14 20:00:00').length).toBeGreaterThan(0);
    }
  });

  it('shows no observed totals or difference whenever the V2 fixture is held', () => {
    render(<AttendanceBoundaryComparison result={syntheticComparisonFixture('held')} syntheticLegacyTotalMinutes={240} />);
    expect(screen.getByRole('status').textContent).toContain('比較保留');
    expect(screen.queryByRole('region', { name: '従来集計と候補の合計差' })).toBeNull();
    expect(screen.queryByText(/4時間/)).toBeNull();
  });
});
