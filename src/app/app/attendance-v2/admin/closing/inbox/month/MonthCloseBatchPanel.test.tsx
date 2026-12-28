// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BatchReceipt, MonthBatchView } from './monthCloseBatch';
import { MonthCloseBatchPanel } from './MonthCloseBatchPanel';

const inboxHref = '/app/attendance-v2/admin/closing/inbox';
const base = { officeLabel: '合成事業所', expiresAt: '2099-01-01T00:00:00Z' };
const view: MonthBatchView = { month: '2024-02', rows: [
  { ...base, workerLabel: '合成一', href: '/month/1', status: 'ready', confirmedWorkedSeconds: 0,
    days: [{ day: '2024-02-01', state: 'confirmed-nonwork', confirmedWorkedSeconds: 0 }] },
  { ...base, workerLabel: '合成二', href: '/month/2', status: 'incomplete', confirmedWorkedSeconds: null,
    days: [{ day: '2024-02-01', state: 'unconfirmed', confirmedWorkedSeconds: null }] },
  { ...base, workerLabel: '合成三', href: '/month/3', status: 'ready', confirmedWorkedSeconds: 3601,
    days: [{ day: '2024-02-01', state: 'work', confirmedWorkedSeconds: 3601 }] },
] };
const submit = () => screen.getByRole('button', { name: '本人確認して2件を締める' });
const enter = () => {
  fireEvent.change(screen.getByLabelText(/現在のパスワード/), { target: { value: '合成入力' } });
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(submit());
};
afterEach(cleanup);

describe('initial month close preview', () => {
  it('shows days and precise totals separately from exclusions and requires explicit consent', () => {
    const action = vi.fn();
    render(<MonthCloseBatchPanel view={view} inboxHref={inboxHref} action={action} />);
    expect(screen.getByText(/担当確認票3件のうち、確定対象2件、保留1件/)).toBeTruthy();
    expect(screen.getByText(/確定対象.*0時間0分0秒/)).toBeTruthy();
    expect(screen.getByText(/確定対象.*1時間0分1秒/)).toBeTruthy();
    expect(screen.getByText(/未確認の日が1日あります。実働の合計は未確定/)).toBeTruthy();
    expect(screen.getByText(/期日前に解消できない場合は責任者へ代替確認/)).toBeTruthy();
    const consent = screen.getByRole('checkbox', { name: /確定対象2件をすべて確認/ }) as HTMLInputElement;
    expect(consent.required).toBe(true);
    expect(consent.checked).toBe(false);
    fireEvent.change(screen.getByLabelText(/現在のパスワード/), { target: { value: '合成入力' } });
    fireEvent.click(submit());
    expect(action).not.toHaveBeenCalled();
  });

  it('sends only the decision and password once, hides the input and keeps individual readbacks on partial success', async () => {
    let finish!: (r: BatchReceipt) => void;
    const action = vi.fn((form: FormData) => {
      expect([...form.keys()].sort()).toEqual(['consent', 'intent', 'password']);
      expect(form.get('consent')).toBe('all-ready');
      expect(form.get('intent')).toBe('confirm-assigned-month');
      return new Promise<BatchReceipt>(resolve => { finish = resolve; });
    });
    render(<MonthCloseBatchPanel view={view} inboxHref={inboxHref} action={action} />);
    enter();
    expect(await screen.findByText(/再送せずお待ちください/)).toBeTruthy();
    expect(screen.queryByLabelText(/現在のパスワード/)).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
    finish({ rows: ['confirmed', 'excluded', 'changed'], inboxHref });
    expect(await screen.findByText(/今回の締めを確認できたのは1件です/)).toBeTruthy();
    expect(screen.getByText(/確定から除外しました/)).toBeTruthy();
    expect(screen.getByRole('link', { name: '3番の確認票を開く' }).getAttribute('href')).toBe('/month/3');
    expect(screen.getByRole('link', { name: '担当の確認票一覧に戻る' }).getAttribute('href')).toBe(inboxHref);
    expect(screen.queryByRole('button', { name: /締める/ })).toBeNull();
    expect(screen.queryByText(/合成一/)).toBeNull();
    expect(action).toHaveBeenCalledTimes(1);
  });

  it('does not reuse the admission, password or submit button after losing the response', async () => {
    const action = vi.fn().mockRejectedValue(new Error('sensitive'));
    render(<MonthCloseBatchPanel view={view} inboxHref={inboxHref} action={action} />);
    enter();
    expect(await screen.findByText(/結果不明の票があります/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: '担当の確認票一覧に戻る' })).toBeNull();
    expect(screen.queryByLabelText(/現在のパスワード/)).toBeNull();
    expect(screen.queryByText(/sensitive/)).toBeNull();
    expect(screen.queryByRole('button', { name: /締める/ })).toBeNull();
    expect(action).toHaveBeenCalledTimes(1);
  });
});
