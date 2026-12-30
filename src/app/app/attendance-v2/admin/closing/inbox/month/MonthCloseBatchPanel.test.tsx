// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ActionResult } from '@/types/actionResult';
import type { BatchReadback, BatchReceipt, MonthBatchView } from './monthCloseBatch';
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
const check = () => screen.getByRole('button', { name: '確定対象の締め状況を一括照合' });
const preflightHref = inboxHref + '/month?month=' + view.month;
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

  it('reads back multiple unknown results without the password and keeps current seals separate from successful replies', async () => {
    let finish!: (r: ActionResult<BatchReadback>) => void;
    const action = vi.fn().mockRejectedValue(new Error('sensitive'));
    const readbackAction = vi.fn(() => new Promise<ActionResult<BatchReadback>>(resolve => { finish = resolve; }));
    render(<MonthCloseBatchPanel view={view} inboxHref={inboxHref} action={action} readbackAction={readbackAction} />);
    expect(screen.queryByRole('button', { name: /一括照合/ })).toBeNull();
    enter();
    expect(await screen.findByText(/結果不明の票があります/)).toBeTruthy();
    expect(screen.getAllByText(/今回の操作の結果は不明/)).toHaveLength(2);
    const summary = screen.getByText(/今回の締めを確認できたのは0件/);
    await waitFor(() => expect(document.activeElement).toBe(summary));
    expect(readbackAction).not.toHaveBeenCalled();
    fireEvent.click(check());
    expect(await screen.findByText(/確認票を順に読み直しています/)).toBeTruthy();
    expect(check().hasAttribute('disabled')).toBe(true);
    expect(screen.queryByRole('link', { name: /確認票を開く/ })).toBeNull();
    finish({ ok: true, data: { rows: ['finalized', null, 'unchanged'], preflightHref, inboxHref } });
    expect(await screen.findByText(/照合時に締め済みと確認できたのは1件/)).toBeTruthy();
    expect(screen.getByText(/今回の締めを確認できたのは0件/)).toBeTruthy();
    expect(screen.getByText(/別の操作による締めも含みます/)).toBeTruthy();
    expect(screen.getByText(/事前検査時の内容と一致/)).toBeTruthy();
    expect(screen.getByText(/未締め1件、保留0件、状態不明0件/)).toBeTruthy();
    expect(screen.getByRole('link', { name: '2024-02 の事前検査をやり直す' }).getAttribute('href')).toBe(preflightHref);
    expect(screen.queryByText(/合成|sensitive/)).toBeNull();
    expect(screen.queryByLabelText(/パスワード/)).toBeNull();
    expect(screen.queryByRole('button', { name: /締める/ })).toBeNull();
    expect(readbackAction.mock.calls).toEqual([[]]);
    expect(action).toHaveBeenCalledTimes(1);
  });

  it('discards previous links and statuses on a failed read, and retries only the read', async () => {
    const action = vi.fn().mockResolvedValue({ rows: ['reauth-failed', 'excluded', 'not-sent'], inboxHref });
    const readbackAction = vi.fn()
      .mockResolvedValueOnce({ ok: true, data: { rows: ['changed', null, 'unverified'], preflightHref, inboxHref } })
      .mockRejectedValueOnce(new Error('sensitive'))
      .mockResolvedValueOnce({ ok: true, data: { rows: ['held', null, 'incomplete'], inboxHref } });
    render(<MonthCloseBatchPanel view={view} inboxHref={inboxHref} action={action} readbackAction={readbackAction} />);
    enter();
    expect(await screen.findByText(/後続の処理を止めました/)).toBeTruthy();
    fireEvent.click(check());
    expect(await screen.findByText(/事前検査後に内容が変わりました/)).toBeTruthy();
    expect(screen.getByText(/未締めとは限りません/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: '3番の確認票を開く' })).toBeNull();
    expect(screen.getByRole('link', { name: /事前検査をやり直す/ })).toBeTruthy();
    fireEvent.click(check());
    expect(await screen.findByText(/締め状況を確認できません/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: /事前検査をやり直す|確認票/ })).toBeNull();
    expect(screen.queryByText(/sensitive|事前検査後に内容が変わりました/)).toBeNull();
    fireEvent.click(check());
    expect(await screen.findByText(/照合時.*保留中です/)).toBeTruthy();
    expect(screen.getByText(/照合時.*未確認の日があります/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: /事前検査をやり直す/ })).toBeNull();
    expect(screen.queryByLabelText(/パスワード/)).toBeNull();
    expect(readbackAction).toHaveBeenCalledTimes(3);
    expect(action).toHaveBeenCalledTimes(1);
  });

  it('does not report a seal or reuse consent after readback authorization is denied', async () => {
    const action = vi.fn().mockResolvedValue({ rows: ['unknown', 'excluded', 'not-sent'] });
    const readbackAction = vi.fn().mockResolvedValue({ ok: false, error: { code: 'FORBIDDEN', message: 'synthetic denial' } });
    render(<MonthCloseBatchPanel view={view} inboxHref={inboxHref} action={action} readbackAction={readbackAction} />);
    enter();
    await screen.findByText(/結果不明の票があります/);
    fireEvent.click(check());
    expect(await screen.findByText(/締め状況を確認できません/)).toBeTruthy();
    expect(screen.queryByText(/synthetic denial|照合時に締め済み/)).toBeNull();
    expect(screen.getAllByRole('link').map(link => link.getAttribute('href'))).toEqual(['/app/attendance-v2']);
    expect(screen.queryByLabelText(/パスワード/)).toBeNull();
    expect(action).toHaveBeenCalledTimes(1);
  });

  it('does not restore the password form or apply a partial response to the wrong ticket', async () => {
    const action = vi.fn().mockResolvedValue({ rows: ['confirmed', 'excluded'] });
    const readbackAction = vi.fn().mockResolvedValue({ ok: true, data: { rows: ['unchanged', 'finalized', null], preflightHref, inboxHref } });
    render(<MonthCloseBatchPanel view={view} inboxHref={inboxHref} action={action} readbackAction={readbackAction} />);
    enter();
    expect(await screen.findByText(/結果不明の票があります/)).toBeTruthy();
    expect(screen.getAllByText(/今回の操作の結果は不明/)).toHaveLength(2);
    fireEvent.click(check());
    expect(await screen.findByText(/締め状況を確認できません/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: /事前検査をやり直す|確認票/ })).toBeNull();
    expect(screen.queryByLabelText(/パスワード/)).toBeNull();
    expect(action).toHaveBeenCalledTimes(1);
  });
});
