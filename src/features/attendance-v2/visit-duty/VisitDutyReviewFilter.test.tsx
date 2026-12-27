// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AdminVisitDutyPanel } from './VisitDutyPanels';
import type { VisitDutyVisibleRecord } from './visitDutyWeb';
import type { VisitDutyReviewCommand } from './visitDutyContract';

afterEach(cleanup);
const source = { status: 'observed' as const, intervals: [{ startSecond: 32400, endSecond: 36000 }] };
const current: VisitDutyVisibleRecord = {
  revision: 1, kind: 'work', complete: true, status: 'pending', reviewReason: null, eligibleForConfirmation: true,
  intervals: [{ kind: 'work', category: 'service', startSecond: 32400, endSecond: 36000 }],
};
const standard = { workerLabel: '通常案件', current, source, canConfirm: true, canReturn: true };
const incomplete = {
  workerLabel: '空白と部分申告', source, canConfirm: false, canReturn: true,
  current: { ...current, complete: false, eligibleForConfirmation: false,
    intervals: [{ ...current.intervals[0], endSecond: 33000 }, { ...current.intervals[0], startSecond: 34200 }] },
};
function filter(name: string) {
  fireEvent.mouseDown(screen.getByRole('combobox', { name: '確認事項で絞り込む' }));
  fireEvent.click(screen.getByRole('option', { name }));
}

it('filters only observed causes, counts each matching task once and resets on a fresh daily snapshot', () => {
  const review = vi.fn();
  const tasks = [
    { key: 'ordinary', view: standard, review },
    { key: 'multiple', view: incomplete, review },
    { key: 'only-partial', view: { ...incomplete, workerLabel: '部分申告のみ', canReturn: false,
      current: { ...incomplete.current, intervals: current.intervals } } },
  ];
  const page = render(<AdminVisitDutyPanel workDate="2026-06-10" tasks={tasks}/>);
  expect(screen.getByText(/3件中3件/)).toBeTruthy();
  expect(screen.getByText(/組織全体の件数や解決状況を示しません/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'この申告を独立確認' })).toBeTruthy();
  fireEvent.mouseDown(screen.getByRole('combobox', { name: '確認事項で絞り込む' }));
  expect(screen.queryByRole('option', { name: /重複/ })).toBeNull();
  fireEvent.click(screen.getByRole('option', { name: '申告区間の空白（1件）' }));
  expect(screen.getByText(/3件中1件/)).toBeTruthy();
  expect(screen.getByRole('heading', { name: '空白と部分申告' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '部分申告のみ' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'この申告を独立確認' })).toBeNull();
  filter('全区間の確認不足（2件）');
  expect(screen.getByText(/3件中2件/)).toBeTruthy();
  expect(screen.getByRole('heading', { name: '部分申告のみ' })).toBeTruthy();
  expect(screen.getAllByRole('button', { name: '差し戻す' })).toHaveLength(1);
  page.rerender(<AdminVisitDutyPanel workDate="2026-06-10" tasks={tasks.map(t => ({ ...t, key: 'new-' + t.key }))}/>);
  expect(screen.getByText(/3件中3件/)).toBeTruthy();
  expect(review).not.toHaveBeenCalled();
});

it('keeps a submitted review locked across filtering and never re-enables the action after an unknown outcome', async () => {
  let finish!: (result: 'unknown') => void;
  const pending = new Promise<'unknown'>(resolve => { finish = resolve; });
  const ordinary = vi.fn<(command: VisitDutyReviewCommand) => Promise<'unknown'>>(() => pending);
  const exception = vi.fn();
  render(<AdminVisitDutyPanel workDate="2026-06-10" tasks={[
    { key: 'ordinary', view: standard, review: ordinary },
    { key: 'multiple', view: incomplete, review: exception },
  ]}/>);
  fireEvent.change(screen.getByLabelText(/勤務日（日本時間）/), { target: { value: '2026-06-11' } });
  expect(screen.getByText(/表示と操作の対象は2026-06-10のまま/)).toBeTruthy();
  filter('読込時に独立確認可能（1件）');
  fireEvent.click(screen.getByRole('button', { name: 'この申告を独立確認' }));
  expect(screen.getByRole('dialog').textContent).toContain('勤務日：2026-06-10（日本時間）');
  fireEvent.click(screen.getByRole('button', { name: '独立確認を記録' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(ordinary).toHaveBeenCalledExactlyOnceWith({ requestId: expect.any(String), outcome: 'confirmed', reason: null });
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: '通常案件：版 1' }));
  const mayLeave = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
  expect(mayLeave()).toBe(false);
  filter('申告区間の空白（1件）');
  expect(mayLeave()).toBe(false);
  filter('すべての表示済み申告（2件）');
  expect(screen.getByText('確認中です。')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'この申告を独立確認' })).toBeNull();
  const nextAction = screen.getByRole('button', { name: '差し戻す' });
  nextAction.focus();
  await act(async () => { finish('unknown'); });
  expect(document.activeElement).toBe(nextAction);
  expect(mayLeave()).toBe(true);
  filter('申告区間の空白（1件）');
  filter('読込時に独立確認可能（1件）');
  expect(screen.getByRole('link', { name: 'この日の確認案件を再読み込み' }).getAttribute('href'))
    .toBe('/app/attendance-v2/admin/visit-duty?date=2026-06-10');
  expect(screen.queryByRole('button', { name: 'この申告を独立確認' })).toBeNull();
  expect(screen.getByText(/一覧から消えたことだけでは/)).toBeTruthy();
  expect(ordinary).toHaveBeenCalledTimes(1);
  expect(exception).not.toHaveBeenCalled();
});

