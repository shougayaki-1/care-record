// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ClockCorrectionPanel } from './ClockCorrectionPanel';
import type { ClockCorrection } from './clockCorrection';

vi.mock('./clockCorrection', () => ({ requestClockCorrection: vi.fn() }));
vi.mock('next/cache', () => ({ refresh: vi.fn() }));
afterEach(cleanup);

const day = '2026-12-31';
const last = Date.parse(day + 'T18:00:00.456+09:00');
const view: ClockCorrection = {
  date: day, pin: '0'.repeat(64), state: 'source-changed', editable: true,
  originalMs: 32400333, originalUntil: last, approvedSeconds: 28800,
  applicationSeconds: null, provisionalMs: 32400333, reason: null, requestedUntil: null,
};

it('本日の同じ退勤が確認できれば、端数を丸めずその打刻の確認申請に案内する', () => {
  render(<ClockCorrectionPanel scope="synthetic" view={view} requested recoveryRow={2} />);
  expect(screen.queryByRole('button', { name: '退勤時刻の確認を申請' })).toBeNull();
  expect(screen.getByRole('link', { name: '時刻誤りの確認申請' }).getAttribute('href')).toBe('#punch-recovery-2');
  expect(screen.getByText(/承認済み実働\s+8時間0分/)).toBeTruthy();
  expect(screen.getByText(/打刻原本\s+9時間0分0\.333秒/)).toBeTruthy();
});
it('確認画面に対象打刻がなければ、別日の打刻へ誘導しない', () => {
  render(<ClockCorrectionPanel scope="synthetic" view={view} requested recoveryRow={-1} />);
  expect(screen.queryByRole('link', { name: '時刻誤りの確認申請' })).toBeNull();
  expect(screen.getByText(/日付と正しい退勤時刻を担当者に/)).toBeTruthy();
});
it('端数を相殺できる日は、選択日だけの日時入力を表示する', () => {
  render(<ClockCorrectionPanel scope="synthetic" view={{ ...view, originalMs: 32400456 }} requested recoveryRow={-1} />);
  const field = screen.getByLabelText('訂正する退勤日時（日本時間）', { exact: false });
  expect(field.getAttribute('type')).toBe('datetime-local');
  expect(field.getAttribute('min')).toBe(day + 'T00:00:01');
  expect(field.getAttribute('max')).toBe(day + 'T23:59:59');
});
