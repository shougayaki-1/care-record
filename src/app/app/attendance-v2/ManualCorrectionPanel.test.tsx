// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ManualCorrectionPanel } from './ManualCorrectionPanel';
import type { CorrectionAction, CorrectionOutcome, ManualCorrectionView } from './manualRevisionContract';

afterEach(cleanup);
const workDate = '2026-06-30';
const href = '/app/attendance-v2/initial-reviews/31100000-0000-4000-8000-000000000001/revision?returnDate=' + workDate;
const back = '/app/attendance-v2/initial-reviews?workDate=' + workDate;
const view: ManualCorrectionView = {
  workDate, state: 'pending', previousApprovedSeconds: 7200, proposedSeconds: 3600,
  reason: '合成理由', canSubmit: false, canWithdraw: false, canReview: true,
  workerLabel: '合成職員', heldForReseal: false,
  rows: [{ kind: 'work', from: '09:00:00', until: '10:00:00' }],
};
function show(action: CorrectionAction) {
  return render(<ManualCorrectionPanel view={view} action={action} href={href} back={back} backLabel="対象日の審査一覧へ" />);
}
function expectNoSnapshot() {
  for (const detail of [/合成職員/, /合成理由/, /勤務日（日本時間）/, /直近承認版の実働/, /直近承認版との差/, /差し戻された申請の実働/, /訂正後の実働/, /訂正の承認待ち/, /09:00:00/, /操作前の表示です/]) {
    expect(screen.queryByText(detail)).toBeNull();
  }
}
it.each(['changed', 'held', 'unknown'] as const)('hides the previous submission during and after an amendment returning %s', async outcome => {
  let finish!: (value: CorrectionOutcome) => void;
  const action = vi.fn<CorrectionAction>(() => new Promise(resolve => { finish = resolve; }));
  const readback = '/app/attendance-v2/me/manual/' + workDate + '/revision';
  render(<ManualCorrectionPanel view={{ ...view, state: 'remanded', canReview: false, canSubmit: true, workerLabel: null }}
    action={action} href={readback} back={'/app/attendance-v2/me/corrections?workDate=' + workDate} />);
  expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true);
  expect(screen.getByText(/合成理由/)).toBeTruthy();
  fireEvent.change(screen.getByRole('textbox', { name: '訂正理由' }), { target: { value: '訂正内容を確認しました' } });
  expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: '入力内容を確認' }));
  fireEvent.click(screen.getByRole('checkbox', { name: /休憩はなく/ }));
  fireEvent.click(screen.getByRole('button', { name: '未承認として提出' }));
  expect(screen.getByText('提出中です。')).toBeTruthy();
  expectNoSnapshot();
  expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(false);
  await act(async () => finish(outcome));
  expect(await screen.findByRole('alert')).toBeTruthy();
  expectNoSnapshot();
  expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true);
  expect(screen.getByRole('link', { name: '現在の提出状況を確認' }).getAttribute('href')).toBe(readback);
  expect(action).toHaveBeenCalledTimes(1);
});

describe('manual correction comparison', () => {
  it.each([
    [7200, '直近承認版との差：1時間0分減少'],
    [3599, '直近承認版との差：0時間0分1秒増加'],
    [3600, '実働合計に増減はありません。勤務・休憩の区間も確認してください。'],
    [null, '直近承認版の実働：承認済みの値なし'],
  ] as const)('compares the proposed hour to %s approved seconds without changing the proposal', (previous, text) => {
    const action = vi.fn<CorrectionAction>();
    render(<ManualCorrectionPanel view={{ ...view, previousApprovedSeconds: previous }} action={action} href={href} back={back} />);
    fireEvent.click(screen.getByRole('button', { name: '承認を確認' }));
    expect(screen.getByText('訂正後の実働（未承認）：1時間0分')).toBeTruthy();
    expect(screen.getByText(text)).toBeTruthy();
    if (previous === null) expect(screen.queryByText(/直近承認版との差|増減/)).toBeNull();
    expect(action).not.toHaveBeenCalled();
  });

  it('recalculates only the edited work intervals in the confirmation, excluding breaks and retaining seconds', () => {
    const action = vi.fn<CorrectionAction>();
    render(<ManualCorrectionPanel view={{ ...view, state: 'remanded', workerLabel: null, canSubmit: true, canReview: false,
      rows: [
        { kind: 'work', from: '22:00:00', until: '22:30:00' },
        { kind: 'break', from: '22:30:00', until: '23:00:00' },
        { kind: 'work', from: '23:00:00', until: '23:30:00' },
      ],
    }} action={action} href={href} back={back} />);
    expect(screen.getByText('差し戻された申請の実働（未承認）：1時間0分')).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/3：勤務の終了/), { target: { value: '23:59:59' } });
    fireEvent.change(screen.getByRole('textbox', { name: '訂正理由' }), { target: { value: '勤務終了時刻の訂正' } });
    fireEvent.click(screen.getByRole('button', { name: '入力内容を確認' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('今回入力した実働（提出前）：1時間29分59秒')).toBeTruthy();
    expect(dialog.getByText('直近承認版の実働：2時間0分')).toBeTruthy();
    expect(dialog.getByText('直近承認版との差：0時間30分1秒減少')).toBeTruthy();
    expect(dialog.queryByText(/差し戻された申請/)).toBeNull();
    expect(action).not.toHaveBeenCalled();
  });

  it.each(['approved', 'remanded', 'withdrawn'] as const)('shows the authorized reviewer readback for %s without another decision', state => {
    render(<ManualCorrectionPanel view={{ ...view, state, canReview: false,
      previousApprovedSeconds: state === 'approved' ? 3600 : 7200,
      proposedSeconds: state === 'remanded' ? 3600 : null,
    }} action={vi.fn()} href={href} back={back} />);
    if (state === 'withdrawn') expect(screen.queryByText(/09:00:00/)).toBeNull();
    else expect(screen.getByText('勤務：09:00:00 ～ 10:00:00')).toBeTruthy();
    if (state !== 'remanded') expect(screen.queryByText(/直近承認版との差|未承認/)).toBeNull();
    expect(screen.queryByRole('button', { name: /承認を確認|差し戻しを確認|取下げを確認/ })).toBeNull();
  });
});