it('requires both permission and an action even without exceptions and replaces the pending snapshot after confirmation', async () => {
  const review = vi.fn().mockResolvedValue('confirmed');
  const page = render(<AdminVisitDutyPanel workDate="2026-06-10" tasks={[
    { key: 'action', view: standard, review },
    { key: 'return-only', view: { ...standard, workerLabel: '差戻しのみ', canConfirm: false }, review },
    { key: 'no-handler', view: { ...standard, workerLabel: '操作なし' } },
  ]}/>);
  filter('読込時に独立確認可能（1件）');
  expect(screen.getByText(/3件中1件/)).toBeTruthy();
  expect(screen.queryByRole('heading', { name: /差戻しのみ|操作なし/ })).toBeNull();
  expect(review).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'この申告を独立確認' }));
  fireEvent.click(screen.getByRole('button', { name: '独立確認を記録' }));
  expect(await screen.findByText(/申告を独立確認しました/)).toBeTruthy();
  expect(screen.getByRole('heading', { name: '通常案件：版 1' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: /現在の申告/ })).toBeNull();
  page.rerender(<AdminVisitDutyPanel workDate="2026-06-10" tasks={[]}/>);
  expect(screen.getByText(/勤怠の確定を意味しません/)).toBeTruthy();
  expect(screen.queryByText(/申告を独立確認しました/)).toBeNull();
  expect(review).toHaveBeenCalledTimes(1);
});

it('counts outside work once per reviewable declaration and retains the locked receipt across filters', async () => {
  const review = vi.fn().mockResolvedValue('confirmed');
  const outside = { ...standard, workerLabel: '移動と内勤の申告', current: { ...current, intervals: [
    ...current.intervals,
    { kind: 'work', category: 'travel', startSecond: 36000, endSecond: 36300 },
    { kind: 'work', category: 'internal', startSecond: 36300, endSecond: 36900 },
  ] } } satisfies typeof standard;
  render(<AdminVisitDutyPanel workDate="2026-06-10" tasks={[
    { key: 'ordinary', view: standard, review },
    { key: 'outside', view: outside, review },
    { key: 'readonly', view: outside },
    { key: 'return', view: { ...outside, canConfirm: false }, review },
    { key: 'partial', view: { ...outside, source: { ...source, status: 'partial' } }, review },
  ]}/>);
  const label = '提供時間帯以外の申告勤務あり（1件）';
  filter(label);
  expect(screen.getByText(/5件中1件/)).toBeTruthy();
  expect(screen.getByText('提供時間帯以外の申告合計：0時間15分')).toBeTruthy();
  expect(review).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'この申告を独立確認' }));
  fireEvent.click(screen.getByRole('button', { name: '独立確認を記録' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  filter('すべての表示済み申告（5件）');
  filter(label);
  expect(screen.getByRole('heading', { name: '移動と内勤の申告：版 1' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'この申告を独立確認' })).toBeNull();
  expect(review).toHaveBeenCalledTimes(1);
});

it('continues after the chosen card, skipping read-only and sent cards before wrapping', async () => {
  const review = vi.fn().mockResolvedValue('confirmed');
  const tasks = ['先頭', '途中', '閲覧のみ', '末尾'].map(workerLabel => ({
    key: workerLabel, view: { ...standard, workerLabel }, review: workerLabel === '閲覧のみ' ? undefined : review,
  }));
  render(<AdminVisitDutyPanel workDate="2026-06-10" tasks={tasks}/>);
  expect(screen.getByText(/表示中3件/)).toBeTruthy();
  const jump = '一覧で次に確認できる申告へ移動';
  for (const [index, target] of ['末尾', '先頭'].entries()) {
    fireEvent.click(screen.getAllByRole('button', { name: 'この申告を独立確認' })[1]);
    fireEvent.click(screen.getByRole('button', { name: '独立確認を記録' }));
    await waitFor(() => expect(screen.getAllByRole('button', { name: jump })).toHaveLength(index + 1));
    fireEvent.click(screen.getAllByRole('button', { name: jump })[index]);
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: target }));
    expect(review).toHaveBeenCalledTimes(index + 1);
  }
});
