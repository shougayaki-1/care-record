// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { PunchSyncReadback } from './PunchSyncReadback';

afterEach(cleanup);

describe('punch sync readback presentation', () => {
  it('distinguishes a missing snapshot, an empty snapshot, and an uncertain outcome', () => {
    const { rerender } = render(<PunchSyncReadback view={{ state: 'unavailable' }} />);
    expect(screen.getByText('同期履歴は未確認です。打刻が無いという意味ではありません。')).toBeTruthy();
    rerender(<PunchSyncReadback view={{ state: 'snapshot', rows: [] }} />);
    expect(screen.getByText(/照会範囲の同期履歴はありません/)).toBeTruthy();
    rerender(<PunchSyncReadback view={{ state: 'snapshot', rows: [{ kind: 'clock_in', phase: 'retryable',
      occurredAt: '2027/01/01 09:00:00', receivedAt: null, clockDiscrepancy: false }] }} />);
    expect(screen.getByText('同期結果不明')).toBeTruthy();
    expect(screen.getByText(/初回受付時刻（日本時間）：未確認/)).toBeTruthy();
    expect(screen.getByText(/新しい打刻を作らない/)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