describe('correction reviewer outcome', () => {
  it.each(['approved', 'remanded', 'changed', 'held', 'unknown'] as const)(
    'focuses the %s result, keeps the exact daily/readback routes and does not resend', async outcome => {
      const action = vi.fn<CorrectionAction>().mockResolvedValue(outcome);
      show(action);
      if (outcome === 'remanded') {
        fireEvent.click(screen.getByRole('button', { name: '差し戻しを確認' }));
        fireEvent.change(screen.getByRole('textbox', { name: '差し戻し理由' }), { target: { value: '修正が必要' } });
        fireEvent.click(screen.getByRole('button', { name: 'この訂正版を差し戻す' }));
      } else {
        fireEvent.click(screen.getByRole('button', { name: '承認を確認' }));
        fireEvent.click(screen.getByRole('button', { name: 'この訂正版を承認' }));
      }
      const warning = outcome === 'changed' || outcome === 'held' || outcome === 'unknown';
      const result = await screen.findByRole(warning ? 'alert' : 'status');
      await waitFor(() => expect(document.activeElement).toBe(result));
      if (warning) expectNoSnapshot();
      else expect(screen.getByText(/操作前の表示です/)).toBeTruthy();
      expect(screen.getByRole('link', { name: '現在の訂正状況を確認' }).getAttribute('href')).toBe(href);
      expect(screen.getByRole('link', { name: '対象日の審査一覧へ' }).getAttribute('href')).toBe(back);
      expect(screen.queryByRole('button', { name: '承認を確認' })).toBeNull();
      expect(screen.queryByRole('button', { name: '差し戻しを確認' })).toBeNull();
      expect(action).toHaveBeenCalledTimes(1);
      const command = action.mock.calls[0][0];
      expect(command).toEqual(outcome === 'remanded'
        ? { action: 'remand', reason: '修正が必要', requestId: expect.any(String) } : { action: 'approve', requestId: expect.any(String) });
      if (outcome === 'changed') {
        expect(result.textContent).toContain('再送せず「現在の訂正状況を確認」');
        expect(result.textContent).toContain('勤務日と承認状態を確認し、勤務・休憩の区間が表示された場合');
      }
    },
  );
  it('does not offer a repeat while waiting and focuses unknown after a lost reply', async () => {
    let reject!: (reason: Error) => void;
    const action = vi.fn<CorrectionAction>(() => new Promise<CorrectionOutcome>((_resolve, fail) => { reject = fail; }));
    show(action);
    fireEvent.click(screen.getByRole('button', { name: '承認を確認' }));
    fireEvent.click(screen.getByRole('button', { name: 'この訂正版を承認' }));
    expect(screen.getByRole('status').textContent).toContain('確認結果を記録中');
    expectNoSnapshot();
    expect(screen.queryByRole('link', { name: '現在の訂正状況を確認' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'この訂正版を承認' })).toBeNull();
    await act(async () => reject(new Error('lost reply')));
    const result = await screen.findByRole('alert');
    expect(result.textContent).toContain('再送せず');
    expectNoSnapshot();
    expect(document.activeElement).toBe(result);
    expect(action).toHaveBeenCalledTimes(1);
  });
});

