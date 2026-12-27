// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ManualOwnEntryPanel, ManualWorkIntervalForm, type SubmitManualOwnEntry } from './ManualOwnEntryPanel';

const workDate = '2028-02-29';
const readbackHref = '/app/attendance-v2/me/manual/2028-02-29';
const screenProps = { workDate, readbackHref } as const;
const returnHref = '/app/attendance-v2/me?month=2028-02&sourceDate=2028-02-29';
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
    if (state === 'held') expect(screen.getByRole('link', { name: 'この日の状態を再確認' }).getAttribute('href')).toBe(readbackHref);
  });

  it('keeps the same-day return separate from submitted readback and the independently authorized correction', () => {
    render(<ManualOwnEntryPanel {...screenProps} state="submitted" returnHref={returnHref}
      review={{ state: 'remanded', reason: '合成理由' }} revisionHref={readbackHref + '/revision'} />);
    expect(screen.getByRole('link', { name: '同じ日のマイ勤怠へ戻る' }).getAttribute('href')).toBe(returnHref);
    expect(screen.getByRole('link', { name: '現在の提出状況を確認' }).getAttribute('href')).toBe(readbackHref);
    expect(screen.getByText(/入力欄がある場合は、差し戻し理由に沿って/)).toBeTruthy();
    expect(screen.getByRole('link', { name: '勤務の訂正を確認' }).getAttribute('href')).toBe(readbackHref + '/revision');
    expect(screen.queryByRole('button', { name: '入力内容を確認' })).toBeNull();
  });

  it('offers readback without disclosing correction when a remanded submission has no admitted link', () => {
    const { rerender } = render(<ManualOwnEntryPanel {...screenProps} state="submitted"
      review={{ state: 'remanded', reason: '合成理由' }} />);
    expect(screen.getByText(/勤務日を添えて担当者に相談/)).toBeTruthy();
    expect(screen.queryByText(/勤務の訂正/)).toBeNull();
    expect(screen.getByRole('link').getAttribute('href')).toBe(readbackHref);
    rerender(<ManualOwnEntryPanel {...screenProps} state="submitted" />);
    expect(screen.queryByText(/担当者に相談/)).toBeNull();
    expect(screen.queryByText('合成理由')).toBeNull();
  });

  it('does not convert empty entry or date to an inferred zero', () => {
    const send = vi.fn<SubmitManualOwnEntry>().mockResolvedValue('submitted');
    render(<ManualOwnEntryPanel {...screenProps} state="ready" submitAction={send} />);
    fireEvent.click(screen.getByRole('button', { name: '入力内容を確認' }));
    expect(screen.getByRole('alert').textContent).toContain('開始と終了を両方入力');
    expect(screen.queryByRole('dialog')).toBeNull();
    const start = screen.getByLabelText(/1：勤務の開始/);
    expect(document.activeElement).toBe(start);
    expect(start.getAttribute('aria-invalid')).toBe('true');
    expect(start.getAttribute('aria-describedby')).toBe(screen.getByRole('alert').id);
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
    expect(document.activeElement).toBe(screen.getByLabelText(/2：勤務の開始/));
    expect(screen.getByLabelText(/1：勤務の終了/).getAttribute('aria-describedby')).toBe(screen.getByRole('alert').id);
    expect(send).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'この区間を削除（2：勤務）' }));
    fireEvent.click(screen.getByRole('button', { name: '休憩区間を追加' }));
    time('2：休憩の開始', '12:10');
    time('2：休憩の終了', '13:00');
    fireEvent.click(screen.getByRole('button', { name: '勤務区間を追加' }));
    time('3：勤務の開始', '13:00');
    time('3：勤務の終了', '17:00');
    const confirm = dialog();
    expect(confirm.getByText('休憩：12:10 ～ 13:00')).toBeTruthy();
    expect(confirm.getByText('今回入力した実働（提出前）：7時間9分59秒')).toBeTruthy();
    expect(confirm.getByText('休憩区間の合計：0時間50分')).toBeTruthy();
    fireEvent.click(confirm.getByRole('checkbox'));
    fireEvent.click(confirm.getByRole('button', { name: '区間2の入力に戻る' }));
    expect(document.activeElement).toBe(screen.getByLabelText(/2：休憩の開始/));
    expect((dialog().getByRole('button', { name: '未承認として提出' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole('checkbox', { name: 'この日の勤務と休憩をすべて入力しました' })).toBeTruthy();
    expect(send).not.toHaveBeenCalled();
  });

  it('does not expose the active entry again after an unknown post-dispatch result', async () => {
    const send = vi.fn<SubmitManualOwnEntry>().mockRejectedValueOnce(new Error('synthetic transport interrupted'));
    render(<ManualOwnEntryPanel {...screenProps} state="ready" submitAction={send} returnHref={returnHref} />);
    expect(screen.getByRole('link', { name: '同じ日のマイ勤怠へ戻る' }).getAttribute('href')).toBe(returnHref);
    aWorkInterval();
    const confirm = dialog();
    fireEvent.click(confirm.getByRole('checkbox'));
    const button = confirm.getByRole('button', { name: '未承認として提出' });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(await screen.findByText(/再送せず、現在の提出状況/)).toBeTruthy();
    expect(screen.getByRole('link', { name: '現在の提出状況を確認' }).getAttribute('href')).toBe(readbackHref);
    expect(screen.queryByRole('button', { name: '未承認として提出' })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('link', { name: '現在の提出状況を確認' })));
    expect(screen.queryByRole('link', { name: '同じ日のマイ勤怠へ戻る' })).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe('manual form error navigation', () => {
  it('focuses the added interval and surviving neighbor after deletion', () => {
    render(<ManualOwnEntryPanel {...screenProps} state="ready" submitAction={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: '勤務区間を追加' }));
    expect(document.activeElement).toBe(screen.getByLabelText(/2：勤務の開始/));
    fireEvent.click(screen.getByRole('button', { name: 'この区間を削除（2：勤務）' }));
    expect(document.activeElement).toBe(screen.getByLabelText(/1：勤務の開始/));
  });

  it('focuses the particular error at the end of 32 intervals and preserves all values', () => {
    render(<ManualWorkIntervalForm {...screenProps} submitAction={vi.fn()} amendment={{
      previousApprovedSeconds: null,
      initialRows: Array.from({ length: 32 }, (_, index) => ({
        kind: 'work' as const, from: `09:${String(index).padStart(2, '0')}`,
        until: index === 31 ? '' : `09:${String(index + 1).padStart(2, '0')}`,
      })), submit: vi.fn(),
    }} />);
    fireEvent.click(screen.getByRole('button', { name: '入力内容を確認' }));
    expect(screen.getByText(/上限の32区間/)).toBeTruthy();
    expect(screen.getByLabelText('区間1の途中に休憩を入れる').hasAttribute('disabled')).toBe(true);
    const lastEnd = screen.getByLabelText(/32：勤務の終了/);
    expect(document.activeElement).toBe(lastEnd);
    expect(lastEnd.getAttribute('aria-describedby')).toBe(screen.getByRole('alert').id);
    expect((screen.getByLabelText(/^1：勤務の開始/) as HTMLInputElement).value).toBe('09:00');
    expect(screen.getByRole('alert').textContent).toContain('区間32');
  });

  it('inserts only the specified break, retaining the reason, later rows and exact submission', async () => {
    const submit = vi.fn().mockResolvedValue('submitted');
    const initialRows = [
      { kind: 'work', from: '09:00:01', until: '12:00:00' },
      { kind: 'break', from: '12:00:00', until: '13:00:00' },
      { kind: 'work', from: '13:00:00', until: '24:00:00' },
    ] as const;
    render(<ManualWorkIntervalForm {...screenProps} submitAction={vi.fn()} amendment={{
      initialRows, previousApprovedSeconds: 50399, submit,
    }} />);
    fireEvent.change(screen.getByLabelText(/訂正理由/), { target: { value: '休憩の入力漏れ' } });
    fireEvent.click(screen.getByRole('button', { name: '区間1の途中に休憩を入れる' }));
    const split = within(screen.getByRole('dialog'));
    const apply = split.getByRole('button', { name: '勤務を前後に分ける' });
    expect(apply.hasAttribute('disabled')).toBe(true);
    const change = (label: string, value: string) =>
      fireEvent.change(split.getByLabelText(new RegExp(label)), { target: { value } });
    change('休憩の開始', '09:00:01');
    change('休憩の終了', '10:15:02');
    expect(split.getByRole('alert')).toBeTruthy();
    expect(apply.hasAttribute('disabled')).toBe(true);
    change('休憩の開始', '10:00:01');
    fireEvent.click(apply);
    expect(document.activeElement).toBe(screen.getByLabelText(/2：休憩の開始/));
    const preview = dialog();
    expect(preview.getByText('直近承認版との差：0時間15分1秒減少')).toBeTruthy();
    expect(preview.getByRole('list', { name: '入力前の区間' }).children).toHaveLength(3);
    expect(submit).not.toHaveBeenCalled();
    fireEvent.click(preview.getByRole('checkbox'));
    fireEvent.click(preview.getByRole('button', { name: '未承認として提出' }));
    expect(submit).toHaveBeenCalledExactlyOnceWith({
      rows: [{ ...initialRows[0], until: '10:00:01' }, { kind: 'break', from: '10:00:01', until: '10:15:02' },
        { ...initialRows[0], from: '10:15:02' }, ...initialRows.slice(1)],
      requestId: expect.any(String), confirmComplete: true,
    }, '休憩の入力漏れ');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('identifies an invalid correction reason without changing the submission contract', () => {
    const submit = vi.fn().mockResolvedValue('submitted');
    render(<ManualWorkIntervalForm {...screenProps} submitAction={vi.fn()} amendment={{
      previousApprovedSeconds: null,
      initialRows: [{ kind: 'work', from: '09:00', until: '12:10' }], submit,
    }} />);
    const reason = screen.getByLabelText(/訂正理由/);
    fireEvent.click(screen.getByRole('button', { name: '入力内容を確認' }));
    expect(document.activeElement).toBe(reason);
    expect(reason.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText('訂正理由を入力してください。')).toBeTruthy();
    fireEvent.change(reason, { target: { value: '行1\n行2' } });
    expect(screen.getByText(/改行や使用できない文字/)).toBeTruthy();
    fireEvent.change(reason, { target: { value: '修'.repeat(501) } });
    expect(screen.getByText(/訂正理由は500文字以内/)).toBeTruthy();
    fireEvent.change(reason, { target: { value: '勤務の時刻を確認' } });
    expect(dialog().getByText('訂正理由：勤務の時刻を確認')).toBeTruthy();
    expect(submit).not.toHaveBeenCalled();
  });
});

it('warns on document exit only while manual time edits are outstanding', () => {
  const { unmount } = render(<ManualWorkIntervalForm {...screenProps} submitAction={vi.fn()} />);
  const canLeave = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
  expect(canLeave()).toBe(true);
  time('1：勤務の開始', '09:00:01');
  expect(canLeave()).toBe(false);
  time('1：勤務の開始', '');
  expect(canLeave()).toBe(true);
  aWorkInterval();
  unmount();
  expect(canLeave()).toBe(true);
});
