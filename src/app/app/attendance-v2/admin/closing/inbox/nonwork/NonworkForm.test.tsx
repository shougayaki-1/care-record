// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NonworkReadback, NonworkStatus } from './nonworkSelection';
import { NonworkForm } from './NonworkForm';

const rows = [
  { day: '2024-02-01', office: '合成事業所', worker: '合成一', label: '非勤務' },
  { day: '2024-02-02', office: '合成事業所', worker: '合成二', label: '休日・非勤務' },
  { day: '2024-02-03', office: '合成事業所', worker: '合成三', label: '個別確認' },
  { day: '2024-02-04', office: '合成事業所', worker: '合成四', label: '非勤務' },
];
const select = (name: RegExp) => fireEvent.click(screen.getByRole('checkbox', { name }));
const consent = () => screen.getByRole('checkbox', { name: /当日の勤務がなかった/ }) as HTMLInputElement;
const submit = () => screen.getByRole('button', { name: /非勤務確認を記録する/ }) as HTMLButtonElement;
const enterPassword = () => fireEvent.change(screen.getByLabelText(/現在のパスワード/), { target: { value: '合成入力' } });
afterEach(cleanup);

describe('explicit non-work confirmation', () => {
  it('starts empty, only lists eligible rows as selectable, and resets consent on a changed selection', () => {
    const action = vi.fn();
    render(<NonworkForm rows={rows} action={action} readbackAction={vi.fn()} />);
    expect(screen.getAllByRole('checkbox')).toHaveLength(4); // 3 eligible, one final consent
    expect(screen.queryByRole('checkbox', { name: /合成三/ })).toBeNull();
    expect(screen.getByText(/合成三.*個別確認/)).toBeTruthy();
    expect(submit().disabled).toBe(true);
    select(/合成一/);
    enterPassword();
    expect(submit().disabled).toBe(true);
    fireEvent.click(consent());
    expect(submit().disabled).toBe(false);
    select(/合成二/);
    expect(consent().checked).toBe(false);
    expect(submit().disabled).toBe(true);
    expect(screen.getByText(/選択済み2件/)).toBeTruthy();
    expect(action).not.toHaveBeenCalled();
  });

  it('submits only selected rows, prevents immediate resubmission, and reconciles the same rows without a password', async () => {
    let finish!: (value: NonworkStatus[]) => void;
    const action = vi.fn((form: FormData) => {
      expect([...form.keys()].sort()).toEqual(['consent', 'password', 'selected', 'selected']);
      expect(form.getAll('selected')).toEqual(['0', '3']);
      expect(form.get('consent')).toBe('nonwork');
      expect(form.get('password')).toBe('合成入力');
      return new Promise<NonworkStatus[]>(resolve => { finish = resolve; });
    });
    const readback = vi.fn(async (form: FormData): Promise<NonworkReadback[]> => {
      expect([...form.keys()]).toEqual(['selected', 'selected']);
      expect(form.getAll('selected')).toEqual(['0', '3']);
      return ['confirmed', null, null, 'confirmed'];
    });
    render(<NonworkForm rows={rows} action={action} readbackAction={readback} />);
    select(/合成四/);
    select(/合成一/);
    fireEvent.click(consent());
    enterPassword();
    fireEvent.click(submit());
    expect(await screen.findByText(/再送せずお待ち/)).toBeTruthy();
    expect(screen.queryByLabelText(/現在のパスワード/)).toBeNull();
    finish(['confirmed', 'not-selected', 'held', 'unknown']);
    expect(await screen.findByText(/1件の確認を記録/)).toBeTruthy();
    expect(screen.getByText(/2番：対象外/)).toBeTruthy();
    expect(screen.getByText(/3番：個別確認/)).toBeTruthy();
    expect(screen.getByText(/4番：結果不明/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /非勤務確認を記録する/ })).toBeNull();
    expect(screen.queryByText(/合成一/)).toBeNull(); // identifiers not redisclosed in the receipt
    fireEvent.click(screen.getByRole('button', { name: /現在の状態を照合/ }));
    expect(await screen.findByText(/確認済みと確認できたのは2件/)).toBeTruthy();
    expect(action).toHaveBeenCalledTimes(1);
    expect(readback).toHaveBeenCalledTimes(1);
  });

  it('reports unknown only for selected rows when the transport loses the response', async () => {
    const action = vi.fn().mockRejectedValue(new Error('synthetic'));
    render(<NonworkForm rows={rows} action={action} readbackAction={vi.fn().mockResolvedValue(null)} />);
    select(/合成四/);
    fireEvent.click(consent());
    enterPassword();
    fireEvent.click(submit());
    expect(await screen.findByText(/4番：結果不明/)).toBeTruthy();
    expect(screen.getByText(/1番：対象外/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /現在の状態を照合/ }));
    expect(await screen.findByText(/現在の状態を照合できません/)).toBeTruthy();
    expect(action).toHaveBeenCalledTimes(1);
  });
});
