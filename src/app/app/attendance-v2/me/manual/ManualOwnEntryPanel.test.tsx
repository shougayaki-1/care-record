// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ManualOwnEntryPanel, type SubmitManualOwnEntry } from './ManualOwnEntryPanel';

const workDate = '2028-02-29';
const readbackHref = '/app/attendance-v2/me/manual/2028-02-29';
const screenProps = { workDate, readbackHref } as const;
afterEach(cleanup);

function time(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(new RegExp(label)), { target: { value } });
}
function aWorkInterval() {
  time('1：勤務の開始', '09:00:01');
  time('1：勤務の終了', '12:10:00');
}
function dialog() {
  fireEvent.click(screen.getByRole('button', { name: '入力内容を確認' }));
  return within(screen.getByRole('dialog'));
}

describe('first manual day view', () => {
  it.each(['held', 'submitted'] as const)('does not mount an executable form in %s', state => {
    render(<ManualOwnEntryPanel {...screenProps} state={state} submitAction={vi.fn()} />);
    expect(screen.queryByRole('button', { name: '入力内容を確認' })).toBeNull();
    expect(screen.queryByText('0時間0分')).toBeNull();
  });

  it('does not convert empty entry or date to an inferred zero', () => {
    const send = vi.fn<SubmitManualOwnEntry>().mockResolvedValue('submitted');
    render(<ManualOwnEntryPanel {...screenProps} state="ready" submitAction={send} />);
    fireEvent.click(screen.getByRole('button', { name: '入力内容を確認' }));
    expect(screen.getByRole('alert').textContent).toContain('開始と終了を両方入力');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });

  it('requires explicit no-rest and full-day confirmation before creating one pending submission', async () => {
    const send = vi.fn<SubmitManualOwnEntry>().mockResolvedValue('submitted');
    render(<ManualOwnEntryPanel {...screenProps} state="ready" submitAction={send} />);
    aWorkInterval();
    const confirm = dialog();
    const button = confirm.getByRole('button', { name: '未承認として提出' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(send).not.toHaveBeenCalled();
    fireEvent.click(confirm.getByRole('checkbox', { name: '休憩はなく、この日の勤務をすべて入力しました' }));
    fireEvent.click(button);
    expect(await screen.findByText(/未承認として提出しました/)).toBeTruthy();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[0]).toEqual({
      requestId: expect.stringMatching(/^[0-9a-f-]{36}$/u),
      rows: [{ kind: 'work', from: '09:00:01', until: '12:10:00' }],
      confirmComplete: true,
    });
    expect(screen.queryByRole('button', { name: '入力内容を確認' })).toBeNull();
  });

  it('keeps work and explicit breaks separate and does not infer them for a gap', () => {
    const send = vi.fn<SubmitManualOwnEntry>().mockResolvedValue('submitted');
    render(<ManualOwnEntryPanel {...screenProps} state="ready" submitAction={send} />);
    aWorkInterval();
    fireEvent.click(screen.getByRole('button', { name: '勤務区間を追加' }));
    time('2：勤務の開始', '13:00');
    time('2：勤務の終了', '17:00');
    fireEvent.click(screen.getByRole('button', { name: '入力内容を確認' }));
    expect(screen.getByRole('alert').textContent).toContain('間に空きがあります');
    expect(send).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '2の勤務区間を削除' }));
    fireEvent.click(screen.getByRole('button', { name: '休憩区間を追加' }));
    time('2：休憩の開始', '12:10');
    time('2：休憩の終了', '13:00');
    fireEvent.click(screen.getByRole('button', { name: '勤務区間を追加' }));
    time('3：勤務の開始', '13:00');
    time('3：勤務の終了', '17:00');
    const confirm = dialog();
    expect(confirm.getByText('休憩：12:10 ～ 13:00')).toBeTruthy();
    expect(confirm.getByRole('checkbox', { name: 'この日の勤務と休憩をすべて入力しました' })).toBeTruthy();
    expect(send).not.toHaveBeenCalled();
  });

  it('does not expose the active entry again after an unknown post-dispatch result', async () => {
    const send = vi.fn<SubmitManualOwnEntry>().mockRejectedValueOnce(new Error('synthetic transport interrupted'));
    render(<ManualOwnEntryPanel {...screenProps} state="ready" submitAction={send} />);
    aWorkInterval();
    const confirm = dialog();
    fireEvent.click(confirm.getByRole('checkbox'));
    const button = confirm.getByRole('button', { name: '未承認として提出' });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(await screen.findByText(/再送せず、現在の提出状況/)).toBeTruthy();
    expect(screen.getByRole('link', { name: '現在の提出状況を確認' }).getAttribute('href')).toBe(readbackHref);
    expect(screen.queryByRole('button', { name: '未承認として提出' })).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
  });
});