it('hides the own-day link while withdrawing and restores it after the reply', async () => {
  let finish!: (value: CorrectionOutcome) => void;
  const action: CorrectionAction = () => new Promise<CorrectionOutcome>(resolve => { finish = resolve; });
  const returnHref = '/app/attendance-v2/me?month=2026-06&sourceDate=' + workDate;
  const link = () => screen.queryByRole('link', { name: '同じ日のマイ勤怠へ戻る' });
  render(<ManualCorrectionPanel view={{ ...view, canReview: false, canWithdraw: true, workerLabel: null }}
    action={action} href={'/app/attendance-v2/me/manual/' + workDate + '/revision'}
    back={'/app/attendance-v2/me/corrections?workDate=' + workDate} returnHref={returnHref} />);
  expect(link()?.getAttribute('href')).toBe(returnHref);
  expect(screen.getByText('勤務：09:00:00 ～ 10:00:00')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /承認を確認|差し戻しを確認/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '取下げを確認' }));
  expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true);
  fireEvent.change(screen.getByRole('textbox', { name: '取下げ理由' }), { target: { value: '入力を見直します' } });
  fireEvent.click(screen.getByRole('button', { name: 'この訂正申請を取り下げる' }));
  expect(link()).toBeNull();
  await act(async () => finish('withdrawn'));
  expect(screen.getByRole('status').textContent).toContain('取り下げました');
  expect(link()?.getAttribute('href')).toBe(returnHref);
});

it.each([
  ['差し戻し', 'この訂正版を差し戻す', 'remand'],
  ['取下げ', 'この訂正申請を取り下げる', 'withdraw'],
] as const)('explains invalid %s reasons and restores the trigger when canceled', async (label, submitLabel, operation) => {
  const action = vi.fn<CorrectionAction>(async () => 'changed');
  const target = operation === 'withdraw' ? { ...view, workerLabel: null, canReview: false, canWithdraw: true } : view;
  render(<ManualCorrectionPanel view={target} action={action} href={href} back={back} />);
  const open = () => screen.getByRole('button', { name: label + 'を確認' });
  fireEvent.click(open());
  const field = () => screen.getByRole('textbox', { name: label + '理由' }) as HTMLTextAreaElement;
  expect(document.activeElement).toBe(field());
  const submit = () => screen.getByRole('button', { name: submitLabel }) as HTMLButtonElement;
  const change = (value: string) => fireEvent.change(field(), { target: { value } });
  for (const [value, message] of [['  ', '入力してください'], ['改行\nあり', '1行'], ['不可\u200b視', '使用できない文字'], ['𠮷'.repeat(501), '500文字以内']]) {
    change(value);
    expect(field().value).toBe(value);
    expect(field().getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(field().getAttribute('aria-describedby')!)?.textContent).toContain(message);
    expect(submit().disabled).toBe(true);
    fireEvent.submit(field().closest('form')!);
    expect(action).not.toHaveBeenCalled();
  }
  expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: '戻る' }));
  expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true);
  expect(document.activeElement).toBe(open());
  fireEvent.click(open());
  expect(field().value).toBe('');
  const valid = '𠮷'.repeat(500);
  change(' ' + valid + ' ');
  expect(submit().disabled).toBe(false);
  fireEvent.click(submit());
  await screen.findByRole('alert');
  expect(action).toHaveBeenCalledExactlyOnceWith({ action: operation, requestId: expect.any(String), reason: valid });
});

it('keeps the submitted break total and JST midnight visible through review, then clears stale intervals', async () => {
  const action = vi.fn<CorrectionAction>(async () => 'changed');
  render(<ManualCorrectionPanel action={action} href={href} back={back} view={{
    ...view, proposedSeconds: 5399, rows: [
      { kind: 'work', from: '22:00:00', until: '22:30:00' },
      { kind: 'break', from: '22:30:00', until: '22:45:01' },
      { kind: 'work', from: '22:45:01', until: '23:30:00' },
      { kind: 'break', from: '23:30:00', until: '23:45:00' },
      { kind: 'work', from: '23:45:00', until: '24:00:00' },
    ],
  }} />);
  fireEvent.click(screen.getByRole('button', { name: '承認を確認' }));
  expect(screen.getByText('休憩区間の合計：0時間30分1秒')).toBeTruthy();
  expect(screen.getByText(/24:00:00 は翌日0時/)).toBeTruthy();
  expect(screen.getAllByRole('listitem')).toHaveLength(5);
  expect(action).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'この訂正版を承認' }));
  await screen.findByRole('alert');
  expect(screen.queryByText(/休憩区間の合計|翌日0時/)).toBeNull();
});

it.each(['pending', 'approved', 'remanded'] as const)('returns from the displayed %s correction to its original review, preserving the selected day', state => {
  const initialReviewHref = href.replace('/revision?', '?');
  render(<ManualCorrectionPanel view={{ ...view, state, canReview: false }} action={async () => 'held'}
    href={href} back={back} initialReviewHref={initialReviewHref} backLabel="対象日の審査一覧へ" />);
  expect(screen.getByRole('link', { name: '元の本人提出の確認へ戻る' }).getAttribute('href')).toBe(initialReviewHref);
  expect(screen.getByRole('link', { name: '現在の訂正状況を確認' }).getAttribute('href')).toBe(href);
  expect(screen.getByRole('link', { name: '対象日の審査一覧へ' }).getAttribute('href')).toBe(back);
});
