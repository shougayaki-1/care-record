// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { OwnVisitDutyPanel } from './VisitDutyPanels';
import { parseClaimTime, VisitComparisonPanel } from './VisitReconciliationPanels';
import { visitDutySubmitCommand, type VisitDutySubmitCommand } from './visitDutyContract';

afterEach(cleanup);
describe('訪問照合の通常申告', () => {
  it.each([['60', 3600], ['60:07', 3607], ['0', 0], ['1440:00', 86400], ['1440:01', null],
    ['59:60', null], ['0.5', null], ['', null], ['-1', null]])('分と秒の境界 %s', (text, seconds) => {
    expect(parseClaimTime(text)).toBe(seconds);
  });
  it('確認済み請求から実働を控除せず、理由を自動生成しない', () => {
    render(<VisitComparisonPanel day="2026-12-30" save={vi.fn()} view={{
      worker: '職員', startSecond: 32400, endSecond: 37800, work: 6300, extra: 900, billed: 3600,
      state: 'pending', burden: 0, reason: null, change: null, proposedEnd: null,
    }} />);
    expect(screen.getByText(/実働 105分.*付随業務等 15分/)).toBeTruthy();
    expect(screen.getByText(/要確認・請求根拠不足/)).toBeTruthy();
    expect((screen.getByLabelText(/^確認済み事業所負担/) as HTMLInputElement).value).toBe('');
    fireEvent.change(screen.getByLabelText(/^確認済み事業所負担/), { target: { value: '30' } });
    expect((screen.getByLabelText(/^事業所負担の理由/) as HTMLInputElement).value).toBe('');
    expect((screen.getByText('承認済みの根拠を保存') as HTMLButtonElement).disabled).toBe(true);
  });
  it.each([['記録作成', 'internal'], ['提供時間の延長', 'extension'], ['提供終了時刻の記録誤り', 'error'], ['その他・担当者', 'other']])(
    '時刻を再入力せず一度の選択で %s に分岐', async (label, code) => {
      const submit = vi.fn<(command: VisitDutySubmitCommand) => Promise<'submitted'>>().mockResolvedValue('submitted');
      render(<OwnVisitDutyPanel view={{ workDate: '2026-12-30', current: null, canSubmit: true, previousConfirmed: null,
        source: { status: 'observed', intervals: [{ startSecond: 32400, endSecond: 36000 }] } }} submit={submit} />);
      fireEvent.change(screen.getByLabelText(/^区間 1 開始/), { target: { value: '09:00:00' } });
      fireEvent.change(screen.getByLabelText(/^区間 1 終了/), { target: { value: '10:15:00' } });
      fireEvent.mouseDown(screen.getByRole('combobox', { name: '区間 1 の延長理由' }));
      fireEvent.click(screen.getByRole('option', { name: new RegExp(label) }));
      fireEvent.click(screen.getByRole('checkbox', { name: /この日の勤務・休憩の全区間/ }));
      fireEvent.click(screen.getByRole('button', { name: '申告内容を確認' }));
      const dialog = within(screen.getByRole('dialog'));
      fireEvent.click(dialog.getByRole('checkbox'));
      fireEvent.click(dialog.getByRole('button', { name: '未確認として提出する' }));
      expect(await screen.findByText(/未確認の申告を記録しました/)).toBeTruthy();
      const cmd = visitDutySubmitCommand.parse(submit.mock.calls[0][0]);
      if (code === 'internal') {
        expect(cmd.intervals).toMatchObject([{ category: 'service', startSecond: 32400, endSecond: 36000 },
          { category: 'internal', startSecond: 36000, endSecond: 36900 }]);
        expect(cmd.extensions).toBeUndefined();
      } else {
        expect(cmd.extensions).toEqual([{ reason: code, startSecond: 32400, originalEnd: 36000, endSecond: 36900 }]);
        expect(visitDutySubmitCommand.safeParse({ ...cmd, intervals: [{ ...cmd.intervals[0], endSecond: 36901 }] }).success).toBe(false);
      }
    });
});
