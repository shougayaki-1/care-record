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
  filter('その他の表示済み申告（1件）');
  fireEvent.click(screen.getByRole('button', { name: 'この申告を独立確認' }));
  expect(screen.getByRole('dialog').textContent).toContain('勤務日：2026-06-10（日本時間）');
  fireEvent.click(screen.getByRole('button', { name: '独立確認を記録' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(ordinary).toHaveBeenCalledExactlyOnceWith({ requestId: expect.any(String), outcome: 'confirmed', reason: null });
  filter('申告区間の空白（1件）');
  filter('すべての表示済み申告（2件）');
  expect(screen.getByText('確認中です。')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'この申告を独立確認' })).toBeNull();
  await act(async () => { finish('unknown'); });
  filter('申告区間の空白（1件）');
  filter('その他の表示済み申告（1件）');
  expect(screen.getByRole('link', { name: '現在の状態を確認する' }).getAttribute('href'))
    .toBe('/app/attendance-v2/admin/visit-duty?date=2026-06-10');
  expect(screen.queryByRole('button', { name: 'この申告を独立確認' })).toBeNull();
  expect(ordinary).toHaveBeenCalledTimes(1);
  expect(exception).not.toHaveBeenCalled();
});
