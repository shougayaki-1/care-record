// @vitest-environment jsdom
import {act, cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import {afterEach, expect, it, vi} from 'vitest';
import {HolidayCalendarCard} from './HolidayCalendarCard';
import type {HolidayCalendarCardView, HolidayCalendarOutcome} from './holidayCalendarWorkbench';

afterEach(cleanup);
const range = {from: '2028-02-29', until: '2028-03-02'};
const readback = '/app/attendance-v2/admin/holiday-calendar?from=2028-02-29&until=2028-03-02';
const days = ['2028-02-29', '2028-03-01'].map(day => ({
  day, basis: 'rule_designation' as const, evidenceRef: '合成根拠', statutoryHoliday: false,
  scheduledHoliday: false, publicHoliday: false, officeHoliday: false, specialPremiumDay: false,
}));
const view: HolidayCalendarCardView = {
  action: 'confirm', workerLabel: '合成職員', officeLabel: '合成事業所',
  current: days.map(({day}) => ({day, version: null, recordedAt: null, confirmedAt: null, row: null, adjustment: null})),
  ruleStatus: 'resolved', ruleVersion: 2, calendarStatus: 'held', scheduleStatus: 'held', scheduleVersions: [],
  proposedAt: '2028-02-28T14:55:00Z', expiresAt: '2028-02-28T15:25:00Z',
  reason: '合成理由', days, adjustments: [], approvedSchedulePins: [], canReauthenticateWithPassword: true,
};

it('identifies the target and last included day next to a cross-month proposal without sending it', () => {
  const action = vi.fn();
  render(<HolidayCalendarCard view={{...view, action: 'propose'}} range={range} action={action} readback={readback}/>);
  fireEvent.click(screen.getByRole('button', {name: '個人暦の候補を作成'}));
  const form = within(screen.getByRole('form', {name: '個人暦の候補'}));
  expect(form.getByText('提案する対象：合成職員 / 合成事業所')).toBeTruthy();
  expect(form.getByText(/2028-02-29 ～ 2028-03-01（2日間）/)).toBeTruthy();
  expect(form.queryByText(/確認期限/)).toBeNull();
  expect(action).not.toHaveBeenCalled();
});

it.each(['confirmed', 'held', 'lost'] as const)('prevents repeat confirmation and retires stale details on %s', async result => {
  let finish!: () => void;
  const action = vi.fn(() => new Promise<HolidayCalendarOutcome>((resolve, reject) => {
    finish = () => result === 'lost' ? reject(new Error('synthetic transport failure')) : resolve(result);
  }));
  render(<HolidayCalendarCard view={view} range={range} action={action} readback={readback}/>);
  fireEvent.click(screen.getByRole('button', {name: '独立確定の確認を開く'}));
  const form = within(screen.getByRole('form', {name: '個人暦の独立確定'}));
  expect(form.getByText('独立確定する対象：合成職員 / 合成事業所')).toBeTruthy();
  expect(form.getByText('2028/02/29 0:25').getAttribute('datetime')).toBe(view.expiresAt);
  fireEvent.change(form.getByLabelText(/現在のパスワード/), {target: {value: 'synthetic'}});
  const button = form.getByRole('button', {name: 'この個人暦を独立確定'});
  fireEvent.click(button);
  expect(button.hasAttribute('disabled')).toBe(true);
  fireEvent.click(button);
  await act(async () => finish());
  const notice = await screen.findByRole(result === 'confirmed' ? 'status' : 'alert');
  await waitFor(() => expect(document.activeElement).toBe(notice));
  expect(notice.textContent).toContain(result === 'lost' ? '再送せず' : result === 'held' ? '保留' : '確定しました');
  expect(screen.queryByText(/合成職員|合成根拠|合成理由|独立確認待ち|最新の人間確定版/)).toBeNull();
  expect(screen.queryByRole('form')).toBeNull();
  expect(screen.getByText(/ほかの職員の入力も失われます/)).toBeTruthy();
  expect(screen.getByRole('link', {name: '現在の暦を読み直す'}).getAttribute('href')).toBe(readback);
  expect(action).toHaveBeenCalledTimes(1);
});

it('compares independent periods without adding any field to the submission', () => {
  const action = vi.fn();
  render(<HolidayCalendarCard view={view} range={range} action={action} readback={readback}/>);
  fireEvent.click(screen.getByRole('button', { name: /休日数を比較/ }));
  fireEvent.change(screen.getByLabelText('給与期間の初日'), { target: { value: range.from } });
  fireEvent.change(screen.getByLabelText('給与期間の終了翌日'), { target: { value: range.until } });
  fireEvent.change(screen.getByLabelText('4週の初日'), { target: { value: range.from } });
  expect(screen.getByText('候補の法定休日は0日です。')).toBeTruthy();
  expect(screen.getByText(/候補を保留中。対象日が表示範囲に/)).toBeTruthy();
  expect(screen.getByLabelText('4週の初日').closest('form')).toBeNull();
  expect(action).not.toHaveBeenCalled();
});
